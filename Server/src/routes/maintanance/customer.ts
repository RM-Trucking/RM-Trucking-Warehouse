import { Router, Request, Response } from 'express';
import { db } from '../../config/db2';
import { authenticateJWT } from '../../middleware/auth';
import * as customerController from '../../controllers/maintanance/customer';
import { applyDataScope } from '../../middleware/dataScope';
import { checkPermissions } from '../../middleware/auth';

const router = Router();

router.get('/dropdown',
    authenticateJWT,
    // checkPermissions(['customer.customer.view_dropdown', 'customer.customer.view'], 'OR'),
    applyDataScope(), async (req: Request, res: Response) => {
        const conn = await db();
        await customerController.getCustomerWithStationDropdown(req, res, conn);
        if (conn) conn.close();
    });

router.get('/customer-dropdown',
    authenticateJWT,
    // checkPermissions(['customer.customer.view_dropdown', 'customer.customer.view'], 'OR'),
    applyDataScope(), async (req: Request, res: Response) => {
        const conn = await db();
        await customerController.getCustomerDropdown(req, res, conn);
        if (conn) conn.close();
    });

router.get('/station-dropdown',
    authenticateJWT,
    // checkPermissions(['customer.station.view_dropdown', 'customer.station.view'], 'OR'),
    applyDataScope(), async (req: Request, res: Response) => {
        const conn = await db();
        await customerController.getStationDropdown(req, res, conn);
        if (conn) conn.close();
    });

export default router;