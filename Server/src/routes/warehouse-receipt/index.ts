import { Router, Request, Response } from "express";
import { authenticateJWT, checkPermissions } from "../../middleware/auth";
import { applyDataScope } from "../../middleware/dataScope";
import * as warehouseReceiptController from "../../controllers/warehouse-receipt";
import { uploaders } from "../../config/multer";
import { db } from "../../config/db2";

const router = Router();

/**
 * WAREHOUSE RECEIPT ENDPOINTS
 */

// ===== SPECIFIC POST ENDPOINTS (ACTION ROUTES) =====

// Create temporary warehouse receipt
router.post("/temp",
    authenticateJWT,
    // checkPermissions([
    //     'warehouse_receipt.receipt_regular.create_by_pro_and_receipt_number',
    //     'warehouse_receipt.receipt_regular.create_by_rmpro',
    //     'warehouse_receipt.receipt_regular.create_by_parcel_carrier'
    // ], 'OR'),
    applyDataScope(),
    async (req: Request, res: Response) => {
        const conn = await db();
        await warehouseReceiptController.createTemporaryWarehouseReceipt(req, res, conn);
        if (conn) conn.close();
    });

// Fetch a receipt for shipment creation using optional filters
router.post("/for-shipment",
    authenticateJWT,
    // checkPermissions('warehouse_receipt.receipt.view', 'OR'),
    applyDataScope(),
    async (req: Request, res: Response) => {
        const conn = await db();
        try {
            await warehouseReceiptController.getReceiptForShipment(req, res, conn);
        } finally {
            if (conn) conn.close();
        }
    });

// Batch process V2 (Hybrid Image Uploads): Update reference receipt and create multiple new receipts
// Supports standard JSON, multipart/form-data with actual file images, and Base64 strings sent as text fields
// Accepts both freight and bad freight images in same request using different field names
router.post("/batch",
    authenticateJWT,
    // checkPermissions([
    //     'warehouse_receipt.receipt_regular.create_by_pro_and_receipt_number',
    //     'warehouse_receipt.receipt_regular.create_by_rmpro',
    //     'warehouse_receipt.receipt_regular.create_by_parcel_carrier'
    // ], 'OR'),
    applyDataScope(),
    uploaders.warehouse.combinedImages.any(),
    async (req: Request, res: Response) => {
        const conn = await db();
        try {
            await warehouseReceiptController.batchProcessWarehouseReceipts(req, res, conn);
        } finally {
            if (conn) conn.close();
        }
    });

router.post("/document-upload",
    authenticateJWT,
    // checkPermissions('warehouse_receipt.receipt.document_upload', 'OR'), 
    applyDataScope(),
    uploaders.warehouse.documents.any(),
    async (req: Request, res: Response) => {
        const conn = await db();
        try {
            await warehouseReceiptController.uploadWarehouseReceiptDocuments(req, res, conn);
        } finally {
            if (conn) conn.close();
        }
    });

router.delete("/document-remove",
    authenticateJWT,
    // checkPermissions('warehouse_receipt.receipt.document_upload', 'OR'), 
    applyDataScope(),
    async (req: Request, res: Response) => {
        const conn = await db();
        try {
            await warehouseReceiptController.removeWarehouseReceiptDocuments(req, res, conn);
        } finally {
            if (conn) conn.close();
        }

    });

// Print label via ZPL
router.post("/label-print",
    authenticateJWT,
    // checkPermissions('warehouse_receipt.receipt.print_label', 'OR'),
    applyDataScope(),
    async (req: Request, res: Response) => {
        const conn = await db();
        try {
            await warehouseReceiptController.printLabel(req, res, conn);
        } finally {
            if (conn) conn.close();
        }
    });

router.post("/rate-ready-for-approval",
    authenticateJWT,
    // checkPermissions('warehouse_receipt.receipt.accounting_request', 'OR'),
    applyDataScope(),
    async (req: Request, res: Response) => {
        const conn = await db();
        try {
            await warehouseReceiptController.warehouseReceiptRateReadyForApproval(req, res, conn);
        } finally {
            if (conn) conn.close();
        }
    });

// ===== SPECIFIC PUT ENDPOINTS (ACTION ROUTES) =====

router.put("/account-hold",
    authenticateJWT,
    // checkPermissions('warehouse_receipt.receipt.accounting_request', 'OR'),
    applyDataScope(),
    async (req: Request, res: Response) => {
        const conn = await db();
        try {
            await warehouseReceiptController.warehouseReceiptAccountHold(req, res, conn);
        } finally {
            if (conn) conn.close();
        }
    });

