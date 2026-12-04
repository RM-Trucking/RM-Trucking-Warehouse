import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { ACCESS_TOKEN_COOKIE } from '../utils/authCookies';

const JWT_SECRET = process.env.JWT_SECRET || 'authorization-secret';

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
