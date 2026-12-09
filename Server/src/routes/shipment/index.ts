import { Router, Request, Response } from "express";
import { authenticateJWT, checkPermissions } from "../../middleware/auth";
import { applyDataScope } from "../../middleware/dataScope";
import { db } from "../../config/db2";
import * as shipmentController from "../../controllers/shipment";
import { uploaders } from "../../config/multer";

const router = Router();

router.get("/",
    authenticateJWT,
    // checkPermissions(['warehouse_shipment.air.view', 'warehouse_shipment.ocean_lcl.view', 'warehouse_shipment.ocean_fcl.view'], 'OR'),
    applyDataScope(),
    async (req: Request, res: Response) => {
        const conn = await db();
        try {
            await shipmentController.listShipments(req, res, conn);
        } finally {
            if (conn) conn.close();
        }
    });

router.get("/scan-freight",
    authenticateJWT,
    // checkPermissions(['warehouse_shipment.air.scan', 'warehouse_shipment.ocean_lcl.scan', 'warehouse_shipment.ocean_fcl.scan'], 'OR'),
    applyDataScope(),
    async (req: Request, res: Response) => {
        const conn = await db();
        try {
            await shipmentController.scanFreight(req, res, conn);
        } finally {
            if (conn) conn.close();
        }
    });

router.get("/unscan-freight",
    authenticateJWT,
    // checkPermissions(['warehouse_shipment.air.un_scan', 'warehouse_shipment.ocean_lcl.un_scan', 'warehouse_shipment.ocean_fcl.un_scan'], 'OR'),
    applyDataScope(),
    async (req: Request, res: Response) => {
        const conn = await db();
        try {
            await shipmentController.unscanFreight(req, res, conn);
        } finally {
            if (conn) conn.close();
        }
    });

router.get("/export-spreadsheet",
    authenticateJWT,
    // checkPermissions(['warehouse_shipment.air.export_spreadsheet', 'warehouse_shipment.ocean_lcl.export_spreadsheet', 'warehouse_shipment.ocean_fcl.export_spreadsheet'], 'OR'),
    applyDataScope(),
    async (req: Request, res: Response) => {
        const conn = await db();
        try {
            await shipmentController.exportShipmentsToSpreadsheet(req, res, conn);
        } finally {
            if (conn) conn.close();
        }
    });

router.get("/:id",
    authenticateJWT,
    // checkPermissions(['warehouse_shipment.air.view', 'warehouse_shipment.ocean_lcl.view', 'warehouse_shipment.ocean_fcl.view'], 'OR'),
    applyDataScope(),
    async (req: Request, res: Response) => {
        const conn = await db();
        try {
            await shipmentController.getShipment(req, res, conn);
        } finally {
            if (conn) conn.close();
        }
    });

router.get("/:id/for-pickup",
    authenticateJWT,
    // checkPermissions(['warehouse_shipment.air.send_pickup', 'warehouse_shipment.ocean_lcl.view', 'warehouse_shipment.ocean_fcl.view'], 'OR'),
    applyDataScope(),
    async (req: Request, res: Response) => {
        const conn = await db();
        try {
            await shipmentController.getShipmentForPickup(req, res, conn);
        } finally {
            if (conn) conn.close();
        }
    });

router.post("/pickup-entry",
    authenticateJWT,
    // checkPermissions(['warehouse_shipment.air.send_pickup', 'warehouse_shipment.ocean_lcl.edit_pickup_number', 'warehouse_shipment.ocean_fcl.edit_pickup_number'], 'OR'),
    applyDataScope(),
    async (req: Request, res: Response) => {
        const conn = await db();
        try {
            await shipmentController.createShipmentPickupEntry(req, res, conn);
        } finally {
            if (conn) conn.close();
        }
    });

router.post("/image-upload",
    authenticateJWT,
    // checkPermissions(['warehouse_shipment.air.upload_image', 'warehouse_shipment.ocean_lcl.upload_image', 'warehouse_shipment.ocean_fcl.upload_image'], 'OR'),
    applyDataScope(),
    uploaders.shipment.images.any(),
    async (req: Request, res: Response) => {
        const conn = await db();
        try {
            await shipmentController.uploadShipmentImages(req, res, conn);
        } finally {
            if (conn) conn.close();
        }
    });

router.delete("/:shipmentId/images/:imageId",
    authenticateJWT,
    // checkPermissions(['warehouse_shipment.air.upload_image', 'warehouse_shipment.ocean_lcl.upload_image', 'warehouse_shipment.ocean_fcl.upload_image'], 'OR'),
    applyDataScope(),
    async (req: Request, res: Response) => {
        const conn = await db();
        try {
            await shipmentController.deleteShipmentImage(req, res, conn);
        } finally {
            if (conn) conn.close();
        }
    });