router.put("/account-hold-revert",
    authenticateJWT,
    // checkPermissions('warehouse_receipt.receipt.accounting_approve', 'OR'),
    applyDataScope(),
    async (req: Request, res: Response) => {
        const conn = await db();
        try {
            await warehouseReceiptController.warehouseReceiptAccountHoldRevert(req, res, conn);
        } finally {
            if (conn) conn.close();
        }
    });

router.put("/rate-approve",
    authenticateJWT,
    // checkPermissions('warehouse_receipt.receipt.rate_view', 'OR'),
    applyDataScope(),
    async (req: Request, res: Response) => {
        const conn = await db();
        try {
            await warehouseReceiptController.warehouseReceiptRateApprove(req, res, conn);
        } finally {
            if (conn) await conn.close();
        }
    });

router.put("/approve",
    authenticateJWT,
    // checkPermissions('warehouse_receipt.receipt.accounting_approve', 'OR'),
    applyDataScope(),
    async (req: Request, res: Response) => {
        const conn = await db();
        try {
            await warehouseReceiptController.approveWarehouseReceipt(req, res, conn);
        } finally {
            if (conn) await conn.close();
        }
    });

// ===== SPECIFIC GET ENDPOINTS (EXACT PATHS) =====

// Get freight info temp for a given barcode value
router.get("/freight-info-temp",
    authenticateJWT,
    async (req: Request, res: Response) => {
        const conn = await db();
        await warehouseReceiptController.createFreightInfoTemp(req, res, conn);
        if (conn) conn.close();
    });

// Get PRO header details for a given PRO number
router.get("/pro-detail/:pro",
    authenticateJWT,
    async (req: Request, res: Response) => {
        const conn = await db();
        await warehouseReceiptController.getProHeaderDetails(req, res, conn);
        if (conn) conn.close();
    });

router.post("/pro-detail/customer-match",
    authenticateJWT,
    async (req: Request, res: Response) => {
        const conn = await db();
        try {
            await warehouseReceiptController.resolveProHeaderCustomerMatch(req, res, conn);
        } finally {
            if (conn) await conn.close();
        }
    });

// Export receipts to spreadsheet
router.get("/export-spreadsheet",
    authenticateJWT,
    // checkPermissions('warehouse_receipt.receipt.export_spreadsheet', 'OR'),
    applyDataScope(),
    async (req: Request, res: Response) => {
        const conn = await db();
        await warehouseReceiptController.exportWarehouseReceiptsToSpreadsheet(req, res, conn);
        if (conn) conn.close();
    });

// Get receipts by verification ID
router.get("/verification/:verificationId",
    authenticateJWT,
    // checkPermissions('warehouse_receipt.receipt.view', 'OR'),
    applyDataScope(),
    async (req: Request, res: Response) => {
        const conn = await db();
        await warehouseReceiptController.getReceiptsByVerification(req, res, conn);
        if (conn) conn.close();
    });

// Get receipts by customer & station
router.get("/customer-station",
    authenticateJWT,
    // checkPermissions('warehouse_receipt.receipt.view', 'OR'),
    applyDataScope(),
    async (req: Request, res: Response) => {
        const conn = await db();
        await warehouseReceiptController.getReceiptsByCustomerStation(req, res, conn);
        if (conn) conn.close();
    });

// Get unique destinations for shipment creation
router.get("/destinations",
    authenticateJWT,
    // checkPermissions('warehouse_receipt.receipt.view', 'OR'),
    applyDataScope(),
    async (req: Request, res: Response) => {
        const conn = await db();
        try {
            await warehouseReceiptController.getWarehouseReceiptDestinations(req, res, conn);
        } finally {
            if (conn) conn.close();
        }
    });

// ===== SPECIFIC GET ENDPOINTS (WITH ID SUBPATHS) =====

// Get receipt summary (status, totals, counts)
router.get("/:receiptId/summary",
    authenticateJWT,
    // checkPermissions('warehouse_receipt.receipt.status_view', 'OR'),
    applyDataScope(),
    async (req: Request, res: Response) => {
        const conn = await db();
        await warehouseReceiptController.getReceiptSummary(req, res, conn);
        if (conn) conn.close();
    });

router.get("/:receiptId/audit-logs",
    authenticateJWT,
    // checkPermissions('warehouse_receipt.receipt.view', 'OR'),
    applyDataScope(),
    async (req: Request, res: Response) => {
        const conn = await db();
        await warehouseReceiptController.getAuditLogsForReceipt(req, res, conn);
        if (conn) conn.close();
    });


