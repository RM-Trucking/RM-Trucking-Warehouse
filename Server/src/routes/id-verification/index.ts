import { Router, Request, Response } from "express";
import { authenticateJWT, checkPermissions } from "../../middleware/auth";
import { applyDataScope } from "../../middleware/dataScope";
import * as idVerificationController from "../../controllers/id-verification";
import { db } from "../../config/db2";

const router = Router();

/**
 * DRIVER ENDPOINTS
 */

// Create driver check-in
router.post("/drivers",
    authenticateJWT,
    // checkPermissions('id_verification.form.create', 'OR'),
    async (req: Request, res: Response) => {
        const conn = await db();
        await idVerificationController.createDriver(req, res, conn);
        if (conn) conn.close();

    });

// Get driver details
router.get("/drivers/:driverId",
    authenticateJWT,
    // checkPermissions('id_verification.form.view', 'OR'),
    async (req: Request, res: Response) => {
        const conn = await db();
        await idVerificationController.getDriver(req, res, conn);
        if (conn) conn.close();

    });

/**
 * ID VERIFICATION ENDPOINTS
 */

// Create verification (stepper form)
router.post("/",
    authenticateJWT,
    // checkPermissions('id_verification.form.create', 'OR'),
    applyDataScope(),
    async (req: Request, res: Response) => {
        const conn = await db();
        await idVerificationController.createVerification(req, res, conn);
        if (conn) conn.close();
    });

// List verifications with pagination and advanced search/filters by names
// Query params: page, pageSize, driverId, carrierName, customerName, stationName, driverName, startDate, endDate, filterLogic
// filterLogic: "AND" (all filters must match) or "OR" (any filter matches). Default: "AND"
router.get("/",
    authenticateJWT,
    // checkPermissions('id_verification.form.view', 'OR'),
    applyDataScope(),
    async (req: Request, res: Response) => {
        const conn = await db();
        await idVerificationController.listVerifications(req, res, conn);
        if (conn) conn.close();
    });

// Get verification details with all related data
router.get("/:verificationId",
    authenticateJWT,
    // checkPermissions('id_verification.form.view', 'OR'),
    applyDataScope(),
    async (req: Request, res: Response) => {
        const conn = await db();
        await idVerificationController.getVerification(req, res, conn);
        if (conn) conn.close();
    });

export default router;
