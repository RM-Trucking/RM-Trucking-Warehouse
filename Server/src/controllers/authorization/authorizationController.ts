import { Request, Response } from 'express';
import { Connection } from 'odbc';
import * as authorizationService from '../../services/authorization/authorizationService';
import {
    ACCESS_TOKEN_COOKIE,
    REFRESH_TOKEN_COOKIE,
    accessTokenCookieOptions,
    clearAuthCookies,
    refreshTokenCookieOptions,
} from '../../utils/authCookies';

export async function login(req: Request, res: Response, conn: Connection): Promise<void> {
    try {
        const tokenPair = await authorizationService.login(conn, req.body);
        res.cookie(ACCESS_TOKEN_COOKIE, tokenPair.accessToken, accessTokenCookieOptions);
        res.cookie(REFRESH_TOKEN_COOKIE, tokenPair.refreshToken, refreshTokenCookieOptions);
        res.status(200).json({
            success: true,
            data: {
                authenticated: true,
                firstLogin: tokenPair.firstLogin,
                ...(tokenPair.resetToken ? { resetToken: tokenPair.resetToken } : {}),
            },
        });
    } catch (error) {
        console.error('Login error:', error);
        const status = error instanceof authorizationService.AmbiguousEmailLoginError ? 409 : 401;
        res.status(status).json({ success: false, message: (error as Error).message });
    }
}

export async function refreshToken(req: Request, res: Response, conn: Connection): Promise<void> {
    try {
        const refreshToken = req.cookies?.[REFRESH_TOKEN_COOKIE];
        const { accessToken } = await authorizationService.refreshToken(conn, refreshToken);
        res.cookie(ACCESS_TOKEN_COOKIE, accessToken, accessTokenCookieOptions);
        res.status(200).json({ success: true, data: { authenticated: true } });
    } catch (error) {
        res.status(401).json({ success: false, message: (error as Error).message });
    }
}

export async function getSession(req: Request, res: Response, conn: Connection): Promise<void> {
    const userId = Number((req as any).user?.userId);
    if (!Number.isSafeInteger(userId) || userId <= 0) {
        res.status(401).json({ success: false, message: 'Unauthorized' });
        return;
    }
    try {
        const user = await authorizationService.getUserSession(conn, userId);
        if (!user) {
            res.status(401).json({ success: false, message: 'Unauthorized' });
            return;
        }
        res.status(200).json({ success: true, data: { user } });
    } catch (error) {
        res.status(500).json({ success: false, message: (error as Error).message });
    }
}

export function logout(_req: Request, res: Response): void {
    clearAuthCookies(res);
    res.status(200).json({ success: true, data: { loggedOut: true } });
}

export async function forgotPassword(req: Request, res: Response, conn: Connection): Promise<void> {
    try {
        const result = await authorizationService.sendResetLink(conn, req.body.loginUserName);
        res.status(200).json({ success: true, data: result });
    } catch (error) {
        console.error('Error sending password reset link:', error);
        res.status(400).json({ success: false, message: (error as Error).message });
    }
}

export async function validateResetToken(req: Request, res: Response, conn: Connection): Promise<void> {
    try {
        const result = await authorizationService.validateResetOtp(conn, req.body.loginUserName, req.body.otp);
        res.status(200).json({ success: true, data: result });
    } catch (error) {
        res.status(400).json({ success: false, message: (error as Error).message });
    }
}

export async function resetPassword(req: Request, res: Response, conn: Connection): Promise<void> {
    try {
        await authorizationService.resetPassword(conn, req.body.resetToken, req.body.newPassword, req.body.confirmPassword);
        res.status(200).json({ success: true, data: { message: 'Password reset successful' } });
    } catch (error) {
        res.status(400).json({ success: false, message: (error as Error).message });
    }
}
