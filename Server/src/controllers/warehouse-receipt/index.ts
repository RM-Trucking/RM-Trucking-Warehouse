import { Request, Response } from "express";
import { Connection } from "odbc";
import * as warehouseReceiptService from "../../services/warehouse-receipt";
import * as warehouseReceiptDB from "../../database/warehouse-receipt";
import { Logger } from "../../utils/logger";
import fs from "fs/promises";
import path from "path";

const logger = new Logger("WarehouseReceiptController");

/**
 * GET WAREHOUSE RECEIPT WITH DETAILS
 * Endpoint: GET /warehouse-receipt/:id?searchBy=receiptId (default)
 * Endpoint: GET /warehouse-receipt/:proNumber?searchBy=proNumber
 *
 * Query parameters:
 * - searchBy: "receiptId" (default) or "proNumber" to specify the lookup type
 */
export async function getWarehouseReceipt(req: Request, res: Response, conn: Connection): Promise<void> {
    try {
        const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
        const searchBy = (req.query.searchBy as string) || "receiptNumber"; // Default to receiptNumber

        if (!id) {
            res.status(400).json({ success: false, message: "Receipt ID or PRO number is required" });
            return;
        }

        let data;

        // Search by receipt ID (default)
        if (searchBy === "receiptNumber") {
            const receipt = await warehouseReceiptService.getWarehouseReceiptWithDetailsService(
                conn,
                Number(id)
            );
            data = receipt ? [receipt] : [];
        }
        // Search by PRO number
        else if (searchBy === "proNumber") {
            data = await warehouseReceiptService.getWarehouseReceiptsByProService(conn, id);
        }
        else {
            res.status(400).json({
                success: false,
                message: 'Invalid searchBy parameter. Use "receiptNumber" or "proNumber"'
            });
            return;
        }

        if (!data) {
            res.status(404).json({
                success: false,
                message: `Receipt not found for ${searchBy}: ${id}`
            });
            return;
        }

        res.status(200).json({ success: true, data });
    } catch (error: any) {
        console.log(error);

        logger.error("Error fetching warehouse receipt", error);
        res.status(500).json({ success: false, message: error.message });
    }
}

/**
 * LIST WAREHOUSE RECEIPTS WITH PAGINATION & FILTERS
 * Endpoint: GET /warehouse-receipt?page=1&pageSize=10&status=INITIATE
 */
export async function listWarehouseReceipts(req: Request, res: Response, conn: Connection): Promise<void> {
    try {
        const page = parseInt(req.query.page as string) || 1;
        const pageSize = parseInt(req.query.pageSize as string) || 10;
        const status = req.query.status as string | undefined;
        const approvalStatus = req.query.approvalStatus as string | undefined;
        const receiptNumber = req.query.receiptNumber as string | undefined;
        const accounting = req.query.accounting === 'true' ? true : req.query.accounting === 'false' ? false : undefined;
        const scopedCustomerId = req.dataScope?.restricted ? req.dataScope.customerId ?? undefined : undefined;
        const scopedStationId = req.dataScope?.restricted ? req.dataScope.stationId ?? undefined : undefined;
        const filters = {
            startDate: req.query.startDate as string | undefined,
            endDate: req.query.endDate as string | undefined,
            customerId: scopedCustomerId ?? (req.query.customerId ? parseInt(req.query.customerId as string) : undefined),
            stationId: scopedStationId ?? (req.query.stationId ? parseInt(req.query.stationId as string) : undefined),
            carrierId: req.query.carrierId ? parseInt(req.query.carrierId as string) : undefined,
            location: req.query.location as string | undefined,
            proNumber: req.query.proNumber as string | undefined,
            verificationId: req.query.verificationId ? parseInt(req.query.verificationId as string) : undefined,
            destination: req.query.destination as string | undefined,
            packageId: req.query.packageId as string | undefined,
            customerRefNumber: req.query.customerRefNumber as string | undefined,
            shipper: req.query.shipper as string | undefined
        };

        const result = await warehouseReceiptService.listWarehouseReceiptsService(
            conn,
            page,
            pageSize,
            status,
            approvalStatus,
            receiptNumber,
            accounting,
            filters,
            req.dataScope,
        );

        res.status(200).json({
            success: true,
            data: result.data,
            pagination: {
                page: result.page,
                pageSize: result.pageSize,
                total: result.total
            },
            countList: result.countList
        });
    } catch (error: any) {
        logger.error("Error listing warehouse receipts", error);
        console.log(error);

        res.status(500).json({ success: false, message: error.message });
    }
}

export async function getWarehouseReceiptWithFreight(req: Request, res: Response, conn: Connection): Promise<void> {
    const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
    const searchBy = (req.query.searchBy as string) || "receiptNumber"; // Default to receiptNumber

    if (!id) {
        res.status(400).json({ success: false, message: "Receipt ID or Receipt Number is required" });
        return;
    }

    try {
        const result = await warehouseReceiptService.getWarehouseReceiptByIdOrReceiptNumberService(conn, Number(id), searchBy, req.dataScope);

        res.status(200).json({ success: true, data: result });

    }

    catch (error: any) {
        logger.error("Error fetching warehouse receipt with freight", error);
        res.status(500).json({ success: false, message: error.message });
    }

}

/**
 * GET RECEIPTS BY VERIFICATION ID
 * Endpoint: GET /warehouse-receipt/verification/:verificationId
 */
export async function getReceiptsByVerification(req: Request, res: Response, conn: Connection): Promise<void> {
    try {
        const verificationId = Array.isArray(req.params.verificationId) ? req.params.verificationId[0] : req.params.verificationId;

        if (!verificationId) {
            res.status(400).json({ success: false, message: "Verification ID is required" });
            return;
        }

        const data = await warehouseReceiptService.getReceiptsByVerificationService(
            conn,
            Number(verificationId)
        );

        res.status(200).json({ success: true, data });
    } catch (error: any) {
        logger.error("Error fetching receipts by verification", error);
        res.status(500).json({ success: false, message: error.message });
    }
}

/**
 * GET RECEIPTS BY CUSTOMER & STATION
 * Endpoint: GET /warehouse-receipt/customer-station?customerId=1&stationId=1
 */
export async function getReceiptsByCustomerStation(req: Request, res: Response, conn: Connection): Promise<void> {
    try {
        const customerId = parseInt(req.query.customerId as string);
        const stationId = parseInt(req.query.stationId as string);

        if (!customerId || !stationId) {
            res.status(400).json({ success: false, message: "customerId and stationId are required" });
            return;
        }

        const data = await warehouseReceiptService.getReceiptsByCustomerStationService(
            conn,
            customerId,
            stationId
        );

        res.status(200).json({ success: true, data });
    } catch (error: any) {
        logger.error("Error fetching receipts by customer/station", error);
        res.status(500).json({ success: false, message: error.message });
    }
}

