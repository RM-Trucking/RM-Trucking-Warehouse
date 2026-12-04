import { createHmac, randomInt, timingSafeEqual } from 'crypto';
import jwt from 'jsonwebtoken';
import { Connection } from 'odbc';
import { Permission, PermissionApplicationCode, Role, User } from '../../entities/authorization';
import { AuthorizationRoleKind } from '../../entities/authorization/User';
import { createPasswordHash, verifyStoredPassword } from '../../utils/password';
import { sendPasswordResetOtpEmail } from '../../utils/email/email-service';
import { formatDateForDB2 } from '../../utils/dateFormater';
import * as authorizationRepository from '../../database/authorization/authorizationRepository';

export interface LoginRequest {
    identifier: string;
    password: string;
}

export class AmbiguousEmailLoginError extends Error {
    constructor() {
        super('Multiple accounts use this email. Please log in using your loginUserName.');
        this.name = 'AmbiguousEmailLoginError';
    }
}

type UserListItem = Omit<User, 'passwordHash'> & {
    roles: Array<{ roleId: number; roleName: string }>;
    customerName: string | null;
    stations: Array<{ stationId: number; stationName: string }>;
    createdByName: string | null;
    updatedByName: string | null;
};

type SessionPermission = Omit<Permission, 'forEmployee' | 'forCustomer'>;

export interface TokenPair {
    accessToken: string;
    refreshToken: string;
    firstLogin: 'Y' | 'N';
    resetToken?: string;
}

const JWT_SECRET = process.env.JWT_SECRET || 'authorization-secret';
const REFRESH_SECRET = process.env.REFRESH_SECRET || 'authorization-refresh-secret';
const ACCESS_TOKEN_TTL = '24h';
const REFRESH_TOKEN_TTL = '30d';
const RESET_OTP_SECRET = process.env.RESET_OTP_SECRET || process.env.JWT_SECRET || '';
const RESET_OTP_TTL_MINUTES = Number(process.env.RESET_OTP_TTL_MINUTES || 3);
const RESET_OTP_MAX_ATTEMPTS = Number(process.env.RESET_OTP_MAX_ATTEMPTS || 5);
const RESET_PASSWORD_TOKEN_TTL = '10m';

export function getRoleIdsForUser(user: User, roles: Role[]): number[] {
    return roles.filter((role) => role.roleKind === user.userType).map((role) => role.roleId);
}

export function getPermissionsByUser(_user: User, permissions: Permission[]): Permission[] {
    return permissions;
}

export function hasPermission(
    user: User,
    requiredPermissionKey: string,
    permissions: Permission[],
    userType?: AuthorizationRoleKind,
): boolean {
    const target = requiredPermissionKey.trim().toUpperCase();
    void userType;
    return permissions.some((permission) => permission.permissionKey.toUpperCase() === target);
}

export function canAccessCustomerData(user: User, targetCustomerId: number | null): boolean {
    return user.userType === 'EMPLOYEE' || (user.customerId !== null && user.customerId === targetCustomerId);
}

export function isCustomerReadOnly(user: User): boolean {
    return user.userType === 'CUSTOMER';
}

function mapPermission(row: any): Permission {
    const applicationCode = String(row.applicationCode ?? row.APPLICATIONCODE ?? '');
    const moduleKey = String(row.moduleKey ?? row.moduleName ?? row.MODULEKEY ?? row.MODULENAME ?? '');
    const resourceKey = String(row.resourceKey ?? row.formName ?? row.form ?? row.RESOURCEKEY ?? row.FORMNAME ?? '');
    const actionKey = String(row.actionKey ?? row.actionName ?? row.permissionName ?? row.ACTIONKEY ?? row.ACTIONNAME ?? row.PERMISSIONNAME ?? '');
    const storedKey = row.permissionKey ?? row.PERMISSIONKEY;
    const permissionKey = String(storedKey ?? [moduleKey, resourceKey, actionKey].filter(Boolean).join('.'));

    return {
        permissionId: Number(row.permissionId ?? row.PERMISSIONID),
        permissionCode: String(row.permissionCode ?? row.PERMISSIONCODE),
        displayName: String(row.displayName ?? row.DISPLAYNAME ?? row.permissionName ?? row.PERMISSIONNAME ?? permissionKey),
        applicationCode: applicationCode as PermissionApplicationCode,
        permissionKey,
        moduleKey,
        resourceKey,
        actionKey,
        description: row.description ?? row.DESCRIPTION ?? null,
        forEmployee: String(row.forEmployee ?? row.FOREMPLOYEE ?? 'N').toUpperCase() === 'Y' ? 'Y' : 'N',
        forCustomer: String(row.forCustomer ?? row.FORCUSTOMER ?? 'N').toUpperCase() === 'Y' ? 'Y' : 'N',
    };
}

