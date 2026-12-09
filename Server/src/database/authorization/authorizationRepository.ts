import { Connection } from 'odbc';
import { SCHEMA } from '../../config/db2';

const users = `${SCHEMA}."User"`;
const roles = `${SCHEMA}."Role"`;
const userRoles = `${SCHEMA}."UserRoleAssignment"`;
const userStations = `${SCHEMA}."UserStationAssignment"`;
const rolePermissions = `${SCHEMA}."RolePermission"`;
const permissions = `${SCHEMA}."Permission"`;
const resetOtps = `${SCHEMA}."PasswordResetOtp"`;

function mapUserRecord(row: any): UserRecord {
    return {
        userId: Number(row.userId ?? row.USERID),
        userName: String(row.userName ?? row.USERNAME ?? ''),
        loginUserName: String(row.loginUserName ?? row.LOGINUSERNAME ?? ''),
        email: String(row.email ?? row.EMAIL ?? ''),
        passwordHash: String(row.passwordHash ?? row.PASSWORDHASH ?? ''),
        createdAt: row.createdAt ?? row.CREATEDAT,
        createdBy: row.createdBy ?? row.CREATEDBY ?? null,
        activeStatus: String(row.activeStatus ?? row.ACTIVESTATUS ?? '') as UserRecord['activeStatus'],
        userType: String(row.userType ?? row.USERTYPE ?? '') as UserRecord['userType'],
        firstLogin: String(row.firstLogin ?? row.FIRSTLOGIN ?? 'N').toUpperCase() === 'Y' ? 'Y' : 'N',
        customerId: row.customerId ?? row.CUSTOMERID ?? null,
        companyName: row.companyName ?? row.COMPANYNAME ?? null,
        updatedAt: row.updatedAt ?? row.UPDATEDAT,
        updatedBy: row.updatedBy ?? row.UPDATEDBY ?? null,
    };
}

export interface UserRecord {
    userId: number;
    userName: string;
    loginUserName: string;
    email: string;
    passwordHash: string;
    createdAt: Date;
    createdBy: number | null;
    activeStatus: 'Y' | 'N';
    userType: 'EMPLOYEE' | 'CUSTOMER';
    firstLogin?: 'Y' | 'N';
    customerId: number | null;
    companyName: string | null;
    customerName?: string | null;
    createdByName?: string | null;
    updatedByName?: string | null;
    updatedAt: Date;
    updatedBy: number | null;
}

export async function getUserById(conn: Connection, userId: number): Promise<UserRecord | null> {
    const rows = (await conn.query(`SELECT * FROM ${users} WHERE "userId" = ?`, [userId])) as any[];
    return rows[0] ? mapUserRecord(rows[0]) : null;
}

export async function getUserName(conn: Connection, userId: number): Promise<string> {
    const rows = await conn.query(`SELECT "userName" FROM ${users} WHERE "userId" = ?`, [userId]) as any[];
    return rows.length ? String(rows[0].userName ?? rows[0].USERNAME ?? `User-${userId}`) : `User-${userId}`;
}

export async function getUserByLoginName(conn: Connection, loginUserName: string): Promise<UserRecord | null> {
    const rows = (await conn.query(`SELECT * FROM ${users} WHERE UPPER("loginUserName") = UPPER(?)`, [loginUserName])) as any[];
    return rows[0] ? mapUserRecord(rows[0]) : null;
}

export async function getUsersByEmail(conn: Connection, email: string): Promise<UserRecord[]> {
    const rows = (await conn.query(
        `SELECT * FROM ${users} WHERE UPPER("email") = UPPER(?) ORDER BY "userId"`,
        [email],
    )) as any[];
    return rows.map(mapUserRecord);
}

const userSessionSelect = `SELECT u."userId", u."userName", u."loginUserName", u."email", u."createdAt", u."createdBy", u."activeStatus", u."userType", u."customerId", u."companyName", u."updatedAt", u."updatedBy", c."customerName", creator."userName" AS "createdByName", updater."userName" AS "updatedByName" FROM ${users} u LEFT JOIN ${SCHEMA}."Customer" c ON c."customerId" = u."customerId" LEFT JOIN ${users} creator ON creator."userId" = u."createdBy" LEFT JOIN ${users} updater ON updater."userId" = u."updatedBy"`;

export async function getUserSessionDataById(conn: Connection, userId: number): Promise<UserRecord | null> {
    const rows = (await conn.query(
        `${userSessionSelect} WHERE u."userId" = ?`,
        [userId],
    )) as UserRecord[];
    return rows[0] ?? null;
}

export async function getUserRoleDetailsForUsers(conn: Connection, userIds: number[]): Promise<Array<{ userId: number; roleId: number; roleName: string }>> {
    if (userIds.length === 0) return [];
    const placeholders = userIds.map(() => '?').join(', ');
    const rows = (await conn.query(
        `SELECT ur."userId", ur."roleId", r."name" AS "roleName" FROM ${userRoles} ur INNER JOIN ${roles} r ON r."roleId" = ur."roleId" WHERE r."status" = 'ACTIVE' AND ur."userId" IN (${placeholders}) ORDER BY ur."userId", ur."roleId"`,
        userIds,
    )) as Array<{ userId?: number; USERID?: number; roleId?: number; ROLEID?: number; roleName?: string; ROLENAME?: string }>;
    return rows.map((row) => ({
        userId: Number(row.userId ?? row.USERID),
        roleId: Number(row.roleId ?? row.ROLEID),
        roleName: String(row.roleName ?? row.ROLENAME ?? ''),
    }));
}