export async function getWarehouseReceiptDestinations(req: Request, res: Response, conn: Connection): Promise<void> {
    try {
        const customerId = Number(req.query.customerId);
        const stationScope = String(req.query.stationScope || '').toUpperCase();
        const stationId = req.query.stationId === undefined ? undefined : Number(req.query.stationId);
        const search = req.query.search as string | undefined;

        if (!Number.isInteger(customerId) || customerId <= 0) {
            res.status(400).json({ success: false, message: "customerId must be a positive integer" });
            return;
        }
        if (stationScope !== "ALL" && stationScope !== "SPECIFIC") {
            res.status(400).json({ success: false, message: "stationScope must be ALL or SPECIFIC" });
            return;
        }
        if (stationScope === "SPECIFIC" && (!Number.isInteger(stationId) || (stationId as number) <= 0)) {
            res.status(400).json({ success: false, message: "stationId must be a positive integer for SPECIFIC station scope" });
            return;
        }

        const data = await warehouseReceiptService.getWarehouseReceiptDestinationsService(
            conn,
            customerId,
            stationScope,
            stationId,
            search,
        );

        res.status(200).json({ success: true, data });
    } catch (error: any) {
        logger.error("Error fetching warehouse receipt destinations", error);
        res.status(500).json({ success: false, message: error.message || "Failed to fetch destinations" });
    }
}

function tryParseJSON(value: any): any {
    if (typeof value !== "string") return value;
    try {
        return JSON.parse(value);
    } catch {
        return value;
    }
}

function normalizeArrayField(value: any): any[] {
    if (Array.isArray(value)) return value;
    const parsed = tryParseJSON(value);
    if (Array.isArray(parsed)) return parsed;
    if (parsed === undefined || parsed === null || parsed === "") return [];
    return [parsed];
}

function normalizeEditPayload(body: any) {
    const rawReceipt = (body && (body.receipt ? tryParseJSON(body.receipt) : body)) as any;
    const receipt = typeof rawReceipt === "object" && rawReceipt !== null ? { ...rawReceipt } : {};

    // Extract freight-related fields from receipt if they exist there
    const freightDetailsFromReceipt = normalizeArrayField(receipt.freightDetails).map((item: any) => {
        if (item && typeof item === "string") {
            return tryParseJSON(item);
        }
        return item || {};
    });

    const removeFreightIdsFromReceipt = normalizeArrayField(receipt.removeFreightIds)
        .map((value: any) => Number(value))
        .filter((value: number) => !isNaN(value));

    const badFreightImagesFromReceipt = normalizeArrayField(receipt.badFreightImages);
    const removeBadFreightImagePathsFromReceipt = normalizeArrayField(receipt.removeBadFreightImagePaths);

    // Extract from top-level body as well
    const freightDetailsFromBody = normalizeArrayField(body.freightDetails).map((item: any) => {
        if (item && typeof item === "string") {
            return tryParseJSON(item);
        }
        return item || {};
    });

    const removeFreightIdsFromBody = normalizeArrayField(body.removeFreightIds)
        .map((value: any) => Number(value))
        .filter((value: number) => !isNaN(value));

    const badFreightImagesFromBody = normalizeArrayField(body.badFreightImages);
    const removeBadFreightImagePathsFromBody = normalizeArrayField(body.removeBadFreightImagePaths);

    // Merge freight details: prioritize from top-level body, fall back to receipt
    const freightDetails = freightDetailsFromBody.length > 0 ? freightDetailsFromBody : freightDetailsFromReceipt;
    const removeFreightIds = removeFreightIdsFromBody.length > 0 ? removeFreightIdsFromBody : removeFreightIdsFromReceipt;
    const badFreightImages = badFreightImagesFromBody.length > 0 ? badFreightImagesFromBody : badFreightImagesFromReceipt;
    const removeBadFreightImagePaths = removeBadFreightImagePathsFromBody.length > 0 ? removeBadFreightImagePathsFromBody : removeBadFreightImagePathsFromReceipt;

    // Remove freight-related fields from receipt object to keep it clean
    delete receipt.freightDetails;
    delete receipt.removeFreightIds;
    delete receipt.badFreightImages;
    delete receipt.removeBadFreightImagePaths;

    return {
        receipt,
        freightDetails,
        removeFreightIds,
        badFreightImages,
        removeBadFreightImagePaths
    };
}

function getReceiptIdFromRequest(req: Request): number | null {
    const rawValue = req.body?.receiptId ?? req.query?.receiptId ?? req.params?.receiptId;
    const value = Array.isArray(rawValue) ? rawValue[0] : rawValue;
    const parsedValue = Number(value);

    return Number.isNaN(parsedValue) ? null : parsedValue;
}

function normalizeDocumentIds(value: unknown): number[] {
    if (Array.isArray(value)) {
        return value.flatMap((item) => normalizeDocumentIds(item));
    }

    if (typeof value === "number" && !Number.isNaN(value)) {
        return [value];
    }

    if (typeof value === "string") {
        const trimmedValue = value.trim();
        if (!trimmedValue) return [];

        if (trimmedValue.startsWith("[")) {
            try {
                return normalizeDocumentIds(JSON.parse(trimmedValue));
            } catch {
                return [];
            }
        }

        if (trimmedValue.includes(",")) {
            return trimmedValue
                .split(",")
                .map((item) => Number(item.trim()))
                .filter((item) => !Number.isNaN(item));
        }

        const parsedValue = Number(trimmedValue);
        return Number.isNaN(parsedValue) ? [] : [parsedValue];
    }

    return [];
}

export async function uploadWarehouseReceiptDocuments(req: Request, res: Response, conn: Connection): Promise<void> {
    try {
        const receiptId = getReceiptIdFromRequest(req);
        const userId = (req as any).user?.userId || (req as any).user?.id;
        if (!receiptId) {
            res.status(400).json({ success: false, message: "receiptId is required" });
            return;
        }

        const uploadedFiles = Array.isArray((req as any).files)
            ? ((req as any).files as Express.Multer.File[])
            : [];

        console.log("Uploaded files:", uploadedFiles.map(file => ({ originalname: file.originalname, path: file.path, mimetype: file.mimetype })));

        if (!uploadedFiles.length) {
            res.status(400).json({ success: false, message: "At least one document file is required" });
            return;
        }

        const existingReceipt = await warehouseReceiptDB.getWarehouseReceiptById(conn, receiptId);
        if (!existingReceipt) {
            res.status(404).json({ success: false, message: `Receipt with ID ${receiptId} not found` });
            return;
        }

        const documentIds = await warehouseReceiptService.uploadWarehouseReceiptDocumentsService(
            conn,
            receiptId,
            uploadedFiles.map((file) => ({
                filename: (file as any).filename || path.basename(file.path),
                originalname: file.originalname,
                mimetype: file.mimetype,
            })),
            userId
        );

        res.status(201).json({
            success: true,
            message: "Documents uploaded successfully",
            data: {
                receiptId,
                documentIds,
                count: documentIds.length
            }
        });
    } catch (error: any) {
        console.log(error);
        logger.error("Error uploading warehouse receipt documents", error);
        res.status(500).json({ success: false, message: error.message });
    }
}