async function mapUserListItems(conn: Connection, rows: authorizationRepository.UserRecord[]): Promise<UserListItem[]> {
    const assignments = await authorizationRepository.getUserRoleDetailsForUsers(conn, rows.map(({ userId }) => userId));
    const stationAssignments = await authorizationRepository.getUserStationDetailsForUsers(conn, rows.map(({ userId }) => userId));
    const rolesByUser = new Map<number, Array<{ roleId: number; roleName: string }>>();
    const stationsByUser = new Map<number, Array<{ stationId: number; stationName: string }>>();
    for (const { userId, roleId, roleName } of assignments) {
        const roles = rolesByUser.get(userId) ?? [];
        if (!roles.some((role) => role.roleId === roleId)) roles.push({ roleId, roleName });
        rolesByUser.set(userId, roles);
    }
    for (const { userId, stationId, stationName } of stationAssignments) {
        const stations = stationsByUser.get(userId) ?? [];
        if (!stations.some((station) => station.stationId === stationId)) stations.push({ stationId, stationName });
        stationsByUser.set(userId, stations);
    }
    const users = rows.map(({ passwordHash: _passwordHash, ...user }) => ({
        ...user,
        roles: rolesByUser.get(user.userId) ?? [],
        customerName: user.customerName ?? null,
        stations: stationsByUser.get(user.userId) ?? [],
        createdByName: user.createdByName ?? null,
        updatedByName: user.updatedByName ?? null,
    }));
    return users;
}

async function getUserById(conn: Connection, userId: number): Promise<UserListItem | null> {
    const user = await authorizationRepository.getUserSessionDataById(conn, userId);
    if (!user) return null;
    const [userListItem] = await mapUserListItems(conn, [user]);
    return userListItem ?? null;
}

export async function getUserPermissions(conn: Connection, userId: number): Promise<Permission[]> {
    const rows = await authorizationRepository.getUserPermissions(conn, userId);
    return rows.map(mapPermission);
}

export async function getUserSession(conn: Connection, userId: number): Promise<(UserListItem & { permissions: SessionPermission[] }) | null> {
    const user = await getUserById(conn, userId);
    if (!user || user.activeStatus !== 'Y') return null;

    const permissions = await getUserPermissions(conn, userId);
    const sessionPermissions = permissions
        .filter((permission) => user.userType === 'EMPLOYEE'
            ? permission.forEmployee === 'Y'
            : permission.forCustomer === 'Y')
        .map((permission) => ({
            permissionId: permission.permissionId,
            permissionCode: permission.permissionCode,
            displayName: permission.displayName,
            applicationCode: permission.applicationCode,
            permissionKey: permission.permissionKey,
            moduleKey: permission.moduleKey,
            resourceKey: permission.resourceKey,
            actionKey: permission.actionKey,
            description: permission.description,
        }));

    return { ...user, permissions: sessionPermissions };
}

export async function login(conn: Connection, input: LoginRequest): Promise<TokenPair> {
    const identifier = input.identifier?.trim();
    if (!identifier || !input.password) throw new Error('Provide an identifier and password');

    let user = await authorizationRepository.getUserByLoginName(conn, identifier);
    if (!user) {
        const matches = await authorizationRepository.getUsersByEmail(conn, identifier);
        if (matches.length > 1) throw new AmbiguousEmailLoginError();
        user = matches[0] ?? null;
    }
    if (!user) throw new Error('Invalid username or password');
    if (user.activeStatus !== 'Y') throw new Error('User account is inactive');
    if (!verifyStoredPassword(input.password, user.passwordHash)) throw new Error('Invalid username or password');
    return generateTokenPair(user);
}

export function generateTokenPair(user: User): TokenPair {
    const accessToken = generateAccessToken(user);
    const refreshToken = jwt.sign({ userId: user.userId, type: 'refresh' }, REFRESH_SECRET, { expiresIn: REFRESH_TOKEN_TTL } as any);
    const firstLogin = user.firstLogin ?? 'N';
    const resetToken = firstLogin === 'Y'
        ? jwt.sign({ userId: user.userId, type: 'first-login-password-reset' }, RESET_OTP_SECRET, { expiresIn: RESET_PASSWORD_TOKEN_TTL } as any)
        : undefined;

    return { accessToken, refreshToken, firstLogin, resetToken };
}

function generateAccessToken(user: User): string {
    return jwt.sign({
        userId: user.userId,
        userType: user.userType,
        customerId: user.customerId,
    }, JWT_SECRET, { expiresIn: ACCESS_TOKEN_TTL } as any);
}

export async function refreshToken(conn: Connection, refreshTokenValue: string): Promise<{ accessToken: string }> {
    try {
        const payload = jwt.verify(refreshTokenValue, REFRESH_SECRET) as { userId: number; type: string };
        if (payload.type !== 'refresh') throw new Error('Invalid refresh token');
        const user = await authorizationRepository.getUserById(conn, payload.userId);
        if (!user || user.activeStatus !== 'Y') throw new Error('User not active');
        return { accessToken: generateAccessToken(user) };
    } catch {
        throw new Error('Invalid or expired refresh token');
    }
}

function createOtpHash(userId: number, otp: string): string {
    if (!RESET_OTP_SECRET) throw new Error('RESET_OTP_SECRET or JWT_SECRET must be configured');
    return createHmac('sha256', RESET_OTP_SECRET).update(`${userId}:${otp}`).digest('hex');
}