export async function getUserStationDetailsForUsers(conn: Connection, userIds: number[]): Promise<Array<{ userId: number; stationId: number; stationName: string }>> {
    if (userIds.length === 0) return [];
    const placeholders = userIds.map(() => '?').join(', ');
    const rows = (await conn.query(
        `SELECT us."userId", us."stationId", s."stationName" FROM ${userStations} us INNER JOIN ${SCHEMA}."Station" s ON s."stationId" = us."stationId" WHERE us."userId" IN (${placeholders}) ORDER BY us."userId", s."stationName"`,
        userIds,
    )) as Array<{ userId?: number; USERID?: number; stationId?: number; STATIONID?: number; stationName?: string; STATIONNAME?: string }>;
    return rows.map((row) => ({
        userId: Number(row.userId ?? row.USERID),
        stationId: Number(row.stationId ?? row.STATIONID),
        stationName: String(row.stationName ?? row.STATIONNAME ?? ''),
    }));
}

export async function getCustomerAssignedStationIds(conn: Connection, userId: number, customerId: number): Promise<number[]> {
    const rows = (await conn.query(
        `SELECT us."stationId" FROM ${userStations} us INNER JOIN ${SCHEMA}."Station" s ON s."stationId" = us."stationId" INNER JOIN ${users} u ON u."userId" = us."userId" WHERE us."userId" = ? AND u."customerId" = ? AND s."customerId" = u."customerId"`,
        [userId, customerId],
    )) as Array<{ stationId?: number; STATIONID?: number }>;

    return [...new Set(rows.map((row) => Number(row.stationId ?? row.STATIONID))
        .filter((stationId) => Number.isSafeInteger(stationId) && stationId > 0))];
}

export async function getUserPermissions(conn: Connection, userId: number): Promise<any[]> {
    return (await conn.query(
        `SELECT DISTINCT p.* FROM ${permissions} p INNER JOIN ${rolePermissions} rp ON rp."permissionCode" = p."permissionCode" INNER JOIN ${userRoles} ur ON ur."roleId" = rp."roleId" INNER JOIN ${roles} r ON r."roleId" = ur."roleId" WHERE ur."userId" = ? AND r."status" = 'ACTIVE'`,
        [userId],
    )) as any[];
}

export async function createResetOtp(conn: Connection, userId: number, otpHash: string, expiresAtIso: string): Promise<void> {
    await conn.query(`UPDATE ${resetOtps} SET "status" = 'INVALIDATED' WHERE "userId" = ? AND "status" = 'PENDING'`, [userId]);
    await conn.query(
        `INSERT INTO ${resetOtps} ("userId", "otpHash", "createdAt", "expiresAt", "attemptCount", "status") VALUES (?, ?, (CURRENT_TIMESTAMP - CURRENT_TIMEZONE), ?, 0, 'PENDING')`,
        [userId, otpHash, expiresAtIso] as any[],
    );
}

export async function getPendingResetOtp(conn: Connection, userId: number): Promise<any | null> {
    const rows = (await conn.query(
        `SELECT * FROM ${resetOtps} WHERE "userId" = ? AND "status" = 'PENDING' AND "expiresAt" > (CURRENT_TIMESTAMP - CURRENT_TIMEZONE) ORDER BY "createdAt" DESC FETCH FIRST 1 ROW ONLY`,
        [userId],
    )) as any[];
    return rows[0] ?? null;
}

export async function getPendingResetOtpById(conn: Connection, userId: number, resetOtpId: number): Promise<any | null> {
    const rows = (await conn.query(
        `SELECT * FROM ${resetOtps} WHERE "userId" = ? AND "resetOtpId" = ? AND "status" = 'PENDING' FETCH FIRST 1 ROW ONLY`,
        [userId, resetOtpId],
    )) as any[];
    return rows[0] ?? null;
}

export async function incrementResetOtpAttempts(conn: Connection, resetOtpId: number, maxAttempts: number): Promise<void> {
    await conn.query(
        `UPDATE ${resetOtps} SET "attemptCount" = "attemptCount" + 1, "status" = CASE WHEN "attemptCount" + 1 >= ? THEN 'LOCKED' ELSE "status" END WHERE "resetOtpId" = ?`,
        [maxAttempts, resetOtpId],
    );
}

export async function consumeResetOtp(conn: Connection, resetOtpId: number): Promise<boolean> {
    const result = await conn.query(
        `UPDATE ${resetOtps} SET "status" = 'CONSUMED', "consumedAt" = (CURRENT_TIMESTAMP - CURRENT_TIMEZONE) WHERE "resetOtpId" = ? AND "status" = 'PENDING'`,
        [resetOtpId],
    );
    return Number((result as any).count ?? 0) === 1;
}

export async function updatePassword(conn: Connection, userId: number, passwordHash: string): Promise<void> {
    await conn.query(
        `UPDATE ${users} SET "passwordHash" = ?, "firstLogin" = 'N' WHERE "userId" = ?`,
        [passwordHash, userId],
    );
}