export async function removeWarehouseReceiptDocuments(req: Request, res: Response, conn: Connection): Promise<void> {
    try {
        const receiptId = getReceiptIdFromRequest(req);
        if (!receiptId) {
            res.status(400).json({ success: false, message: "receiptId is required" });
            return;
        }

        const documentIds = normalizeDocumentIds(req.body?.documentIds ?? req.query?.documentIds ?? req.body?.documentId);
        const result = await warehouseReceiptService.removeWarehouseReceiptDocumentsService(conn, receiptId, documentIds);

        res.status(200).json({
            success: true,
            message: result.removedCount > 0 ? "Documents removed successfully" : "No documents were removed",
            data: result
        });
    } catch (error: any) {
        console.log(error);
        logger.error("Error removing warehouse receipt documents", error);
        res.status(500).json({ success: false, message: error.message });
    }
}

async function convertBase64FieldsToFiles(req: Request): Promise<void> {
    if (!(req as any).files) {
        (req as any).files = [];
    }

    const freightImageDir = path.resolve(process.cwd(), process.env.FREIGHT_IMAGE_PATH || "uploads/warehouse/freight-image");
    const badFreightImageDir = path.resolve(process.cwd(), process.env.BAD_FREIGHT_IMAGE_PATH || "uploads/warehouse/bad-freight-image");

    const ensureDirExists = async (dir: string) => {
        try {
            await fs.access(dir);
        } catch {
            await fs.mkdir(dir, { recursive: true });
        }
    };

    let freightDirCreated = false;
    let badFreightDirCreated = false;

    for (const [key, value] of Object.entries(req.body || {})) {
        if (typeof value !== "string") continue;

        const isBase64 = value.startsWith("data:image/") || value.startsWith("base64,");
        if (!isBase64) continue;

        const isBadFreight = key.startsWith("bad-freight-image-");
        const uploadDir = isBadFreight ? badFreightImageDir : freightImageDir;

        console.log(`Processing Base64 field: ${key}, isBadFreight: ${isBadFreight}, uploadDir: ${uploadDir}`);

        if (isBadFreight && !badFreightDirCreated) {
            await ensureDirExists(badFreightImageDir);
            badFreightDirCreated = true;
        } else if (!isBadFreight && !freightDirCreated) {
            await ensureDirExists(freightImageDir);
            freightDirCreated = true;
        }

        const base64Data = value.replace(/^(data:image\/\w+;base64,|base64,)/, "");
        const contentTypeMatch = /^data:image\/(\w+);base64,/.exec(value);
        const ext = contentTypeMatch ? contentTypeMatch[1] : "jpg";
        const fileName = `base64-${Date.now()}-${Math.round(Math.random() * 1e9)}.${ext}`;
        const filePath = path.join(uploadDir, fileName);
        const buffer = Buffer.from(base64Data, "base64");

        await fs.writeFile(filePath, buffer);

        ((req as any).files).push({
            fieldname: key,
            originalname: fileName,
            filename: fileName,
            path: filePath,
            size: buffer.length,
            mimetype: `image/${ext}`
        });

        delete req.body[key];
    }
}

function attachUploadedFilesToPayload(payload: any, files: any[]) {
    for (const file of files || []) {
        if (!file || !file.fieldname || !file.filename) continue;

        const freightMatch = /^freight-(\d+)-\d+$/.exec(file.fieldname);
        if (freightMatch) {
            const index = Number(freightMatch[1]);

            // Prefer attaching to receipt.freightDetails when receipt payload exists
            if (payload.receipt && Array.isArray(payload.receipt.freightDetails)) {
                payload.receipt.freightDetails[index] = payload.receipt.freightDetails[index] || {};
                payload.receipt.freightDetails[index].newImages = payload.receipt.freightDetails[index].newImages || [];
                payload.receipt.freightDetails[index].newImages.push(file.filename);
            } else {
                payload.freightDetails = payload.freightDetails || [];
                if (!payload.freightDetails[index]) {
                    payload.freightDetails[index] = {};
                }
                payload.freightDetails[index].newImages = payload.freightDetails[index].newImages || [];
                payload.freightDetails[index].newImages.push(file.filename);
            }
            continue;
        }

        const badFreightMatch = /^bad-freight-image(?:-\d+)?$/.exec(file.fieldname);
        if (badFreightMatch) {
            payload.badFreightImages = payload.badFreightImages || [];
            payload.badFreightImages.push(file.filename);
            continue;
        }

        if (/^(bad-?freight|badFreight)/i.test(file.fieldname)) {
            payload.badFreightImages = payload.badFreightImages || [];
            payload.badFreightImages.push(file.filename);
            continue;
        }

        if (/^freight/i.test(file.fieldname)) {
            // Generic freight field: attach to first freight in receipt if present, otherwise top-level
            if (payload.receipt && Array.isArray(payload.receipt.freightDetails)) {
                payload.receipt.freightDetails[0] = payload.receipt.freightDetails[0] || {};
                payload.receipt.freightDetails[0].newImages = payload.receipt.freightDetails[0].newImages || [];
                payload.receipt.freightDetails[0].newImages.push(file.filename);
            } else {
                payload.freightDetails = payload.freightDetails || [];
                if (!payload.freightDetails[0]) {
                    payload.freightDetails[0] = {};
                }
                payload.freightDetails[0].newImages = payload.freightDetails[0].newImages || [];
                payload.freightDetails[0].newImages.push(file.filename);
            }
        }
    }
}

/**
 * UPDATE WAREHOUSE RECEIPT
 * Endpoint: PUT /warehouse-receipt/:receiptId
 */