function maskEmail(email: string): string {
    const atIndex = email.lastIndexOf('@');
    if (atIndex <= 0) return '***';

    const localPart = email.slice(0, atIndex);
    const domain = email.slice(atIndex);
    if (localPart.length >= 6) {
        return `${localPart.slice(0, 2)}***${localPart.slice(-3)}${domain}`;
    }
    if (localPart.length >= 3) {
        return `${localPart[0]}***${localPart.slice(-1)}${domain}`;
    }
    return `***${domain}`;
}

export async function sendResetLink(conn: Connection, loginUserName: string): Promise<{ message: string; maskedEmail?: string }> {
    const message = 'If an active account matches that login username, a password reset code will be sent.';
    const user = await authorizationRepository.getUserByLoginName(conn, loginUserName.trim());
    if (!user || user.activeStatus !== 'Y') return { message };

    const otp = randomInt(0, 1_000_000).toString().padStart(6, '0');
    const expiresAt = formatDateForDB2(new Date(Date.now() + RESET_OTP_TTL_MINUTES * 60_000));
    await authorizationRepository.createResetOtp(conn, user.userId, createOtpHash(user.userId, otp), expiresAt);
    await sendPasswordResetOtpEmail(user.email, otp, RESET_OTP_TTL_MINUTES);
    const maskedEmail = maskEmail(user.email);
    return {
        message: `A password reset code has been sent to ${maskedEmail}.`,
        maskedEmail,
    };
}

export async function validateResetOtp(conn: Connection, loginUserName: string, otp: string): Promise<{ valid: true; resetToken: string }> {
    if (!/^\d{6}$/.test(otp)) throw new Error('Invalid or expired reset code');
    const user = await authorizationRepository.getUserByLoginName(conn, loginUserName.trim());
    if (!user || user.activeStatus !== 'Y') throw new Error('Invalid or expired reset code');
    const challenge = await authorizationRepository.getPendingResetOtp(conn, user.userId);
    if (!challenge || Number(challenge.attemptCount ?? challenge.ATTEMPTCOUNT) >= RESET_OTP_MAX_ATTEMPTS) {
        throw new Error('Invalid or expired reset code');
    }
    const expected = String(challenge.otpHash ?? challenge.OTPHASH);
    const provided = createOtpHash(user.userId, otp);
    const matches = expected.length === provided.length && timingSafeEqual(Buffer.from(expected), Buffer.from(provided));
    if (!matches) {
        await authorizationRepository.incrementResetOtpAttempts(conn, Number(challenge.resetOtpId ?? challenge.RESETOTPID), RESET_OTP_MAX_ATTEMPTS);
        throw new Error('Invalid or expired reset code');
    }
    const resetOtpId = Number(challenge.resetOtpId ?? challenge.RESETOTPID);
    const resetToken = jwt.sign(
        { userId: user.userId, resetOtpId, type: 'password-reset' },
        RESET_OTP_SECRET,
        { expiresIn: RESET_PASSWORD_TOKEN_TTL },
    );
    return { valid: true, resetToken };
}

export async function resetPassword(
    conn: Connection,
    resetToken: string,
    newPassword: string,
    confirmPassword: string,
): Promise<void> {
    if (!newPassword || newPassword.length < 8) throw new Error('Password must be at least 8 characters long');
    if (newPassword !== confirmPassword) throw new Error('New password and confirmation do not match');

    let payload: { userId: number; resetOtpId?: number; type: string };
    try {
        payload = jwt.verify(resetToken, RESET_OTP_SECRET) as { userId: number; resetOtpId?: number; type: string };
    } catch {
        throw new Error('Invalid or expired password reset token');
    }

    const user = await authorizationRepository.getUserById(conn, payload.userId);
    if (!Number.isSafeInteger(payload.userId) || !user || user.activeStatus !== 'Y') {
        throw new Error('Invalid or expired password reset token');
    }

    await conn.beginTransaction();
    try {
        if (payload.type === 'first-login-password-reset') {
            if (user.firstLogin !== 'Y') throw new Error('First login password reset is no longer required');
        } else if (payload.type === 'password-reset' && Number.isSafeInteger(payload.resetOtpId)) {
            const challenge = await authorizationRepository.getPendingResetOtpById(conn, user.userId, payload.resetOtpId as number);
            if (!challenge || Number(challenge.attemptCount ?? challenge.ATTEMPTCOUNT) >= RESET_OTP_MAX_ATTEMPTS) {
                throw new Error('Invalid or expired password reset token');
            }
            const consumed = await authorizationRepository.consumeResetOtp(conn, payload.resetOtpId as number);
            if (!consumed) throw new Error('Password reset token has already been used');
        } else {
            throw new Error('Invalid or expired password reset token');
        }

        await authorizationRepository.updatePassword(conn, user.userId, createPasswordHash(newPassword));
        await conn.commit();
    } catch (error) {
        await conn.rollback();
        throw error;
    }
}

