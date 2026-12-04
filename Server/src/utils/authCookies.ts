import { CookieOptions, Response } from 'express';

export const ACCESS_TOKEN_COOKIE = 'accessToken';
export const REFRESH_TOKEN_COOKIE = 'refreshToken';

const sameSiteSetting = process.env.AUTH_COOKIE_SAME_SITE?.toLowerCase();
const sameSite: CookieOptions['sameSite'] = sameSiteSetting === 'none'
    ? 'none'
    : sameSiteSetting === 'strict'
        ? 'strict'
        : 'lax';
const environment = (process.env.ENVIRONMENT || 'local').toLowerCase();
const secure = sameSite === 'none'
    || environment === 'prod'
    || environment === 'uat'
    || process.env.AUTH_COOKIE_SECURE?.toLowerCase() === 'true'
    || (environment !== 'qa' && process.env.NODE_ENV === 'production');

const sharedOptions: CookieOptions = {
    httpOnly: true,
    secure,
    sameSite,
};

export const accessTokenCookieOptions: CookieOptions = {
    ...sharedOptions,
    path: '/api',
    maxAge: 24 * 60 * 60 * 1000,
};

export const refreshTokenCookieOptions: CookieOptions = {
    ...sharedOptions,
    path: '/api/authorization/refresh',
    maxAge: 30 * 24 * 60 * 60 * 1000,
};

export function clearAuthCookies(res: Response): void {
    res.clearCookie(ACCESS_TOKEN_COOKIE, { ...sharedOptions, path: '/api' });
    res.clearCookie(REFRESH_TOKEN_COOKIE, { ...sharedOptions, path: '/api/authorization/refresh' });
}