export async function updateWarehouseReceipt(req: Request, res: Response, conn: Connection): Promise<void> {
    try {
        console.log(req.params);
        const receiptId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;

        console.log("Hellooooooooooo.........................");
        console.log("Updating warehouse receipt with ID:", receiptId);
        console.log("Request body:", req.body);

        if (!receiptId) {
            res.status(400).json({ success: false, message: "Receipt ID is required" });
            return;
        }

        await convertBase64FieldsToFiles(req);

        const payload = normalizeEditPayload(req.body || {});
        attachUploadedFilesToPayload(payload, (req as any).files || []);
        const userId = (req as any).user?.userId || (req as any).user?.id;

        console.log("Payload Data - ", payload);

        const result = await warehouseReceiptService.updateWarehouseReceiptService(
            conn,
            Number(receiptId),
            payload,
            userId
        );

        // if (!result) {
        //     res.status(404).json({ success: false, message: "Receipt not found" });
        //     return;
        // }

        res.status(200).json({
            success: true,
            message: "Receipt updated successfully",
            data: result
        });
    } catch (error: any) {
        console.log(error);
        logger.error("Error updating warehouse receipt", error);
        res.status(500).json({ success: false, message: error.message });
    }
}

/**
 * GET RECEIPT SUMMARY
 * Endpoint: GET /warehouse-receipt/:receiptId/summary
 */
export async function getReceiptSummary(req: Request, res: Response, conn: Connection): Promise<void> {
    try {
        const receiptId = Array.isArray(req.params.receiptId) ? req.params.receiptId[0] : req.params.receiptId;

        if (!receiptId) {
            res.status(400).json({ success: false, message: "Receipt ID is required" });
            return;
        }

        const summary = await warehouseReceiptService.getReceiptSummaryService(
            conn,
            Number(receiptId)
        );

        if (!summary) {
            res.status(404).json({ success: false, message: "Receipt not found" });
            return;
        }

        res.status(200).json({ success: true, data: summary });
    } catch (error: any) {
        logger.error("Error fetching receipt summary", error);
        res.status(500).json({ success: false, message: error.message });
    }
}

/**
 * PRINT LABEL
 * Endpoint: POST /warehouse-receipt/label-print
 * Supports either full payload data or only receiptNumber
 * Requires printerPort and printerIP always
 */
export async function printLabel(req: Request, res: Response, conn: Connection): Promise<void> {
    try {
        const { receiptNumber } = req.query;
        const { printerPort, printerIP } = req.query;
        const payload = req.body;

        if (!printerPort || !printerIP || !receiptNumber) {
            res.status(400).json({ success: false, message: "printerPort, printerIP, and receiptNumber are required" });
            return;
        }

        const result = await warehouseReceiptService.printWarehouseReceiptLabelService(
            conn,
            {
                printerPort,
                printerIP,
                receiptNumber: Number(receiptNumber),
                ...payload
            }
        );

        res.status(200).json({
            success: true,
            message: "Label print sent successfully",
            data: result
        });
    } catch (error: any) {
        console.log(error);
        logger.error("Error printing label", error);
        res.status(400).json({ success: false, message: error.message });
    }
}

/**
 * CREATE TEMPORARY WAREHOUSE RECEIPT
 * Endpoint: POST /warehouse-receipt/temp
 * Returns all created temp receipt data
 * Auto-generated: receiptNumber, receiptDate, createdBy (from req.user), createdAt
 */
export async function createTemporaryWarehouseReceipt(req: Request, res: Response, conn: Connection): Promise<void> {
    try {
        const tempData = req.body;
        const userId = (req as any).user?.userId || (req as any).user?.id;

        // Validate required fields
        const requiredFields = ['customerId', 'stationId', 'carrierId', 'status', 'shipper', 'proNumber'];
        const missingFields = requiredFields.filter(field => !tempData[field]);

        if (missingFields.length > 0) {
            res.status(400).json({
                success: false,
                message: `Required fields missing: ${missingFields.join(', ')}`
            });
            return;
        }

        if (!userId) {
            res.status(401).json({
                success: false,
                message: "User ID not found in authentication token"
            });
            return;
        }

        const result = await warehouseReceiptService.createTemporaryWarehouseReceiptService(conn, tempData, userId);

        res.status(201).json({
            success: true,
            message: "Temporary warehouse receipt created successfully",
            data: result
        });
    } catch (error: any) {
        console.log(error);
        logger.error("Error creating temporary warehouse receipt", error);
        res.status(500).json({ success: false, message: error.message });
    }
}

/**
 * CREATE WAREHOUSE RECEIPT WITH FREIGHT INFO
 * Endpoint: POST /warehouse-receipt
 * Takes receipt data + array of freight info
 * Returns created receipt with all freight details
 * Auto-generated: receiptNumber, documentId, createdBy (from req.user), createdAt
 */
export async function createWarehouseReceiptWithFreight(req: Request, res: Response, conn: Connection): Promise<void> {
    try {
        const { receipt, freightDetails } = req.body;
        const userId = (req as any).user?.userId || (req as any).user?.id;

        if (!receipt || !Array.isArray(freightDetails)) {
            res.status(400).json({
                success: false,
                message: "Receipt data and freightDetails array are required"
            });
            return;
        }

        if (!userId) {
            res.status(401).json({
                success: false,
                message: "User ID not found in authentication token"
            });
            return;
        }

        const result = await warehouseReceiptService.createWarehouseReceiptWithFreightService(
            conn,
            receipt,
            freightDetails,
            userId
        );

        res.status(201).json({
            success: true,
            message: "Warehouse receipt created successfully with freight info",
            data: result
        });
    } catch (error: any) {
        logger.error("Error creating warehouse receipt with freight", error);
        res.status(500).json({ success: false, message: error.message });
    }
}

/**
 * BATCH PROCESS WAREHOUSE RECEIPTS
 * Endpoint: POST /warehouse-receipt/batch
 * Process array of receipts - update if receiptId exists, create if not
 * Auto-generated: receiptNumber, documentId, createdBy (from req.user), createdAt
 */
export async function batchProcessWarehouseReceiptsWithoutImages(req: Request, res: Response, conn: Connection): Promise<void> {
    try {
        // Accept either { batchData: {...} } or raw body containing the batch data (or an array)
        const rawBatch = (req.body && (req.body.batchData ?? req.body)) as any;
        const userId = (req as any).user?.userId || (req as any).user?.id;
        const split = req.query.split === 'true'; // Optional query parameter to indicate splitting
        const parentReceiptId = req.query.parentReceiptId as string | undefined; // Optional query parameter for parent receipt ID
        const parentReceiptIdNum = parentReceiptId ? parseInt(parentReceiptId) : undefined;

        if (split) {
            if (!parentReceiptIdNum) {
                res.status(400).json({
                    success: false,
                    message: "parentReceiptId is required for split operation"
                });
                return;
            }
        }

        // Normalize: if rawBatch is a JSON string, parse it
        let parsedBatch: any = rawBatch;
        if (typeof parsedBatch === 'string') {
            try {
                parsedBatch = JSON.parse(parsedBatch);
            } catch (err) {
                res.status(400).json({ success: false, message: "Invalid batchData JSON format" });
                return;
            }
        }

        // Ensure we have an object with a `receipts` array. If the client posted an array directly, wrap it.
        const receipts = Array.isArray(parsedBatch) ? parsedBatch : parsedBatch?.receipts;

        if (!Array.isArray(receipts) || receipts.length === 0) {
            res.status(400).json({
                success: false,
                message: "receipts array (non-empty) is required. Each item must have receipt object and freightDetails array. Receipt with receiptId will be updated, without receiptId will be created"
            });
            return;
        }

        if (!userId) {
            res.status(401).json({
                success: false,
                message: "User ID not found in authentication token"
            });
            return;
        }

        const result = await warehouseReceiptService.batchProcessWarehouseReceiptsService(
            conn,
            receipts,
            userId,
            split,
            parentReceiptIdNum
        );

        res.status(201).json({
            success: true,
            message: "Batch process completed successfully",
            data: result
        });
    } catch (error: any) {
        console.log(error);
        logger.error("Error in batch process warehouse receipts", error);
        res.status(500).json({ success: false, message: error.message });
    }
}