// ===== GENERIC GET ENDPOINTS (LIST & RETRIEVE) =====

// List receipts with pagination and filters
router.get("/",
    authenticateJWT,
    // checkPermissions('warehouse_receipt.receipt.view', 'OR'),
    applyDataScope(),
    async (req: Request, res: Response) => {
        const conn = await db();
        await warehouseReceiptController.listWarehouseReceipts(req, res, conn);
        if (conn) conn.close();
    });

// Get receipt with all details (freight, rate, audit logs)
// Supports search by receiptId (default) or proNumber via ?searchBy=proNumber query parameter
router.get("/:id",
    authenticateJWT,
    // checkPermissions('warehouse_receipt.receipt.view', 'OR'),
    applyDataScope(),
    async (req: Request, res: Response) => {
        const conn = await db();
        await warehouseReceiptController.getWarehouseReceipt(req, res, conn);
        if (conn) conn.close();
    });

router.get("/:id/with-freight",
    authenticateJWT,
    // checkPermissions('warehouse_receipt.receipt.view', 'OR'),
    applyDataScope(),
    async (req: Request, res: Response) => {
        const conn = await db();
        await warehouseReceiptController.getWarehouseReceiptWithFreight(req, res, conn);
        if (conn) conn.close();
    });

// ===== PUT/PATCH ENDPOINTS (UPDATE ROUTES) =====

// Create warehouse receipt with freight info
router.post("/",
    authenticateJWT,
    // checkPermissions([
    //     'warehouse_receipt.receipt_regular.create_by_pro_and_receipt_number',
    //     'warehouse_receipt.receipt_regular.create_by_rmpro',
    //     'warehouse_receipt.receipt_regular.create_by_parcel_carrier'
    // ], 'OR'),
    applyDataScope(),
    async (req: Request, res: Response) => {
        const conn = await db();
        await warehouseReceiptController.createWarehouseReceiptWithFreight(req, res, conn);
        if (conn) conn.close();
    });

// Update receipt with support for file and Base64 image uploads
router.put("/:id",
    authenticateJWT,
    // checkPermissions('warehouse_receipt.receipt.edit', 'OR'),
    applyDataScope(),
    uploaders.warehouse.combinedImages.any(),
    async (req: Request, res: Response) => {
        const conn = await db();
        await warehouseReceiptController.updateWarehouseReceipt(req, res, conn);
        if (conn) conn.close();
    });

router.patch("/:receiptId/location",
    authenticateJWT,
    // checkPermissions('warehouse_receipt.receipt.edit_location', 'OR'),
    applyDataScope(),
    uploaders.warehouse.badFreightImages.array("bad-freight-image"),
    async (req: Request, res: Response) => {
        const conn = await db();
        try {
            await warehouseReceiptController.updateWarehouseReceiptLocation(req, res, conn);
        } finally {
            if (conn) conn.close();
        }
    });

router.patch("/:receiptId/invoice-number",
    authenticateJWT,
    // checkPermissions('warehouse_receipt.receipt.edit_invoice_number', 'OR'),
    applyDataScope(),
    async (req: Request, res: Response) => {
        const conn = await db();
        try {
            await warehouseReceiptController.updateWarehouseReceiptInvoiceNumber(req, res, conn);
        } finally {
            if (conn) conn.close();
        }
    });

router.patch("/:receiptId/pro-number",
    authenticateJWT,
    // checkPermissions('warehouse_receipt.receipt.edit', 'OR'),
    applyDataScope(),
    async (req: Request, res: Response) => {
        const conn = await db();
        try {
            await warehouseReceiptController.updateWarehouseReceiptProNumber(req, res, conn);
        } finally {
            if (conn) conn.close();
        }
    });

router.put("/:receiptId/reject",
    authenticateJWT,
    // checkPermissions('warehouse_receipt.receipt.reject', 'OR'),
    applyDataScope(),
    async (req: Request, res: Response) => {
        const conn = await db();
        await warehouseReceiptController.rejectWarehouseReceipt(req, res, conn);
        if (conn) conn.close();
    });

router.post("/send-email",
    authenticateJWT,
    // checkPermissions('warehouse_receipt.receipt.email_send', 'OR'),
    applyDataScope(),
    async (req: Request, res: Response) => {
        const conn = await db();
        await warehouseReceiptController.sendWarehouseReceiptToCustomEmail(req, res, conn);
        if (conn) conn.close();
    });

export default router;
