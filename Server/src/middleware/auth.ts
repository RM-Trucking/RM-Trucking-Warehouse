import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { ACCESS_TOKEN_COOKIE } from '../utils/authCookies';
import { db } from '../config/db2';
import * as authorizationRepository from '../database/authorization/authorizationRepository';

const JWT_SECRET = process.env.JWT_SECRET || 'authorization-secret';

export type PermissionLogic = 'AND' | 'OR';

export function authenticateJWT(req: Request, res: Response, next: NextFunction) {
    const authHeader = req.headers.authorization;
    const bearerToken = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : null;
    const token = req.cookies?.[ACCESS_TOKEN_COOKIE] || bearerToken;

    if (!token) {
        return res.status(401).json({ error: 'Authorization cookie or Bearer token missing' });
    }

    try {
        (req as any).user = jwt.verify(token, JWT_SECRET);
        next();
    } catch {
        return res.status(401).json({ error: 'Invalid or expired token' });
    }
}

export function checkPermissions(
    requiredPermissions: string | string[],
    permissionLogic: PermissionLogic = 'OR',
) {
    return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
        const conn = await db();
        try {
            const userId = Number((req as any).user?.userId);
            if (!Number.isSafeInteger(userId) || userId <= 0) {
                res.status(401).json({ success: false, message: 'Unauthorized' });
                return;
            }

            const user = await authorizationRepository.getUserById(conn, userId);
            if (!user || user.activeStatus !== 'Y') {
                res.status(401).json({ success: false, message: 'Unauthorized' });
                return;
            }

            const permissions = await authorizationRepository.getUserPermissions(conn, userId);
            const required = (Array.isArray(requiredPermissions)
                ? requiredPermissions
                : [requiredPermissions]).map((value) => value.trim().toUpperCase());

            const matches = (requiredKey: string) => permissions.some((permission) => {
                const permissionKey = String(permission.permissionKey ?? permission.PERMISSIONKEY ?? '').trim().toUpperCase();
                const permissionCode = String(permission.permissionCode ?? permission.PERMISSIONCODE ?? '').trim().toUpperCase();
                return permissionKey === requiredKey || permissionCode === requiredKey;
            });

            const allowed = permissionLogic === 'AND'
                ? required.every(matches)
                : required.some(matches);

            if (!allowed) {
                res.status(403).json({ success: false, message: 'Access Denied: Insufficient permissions.' });
                return;
            }

            next();
        } catch (error: any) {
            res.status(500).json({ success: false, message: error?.message || 'Internal Server Error' });
        } finally {
            await conn.close();
        }
    };
}