/**
 * BATCH PROCESS WAREHOUSE RECEIPTS WITH IMAGE UPLOADS
 * Endpoint: POST /warehouse-receipt/batch
 * 
 * Handles multipart/form-data with:
 * - Field: batchData (JSON string with receipts array)
 * - Freight images: fieldname format freight-{receiptIndex}-{freightIndex}-{imageIndex}
 * - Bad freight images: fieldname format bad-freight-image-{receiptIndex}-{imageIndex}
 * 
 * Example:
 * - freight-0-0-0 → receipts[0].freightDetails[0].images[0]
 * - freight-0-0-1 → receipts[0].freightDetails[0].images[1]
 * - bad-freight-image-0-0 → receipts[0].badFreightImages[0]
 * - bad-freight-image-0-1 → receipts[0].badFreightImages[1]
 */
export async function batchProcessWarehouseReceiptsWithImages(
    req: Request,
    res: Response,
    conn: Connection
): Promise<void> {
    try {

        // Accept either { batchData: {...} } or raw body containing the batch data (or an array)
        const rawBatch = (req.body && (req.body.batchData ?? req.body)) as any;
        const userId = (req as any).user?.userId || (req as any).user?.id;
        const uploadedFiles = (req as any).files || [];
        const split = req.query.split === 'true'; // Optional query parameter to indicate splitting
        const parentReceiptId = req.query.parentReceiptId as string | undefined; // Optional query parameter for parent receipt ID
        const parentReceiptIdNum = parentReceiptId ? parseInt(parentReceiptId) : undefined;

        if (split) {
            if (!parentReceiptIdNum) {
                res.status(400).json({
                    success: false,
                    message: "parentReceiptId is required for split operation"
                });
                return;
            }
        }


        if (!userId) {
            res.status(401).json({
                success: false,
                message: "User ID not found in authentication token"
            });
            return;
        }

        // Parse batch data from string if necessary and normalize
        let parsedData: any = rawBatch;
        if (typeof parsedData === 'string') {
            try {
                parsedData = JSON.parse(parsedData);
            } catch (parseError) {
                res.status(400).json({ success: false, message: "Invalid batchData JSON format" });
                return;
            }
        }

        // Normalize to object with receipts array
        const normalized = Array.isArray(parsedData) ? { receipts: parsedData } : parsedData || {};

        // Validate batch data structure
        const { processUploadedImages, validateBatchData } = await import("../../services/warehouse-receipt/image-handler");
        const validation = validateBatchData(normalized);
        if (!validation.valid) {
            res.status(400).json({
                success: false,
                message: "Batch data validation failed",
                errors: validation.errors
            });
            return;
        }

        // Process uploaded images and map them to freight items and bad freight items
        const processedData = processUploadedImages(normalized, uploadedFiles);



        if (!Array.isArray(processedData.receipts) || processedData.receipts.length === 0) {
            res.status(400).json({
                success: false,
                message: "receipts array (non-empty) is required"
            });
            return;
        }

        // Process batch with images
        const result = await warehouseReceiptService.batchProcessWarehouseReceiptsService(
            conn,
            processedData.receipts,
            userId,
            split,
            parentReceiptIdNum
        );

        res.status(201).json({
            success: true,
            message: "Batch process with images completed successfully",
            data: result,
            filesProcessed: uploadedFiles.length
        });
    } catch (error: any) {
        console.log(error);
        logger.error("Error in batch process warehouse receipts with images", error);
        res.status(500).json({ success: false, message: error.message });
    }
}

/**
 * BATCH PROCESS WAREHOUSE RECEIPTS V2 (HYBRID)
 * Handles Base64 string interception from body, converting them to physical files,
 * then routes to either standard batch processing or batch with images.
 * 
 * Supports both:
 * - Freight images: fieldname format freight-{receiptIndex}-{freightIndex}-{imageIndex}
 * - Bad freight images: fieldname format bad-freight-image-{receiptIndex}-{imageIndex}
 */
export async function batchProcessWarehouseReceipts(
    req: Request,
    res: Response,
    conn: Connection
): Promise<void> {
    try {
        if (!(req as any).files) {
            (req as any).files = [];
        }

        const freightImageDir = process.env.FREIGHT_IMAGE_PATH;
        const badFreightImageDir = process.env.BAD_FREIGHT_IMAGE_PATH;

        if (!freightImageDir || !badFreightImageDir) {
            res.status(400).json({
                success: false,
                message: "Upload directories not configured"
            });
            return;
        }

        const ensureDirExists = async (dir: string) => {
            try {
                await fs.access(dir);
            } catch {
                await fs.mkdir(dir, { recursive: true });
            }
        };

        let freightDirCreated = false;
        let badFreightDirCreated = false;

        // HYBRID HANDLING: Process Base64 strings sent as text fields in FormData
        for (const [key, value] of Object.entries(req.body || {})) {

            console.log(`Processing field: ${key}`);
            console.log(`Value type: ${typeof value}, value preview: ${typeof value === 'string' ? value.substring(0, 30) : 'N/A'}`);

            if (typeof value === 'string' && (value.startsWith('data:image/') || value.startsWith('base64,'))) {
                // Determine which directory based on field name pattern
                const isBadFreight = key.startsWith('bad-freight-image-');
                const uploadDir = isBadFreight ? badFreightImageDir : freightImageDir;

                // Create directories if needed
                if (isBadFreight && !badFreightDirCreated) {
                    await ensureDirExists(badFreightImageDir);
                    badFreightDirCreated = true;
                } else if (!isBadFreight && !freightDirCreated) {
                    await ensureDirExists(freightImageDir);
                    freightDirCreated = true;
                }

                // Strip out data URL prefix if it exists
                const base64Data = value.replace(/^(data:image\/\w+;base64,|base64,)/, "");
                const buffer = Buffer.from(base64Data, 'base64');
                const fileName = `base64-${Date.now()}-${Math.round(Math.random() * 1E9)}.jpg`;
                const filePath = path.join(uploadDir, fileName);

                await fs.writeFile(filePath, buffer);

                // Inject mock Multer file into req.files so downstream logic handles it naturally
                ((req as any).files).push({
                    fieldname: key,
                    originalname: fileName,
                    filename: fileName,
                    path: filePath,
                    size: buffer.length,
                    mimetype: 'image/jpeg'
                });

                delete req.body[key]; // Keep body clean for JSON parsing downstream
            }
        }

        // Check if any images are present (either standard files or converted Base64)
        const hasImages = (req as any).files && (req as any).files.length > 0;
        if (hasImages) {
            await batchProcessWarehouseReceiptsWithImages(req, res, conn);
        } else {
            await batchProcessWarehouseReceiptsWithoutImages(req, res, conn);
        }
    } catch (error: any) {
        console.log(error);
        logger.error("Error in batch process V2", error);
        res.status(500).json({ success: false, message: error.message });
    }
}