router.post("/",
    authenticateJWT,
    // checkPermissions(['warehouse_shipment.air.create', 'warehouse_shipment.ocean_lcl.create', 'warehouse_shipment.ocean_fcl.create'], 'OR'),
    applyDataScope(),
    async (req: Request, res: Response) => {
        const conn = await db();
        try {
            await shipmentController.createShipment(req, res, conn);
        } finally {
            if (conn) conn.close();
        }
    });

router.post("/sign-off",
    authenticateJWT,
    // checkPermissions(['warehouse_shipment.air.sign_off', 'warehouse_shipment.ocean_lcl.sign_off', 'warehouse_shipment.ocean_fcl.sign_off'], 'OR'),
    applyDataScope(),
    async (req: Request, res: Response) => {
        const conn = await db();
        try {
            await shipmentController.signOffShipment(req, res, conn);
        } finally {
            if (conn) conn.close();
        }
    });

router.put("/pickup-entry-number",
    authenticateJWT,
    // checkPermissions(['warehouse_shipment.air.edit_pickup_number', 'warehouse_shipment.ocean_lcl.edit_pickup_number', 'warehouse_shipment.ocean_fcl.edit_pickup_number'], 'OR'),
    applyDataScope(),
    async (req: Request, res: Response) => {
        const conn = await db();
        try {
            await shipmentController.updateShipmentPickupEntryNumber(req, res, conn);
        } finally {
            if (conn) conn.close();
        }
    });

router.put("/:id",
    authenticateJWT,
    // checkPermissions(['warehouse_shipment.air.edit', 'warehouse_shipment.ocean_lcl.edit', 'warehouse_shipment.ocean_fcl.edit'], 'OR'),
    applyDataScope(),
    async (req: Request, res: Response) => {
        const conn = await db();
        try {
            await shipmentController.updateShipment(req, res, conn);
        } finally {
            if (conn) conn.close();
        }
    });

router.put("/:shipmentId/receipts/:receiptId",
    authenticateJWT,
    // checkPermissions(['warehouse_shipment.air.edit', 'warehouse_shipment.ocean_lcl.edit', 'warehouse_shipment.ocean_fcl.edit'], 'OR'),
    applyDataScope(),
    async (req: Request, res: Response) => {
        const conn = await db();
        try {
            await shipmentController.addReceiptToShipment(req, res, conn);
        } finally {
            if (conn) conn.close();
        }
    });

router.delete("/:shipmentId/receipts/:receiptId",
    authenticateJWT,
    // checkPermissions(['warehouse_shipment.air.edit', 'warehouse_shipment.ocean_lcl.edit', 'warehouse_shipment.ocean_fcl.edit'], 'OR'),
    applyDataScope(),
    async (req: Request, res: Response) => {
        const conn = await db();
        try {
            await shipmentController.removeReceiptFromShipment(req, res, conn);
        } finally {
            if (conn) conn.close();
        }
    });

router.post("/split-approval",
    authenticateJWT,
    // checkPermissions(['warehouse_shipment.air.approve_split', 'warehouse_shipment.ocean_lcl.approve_split', 'warehouse_shipment.ocean_fcl.approve_split'], 'OR'),
    applyDataScope(),
    async (req: Request, res: Response) => {
        const conn = await db();
        try {
            await shipmentController.shipmentSplitApproval(req, res, conn);
        }
        finally {
            if (conn) conn.close();
        }
    });

router.post("/complete",
    authenticateJWT,
    // checkPermissions(['warehouse_shipment.air.edit', 'warehouse_shipment.ocean_lcl.edit', 'warehouse_shipment.ocean_fcl.edit'], 'OR'),
    applyDataScope(),
    async (req: Request, res: Response) => {
        const conn = await db();
        try {
            await shipmentController.completeShipment(req, res, conn);
        }
        finally {
            if (conn) conn.close();
        }
    });

router.post("/revoke-completion",
    authenticateJWT,
    // checkPermissions(['warehouse_shipment.air.edit', 'warehouse_shipment.ocean_lcl.edit', 'warehouse_shipment.ocean_fcl.edit'], 'OR'),
    applyDataScope(),
    async (req: Request, res: Response) => {
        const conn = await db();
        try {
            await shipmentController.revokeShipmentCompletion(req, res, conn);
        }
        finally {
            if (conn) conn.close();
        }
    });

router.post("/cancel",
    authenticateJWT,
    // checkPermissions(['warehouse_shipment.air.cancel', 'warehouse_shipment.ocean_lcl.cancel', 'warehouse_shipment.ocean_fcl.cancel'], 'OR'),
    applyDataScope(),
    async (req: Request, res: Response) => {
        const conn = await db();
        try {
            await shipmentController.cancelShipment(req, res, conn);
        } finally {
            if (conn) conn.close();
        }
    });


export default router;
