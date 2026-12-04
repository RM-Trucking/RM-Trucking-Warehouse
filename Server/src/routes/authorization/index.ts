import { Router } from 'express';
import { authenticateJWT } from '../../middleware/auth';
import * as authorizationController from '../../controllers/authorization/authorizationController';
import { db } from '../../config/db2';

const router = Router();

// LOGIN
router.post('/login', async (req, res) => {
    const conn = await db();
    await authorizationController.login(req, res, conn);
    conn.close();
});

// REFRESH TOKEN
router.post('/refresh', async (req, res) => {
    const conn = await db();
    await authorizationController.refreshToken(req, res, conn);
    conn.close();
});

// CURRENT AUTHENTICATED SESSION
router.get('/session', authenticateJWT, async (req, res) => {
    const conn = await db();
    try {
        await authorizationController.getSession(req, res, conn);
    } finally {
        await conn.close();
    }
});

// LOGOUT
router.post('/logout', authorizationController.logout);

// FORGOT PASSWORD
router.post('/forgot-password', async (req, res) => {
    const conn = await db();
    await authorizationController.forgotPassword(req, res, conn);
    conn.close();
});

// VALIDATE RESET TOKEN
router.post('/validate-reset-token', async (req, res) => {
    const conn = await db();
    await authorizationController.validateResetToken(req, res, conn);
    conn.close();
});

// RESET PASSWORD
router.post('/reset-password', async (req, res) => {
    const conn = await db();
    await authorizationController.resetPassword(req, res, conn);
    conn.close();
});

export default router;