export async function rejectWarehouseReceipt(req: Request, res: Response, conn: Connection): Promise<void> {
    try {
        const receiptId = Array.isArray(req.params.receiptId) ? req.params.receiptId[0] : req.params.receiptId;
        const { rejectionReason } = req.body;
        const userId = (req as any).user?.userId || (req as any).user?.id;
        if (!receiptId) {
            res.status(400).json({ success: false, message: "Receipt ID is required" });
            return;
        }
        if (!rejectionReason) {
            res.status(400).json({ success: false, message: "Rejection reason is required" });
            return;
        }
        if (!userId) {
            res.status(401).json({
                success: false,
                message: "User ID not found in authentication token"
            });
            return;
        }
        await warehouseReceiptService.rejectWarehouseReceiptService(
            conn,
            Number(receiptId),
            rejectionReason,
            userId
        );

        res.status(200).json({
            success: true,
            message: " Warehouse Receipt rejected successfully",
        });
    } catch (error: any) {
        console.log(error);
        logger.error("Error rejecting warehouse receipt", error);
        res.status(500).json({ success: false, message: error.message });
    }
}

/**
 * GET PRO HEADER DETAILS
 * Endpoint: GET /warehouse-receipt/pro-detail/:proNumber
 * Returns formatted PRO data for a given PRO number with duplicate checks
 */
export async function getProHeaderDetails(req: Request, res: Response, conn: Connection): Promise<void> {
    try {
        const proNumber = Array.isArray(req.params.pro) ? req.params.pro[0] : req.params.pro;
        const userId = (req as any).user?.userId || (req as any).user?.id;

        if (!proNumber) {
            res.status(400).json({ success: false, message: "PRO number is required" });
            return;
        }

        const proDetails = await warehouseReceiptService.getProHeaderDetailsService(conn, proNumber, userId);

        res.status(200).json({
            success: true,
            data: proDetails
        });
    } catch (error: any) {
        logger.error("Error fetching PRO header details", error);

        console.log(error);


        // Check if it's a duplicate error
        if (error.message.includes("Duplicate")) {
            res.status(409).json({ success: false, message: error.message });
        } else if (error.message.includes("No PRO detail found")) {
            res.status(404).json({ success: false, message: error.message });
        } else {
            res.status(500).json({ success: false, message: error.message });
        }
    }
}

export async function resolveProHeaderCustomerMatch(req: Request, res: Response, conn: Connection): Promise<void> {
    try {
        const userId = (req as any).user?.userId || (req as any).user?.id;
        const { customerId: rawCustomerId, stationId: rawStationId, ...csvData } = req.body || {};
        const customerId = Number(rawCustomerId);
        const stationId = Number(rawStationId);

        if (!csvData.proNumber || !Number.isInteger(customerId) || customerId <= 0 || !Number.isInteger(stationId) || stationId <= 0) {
            res.status(400).json({ success: false, message: "PRO data, customerId, and stationId are required" });
            return;
        }

        const data = await warehouseReceiptService.resolveProHeaderCustomerMatchService(
            conn,
            csvData,
            customerId,
            stationId,
            userId
        );
        res.status(200).json({ success: true, data });
    } catch (error: any) {
        logger.error("Error resolving PRO header customer match", error);
        if (error.message.includes("Duplicate")) {
            res.status(409).json({ success: false, message: error.message });
        } else if (error.message.includes("Invalid PRO data") || error.message.includes("station")) {
            res.status(400).json({ success: false, message: error.message });
        } else {
            res.status(500).json({ success: false, message: error.message });
        }
    }
}

export async function getAuditLogsForReceipt(req: Request, res: Response, conn: Connection): Promise<void> {
    try {
        const receiptId = Array.isArray(req.params.receiptId) ? req.params.receiptId[0] : req.params.receiptId;
        if (!receiptId) {
            res.status(400).json({ success: false, message: "Receipt ID is required" });
            return;
        }
        const auditLogs = await warehouseReceiptService.getAuditLogsForReceiptService(conn, Number(receiptId));
        res.status(200).json({ success: true, data: auditLogs });
    } catch (error: any) {
        logger.error("Error fetching audit logs for receipt", error);
        res.status(500).json({ success: false, message: error.message });
    }
}

export async function updateWarehouseReceiptLocation(req: Request, res: Response, conn: Connection): Promise<void> {
    const uploadedImages = Array.isArray(req.files) ? req.files : [];
    let imagesStored = false;
    try {
        const receiptId = Array.isArray(req.params.receiptId) ? req.params.receiptId[0] : req.params.receiptId;
        const { location } = req.body;
        const userId = (req as any).user?.userId || (req as any).user?.id;
        if (!receiptId) {
            res.status(400).json({ success: false, message: "Receipt ID is required" });
            return;
        }
        if (!location) {
            res.status(400).json({ success: false, message: "Location is required" });
            return;
        }
        await warehouseReceiptService.updateWarehouseReceiptLocationService(
            conn,
            Number(receiptId),
            location,
            userId,
            uploadedImages.map((file) => file.filename)
        );
        imagesStored = true;
        res.status(200).json({
            success: true,
            message: "Warehouse Receipt location updated successfully",
        });
    }
    catch (error: any) {
        logger.error("Error updating warehouse receipt location", error);
        res.status(500).json({ success: false, message: error.message });
    } finally {
        if (!imagesStored) {
            await Promise.all(uploadedImages.map((file) => fs.unlink(file.path).catch(() => undefined)));
        }
    }
}

export async function updateWarehouseReceiptInvoiceNumber(req: Request, res: Response, conn: Connection): Promise<void> {
    try {
        const receiptId = Array.isArray(req.params.receiptId) ? req.params.receiptId[0] : req.params.receiptId;
        const invoiceNumber = req.body?.invoiceNumber;
        const numericReceiptId = Number(receiptId);

        if (!receiptId || !/^\d+$/.test(receiptId) || !Number.isSafeInteger(numericReceiptId) || numericReceiptId <= 0) {
            res.status(400).json({ success: false, message: "A valid receiptId is required" });
            return;
        }
        if (invoiceNumber !== null && typeof invoiceNumber !== "string") {
            res.status(400).json({ success: false, message: "invoiceNumber must be a string or null" });
            return;
        }

        const updatedReceipt = await warehouseReceiptService.updateWarehouseReceiptInvoiceNumberService(
            conn,
            numericReceiptId,
            typeof invoiceNumber === "string" ? invoiceNumber.trim() : null
        );

        if (!updatedReceipt) {
            res.status(404).json({ success: false, message: "Warehouse receipt not found" });
            return;
        }

        res.status(200).json({
            success: true,
            message: "Invoice number updated successfully",
            data: updatedReceipt
        });
    } catch (error: any) {
        logger.error("Error updating warehouse receipt invoice number", error);
        res.status(500).json({ success: false, message: "Failed to update invoice number" });
    }
}

export async function updateWarehouseReceiptProNumber(req: Request, res: Response, conn: Connection): Promise<void> {
    try {
        const receiptId = Array.isArray(req.params.receiptId) ? req.params.receiptId[0] : req.params.receiptId;
        const proNumber = req.body?.proNumber;
        const numericReceiptId = Number(receiptId);

        if (!receiptId || !/^\d+$/.test(receiptId) || !Number.isSafeInteger(numericReceiptId) || numericReceiptId <= 0) {
            res.status(400).json({ success: false, message: "A valid receiptId is required" });
            return;
        }
        if (proNumber !== null && typeof proNumber !== "string") {
            res.status(400).json({ success: false, message: "proNumber must be a string or null" });
            return;
        }

        const updatedReceipt = await warehouseReceiptService.updateWarehouseReceiptProNumberService(
            conn,
            numericReceiptId,
            typeof proNumber === "string" ? proNumber.trim() : null
        );

        if (!updatedReceipt) {
            res.status(404).json({ success: false, message: "Warehouse receipt not found" });
            return;
        }

        res.status(200).json({
            success: true,
            message: "PRO number updated successfully",
            data: updatedReceipt
        });
    } catch (error: any) {
        logger.error("Error updating warehouse receipt PRO number", error);
        res.status(500).json({ success: false, message: "Failed to update PRO number" });
    }
}

export async function warehouseReceiptAccountHold(req: Request, res: Response, conn: Connection): Promise<void> {
    try {
        const { receiptIds } = req.body;
        const userId = (req as any).user?.userId || (req as any).user?.id;
        if (!receiptIds || !Array.isArray(receiptIds)) {
            res.status(400).json({ success: false, message: "Receipt IDs are required" });
            return;
        }

        // Update status for each receipt ID

        await warehouseReceiptService.warehouseReceiptAccountHoldService(conn, receiptIds, userId);

        res.status(200).json({
            success: true,
            message: "Warehouse Receipt statuses updated successfully",
        });
    }
    catch (error: any) {
        logger.error("Error updating warehouse receipt status", error);
        res.status(500).json({ success: false, message: error.message });
    }
}

export async function warehouseReceiptAccountHoldRevert(req: Request, res: Response, conn: Connection): Promise<void> {
    try {
        const { receiptIds } = req.body;
        const userId = (req as any).user?.userId || (req as any).user?.id;
        if (!receiptIds || !Array.isArray(receiptIds)) {
            res.status(400).json({ success: false, message: "Receipt IDs are required" });
            return;
        }

        // Update status for each receipt ID

        await warehouseReceiptService.warehouseReceiptAccountHoldRevertService(conn, receiptIds, userId);

        res.status(200).json({
            success: true,
            message: "Warehouse Receipt statuses updated successfully",
        });
    }
    catch (error: any) {
        logger.error("Error updating warehouse receipt status", error);
        res.status(500).json({ success: false, message: error.message });
    }
}

export async function warehouseReceiptRateReadyForApproval(req: Request, res: Response, conn: Connection): Promise<void> {
    try {
        const receiptId = req.query.receiptId;
        const rateDetail = req.body.rateDetails;
        const userId = (req as any).user?.userId || (req as any).user?.id;
        if (!receiptId) {
            res.status(400).json({ success: false, message: "Receipt ID is required" });
            return;
        }

        if (!rateDetail) {
            res.status(400).json({ success: false, message: "rateDetails array is required" });
            return;
        }

        await warehouseReceiptService.warehouseReceiptRateReadyForApprovalService(conn, Number(receiptId), rateDetail, userId);

        res.status(200).json({
            success: true,
            message: "Warehouse Receipt Rate Now Ready for Approval",
        });
    }
    catch (error: any) {
        console.log(error);
        logger.error("Error updating warehouse receipt status", error);
        res.status(500).json({ success: false, message: error.message });
    }
}

export async function warehouseReceiptRateApprove(req: Request, res: Response, conn: Connection): Promise<void> {
    try {
        const { receiptIds } = req.body;
        const userId = (req as any).user?.userId || (req as any).user?.id;
        if (!receiptIds || !Array.isArray(receiptIds)) {
            res.status(400).json({ success: false, message: "Receipt IDs are required" });
            return;
        }

        await warehouseReceiptService.warehouseReceiptRateApproveService(conn, receiptIds, userId);

        res.status(200).json({
            success: true,
            message: "Warehouse Receipt statuses updated successfully",
        });
    }
    catch (error: any) {
        logger.error("Error updating warehouse receipt status", error);
        res.status(500).json({ success: false, message: error.message });
    }
}

export async function approveWarehouseReceipt(req: Request, res: Response, conn: Connection): Promise<void> {
    const receiptId = req.body?.receiptId;
    const numericReceiptId = Number(receiptId);
    const userId = Number((req as any).user?.userId || (req as any).user?.id);

    if ((typeof receiptId !== "number" && typeof receiptId !== "string") ||
        !/^\d+$/.test(String(receiptId)) ||
        !Number.isSafeInteger(numericReceiptId) || numericReceiptId <= 0) {
        res.status(400).json({ success: false, message: "A valid receiptId is required" });
        return;
    }
    if (!Number.isSafeInteger(userId) || userId <= 0) {
        res.status(401).json({ success: false, message: "User ID not found in authentication token" });
        return;
    }

    try {
        const approvedReceipt = await warehouseReceiptService.approveWarehouseReceiptService(conn, numericReceiptId, userId);
        res.status(200).json({
            success: true,
            message: "Warehouse receipt approved successfully",
            data: approvedReceipt
        });
    } catch (error: any) {
        logger.error("Error approving warehouse receipt", error);
        const statusCode = error.message === "Receipt not found"
            ? 404
            : error.message?.startsWith("Cannot approve receipt")
                ? 409
                : 500;
        res.status(statusCode).json({ success: false, message: error.message });
    }
}

export async function exportWarehouseReceiptsToSpreadsheet(
    req: Request,
    res: Response,
    conn: Connection
): Promise<void> {
    try {

        console.log("Exporting warehouse receipts to spreadsheet with query params:", req.query);
        const status = req.query.status as string | undefined;
        const approvalStatus = req.query.approvalStatus as string | undefined;
        const receiptNumber = req.query.receiptNumber as string | undefined;
        const accounting =
            req.query.accounting === "true"
                ? true
                : req.query.accounting === "false"
                    ? false
                    : undefined;

        const filters = {
            startDate: req.query.startDate as string | undefined,
            endDate: req.query.endDate as string | undefined,
            customerId: req.query.customerId
                ? parseInt(req.query.customerId as string)
                : undefined,
            stationId: req.query.stationId
                ? parseInt(req.query.stationId as string)
                : undefined,
            carrierId: req.query.carrierId
                ? parseInt(req.query.carrierId as string)
                : undefined,
            location: req.query.location as string | undefined,
            proNumber: req.query.proNumber as string | undefined,
            verificationId: req.query.verificationId
                ? parseInt(req.query.verificationId as string)
                : undefined,
            destination: req.query.destination as string | undefined,
            packageId: req.query.packageId as string | undefined,
            customerRefNumber: req.query.customerRefNumber as string | undefined,
            shipper: req.query.shipper as string | undefined,
        };

        // Call service and stream workbook to response
        const workbook = await warehouseReceiptService.exportWarehouseReceiptsToSpreadsheetService(
            conn,
            status,
            approvalStatus,
            receiptNumber,
            accounting,
            filters
        );

        res.setHeader(
            "Content-Type",
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        );
        res.setHeader(
            "Content-Disposition",
            "attachment; filename=warehouse_receipts.xlsx"
        );

        await workbook.xlsx.write(res);
        res.end();
    } catch (error: any) {
        logger.error("Error exporting warehouse receipts to spreadsheet", error);
        res
            .status(500)
            .json({ success: false, message: error.message || "Internal Server Error" });
    }
}

export async function sendWarehouseReceiptToCustomEmail(req: Request, res: Response, conn: Connection): Promise<void> {
    try {
        const receiptId = req.query.receiptId;
        const { emails } = req.body;
        const userId = (req as any).user?.userId || (req as any).user?.id;

        if (!receiptId) {
            res.status(400).json({ success: false, message: "Receipt ID is required" });
            return;
        }

        if (!emails) {
            res.status(400).json({ success: false, message: "Email is required" });
            return;
        }

        await warehouseReceiptService.sendWarehouseReceiptToCustomEmailService(
            conn,
            Number(receiptId),
            emails,
            userId
        );

        res.status(200).json({
            success: true,
            message: "Warehouse Receipt sent to email successfully",
        });
    }
    catch (error: any) {
        logger.error("Error sending warehouse receipt to custom email", error);
        res.status(500).json({ success: false, message: error.message });
    }
}

/**
 * POST /warehouse-receipt/for-shipment
 * Body: { receiptNumber?: number, startDate?: string, endDate?: string, proNumbers?: string[] }
 */
export async function getReceiptForShipment(req: Request, res: Response, conn: Connection): Promise<void> {
    try {
        const body = (req.body && typeof req.body === 'string') ? tryParseJSON(req.body) : req.body || {};

        const shipmentType = String(body.shipmentType ?? req.query.shipmentType ?? '').trim().toUpperCase();
        const rawManifestType = String(body.manifestType ?? body.loadManifestType ?? req.query.manifestType ?? '').trim().toUpperCase();
        const manifestType = rawManifestType
            .replace(/\s+/g, '_')
            .replace(/-/g, '_')
            .replace('DIRECT_ENTRY', 'DIRECT');
        const receiptNumber = body.receiptNumber ?? req.query.receiptNumber ?? null;
        const customerId = body.customerId ?? req.query.customerId ?? null;
        const destination = body.destination ?? req.query.destination ?? undefined;
        const stationScope = String(body.stationScope ?? req.query.stationScope ?? 'ALL').trim().toUpperCase();
        const stationId = body.stationId ?? req.query.stationId ?? undefined;
        const startDate = body.startDate ?? req.query.startDate ?? undefined;
        const endDate = body.endDate ?? req.query.endDate ?? undefined;
        const rawProNumbers = body.proNumbers ?? req.query.proNumbers ?? req.query.proNumber ?? undefined;
        const proNumbers = normalizeArrayField(rawProNumbers);

        const filters: any = {
            shipmentType,
            manifestType,
            customerId: customerId === null || customerId === '' ? undefined : Number(customerId),
            destination: destination === undefined || destination === null ? undefined : String(destination).trim(),
            stationScope,
            stationId: stationId === undefined || stationId === null || stationId === '' ? undefined : Number(stationId),
            receiptNumber: receiptNumber === undefined || receiptNumber === null || receiptNumber === '' ? undefined : Number(receiptNumber),
            startDate: startDate ? String(startDate) : undefined,
            endDate: endDate ? String(endDate) : undefined,
            proNumbers: proNumbers.length > 0 ? proNumbers.map((p: any) => String(p)) : undefined,
        };

        const data = await warehouseReceiptService.getWarehouseReceiptForShipmentService(conn, filters);

        if (!data) {
            res.status(404).json({ success: false, message: 'No matching receipt found' });
            return;
        }

        res.status(200).json({ success: true, data });
    } catch (error: any) {
        console.error(error);
        const statusCode = Number(error?.statusCode);
        res.status(statusCode >= 400 && statusCode < 500 ? statusCode : 500).json({ success: false, message: error.message });
    }
}

export async function createFreightInfoTemp(req: Request, res: Response, conn: Connection): Promise<void> {
    try {

        const freightBarcodeValue = await warehouseReceiptService.createFreightInfoTempService(conn);

        res.status(200).json({
            success: true,
            message: "Temporary freight info created successfully",
            data: { freightBarcodeValue }
        });

    }
    catch (error: any) {
        console.log(error);
        logger.error("Error creating temporary freight info", error);
        res.status(500).json({ success: false, message: error.message });
    }
}
