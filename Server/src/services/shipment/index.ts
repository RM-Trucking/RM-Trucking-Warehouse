import { Connection } from "odbc";
import fs from "fs";
import path from "path";
import { UPLOAD_PATHS } from "../../config/env";
import { ensureUploadDirExists } from "../../config/multer";
import * as shipmentDB from "../../database/shipment";
import * as entityDB from "../../database/maintanance/entity";
import * as customerDB from "../../database/maintanance/customer";
import * as noteDB from "../../database/maintanance/note";
import * as userDB from "../../database/authorization/authorizationRepository";
import * as warehouseReceiptDB from "../../database/warehouse-receipt";
import ExcelJS from "exceljs";
import { DataScope } from "../../middleware/dataScope";
import { emitAuditLog } from "../../utils/email";
import { generatePickupEDI } from "../../utils/pickupEDIHandler";
import { CreateWarehouseShipment, ShipmentResposeForPickup, UpdateWarehouseShipment, WarehouseShipmentPickupRequest, WarehouseShipmentWithRelations } from "../../entities/shipment";

function normalizeBarcodeNumber(value: unknown): string {
    if (typeof value === "string") {
        return value.trim();
    }

    if (value === undefined || value === null) {
        return "";
    }

    return String(value).trim();
}

function throwValidationError(message: string): never {
    const error = new Error(message) as Error & { statusCode?: number };
    error.name = "ValidationError";
    error.statusCode = 400;
    throw error;
}

function normalizeDateOnly(value: unknown): string {
    const dateValue = value instanceof Date ? value.toISOString() : String(value ?? "");
    const dateOnly = dateValue.split("T")[0];
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateOnly)) {
        throwValidationError("Pickup dates must use the YYYY-MM-DD format or an ISO date-time value.");
    }
    return dateOnly;
}

function getDateOnly(value: unknown): string | null {
    if (!value) return null;
    if (value instanceof Date) {
        if (Number.isNaN(value.getTime())) return null;
        return value.toISOString().slice(0, 10);
    }

    const dateMatch = String(value).trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!dateMatch) return null;

    const year = Number(dateMatch[1]);
    const month = Number(dateMatch[2]);
    const day = Number(dateMatch[3]);
    const date = new Date(Date.UTC(year, month - 1, day));
    if (
        date.getUTCFullYear() !== year ||
        date.getUTCMonth() !== month - 1 ||
        date.getUTCDate() !== day
    ) {
        return null;
    }

    return `${dateMatch[1]}-${dateMatch[2]}-${dateMatch[3]}`;
}

function validateCreatedAtDateRange(shipment: any, warehouseReceipt: any): void {
    const fromDate = getDateOnly(shipment.startDate);
    const toDate = getDateOnly(shipment.endDate);

    if (!fromDate || !toDate) {
        throwValidationError("DATE_RANGE shipments require valid startDate and endDate values.");
    }

    if (fromDate > toDate) {
        throwValidationError("Shipment startDate cannot be later than endDate.");
    }

    const receiptDate = getDateOnly(warehouseReceipt.createdAt);
    if (!receiptDate || receiptDate < fromDate || receiptDate > toDate) {
        throwValidationError(
            `Warehouse receipt ${warehouseReceipt.receiptNumber ?? warehouseReceipt.receiptId} was created outside the shipment date range.`
        );
    }
}

function validateReceiptForShipment(shipment: any, warehouseReceipt: any): void {
    if (String(shipment.shipmentType).toUpperCase() !== "OCEAN_FCL") return;

    if (String(warehouseReceipt.status).toUpperCase() !== "ON_HAND") {
        throwValidationError(
            `Warehouse receipt ${warehouseReceipt.receiptNumber ?? warehouseReceipt.receiptId} has status "${warehouseReceipt.status}". Only ON_HAND receipts can be added to a shipment.`
        );
    }

    if (Number(warehouseReceipt.customerId) !== Number(shipment.customerId)) {
        throwValidationError(`Warehouse receipt ${warehouseReceipt.receiptNumber ?? warehouseReceipt.receiptId} does not belong to the shipment customer.`);
    }

    if (String(shipment.stationScope).toUpperCase() === "SPECIFIC" && Number(warehouseReceipt.stationId) !== Number(shipment.stationId)) {
        throwValidationError(`Warehouse receipt ${warehouseReceipt.receiptNumber ?? warehouseReceipt.receiptId} does not belong to the shipment station.`);
    }

    const manifestType = String(shipment.manifestType ?? "").trim().toUpperCase();
    if (manifestType === "DIRECT" || manifestType === "PRO_SEARCH" || manifestType === "PROSEARCH") {
        const shipmentDestination = String(shipment.destination ?? "").trim();
        const receiptDestination = String(warehouseReceipt.destination ?? "").trim();
        if (receiptDestination && receiptDestination.toUpperCase() !== shipmentDestination.toUpperCase()) {
            throwValidationError(
                `Warehouse receipt ${warehouseReceipt.receiptNumber ?? warehouseReceipt.receiptId} destination "${receiptDestination}" does not match shipment destination "${shipmentDestination}".`
            );
        }
    }

    if (manifestType === "DATE_RANGE") {
        validateCreatedAtDateRange(shipment, warehouseReceipt);
    }
}

function validateContainersForShipment(shipmentType: unknown, containers: Array<{ container: string }>): void {
    const normalizedShipmentType = String(shipmentType ?? "").toUpperCase();
    if ((normalizedShipmentType === "OCEAN_FCL" || normalizedShipmentType === "OCEAN_LCL") && containers.length > 1) {
        throwValidationError(`${normalizedShipmentType} shipments can have only one container number.`);
    }
}

async function syncReceiptDestinationForShipment(
    conn: Connection,
    shipment: any,
    warehouseReceipt: any,
    userId: number,
): Promise<void> {
    if (String(shipment.shipmentType).toUpperCase() !== "OCEAN_FCL") return;

    const previousDestination = String(warehouseReceipt.destination ?? "").trim();
    const updatedDestination = String(shipment.destination ?? "").trim();
    if (previousDestination.toUpperCase() === updatedDestination.toUpperCase()) return;

    await warehouseReceiptDB.updateWarehouseReceipt(conn, Number(warehouseReceipt.receiptId), {
        destination: updatedDestination,
        updatedBy: userId,
    });

    const updatedByUserName = await userDB.getUserName(conn, userId);
    const receiptNumber = warehouseReceipt.receiptNumber ?? "unknown";
    const shipmentBarcode = shipment.barcodeNumber ?? shipment.shipmentId ?? "pending creation";

    emitAuditLog({
        receiptNumber: warehouseReceipt.receiptNumber,
        receiptId: Number(warehouseReceipt.receiptId),
        proNumber: warehouseReceipt.proNumber || undefined,
        userId,
        status: "PREPARED",
        description: `Receipt destination updated through shipment assignment. Receipt Number: ${receiptNumber}. Previous Destination: ${previousDestination || "empty"}. Updated Destination: ${updatedDestination}. Shipment Barcode: ${shipmentBarcode}. Updated By: ${updatedByUserName}.`,
        level: "INFO",
    });
}

function normalizeShipmentPayload(payload: CreateWarehouseShipment | UpdateWarehouseShipment, userId: number) {
    const isUpdate = "shipmentId" in payload;
    const hasConsigneeId = Object.prototype.hasOwnProperty.call(payload, "consigneeId");
    const hasOceanConsignee = Object.prototype.hasOwnProperty.call(payload, "consigneeForOcean");
    const shipmentType = payload.shipmentType;
    const normalized = {
        ...payload,
        customerId: Number((payload as any).customerId),
        stationId: (payload as any).stationId === null ? null : Number((payload as any).stationId),
        consigneeId: shipmentType
            ? shipmentType === "AIR" ? (payload.consigneeId == null ? null : Number(payload.consigneeId)) : null
            : hasConsigneeId ? ((payload as any).consigneeId == null ? null : Number((payload as any).consigneeId)) : undefined,
        consigneeForOcean: shipmentType
            ? shipmentType === "OCEAN_LCL" || shipmentType === "OCEAN_FCL" ? String(payload.consigneeForOcean ?? "").trim() || null : null
            : hasOceanConsignee ? (typeof payload.consigneeForOcean === "string" ? payload.consigneeForOcean.trim() || null : null) : undefined,
        pieces: Number((payload as any).pieces),
        weight: Number((payload as any).weight),
        earlyReturnDate: (payload as any).earlyReturnDate ? normalizeDateOnly((payload as any).earlyReturnDate) : null,
        dropByDate: (payload as any).dropByDate ? normalizeDateOnly((payload as any).dropByDate) : null,
        isCanceled: "N",
        isShipped: "N",
        isScanned: "N",
        pickupEntry: "N",
        barcodeNumber: (payload as any).barcodeNumber !== undefined
            ? normalizeBarcodeNumber((payload as any).barcodeNumber)
            : (isUpdate ? undefined : ""),
        airBillNumber: (payload as any).airBillNumber ?? "",
        booking: (payload as any).booking ?? "",
        customerRefNumber: (payload as any).customerRefNumber ?? "",
        additionalRefNumber: (payload as any).additionalRefNumber ?? "",
        instructions: (payload as any).instructions ?? "",
        stationScope: (payload as any).stationScope ?? (isUpdate ? undefined : "SPECIFIC"),
        destination: (payload as any).destination !== undefined || (payload as any).destinantion !== undefined
            ? String((payload as any).destination ?? (payload as any).destinantion ?? "").trim()
            : (isUpdate ? undefined : ""),
        manifestType: (payload as any).manifestType ?? (isUpdate ? undefined : null),
        startDate: (payload as any).startDate ? normalizeDateOnly((payload as any).startDate) : (isUpdate ? undefined : null),
        endDate: (payload as any).endDate ? normalizeDateOnly((payload as any).endDate) : (isUpdate ? undefined : null),
        pickupEntryNumber: null,
        createdBy: (payload as any).createdBy ?? userId,
        updatedBy: (payload as any).updatedBy ?? userId,
    };

    delete (normalized as any).containers;
    delete (normalized as any).receipts;
    delete (normalized as any).destinantion;
    Object.keys(normalized).forEach((key) => {
        if ((normalized as any)[key] === undefined) delete (normalized as any)[key];
    });
    return normalized;
}

export async function createShipmentWithRelations(
    conn: Connection,
    payload: CreateWarehouseShipment,
    userId: number
): Promise<WarehouseShipmentWithRelations> {
    const logPrefix = "[createShipmentWithRelations]";
    console.log(`${logPrefix} Started`, {
        userId,
        shipmentType: payload.shipmentType,
        receiptCount: payload.receipts?.length ?? 0,
        containerCount: payload.containers?.length ?? 0,
    });

    const normalizedPayload = normalizeShipmentPayload(payload, userId);
    console.log(`${logPrefix} Payload normalized`, {
        shipmentType: normalizedPayload.shipmentType,
        stationScope: normalizedPayload.stationScope,
        customerId: normalizedPayload.customerId,
        stationId: normalizedPayload.stationId,
        barcodePresent: Boolean(normalizedPayload.barcodeNumber),
    });

    if (normalizedPayload.stationScope !== "ALL" && normalizedPayload.stationScope !== "SPECIFIC") {
        console.warn(`${logPrefix} Validation failed: invalid stationScope`, normalizedPayload.stationScope);
        throwValidationError("stationScope must be ALL or SPECIFIC.");
    }
    if (normalizedPayload.stationScope === "SPECIFIC" && (!normalizedPayload.stationId || !Number.isInteger(normalizedPayload.stationId))) {
        console.warn(`${logPrefix} Validation failed: invalid stationId`, normalizedPayload.stationId);
        throwValidationError("stationId is required for SPECIFIC station scope.");
    }
    if (normalizedPayload.shipmentType === "AIR") {
        if (!Number.isInteger(normalizedPayload.consigneeId) || Number(normalizedPayload.consigneeId) <= 0) {
            throwValidationError("consigneeId is required for AIR shipments.");
        }
    } else if (normalizedPayload.shipmentType === "OCEAN_LCL" || normalizedPayload.shipmentType === "OCEAN_FCL") {
        if (!normalizedPayload.consigneeForOcean) {
            throwValidationError("consigneeForOcean is required for ocean shipments.");
        }
    } else {
        throwValidationError("shipmentType must be AIR, OCEAN_LCL or OCEAN_FCL.");
    }
    if (normalizedPayload.shipmentType === "OCEAN_FCL" && !normalizedPayload.destination) {
        console.warn(`${logPrefix} Validation failed: missing destination for OCEAN_FCL`);
        throwValidationError("destination is required for OCEAN_FCL shipments.");
    }

    if (payload.receipts !== undefined) {
        for (const receipt of payload.receipts) {
            console.log(`${logPrefix} Loading receipt for pre-insert validation`, { receiptId: receipt.receiptId });
            const warehouseReceipt = await warehouseReceiptDB.getWarehouseReceiptById(conn, receipt.receiptId);
            console.log(`${logPrefix} Receipt validation lookup completed`, {
                receiptId: receipt.receiptId,
                found: Boolean(warehouseReceipt),
                status: warehouseReceipt?.status,
            });

            if (!warehouseReceipt) {
                throwValidationError(`Warehouse receipt with id ${receipt.receiptId} was not found.`);
            }

            if (String(warehouseReceipt.status).toUpperCase() !== "ON_HAND") {
                throwValidationError(
                    `Warehouse receipt ${warehouseReceipt.receiptNumber ?? receipt.receiptId} has status "${warehouseReceipt.status}". Only ON_HAND receipts can be added to a new shipment.`
                );
            }

            validateReceiptForShipment(normalizedPayload, warehouseReceipt);
        }
    }

    if (normalizedPayload.barcodeNumber) {
        console.log(`${logPrefix} Checking duplicate barcode`);
        const duplicateBarcode = await shipmentDB.checkShipmentUniqueFields(conn, { barcodeNumber: normalizedPayload.barcodeNumber });
        console.log(`${logPrefix} Duplicate barcode check completed`, { duplicate: Boolean(duplicateBarcode) });
        if (duplicateBarcode) {
            throwValidationError(`Duplicate barcode number "${normalizedPayload.barcodeNumber}" already exists in another shipment record.`);
        }
    }

    try {
        console.log(`${logPrefix} Beginning transaction`);
        await conn.beginTransaction();
        console.log(`${logPrefix} Transaction started`);

        console.log(`${logPrefix} Creating shipment entity`);
        const entityId = await entityDB.createWarehouseEntity(conn, 'SHIPMENT', normalizedPayload.barcodeNumber ?? "");
        console.log(`${logPrefix} Shipment entity created`, { entityId });

        console.log(`${logPrefix} Creating note thread`, { entityId, userId });
        const noteThreadId = await noteDB.createWarehouseNoteThread(conn, entityId, userId);
        console.log(`${logPrefix} Note thread creation completed`, { entityId, noteThreadId });

        normalizedPayload.entityId = entityId;
        normalizedPayload.noteThreadId = noteThreadId;

        console.log(`${logPrefix} Inserting shipment`, {
            entityId: normalizedPayload.entityId,
            noteThreadId: normalizedPayload.noteThreadId,
            shipmentType: normalizedPayload.shipmentType,
        });
        const shipmentId = await shipmentDB.createShipment(conn, normalizedPayload as any, userId);
        console.log(`${logPrefix} Shipment inserted`, { shipmentId });

        if (normalizedPayload.shipmentType === "OCEAN_FCL" && payload.receipts !== undefined) {
            for (const receipt of payload.receipts) {
                console.log(`${logPrefix} Loading receipt before destination sync`, { shipmentId, receiptId: receipt.receiptId });
                const warehouseReceipt = await warehouseReceiptDB.getWarehouseReceiptById(conn, receipt.receiptId);
                if (!warehouseReceipt) {
                    throwValidationError(`Warehouse receipt with id ${receipt.receiptId} was not found.`);
                }

                console.log(`${logPrefix} Synchronizing receipt destination`, { shipmentId, receiptId: receipt.receiptId });
                await syncReceiptDestinationForShipment(conn, {
                    ...normalizedPayload,
                    shipmentId,
                }, warehouseReceipt, userId);
                console.log(`${logPrefix} Receipt destination sync completed`, { shipmentId, receiptId: receipt.receiptId });
            }
        }

        if (payload.containers !== undefined) {
            console.log(`${logPrefix} Replacing shipment containers`, { shipmentId, count: payload.containers.length });
            await shipmentDB.replaceContainers(conn, shipmentId, payload.containers ?? []);
            console.log(`${logPrefix} Shipment containers replaced`, { shipmentId });
        }
        if (payload.receipts !== undefined) {
            console.log(`${logPrefix} Replacing shipment receipts`, { shipmentId, count: payload.receipts.length });
            await shipmentDB.replaceReceipts(conn, shipmentId, payload.receipts ?? []);
            console.log(`${logPrefix} Shipment receipts replaced`, { shipmentId });

            await Promise.all(payload.receipts.map(async (receipt) => {
                console.log(`${logPrefix} Loading receipt for status update`, { shipmentId, receiptId: receipt.receiptId });
                const warehouseReceipt = await warehouseReceiptDB.getWarehouseReceiptById(conn, receipt.receiptId);
                console.log(`${logPrefix} Loading freight info for receipt`, { shipmentId, receiptId: receipt.receiptId });
                const freightInfo = await warehouseReceiptDB.getFreightInfosByReceipt(conn, receipt.receiptId);
                const scannedItems = freightInfo.filter(f => f.isScanned === 'Y');
                const unscannedItems = freightInfo.filter(f => f.isScanned === 'N' || f.isScanned === null || f.isScanned === undefined);
                (receipt as any).freightSummary = {
                    total: freightInfo.length,
                    scanned: scannedItems.length,
                    unscanned: unscannedItems.length,
                    scannedItems: scannedItems,
                    unscannedItems: unscannedItems,
                };
                console.log(`${logPrefix} Updating receipt status to PREPARED`, { shipmentId, receiptId: receipt.receiptId });
                await warehouseReceiptDB.updateWarehouseReceipt(conn, receipt.receiptId, {
                    status: "PREPARED",
                    customerRefNumber: normalizedPayload.customerRefNumber,
                    updatedBy: userId,
                });
                console.log(`${logPrefix} Receipt status updated`, { shipmentId, receiptId: receipt.receiptId });

                if (warehouseReceipt) {
                    console.log(`${logPrefix} Emitting receipt PREPARED audit log`, { shipmentId, receiptId: receipt.receiptId });
                    emitAuditLog({
                        receiptNumber: warehouseReceipt.receiptNumber,
                        receiptId: Number(receipt.receiptId),
                        proNumber: warehouseReceipt.proNumber || undefined,
                        userId,
                        status: "PREPARED",
                        description: `Receipt ${warehouseReceipt.receiptNumber} was added to shipment ${normalizedPayload.barcodeNumber} during shipment creation and moved to PREPARED.`,
                        level: "INFO",
                    });
                }
            }));
        }

        console.log(`${logPrefix} Committing transaction`, { shipmentId });
        await conn.commit();
        console.log(`${logPrefix} Transaction committed`, { shipmentId });

        console.log(`${logPrefix} Loading created shipment`, { shipmentId });
        const shipment = await getShipmentById(conn, shipmentId);
        if (!shipment) {
            throw new Error("Shipment could not be loaded after creation");
        }
        console.log(`${logPrefix} Created shipment loaded successfully`, { shipmentId });

        return shipment;
    } catch (error) {
        console.error(`${logPrefix} Operation failed; rolling back transaction`, {
            error,
            entityId: normalizedPayload.entityId,
            noteThreadId: normalizedPayload.noteThreadId,
        });
        await conn.rollback();
        console.log(`${logPrefix} Transaction rollback completed`);
        throw error;
    }
}

export async function updateShipmentWithRelations(
    conn: Connection,
    shipmentId: number,
    payload: UpdateWarehouseShipment,
    userId: number
): Promise<WarehouseShipmentWithRelations> {
    const normalizedPayload = normalizeShipmentPayload(payload, userId);
    const existingShipment = await shipmentDB.getShipmentById(conn, shipmentId);

    if (!existingShipment) {
        throwValidationError(`Shipment with id ${shipmentId} was not found.`);
    }

    const effectiveShipmentType = payload.shipmentType ?? existingShipment.shipmentType;
    const effectiveConsigneeId = Object.prototype.hasOwnProperty.call(payload, "consigneeId")
        ? normalizedPayload.consigneeId
        : Number(existingShipment.consigneeId);
    const effectiveOceanConsignee = Object.prototype.hasOwnProperty.call(payload, "consigneeForOcean")
        ? normalizedPayload.consigneeForOcean
        : String(existingShipment.consigneeForOcean ?? "").trim() || null;
    if (effectiveShipmentType === "AIR") {
        if (!Number.isInteger(effectiveConsigneeId) || Number(effectiveConsigneeId) <= 0) {
            throwValidationError("consigneeId is required for AIR shipments.");
        }
        normalizedPayload.consigneeId = effectiveConsigneeId;
        normalizedPayload.consigneeForOcean = null;
    } else if (effectiveShipmentType === "OCEAN_LCL" || effectiveShipmentType === "OCEAN_FCL") {
        if (!effectiveOceanConsignee) {
            throwValidationError("consigneeForOcean is required for ocean shipments.");
        }
        normalizedPayload.consigneeId = null;
        normalizedPayload.consigneeForOcean = effectiveOceanConsignee;
    } else {
        throwValidationError("shipmentType must be AIR, OCEAN_LCL or OCEAN_FCL.");
    }
    if (effectiveShipmentType === "OCEAN_FCL") {
        const effectiveDestination = Object.prototype.hasOwnProperty.call(payload, "destination")
            ? normalizedPayload.destination
            : String(existingShipment.destination ?? "").trim();
        if (!effectiveDestination) {
            throwValidationError("destination is required for OCEAN_FCL shipments.");
        }
    }

    if (payload.stationScope && payload.stationScope !== "ALL" && payload.stationScope !== "SPECIFIC") {
        throwValidationError("stationScope must be ALL or SPECIFIC.");
    }
    if (payload.stationScope === "SPECIFIC" && payload.stationId !== null && (!payload.stationId || !Number.isInteger(payload.stationId))) {
        throwValidationError("stationId is required for SPECIFIC station scope.");
    }
    if (payload.stationScope === "ALL" && payload.stationId !== null) {
        throwValidationError("stationId must be null for ALL station scope.");
    }
    if (String(effectiveShipmentType).toUpperCase() === "OCEAN_FCL" || String(effectiveShipmentType).toUpperCase() === "OCEAN_LCL") {
        const containers = Object.prototype.hasOwnProperty.call(payload, "containers")
            ? payload.containers ?? []
            : await shipmentDB.getContainersByShipmentId(conn, shipmentId);
        validateContainersForShipment(effectiveShipmentType, containers);
    }
    if (typeof payload.barcodeNumber !== "undefined") {
        const incomingBarcode = normalizeBarcodeNumber(payload.barcodeNumber);
        const currentBarcode = normalizeBarcodeNumber(existingShipment?.barcodeNumber);

        if (incomingBarcode && incomingBarcode !== currentBarcode) {
            const duplicateBarcode = await shipmentDB.checkShipmentUniqueFields(conn, { barcodeNumber: incomingBarcode }, shipmentId);
            if (duplicateBarcode) {
                throwValidationError(`Duplicate barcode number "${incomingBarcode}" already exists in another shipment record.`);
            }
        }
    }

    try {
        await conn.beginTransaction();
        await shipmentDB.updateShipment(conn, shipmentId, normalizedPayload as any, userId);

        if (Object.prototype.hasOwnProperty.call(payload, "containers")) {
            await shipmentDB.replaceContainers(conn, shipmentId, payload.containers ?? []);
        }

        if (Object.prototype.hasOwnProperty.call(payload, "receipts")) {
            const existingReceipts = await shipmentDB.getReceiptsByShipmentId(conn, shipmentId);
            const newReceiptIds = new Set((payload.receipts ?? []).map(r => r.receiptId));
            const removedReceipts = existingReceipts.filter(er => !newReceiptIds.has(er.receiptId));

            await shipmentDB.replaceReceipts(conn, shipmentId, payload.receipts ?? []);

            // Update status for new/existing receipts to PREPARED
            await Promise.all((payload.receipts ?? []).map(async (receipt) => {
                const warehouseReceipt = await warehouseReceiptDB.getWarehouseReceiptById(conn, receipt.receiptId);
                const freightInfo = await warehouseReceiptDB.getFreightInfosByReceipt(conn, receipt.receiptId);
                const scannedItems = freightInfo.filter(f => f.isScanned === 'Y');
                const unscannedItems = freightInfo.filter(f => f.isScanned === 'N' || f.isScanned === null || f.isScanned === undefined);
                (receipt as any).freightSummary = {
                    total: freightInfo.length,
                    scanned: scannedItems.length,
                    unscanned: unscannedItems.length,
                    scannedItems: scannedItems,
                    unscannedItems: unscannedItems,
                };
                await warehouseReceiptDB.updateWarehouseReceipt(conn, receipt.receiptId, { status: warehouseReceipt?.status });
            }));

            // Update status for removed receipts to ON_HAND
            await Promise.all(removedReceipts.map(async (receipt) => {
                await warehouseReceiptDB.updateWarehouseReceipt(conn, receipt.receiptId, { status: "ON_HAND" });
            }));
        }

        if (Object.prototype.hasOwnProperty.call(payload, "customerRefNumber")) {
            const linkedReceipts = await shipmentDB.getReceiptsByShipmentId(conn, shipmentId);
            await Promise.all(linkedReceipts.map((receipt) =>
                warehouseReceiptDB.updateWarehouseReceipt(conn, receipt.receiptId, {
                    customerRefNumber: normalizedPayload.customerRefNumber,
                    updatedBy: userId,
                })
            ));
        }


        const shipment = await getShipmentById(conn, shipmentId);
        if (!shipment) {
            throw new Error("Shipment could not be loaded after update");
        }

        await conn.commit();

        return shipment;
    } catch (error) {
        await conn.rollback();
        throw error;
    }
}

export async function addReceiptToShipment(conn: Connection, shipmentId: number, receiptId: number, userId: number): Promise<WarehouseShipmentWithRelations> {
    const shipment = await shipmentDB.getShipmentById(conn, shipmentId);
    if (!shipment) {
        throwValidationError(`Shipment with id ${shipmentId} was not found.`);
    }
    const warehouseReceipt = await warehouseReceiptDB.getWarehouseReceiptById(conn, receiptId);
    if (!warehouseReceipt) {
        throwValidationError(`Warehouse receipt with id ${receiptId} was not found.`);
    }
    validateReceiptForShipment(shipment, warehouseReceipt);

    const existingReceipts = await shipmentDB.getReceiptsByShipmentId(conn, shipmentId);
    if (existingReceipts.some(receipt => receipt.receiptId === receiptId)) {
        throwValidationError(`Warehouse receipt with id ${receiptId} is already linked to shipment ${shipmentId}.`);
    }

    try {
        await conn.beginTransaction();
        await syncReceiptDestinationForShipment(conn, shipment, warehouseReceipt, userId);
        await shipmentDB.addReceiptToShipment(conn, shipmentId, receiptId);
        await warehouseReceiptDB.updateWarehouseReceipt(conn, receiptId, { status: "PREPARED", updatedBy: userId });

        const shipmentReceiptsAfterAdd = await shipmentDB.getReceiptsByShipmentId(conn, shipmentId);
        const allShipmentReceiptsScanned = (await Promise.all(
            shipmentReceiptsAfterAdd.map(async (shipmentReceipt: any) => {
                const freightInfos = await warehouseReceiptDB.getFreightInfosByReceipt(
                    conn,
                    Number(shipmentReceipt.receiptId)
                );
                return hasAllFreightScanned(freightInfos);
            })
        )).every(Boolean);
        const shipmentTotals = shipmentReceiptsAfterAdd.reduce(
            (totals, receipt: any) => ({
                pieces: totals.pieces + (Number(receipt.piecesOnReceipt) || 0),
                weight: totals.weight + (Number(receipt.reWeight) || 0),
            }),
            { pieces: 0, weight: 0 }
        );

        await shipmentDB.updateShipment(
            conn,
            shipmentId,
            {
                pieces: shipmentTotals.pieces,
                weight: shipmentTotals.weight,
                isScanned: allShipmentReceiptsScanned ? "Y" : "N",
            },
            userId
        );

        await conn.commit();
        const updatedShipment = await getShipmentById(conn, shipmentId);
        if (!updatedShipment) throw new Error("Shipment could not be loaded after adding the warehouse receipt");
        return updatedShipment;
    } catch (error) {
        await conn.rollback();
        throw error;
    }
}

export async function removeReceiptFromShipment(conn: Connection, shipmentId: number, receiptId: number, userId: number): Promise<WarehouseShipmentWithRelations> {
    if (!(await shipmentDB.getShipmentById(conn, shipmentId))) {
        throwValidationError(`Shipment with id ${shipmentId} was not found.`);
    }

    const existingReceipts = await shipmentDB.getReceiptsByShipmentId(conn, shipmentId);
    if (!existingReceipts.some(receipt => receipt.receiptId === receiptId)) {
        throwValidationError(`Warehouse receipt with id ${receiptId} is not linked to shipment ${shipmentId}.`);
    }

    try {
        await conn.beginTransaction();
        await shipmentDB.removeReceiptFromShipment(conn, shipmentId, receiptId);
        await warehouseReceiptDB.updateWarehouseReceipt(conn, receiptId, { status: "ON_HAND", updatedBy: userId });

        const shipmentReceiptsAfterRemove = await shipmentDB.getReceiptsByShipmentId(conn, shipmentId);
        const allShipmentReceiptsScanned = (await Promise.all(
            shipmentReceiptsAfterRemove.map(async (shipmentReceipt: any) => {
                const freightInfos = await warehouseReceiptDB.getFreightInfosByReceipt(
                    conn,
                    Number(shipmentReceipt.receiptId)
                );
                return hasAllFreightScanned(freightInfos);
            })
        )).every(Boolean);
        const shipmentTotals = shipmentReceiptsAfterRemove.reduce(
            (totals, receipt: any) => ({
                pieces: totals.pieces + (Number(receipt.piecesOnReceipt) || 0),
                weight: totals.weight + (Number(receipt.reWeight) || 0),
            }),
            { pieces: 0, weight: 0 }
        );

        await shipmentDB.updateShipment(
            conn,
            shipmentId,
            {
                pieces: shipmentTotals.pieces,
                weight: shipmentTotals.weight,
                isScanned: allShipmentReceiptsScanned ? "Y" : "N",
            },
            userId
        );

        await conn.commit();
        const shipment = await getShipmentById(conn, shipmentId);
        if (!shipment) throw new Error("Shipment could not be loaded after removing the warehouse receipt");
        return shipment;
    } catch (error) {
        await conn.rollback();
        throw error;
    }
}

export async function updateShipmentPickupEntryNumber(
    conn: Connection,
    shipmentId: number,
    pickupEntryNumber: string | null,
    userId: number
): Promise<WarehouseShipmentWithRelations | null> {
    const existingShipment = await shipmentDB.getShipmentById(conn, shipmentId);
    if (!existingShipment) {
        return null;
    }

    try {
        await conn.beginTransaction();
        await shipmentDB.updateShipment(conn, shipmentId, { pickupEntryNumber }, userId);

        const updatedShipment = await getShipmentById(conn, shipmentId);
        if (!updatedShipment) {
            throw new Error("Shipment could not be loaded after updating the pickup entry number");
        }

        await conn.commit();
        return updatedShipment;
    } catch (error) {
        await conn.rollback();
        throw error;
    }
}

export async function getShipmentById(conn: Connection, shipmentId: number, dataScope?: DataScope): Promise<WarehouseShipmentWithRelations | null> {
    const shipment = await shipmentDB.getShipmentById(conn, shipmentId, dataScope);
    if (!shipment) {
        return null;
    }

    const [containers, images, receipts] = await Promise.all([
        shipmentDB.getContainersByShipmentId(conn, shipmentId),
        shipmentDB.getShipmentImagesByShipmentId(conn, shipmentId),
        shipmentDB.getReceiptsByShipmentId(conn, shipmentId),
    ]);

    const receiptsById = new Map(receipts.map((receipt) => [Number(receipt.receiptId), receipt]));
    const childrenByParentId = new Map<number, any[]>();
    const orphanedChildren: any[] = [];
    const parentReceipts: any[] = [];

    for (const receipt of receipts) {
        const parentReceiptId = Number(receipt.parentReceipt);

        if (!Number.isFinite(parentReceiptId) || parentReceiptId <= 0) {
            parentReceipts.push(receipt);
            continue;
        }

        const children = childrenByParentId.get(parentReceiptId) ?? [];
        children.push(receipt);
        childrenByParentId.set(parentReceiptId, children);

        if (!receiptsById.has(parentReceiptId)) {
            orphanedChildren.push(receipt);
        }
    }

    const orderedReceipts: any[] = [];
    for (const parentReceipt of parentReceipts) {
        orderedReceipts.push(parentReceipt);
        orderedReceipts.push(...(childrenByParentId.get(Number(parentReceipt.receiptId)) ?? []));
    }

    orderedReceipts.push(...orphanedChildren);


    await Promise.all(orderedReceipts.map(async (receipt) => {
        const freightInfo = await warehouseReceiptDB.getFreightInfosByReceipt(conn, receipt.receiptId);
        console.log("Freight info for receiptId", receipt.receiptId, freightInfo);
        const scannedItems = freightInfo.filter(f => f.isScanned === 'Y');
        const unscannedItems = freightInfo.filter(f => f.isScanned === 'N' || f.isScanned === null || f.isScanned === undefined);
        // (receipt as any).freightInfo = freightInfo;
        (receipt as any).freightSummary = {
            total: freightInfo.length,
            scanned: scannedItems.length,
            unscanned: unscannedItems.length,
            scannedItems: scannedItems,
            unscannedItems: unscannedItems,
        };
    }));


    return {
        ...shipment,
        containers,
        images,
        receipts: orderedReceipts,
    } as WarehouseShipmentWithRelations;
}

export async function uploadShipmentImages(
    conn: Connection,
    shipmentId: number,
    imagePaths: string[]
): Promise<any[]> {
    const shipment = await shipmentDB.getShipmentById(conn, shipmentId);
    if (!shipment) {
        const error = new Error(`Shipment with ID ${shipmentId} not found.`) as Error & { statusCode?: number };
        error.name = "NotFoundError";
        error.statusCode = 404;
        throw error;
    }
    if (imagePaths.length === 0) {
        throwValidationError("At least one image file is required.");
    }

    await conn.beginTransaction();
    try {
        const images = [];
        for (const imagePath of imagePaths) {
            images.push(await shipmentDB.createShipmentImage(conn, shipmentId, imagePath));
        }
        await conn.commit();
        return images;
    } catch (error) {
        await conn.rollback();
        throw error;
    }
}

export async function deleteShipmentImage(
    conn: Connection,
    shipmentId: number,
    imageId: number
): Promise<WarehouseShipmentWithRelations> {
    const image = await shipmentDB.getShipmentImageById(conn, shipmentId, imageId);
    if (!image) {
        const error = new Error(`Image ${imageId} was not found for shipment ${shipmentId}.`) as Error & { statusCode?: number };
        error.name = "NotFoundError";
        error.statusCode = 404;
        throw error;
    }

    const imagePath = String(image.imagePath ?? "");
    const prefix = "/api/uploads/shipment/images/";
    let filename: string;
    if (imagePath.startsWith(prefix)) {
        try {
            filename = decodeURIComponent(imagePath.slice(prefix.length));
        } catch {
            throw new Error("Stored shipment image path is invalid.");
        }
    } else {
        filename = imagePath;
    }
    if (!filename || filename !== path.basename(filename) || filename.includes("/") || filename.includes("\\")) {
        throw new Error("Stored shipment image path is invalid.");
    }

    const imageDirectory = ensureUploadDirExists(UPLOAD_PATHS.shipment.images);
    const filePath = path.resolve(imageDirectory, filename);
    if (path.dirname(filePath) !== path.resolve(imageDirectory)) {
        throw new Error("Stored shipment image path is invalid.");
    }

    await conn.beginTransaction();
    try {
        await shipmentDB.deleteShipmentImage(conn, shipmentId, imageId);
        await conn.commit();
    } catch (error) {
        await conn.rollback();
        throw error;
    }

    try {
        await fs.promises.unlink(filePath);
    } catch (error: any) {
        if (error.code !== "ENOENT") {
            throw error;
        }
    }

    const shipment = await getShipmentById(conn, shipmentId);
    if (!shipment) {
        throw new Error(`Shipment with ID ${shipmentId} could not be loaded after deleting the image.`);
    }
    return shipment;
}

export async function getShipmentByIdForPickup(conn: Connection, shipmentId: number, dataScope?: DataScope): Promise<ShipmentResposeForPickup | null> {

    const shipment = await shipmentDB.getShipmentByIdForPickup(conn, shipmentId, dataScope);
    if (!shipment) {
        return null;
    }

    return {
        entryDetails: {
            shipmentId: shipment.shipmentId,
            barcodeNumber: shipment.barcodeNumber ?? "",
            shipmentType: shipment.shipmentType,
            booking: shipment.booking ?? "",
            customerRefNumber: shipment.customerRefNumber ?? "",
            additionalRefNumber: shipment.additionalRefNumber ?? "",
        },
        customerDetails: {
            customerId: Number(shipment.customerId),
            customerName: shipment.customerName ?? "",
            stationId: Number(shipment.stationId),
            stationName: shipment.stationName ?? "",
            stationRMAccountNumber: shipment.stationRMAccountNumber ?? "",
            stationAddressLine1: shipment.stationAddressLine1 ?? "",
            stationAddressLine2: shipment.stationAddressLine2 ?? "",
            stationCity: shipment.stationCity ?? "",
            stationState: shipment.stationState ?? "",
            stationZipCode: shipment.stationZipCode ?? "",
            stationPhoneNumber: shipment.stationPhoneNumber ?? "",
        },
        shipmentDetails: {
            consigneeId: Number(shipment.consigneeId),
            airlineCode: shipment.airlineCode ?? "",
            airBillNumber: shipment.airBillNumber ?? "",
            pieces: Number(shipment.pieces),
            weight: Number(shipment.weight),
        },
    };

}

export async function listShipments(
    conn: Connection,
    filters: { barcodeNumber?: string; page?: number; pageSize?: number; scanned?: boolean; pickup?: boolean; shipped?: boolean, request?: boolean, canceled?: boolean, shipmentType?: string, customerId?: string, stationId?: string, consigneeId?: string, airBillNumber?: string, consigneeForOcean?: string; container?: string, booking?: string, destination?: string, customerRefNumber?: string },
    dataScope?: DataScope,
): Promise<{ data: WarehouseShipmentWithRelations[]; total: number; page: number; pageSize: number; countList: { air: number; fcl: number; lcl: number } }> {
    const page = filters.page ?? 1;
    const pageSize = filters.pageSize ?? 10;
    const shipments = await shipmentDB.listShipments(conn, filters, dataScope);
    const total = await shipmentDB.countShipments(conn, filters, dataScope);
    const countList = await shipmentDB.getCountOfShipments(conn, dataScope);

    const data: WarehouseShipmentWithRelations[] = [];
    for (const shipment of shipments) {
        const record = await getShipmentById(conn, shipment.shipmentId);
        if (record) {
            data.push(record);
        }
    }

    return { data, total, page, pageSize, countList };
}

export async function exportShipmentsToSpreadsheetService(
    conn: Connection,
    filters: { barcodeNumber?: string; scanned?: boolean; pickup?: boolean; shipped?: boolean; request?: boolean; canceled?: boolean; shipmentType?: string; customerId?: string; stationId?: string; consigneeId?: string; airBillNumber?: string; consigneeForOcean?: string; container?: string; booking?: string; destination?: string; customerRefNumber?: string },
    dataScope?: DataScope,
) {
    const shipmentIds = await shipmentDB.listShipments(conn, { ...filters, exportAll: true }, dataScope);
    if (shipmentIds.length === 0) {
        throw new Error("No Record Found");
    }

    const shipments: any[] = [];
    for (const { shipmentId } of shipmentIds) {
        const shipment = await shipmentDB.getShipmentById(conn, Number(shipmentId));
        if (!shipment) continue;
        shipments.push(shipment);
    }

    const workbook = new ExcelJS.Workbook();
    const shipmentWorksheet = workbook.addWorksheet("Shipments");
    const shipmentRows = await Promise.all(shipments.map(async (shipment) => {
        const shipmentId = Number(shipment.shipmentId);
        const containers = await shipmentDB.getContainersByShipmentId(conn, shipmentId);
        const stationName = shipment.shipmentType === "OCEAN_FCL" && String(shipment.stationScope).toUpperCase() === "ALL"
            ? (await customerDB.getStationDropdown(conn, Number(shipment.customerId), "", true))
                .map((station) => station.stationName)
                .join(", ")
            : shipment.stationName ?? "";
        const showContainerColumn = shipment.shipmentType === "AIR" || shipment.shipmentType === "OCEAN_FCL";
        const rowCount = Math.max(containers.length, 1);

        return Array.from({ length: rowCount }, (_, index) => {
            const firstRow = index === 0;

            return {
                shipmentType: firstRow ? shipment.shipmentType ?? "" : "",
                barcodeNumber: firstRow ? shipment.barcodeNumber ?? "" : "",
                customerName: firstRow ? shipment.customerName ?? "" : "",
                stationName: firstRow ? stationName : "",
                consignee: firstRow ? shipment.airlineName ?? shipment.consigneeForOcean ?? "" : "",
                airBillNumber: firstRow && shipment.shipmentType === "AIR" ? shipment.airBillNumber ?? "" : "",
                booking: firstRow ? shipment.booking ?? "" : "",
                customerRefNumber: firstRow ? shipment.customerRefNumber ?? "" : "",
                additionalRefNumber: firstRow ? shipment.additionalRefNumber ?? "" : "",
                destination: firstRow && shipment.shipmentType === "OCEAN_FCL" ? shipment.destination ?? "" : "",
                pieces: firstRow ? shipment.pieces ?? "" : "",
                weight: firstRow ? shipment.weight ?? "" : "",
                createdAt: firstRow && shipment.createdAt ? new Date(shipment.createdAt).toLocaleDateString() : "",
                pickupEntryNumber: firstRow ? shipment.pickupEntryNumber ?? "" : "",
                container: showContainerColumn ? containers[index]?.container ?? "" : "",
            };
        });
    }));

    const receiptRows = await Promise.all(shipments.map(async (shipment) => {
        const receipts = await shipmentDB.getReceiptsByShipmentId(conn, Number(shipment.shipmentId));
        const rows = await Promise.all(receipts.map(async (receipt) => {
            const [warehouseReceipt, freightInformation] = await Promise.all([
                warehouseReceiptDB.getWarehouseReceiptById(conn, Number(receipt.receiptId)),
                warehouseReceiptDB.getFreightInfosByReceipt(conn, Number(receipt.receiptId)),
            ]);
            const freightRows = freightInformation.length > 0 ? freightInformation : [null];

            return freightRows.map((freight: any, index) => ({
                shipmentBarcodeNumber: shipment.barcodeNumber ?? "",
                receiptNumber: index === 0 ? warehouseReceipt?.receiptNumber ?? receipt.receiptNumber ?? "" : "",
                customerName: index === 0 ? warehouseReceipt?.customerName ?? "" : "",
                stationName: index === 0 ? warehouseReceipt?.stationName ?? "" : "",
                carrierName: index === 0 ? warehouseReceipt?.carrierName ?? "" : "",
                location: index === 0 ? warehouseReceipt?.location ?? "" : "",
                proNumber: index === 0 ? warehouseReceipt?.proNumber ?? "" : "",
                destination: index === 0 ? warehouseReceipt?.destination ?? "" : "",
                createdDate: index === 0 && warehouseReceipt?.createdAt ? new Date(warehouseReceipt.createdAt).toLocaleDateString() : "",
                onHandDate: index === 0 && warehouseReceipt?.onHandDate ? new Date(warehouseReceipt.onHandDate).toLocaleDateString() : "",
                status: index === 0 ? warehouseReceipt?.status ?? "" : "",
                idVerification: index === 0 ? warehouseReceipt?.verificationId ?? "" : "",
                shipper: index === 0 ? warehouseReceipt?.shipper ?? "" : "",
                packageId: index === 0 ? warehouseReceipt?.packageId ?? "" : "",
                customerRefNumber: index === 0 ? warehouseReceipt?.customerRefNumber ?? "" : "",
                hazmat: index === 0 ? (() => {
                    const value = warehouseReceipt?.hazMat ?? "";
                    if (typeof value === "string") {
                        const normalized = value.trim().toUpperCase();
                        if (normalized === "Y") return "Yes";
                        if (normalized === "N") return "No";
                    }
                    return value;
                })() : "",
                pieces: freight?.pieces ?? "",
                type: freight?.type ?? "",
                length: freight?.length ?? "",
                width: freight?.width ?? "",
                height: freight?.height ?? "",
                weight: freight?.weight ?? "",
            }));
        }));

        return rows.flat();
    }));

    const shipmentType = String(filters.shipmentType ?? "").toUpperCase();
    const columns: Partial<ExcelJS.Column>[] = [
        { header: "Shipment Type", key: "shipmentType", width: 15 },
        { header: "Barcode Number", key: "barcodeNumber", width: 24 },
        { header: "Customer", key: "customerName", width: 30 },
        { header: "Station", key: "stationName", width: 25 },
        { header: "Consignee", key: "consignee", width: 30 },
    ];
    if (!shipmentType || shipmentType === "AIR") {
        columns.push({ header: "Air Bill Number", key: "airBillNumber", width: 22 });
    }
    columns.push(
        { header: "Booking", key: "booking", width: 22 },
        { header: "Customer Reference", key: "customerRefNumber", width: 24 },
        { header: "Additional Reference", key: "additionalRefNumber", width: 24 }
    );
    if (!shipmentType || shipmentType === "OCEAN_FCL") {
        columns.push({ header: "Destination", key: "destination", width: 24 });
    }
    columns.push(
        { header: "Pieces", key: "pieces", width: 12 },
        { header: "Weight", key: "weight", width: 12 },
        { header: "Created Date", key: "createdAt", width: 20 },
        { header: "Pickup Entry Number", key: "pickupEntryNumber", width: 22 }
    );
    if (!shipmentType || shipmentType === "AIR" || shipmentType === "OCEAN_FCL") {
        columns.push({ header: "Container", key: "container", width: 22 });
    }
    shipmentWorksheet.columns = columns;
    shipmentWorksheet.addRows(shipmentRows.flat());

    const receiptWorksheet = workbook.addWorksheet("Warehouse Receipts");
    receiptWorksheet.columns = [
        { header: "Shipment Barcode Number", key: "shipmentBarcodeNumber", width: 24 },
        { header: "Warehouse Receipt ID", key: "receiptNumber", width: 20 },
        { header: "Customer Name", key: "customerName", width: 30 },
        { header: "Station Name", key: "stationName", width: 25 },
        { header: "Carrier", key: "carrierName", width: 20 },
        { header: "Location", key: "location", width: 20 },
        { header: "Pro Number", key: "proNumber", width: 20 },
        { header: "Destination", key: "destination", width: 25 },
        { header: "Created Date", key: "createdDate", width: 20 },
        { header: "On Hand Date", key: "onHandDate", width: 24 },
        { header: "Status", key: "status", width: 15 },
        { header: "ID Verification Number", key: "idVerification", width: 25 },
        { header: "Shipper", key: "shipper", width: 25 },
        { header: "Package ID", key: "packageId", width: 25 },
        { header: "Customer Ref Number", key: "customerRefNumber", width: 25 },
        { header: "Hazmat", key: "hazmat", width: 15 },
        { header: "Pieces", key: "pieces", width: 15 },
        { header: "Type", key: "type", width: 15 },
        { header: "Length", key: "length", width: 15 },
        { header: "Width", key: "width", width: 15 },
        { header: "Height", key: "height", width: 15 },
        { header: "Weight", key: "weight", width: 15 },
    ];
    receiptWorksheet.addRows(receiptRows.flat());

    for (const worksheet of [shipmentWorksheet, receiptWorksheet]) {
        worksheet.getRow(1).font = { bold: true };
        worksheet.eachRow({ includeEmpty: true }, (row) => {
            row.eachCell({ includeEmpty: true }, (cell) => {
                cell.border = {
                    top: { style: "thin" },
                    left: { style: "thin" },
                    bottom: { style: "thin" },
                    right: { style: "thin" },
                };
            });
        });
    }

    return workbook;
}

function hasAllFreightScanned(freightInfos: Array<{ isScanned?: unknown }>): boolean {
    if (freightInfos.length === 0) {
        return true;
    }

    return freightInfos.every((freightInfo) => String(freightInfo.isScanned).toUpperCase() === "Y");
}

export async function scanFreight(conn: Connection, shipmentId: number, barcodeValue: string, userId: number) {
    const [receiptNumberPart, freightBarcodeValuePart] = barcodeValue
        .split("-")
        .map(part => part.trim())
        .filter(Boolean);

    const receiptNumber = Number(receiptNumberPart);
    const freightBarcodeValue = freightBarcodeValuePart ?? "";

    if (!receiptNumber || !freightBarcodeValue) {
        throwValidationError("Barcode value must be in the format receiptNumber-freightBarcodeValue.");
    }

    try {
        await conn.beginTransaction();

        console.log(`Scanning freight for shipmentId: ${shipmentId}, barcodeValue: ${barcodeValue}`);
        const receipt = await warehouseReceiptDB.getAllWarehouseReceiptByReceiptNumber(conn, receiptNumber);
        if (!receipt) {
            throwValidationError(`Receipt with number ${receiptNumber} was not found.`);
        }

        const shipment = await shipmentDB.getShipmentById(conn, shipmentId);
        if (!shipment) {
            throwValidationError(`Shipment with id ${shipmentId} was not found.`);
        }

        const shipmentReceipts = await shipmentDB.getReceiptsByShipmentId(conn, shipmentId);
        const isReceiptLinkedToShipment = shipmentReceipts.some((shipmentReceipt: any) => Number(shipmentReceipt.receiptId) === Number(receipt.receiptId));

        const isOceanFcl = String(shipment.shipmentType).toUpperCase() === "OCEAN_FCL";
        const manifestType = String(shipment.manifestType ?? "").trim().toUpperCase();
        const isDateRangeManifest = isOceanFcl && manifestType === "DATE_RANGE";
        let receiptLinkedThroughScan = false;

        if (!isReceiptLinkedToShipment && !isDateRangeManifest) {
            throwValidationError(`Receipt ${receiptNumber} is not associated with shipment ${shipmentId}.`);
        }

        if (isOceanFcl) {
            if (Number(receipt.customerId) !== Number(shipment.customerId)) {
                throwValidationError(`Receipt ${receiptNumber} does not belong to the shipment customer.`);
            }

            const shipmentDestination = String(shipment.destination ?? "").trim();
            const receiptDestination = String(receipt.destination ?? "").trim();
            if (receiptDestination && receiptDestination.toUpperCase() !== shipmentDestination.toUpperCase()) {
                throwValidationError(`Receipt ${receiptNumber} destination "${receiptDestination}" does not match shipment destination "${shipmentDestination}".`);
            }

            if (isDateRangeManifest) {
                validateCreatedAtDateRange(shipment, receipt);
            }

            if (!receiptDestination) {
                await syncReceiptDestinationForShipment(conn, shipment, receipt, userId);
            }

            if (!isReceiptLinkedToShipment) {
                await shipmentDB.addReceiptToShipment(conn, shipmentId, Number(receipt.receiptId));
                await warehouseReceiptDB.updateWarehouseReceipt(conn, Number(receipt.receiptId), {
                    status: "PREPARED",
                    updatedBy: userId,
                });
                emitAuditLog({
                    receiptNumber: receipt.receiptNumber,
                    receiptId: Number(receipt.receiptId),
                    proNumber: receipt.proNumber || undefined,
                    userId,
                    status: "PREPARED",
                    description: `Receipt ${receipt.receiptNumber} was linked to shipment ${shipment.barcodeNumber} through the freight scan process.`,
                    level: "INFO",
                });
                shipmentReceipts.push({ receiptId: Number(receipt.receiptId) });
                receiptLinkedThroughScan = true;
            }
        }

        const matchedFreight = await warehouseReceiptDB.getFreightInfoForScanByBarcode(
            conn,
            receipt.receiptId,
            freightBarcodeValue
        );

        if (!matchedFreight) {
            throwValidationError(`Freight barcode "${freightBarcodeValue}" was not found for receipt ${receiptNumber}.`);
        }

        if (matchedFreight.freightId === null) {
            throwValidationError(`Freight barcode "${freightBarcodeValue}" was not found for receipt ${receiptNumber}.`);
        }

        const markedAsScanned = await warehouseReceiptDB.markFreightAsScanned(conn, matchedFreight.freightId);
        if (!markedAsScanned) {
            throwValidationError("Item already scanned");
        }

        emitAuditLog({
            receiptNumber: receipt.receiptNumber,
            receiptId: Number(receipt.receiptId),
            proNumber: receipt.proNumber || undefined,
            userId,
            status: "SCANNED",
            description: `Freight ${freightBarcodeValue} was scanned for receipt ${receipt.receiptNumber} on shipment ${shipment.barcodeNumber ?? shipmentId}.`,
            level: "INFO",
        });

        const currentReceiptFullyScanned = !(await warehouseReceiptDB.hasUnscannedFreightByReceipt(conn, receipt.receiptId));

        if (currentReceiptFullyScanned) {
            await warehouseReceiptDB.updateWarehouseReceipt(conn, Number(receipt.receiptId), { status: "SCANNED" });
        }

        const allShipmentsReceiptsScanned = !(await shipmentDB.hasUnscannedFreightByShipment(conn, shipmentId));

        if (allShipmentsReceiptsScanned) {
            await shipmentDB.updateShipment(conn, shipmentId, { isScanned: "Y" }, userId);
        }

        const record = await getShipmentById(conn, shipmentId);

        await conn.commit();

        return record; // Return the updated shipment record after scanning the freight


    } catch (error) {
        await conn.rollback();
        console.error("Error occurred while scanning freight:", error);
        throw error;
    }
}

export async function unscanFreight(conn: Connection, shipmentId: number, barcodeValue: string, userId: number) {
    const [receiptNumberPart, freightBarcodeValuePart] = barcodeValue
        .split("-")
        .map(part => part.trim())
        .filter(Boolean);

    const receiptNumber = Number(receiptNumberPart);
    const freightBarcodeValue = freightBarcodeValuePart ?? "";

    if (!receiptNumber || !freightBarcodeValue) {
        throwValidationError("Barcode value must be in the format receiptNumber-freightBarcodeValue.");
    }

    try {
        await conn.beginTransaction();

        console.log(`Un-scanning freight for shipmentId: ${shipmentId}, barcodeValue: ${barcodeValue}`);
        const receipt = await warehouseReceiptDB.getAllWarehouseReceiptByReceiptNumber(conn, receiptNumber);
        if (!receipt) {
            throwValidationError(`Receipt with number ${receiptNumber} was not found.`);
        }

        const shipment = await shipmentDB.getShipmentById(conn, shipmentId);
        if (!shipment) {
            throwValidationError(`Shipment with id ${shipmentId} was not found.`);
        }

        const shipmentReceipts = await shipmentDB.getReceiptsByShipmentId(conn, shipmentId);
        const isReceiptLinkedToShipment = shipmentReceipts.some((shipmentReceipt: any) => Number(shipmentReceipt.receiptId) === Number(receipt.receiptId));
        if (!isReceiptLinkedToShipment) {
            throwValidationError(`Receipt ${receiptNumber} is not associated with shipment ${shipmentId}.`);
        }

        const freightInfos = await warehouseReceiptDB.getFreightInfosForScanByReceipt(conn, receipt.receiptId);
        const matchedFreight = freightInfos.find((freightInfo: any) => {
            const existingBarcode = normalizeBarcodeNumber(freightInfo.freightBarcodeValue);
            const incomingBarcode = normalizeBarcodeNumber(freightBarcodeValue);
            return existingBarcode && incomingBarcode && existingBarcode.toUpperCase() === incomingBarcode.toUpperCase();
        });

        if (!matchedFreight) {
            throwValidationError(`Freight barcode "${freightBarcodeValue}" was not found for receipt ${receiptNumber}.`);
        }

        if (String(matchedFreight.isScanned).toUpperCase() !== "Y") {
            throwValidationError("Item is not scanned");
        }

        await warehouseReceiptDB.updateFreightInfo(conn, Number(matchedFreight.freightId), { isScanned: "N" });

        emitAuditLog({
            receiptNumber: receipt.receiptNumber,
            receiptId: Number(receipt.receiptId),
            proNumber: receipt.proNumber || undefined,
            userId,
            status: "PREPARED",
            description: `Freight ${freightBarcodeValue} was un-scanned for receipt ${receipt.receiptNumber} on shipment ${shipment.barcodeNumber ?? shipmentId}.`,
            level: "INFO",
        });

        const receiptFreightInfos = await warehouseReceiptDB.getFreightInfosByReceipt(conn, receipt.receiptId);
        const currentReceiptFullyScanned = hasAllFreightScanned(receiptFreightInfos);

        if (!currentReceiptFullyScanned) {
            await warehouseReceiptDB.updateWarehouseReceipt(conn, Number(receipt.receiptId), { status: "PREPARED" });
        }

        const allShipmentsReceiptsScanned = (await Promise.all(shipmentReceipts.map(async (shipmentReceipt: any) => {
            const receiptId = Number(shipmentReceipt.receiptId);
            const shipmentReceiptFreightInfos = await warehouseReceiptDB.getFreightInfosByReceipt(conn, receiptId);
            return hasAllFreightScanned(shipmentReceiptFreightInfos);
        }))).every(Boolean);

        if (!allShipmentsReceiptsScanned) {
            await shipmentDB.updateShipment(conn, shipmentId, { isScanned: "N" }, userId);
        }

        const record = await getShipmentById(conn, shipmentId);

        await conn.commit();

        return record;

    } catch (error) {
        await conn.rollback();
        console.error("Error occurred while un-scanning freight:", error);
        throw error;
    }
}

export async function signOffShipment(conn: Connection, shipmentId: number, userId: number) {
    const existingShipment = await shipmentDB.getShipmentById(conn, shipmentId);

    if (!existingShipment) {
        throwValidationError(`Shipment with id ${shipmentId} was not found.`);
    }

    try {
        await conn.beginTransaction();

        const shipmentReceipts = await shipmentDB.getReceiptsByShipmentId(conn, shipmentId);
        const partialScanned: number[] = [];
        const fullyUnscanned: number[] = [];
        const fullyScanned: number[] = [];

        for (const receipt of shipmentReceipts) {
            const receiptId = Number((receipt as any).receiptId);
            const freightInfos = await warehouseReceiptDB.getFreightInfosByReceipt(conn, receiptId);

            const scannedCount = freightInfos.filter(f => String((f as any).isScanned).toUpperCase() === 'Y').length;
            const unscannedCount = freightInfos.filter(f => String((f as any).isScanned).toUpperCase() !== 'Y').length;

            if (scannedCount > 0 && unscannedCount > 0) {
                // partially scanned
                partialScanned.push(receiptId);
            } else if (scannedCount === 0 && unscannedCount > 0) {
                // fully unscanned
                fullyUnscanned.push(receiptId);
            } else if (scannedCount > 0 && unscannedCount === 0) {
                fullyScanned.push(receiptId);
            }
        }

        if (partialScanned.length > 0) {
            throwValidationError(`Cannot sign off while some receipts are partially scanned. Partial receipts: ${partialScanned.join(", ")}`);
        }

        for (const receiptId of fullyScanned) {
            await warehouseReceiptDB.updateWarehouseReceipt(conn, receiptId, { status: 'SHIPPED', updatedBy: userId });

            try {
                const wh = await warehouseReceiptDB.getWarehouseReceiptById(conn, receiptId);
                if (wh) {
                    emitAuditLog({
                        receiptNumber: wh.receiptNumber,
                        receiptId: Number(receiptId),
                        proNumber: (wh as any)?.proNumber || undefined,
                        userId,
                        status: 'SHIPPED',
                        description: `Receipt ${wh.receiptNumber} was moved to SHIPPED during sign-off because all freight was scanned. Shipment barcode: ${existingShipment.barcodeNumber}.`,
                        level: 'INFO'
                    });
                }
            } catch (err) {
                console.warn(`Failed to emit audit log for shipped receipt ${receiptId}:`, err);
            }
        }


        // Move fully unscanned receipts to ON_HAND, unlink them from the shipment, and emit audit logs
        for (const receiptId of fullyUnscanned) {
            await warehouseReceiptDB.updateWarehouseReceipt(conn, receiptId, { status: 'ON_HAND', updatedBy: userId });

            try {
                const wh = await warehouseReceiptDB.getWarehouseReceiptById(conn, receiptId);
                if (wh) {
                    emitAuditLog({
                        receiptNumber: wh.receiptNumber,
                        receiptId: Number(receiptId),
                        proNumber: (wh as any)?.proNumber || undefined,
                        userId,
                        status: 'ON_HAND',
                        description: `Receipt ${wh.receiptNumber} was moved to ON_HAND during sign-off because it contained no scanned freight. Shipment barcode: ${existingShipment.barcodeNumber}.`,
                        level: 'INFO'
                    });
                }
            } catch (err) {
                console.warn(`Failed to emit audit log for receipt ${receiptId}:`, err);
            }
        }

        // Re-map shipment receipts to exclude those moved to ON_HAND
        const remainingReceiptIds = shipmentReceipts
            .map(r => Number(r.receiptId))
            .filter(id => !fullyUnscanned.includes(id));

        await shipmentDB.replaceReceipts(conn, shipmentId, remainingReceiptIds.map(id => ({ receiptId: id })));

        // Recalculate shipment pieces and weight based on remaining receipts
        let totalPieces = 0;
        let totalWeight = 0;
        for (const rid of remainingReceiptIds) {
            const wh = await warehouseReceiptDB.getWarehouseReceiptById(conn, rid);
            if (wh) {
                totalPieces += Number(wh.piecesOnReceipt) || 0;
                totalWeight += Number(wh.reWeight) || 0;
            }
        }

        await shipmentDB.updateShipment(conn, shipmentId, { pieces: totalPieces, weight: totalWeight }, userId);

        // Check whether all remaining receipts are fully scanned
        let allRemainingScanned = true;
        for (const rid of remainingReceiptIds) {
            const infos = await warehouseReceiptDB.getFreightInfosByReceipt(conn, rid);
            if (!hasAllFreightScanned(infos)) {
                allRemainingScanned = false;
                break;
            }
        }

        // If all remaining receipts are scanned (or none remain), mark shipment scanned+shipped and approve completion
        if (allRemainingScanned) {
            await shipmentDB.updateShipment(conn, shipmentId, {
                isScanned: 'Y',
                isShipped: 'Y',
                ...(String(existingShipment.shipmentType).toUpperCase() === 'OCEAN_LCL' ? { pickupEntry: 'Y' } : {}),
            }, userId);
            await shipmentDB.approveShipmentCompletion(conn, shipmentId, userId, 'APPROVED');
        }

        const record = await getShipmentById(conn, shipmentId);

        await conn.commit();

        return record;
    } catch (error) {
        await conn.rollback();
        throw error;
    }
}

export async function shipmentSplitApproval(conn: Connection, shipmentId: number, userId: number) {
    const existingShipment = await shipmentDB.getShipmentById(conn, shipmentId);

    if (!existingShipment) {
        throwValidationError(`Shipment with id ${shipmentId} was not found.`);
    }

    try {
        await conn.beginTransaction();

        const shipmentReceipts = await shipmentDB.getReceiptsByShipmentId(conn, shipmentId);

        // Collect current receipt ids so we can re-map them after potential splits
        const currentReceiptIds = shipmentReceipts.map(r => Number(r.receiptId));

        for (const receiptRef of shipmentReceipts) {
            const receiptId = Number(receiptRef.receiptId);

            const freightInfos = await warehouseReceiptDB.getFreightInfosByReceipt(conn, receiptId);

            const scannedItems = freightInfos.filter(f => String(f.isScanned).toUpperCase() === 'Y');
            const unscannedItems = freightInfos.filter(f => String(f.isScanned).toUpperCase() !== 'Y');

            // No split required when fully scanned or fully unscanned
            if (scannedItems.length === 0 || unscannedItems.length === 0) {
                continue;
            }

            // Partial scan -> split the receipt
            const originalReceipt = await warehouseReceiptDB.getWarehouseReceiptById(conn, receiptId);
            if (!originalReceipt) continue;

            // Create a temp receipt to reserve a receipt number, then build payload for new receipt
            const tempReceiptPayload: any = {
                verificationId: originalReceipt.verificationId ?? null,
                receiptDate: originalReceipt.receiptDate,
                shipper: originalReceipt.shipper ?? '',
                customerId: Number(originalReceipt.customerId),
                stationId: Number(originalReceipt.stationId),
                carrierId: Number(originalReceipt.carrierId),
                createdBy: userId,
                status: 'ON_HAND',
                destination: originalReceipt.destination ?? null,
                proNumber: originalReceipt.proNumber ?? null,
                packageId: originalReceipt.packageId ?? null,
                location: originalReceipt.location ?? null,
                receivedBy: originalReceipt.receivedBy ?? null,
            };

            const reservedReceiptNumber = await warehouseReceiptDB.createWarehouseReceiptTemp(conn, tempReceiptPayload);

            const entityId = await entityDB.createWarehouseEntity(conn, 'WAREHOUSE_RECEIPT', reservedReceiptNumber.toString());

            console.log("Created warehouse entity with ID:", entityId);

            const noteThreadId = await noteDB.createWarehouseNoteThread(conn, entityId, userId);

            // Build payload for new receipt (copy most fields from original)
            const newReceiptPayload: any = {
                receiptNumber: reservedReceiptNumber,
                receiptDate: originalReceipt.receiptDate,
                receivedBy: originalReceipt.receivedBy,
                location: originalReceipt.location,
                labelCount: originalReceipt.labelCount ?? 0,
                shipper: originalReceipt.shipper ?? '',
                customerId: Number(originalReceipt.customerId),
                stationId: Number(originalReceipt.stationId),
                verificationId: originalReceipt.verificationId ?? null,
                createdBy: userId,
                createdAt: originalReceipt.createdAt,
                carrierId: Number(originalReceipt.carrierId),
                piecesInland: originalReceipt.piecesInland != null ? Number(originalReceipt.piecesInland) : 0,
                weightInland: originalReceipt.weightInland != null ? Number(originalReceipt.weightInland) : 0,
                cubicMeter: originalReceipt.cubicMeter ?? null,
                reWeight: originalReceipt.reWeight ?? null,
                piecesOnReceipt: originalReceipt.piecesOnReceipt ?? null,
                proNumber: originalReceipt.proNumber ?? null,
                status: 'PREPARED',
                entityId: entityId ?? null,
                noteThreadId: noteThreadId ?? null,
                invoiceNumber: originalReceipt.invoiceNumber ?? null,
                poNumber: originalReceipt.poNumber ?? null,
                customerRefNumber: originalReceipt.customerRefNumber ?? null,
                destination: originalReceipt.destination ?? null,
                packageId: originalReceipt.packageId ?? null,
                bandedSkid: originalReceipt.bandedSkid ?? 'N',
                shrinkWrappedSkid: originalReceipt.shrinkWrappedSkid ?? 'N',
                shtIppcSkid: originalReceipt.shtIppcSkid ?? 'N',
                plasticSkid: originalReceipt.plasticSkid ?? 'N',
                freightCondition: originalReceipt.freightCondition ?? 'N',
                documents: originalReceipt.documents ?? 'N',
                handlingDescription: originalReceipt.handlingDescription ?? null,
                hazMat: originalReceipt.hazMat ?? 'N',
                originalDgd: originalReceipt.originalDgd ?? 'N',
                unNumber: originalReceipt.unNumber ?? null,
                class: originalReceipt.class ?? null,
                properShippingName: originalReceipt.properShippingName ?? null,
                hazardousDescription: originalReceipt.hazardousDescription ?? null,
                receiptType: originalReceipt.receiptType ?? 'Regular',
                notes: originalReceipt.notes ?? null,
                accountOnHold: originalReceipt.accountOnHold ?? 'N',
                sendToTellSystem: originalReceipt.sendToTellSystem ?? 'N',
                hasFlatRate: originalReceipt.hasFlatRate ?? 'N',
                parentReceipt: originalReceipt.receiptId ?? null,
                onHandDate: originalReceipt.onHandDate ?? null,
            };

            const newReceiptId = await warehouseReceiptDB.createWarehouseReceipt(conn, newReceiptPayload);



            console.log(`Split receipt ${receiptId} into new receipt ${newReceiptId} (number ${reservedReceiptNumber})`);

            // Emit audit log for creation of the new (split) receipt
            try {
                emitAuditLog({
                    receiptNumber: reservedReceiptNumber,
                    receiptId: Number(newReceiptId),
                    proNumber: originalReceipt.proNumber || undefined,
                    userId,
                    status: 'PREPARED',
                    description: `Receipt ${reservedReceiptNumber} was created from a split of receipt ${originalReceipt.receiptNumber} during shipment split approval. Shipment barcode: ${existingShipment.barcodeNumber}.`,
                    level: 'INFO'
                });
            } catch (err) {
                console.warn('Failed to emit audit log for new split receipt:', err);
            }

            // Move unscanned freight items to the new receipt
            for (const [freightIndex, unf] of unscannedItems.entries()) {
                const freightCreate = {
                    receiptId: newReceiptId,
                    pieces: unf.pieces ?? null,
                    type: (unf as any).type ?? null,
                    length: (unf as any).length ?? null,
                    width: (unf as any).width ?? null,
                    height: (unf as any).height ?? null,
                    weight: (unf as any).weight ?? null,
                    cubicMeter: (unf as any).cubicMeter ?? null,
                    freightBarcodeValue: `FRT${freightIndex + 1}`,
                };

                const createdFreightId = await warehouseReceiptDB.createFreightInfo(conn, freightCreate as any);

                // Move any freight images to the new freight record
                try {
                    const images = await warehouseReceiptDB.getFreightImages(conn, Number(unf.freightId));
                    for (const img of images) {
                        const path = (img as any).imagePath ?? (img as any).imageUrl ?? (img as any).filePath ?? null;
                        if (path) {
                            await warehouseReceiptDB.createFreightImage(conn, createdFreightId, path);
                        }
                    }

                    // Remove original freight images to avoid orphaned records after we delete the freight row
                    await warehouseReceiptDB.deleteFreightImagesByFreight(conn, Number(unf.freightId));
                } catch (err) {
                    // continue even if image migration fails for a specific item
                    console.warn(`Failed to migrate freight images for freightId ${unf.freightId}:`, err);
                }

                // Delete original freight info (we moved this item)
                await warehouseReceiptDB.deleteFreightInfo(conn, Number(unf.freightId));
            }

            // Recompute pieces/weight and cubic meter for original (scanned) and new receipt (unscanned)
            const remainingFreightForOriginal = await warehouseReceiptDB.getFreightInfosByReceipt(conn, receiptId);
            const newReceiptFreight = await warehouseReceiptDB.getFreightInfosByReceipt(conn, newReceiptId);

            const originalReWeight = remainingFreightForOriginal.reduce((sum, it) => sum + ((Number((it as any).pieces) || 0) * (Number((it as any).weight) || 0)), 0);
            const originalPiecesOnReceipt = remainingFreightForOriginal.reduce((sum, it) => sum + (Number((it as any).pieces) || 0), 0);
            const originalCubicMeter = remainingFreightForOriginal.reduce((sum, it) => sum + (Number((it as any).cubicMeter) || 0), 0);

            const newReWeight = newReceiptFreight.reduce((sum, it) => sum + ((Number((it as any).pieces) || 0) * (Number((it as any).weight) || 0)), 0);
            const newPiecesOnReceipt = newReceiptFreight.reduce((sum, it) => sum + (Number((it as any).pieces) || 0), 0);
            const newCubicMeter = newReceiptFreight.reduce((sum, it) => sum + (Number((it as any).cubicMeter) || 0), 0);

            const originalLabelCount = remainingFreightForOriginal.length;
            const newLabelCount = newReceiptFreight.length;

            // Update receipts with recalculated reWeight, cubicMeter, labelCount and statuses
            await warehouseReceiptDB.updateWarehouseReceipt(conn, receiptId, {
                reWeight: originalReWeight,
                cubicMeter: originalCubicMeter,
                labelCount: originalLabelCount,
                piecesOnReceipt: originalPiecesOnReceipt,
                status: remainingFreightForOriginal.length > 0 && remainingFreightForOriginal.every(fi => String((fi as any).isScanned).toUpperCase() === 'Y') ? 'SCANNED' : 'PREPARED',
                updatedBy: userId,
            });

            // Record the parent receipt after its unscanned freight is split out.
            try {
                emitAuditLog({
                    receiptNumber: originalReceipt.receiptNumber,
                    receiptId: Number(receiptId),
                    proNumber: originalReceipt.proNumber || undefined,
                    userId,
                    status: remainingFreightForOriginal.length > 0 && remainingFreightForOriginal.every(fi => String((fi as any).isScanned).toUpperCase() === 'Y') ? 'SCANNED' : 'PREPARED',
                    description: `Parent receipt ${originalReceipt.receiptNumber} was split during shipment split approval. ${unscannedItems.length} unscanned freight item(s) were moved to child receipt ${reservedReceiptNumber}; the parent retained ${remainingFreightForOriginal.length} freight item(s). Shipment barcode: ${existingShipment.barcodeNumber}.`,
                    level: 'INFO'
                });
            } catch (err) {
                console.warn('Failed to emit audit log for original receipt after split:', err);
            }

            await warehouseReceiptDB.updateWarehouseReceipt(conn, newReceiptId, {
                reWeight: newReWeight,
                cubicMeter: newCubicMeter,
                labelCount: newLabelCount,
                piecesOnReceipt: newPiecesOnReceipt,
                status: newReceiptFreight.length > 0 && newReceiptFreight.every(fi => String((fi as any).isScanned).toUpperCase() === 'Y') ? 'SCANNED' : 'PREPARED',
                updatedBy: userId,
            });

            // Emit audit log for new receipt after freight migration
            try {
                emitAuditLog({
                    receiptNumber: reservedReceiptNumber,
                    receiptId: Number(newReceiptId),
                    proNumber: originalReceipt.proNumber || undefined,
                    userId,
                    status: newReceiptFreight.length > 0 && newReceiptFreight.every(fi => String((fi as any).isScanned).toUpperCase() === 'Y') ? 'SCANNED' : 'PREPARED',
                    description: `Receipt ${reservedReceiptNumber} was updated with the unscanned freight separated from receipt ${originalReceipt.receiptNumber} during shipment split approval. Shipment barcode: ${existingShipment.barcodeNumber}.`,
                    level: 'INFO'
                });
            } catch (err) {
                console.warn('Failed to emit audit log for new receipt after split:', err);
            }

            // Add the new receipt id to mapping so shipment includes it
            currentReceiptIds.push(Number(newReceiptId));
        }

        // Update shipment -> receipts mapping to include any newly created receipts
        const uniqueReceiptIds = Array.from(new Set(currentReceiptIds.map(id => Number(id))));
        await shipmentDB.replaceReceipts(conn, shipmentId, uniqueReceiptIds.map(id => ({ receiptId: id })));

        // After splitting receipts, mark the shipment as APPROVED
        console.log(`Approving shipment completion for shipmentId: ${shipmentId} by userId: ${userId}`);
        await shipmentDB.approveShipmentCompletion(conn, shipmentId, userId, 'SPLIT_APPROVED');

        console.log("Audit log for shipment split approval will be emitted for each receipt involved in the split.");

        console.log(`Shipment ${shipmentId} split approval completed. Remaining receipts: ${uniqueReceiptIds.join(", ")}`);
        const updatedShipment = await getShipmentById(conn, shipmentId);

        await conn.commit();

        return updatedShipment;
    } catch (error) {
        await conn.rollback();
        throw error;
    }
}

export async function completeShipment(conn: Connection, shipmentId: number, userId: number) {
    const existingShipment = await shipmentDB.getShipmentById(conn, shipmentId);

    if (!existingShipment) {
        throwValidationError(`Shipment with id ${shipmentId} was not found.`);
    }

    try {
        await conn.beginTransaction();

        const shipmentReceipts = await shipmentDB.getReceiptsByShipmentId(conn, shipmentId);

        // find any receipt that is partially scanned (some items scanned and some not)
        const partiallyScannedReceipts: number[] = [];
        let aggregateTotal = 0;
        let aggregateScanned = 0;

        for (const receiptRef of shipmentReceipts) {
            const receiptId = Number((receiptRef as any).receiptId);
            const freightInfos = await warehouseReceiptDB.getFreightInfosByReceipt(conn, receiptId);

            const total = freightInfos.length;
            const scannedCount = freightInfos.filter(f => String((f as any).isScanned).toUpperCase() === 'Y').length;
            const unscannedCount = freightInfos.filter(f => String((f as any).isScanned).toUpperCase() !== 'Y').length;

            aggregateTotal += total;
            aggregateScanned += scannedCount;

            // partial means at least one scanned and at least one unscanned
            if (total > 0 && scannedCount > 0 && unscannedCount > 0) {
                partiallyScannedReceipts.push(receiptId);
            }
        }

        // Regardless of scan state (partial, fully scanned, or unscanned), mark completion as REQUESTED
        await shipmentDB.requestShipmentCompletion(conn, shipmentId, userId, 'REQUESTED');

        const updated = await getShipmentById(conn, shipmentId);

        await conn.commit();

        return updated;
    } catch (error) {
        await conn.rollback();
        throw error;
    }
}

export async function revokeShipmentCompletion(conn: Connection, shipmentId: number, userId: number) {
    if (!(await shipmentDB.getShipmentById(conn, shipmentId))) {
        throwValidationError(`Shipment with id ${shipmentId} was not found.`);
    }

    try {
        await conn.beginTransaction();
        await shipmentDB.revokeShipmentCompletion(conn, shipmentId, userId);

        const updatedShipment = await getShipmentById(conn, shipmentId);
        if (!updatedShipment) {
            throw new Error("Shipment could not be loaded after revoking completion");
        }

        await conn.commit();
        return updatedShipment;
    } catch (error) {
        await conn.rollback();
        throw error;
    }
}

export async function cancelShipment(conn: Connection, shipmentId: number, userId: number, canceledReason: string) {
    if (!canceledReason.trim()) {
        throwValidationError("canceledReason is required");
    }

    try {
        await conn.beginTransaction();

        const shipment = await shipmentDB.getShipmentById(conn, shipmentId);
        if (!shipment) {
            const error = new Error(`Shipment with id ${shipmentId} was not found.`) as Error & { statusCode?: number };
            error.name = "NotFoundError";
            error.statusCode = 404;
            throw error;
        }

        const receipts = await shipmentDB.getReceiptsByShipmentId(conn, shipmentId);
        for (const receipt of receipts) {
            const receiptId = Number(receipt.receiptId);
            await warehouseReceiptDB.updateWarehouseReceipt(conn, receiptId, { status: "ON_HAND", updatedBy: userId });
            await warehouseReceiptDB.resetFreightScanStatusForReceipt(conn, receiptId);

            try {
                const warehouseReceipt = await warehouseReceiptDB.getWarehouseReceiptById(conn, receiptId);
                if (warehouseReceipt) {
                    emitAuditLog({
                        receiptNumber: warehouseReceipt.receiptNumber,
                        receiptId,
                        proNumber: warehouseReceipt.proNumber || undefined,
                        userId,
                        status: "ON_HAND",
                        description: `Receipt ${warehouseReceipt.receiptNumber} was moved to ON_HAND because shipment ${shipment.barcodeNumber} was canceled. All freight was reset to unscanned.`,
                        level: "INFO",
                    });
                }
            } catch (err) {
                console.warn(`Failed to emit cancellation audit log for receipt ${receiptId}:`, err);
            }
        }

        await shipmentDB.replaceReceipts(conn, shipmentId, []);
        await shipmentDB.updateShipment(conn, shipmentId, { isCanceled: "Y", canceledReason }, userId);

        const updatedShipment = await getShipmentById(conn, shipmentId);
        if (!updatedShipment) {
            throw new Error("Shipment could not be loaded after cancellation");
        }

        await conn.commit();
        return updatedShipment;
    } catch (error) {
        await conn.rollback();
        throw error;
    }
}

export async function createShipmentPickupEntry(
    conn: Connection,
    payload: WarehouseShipmentPickupRequest,
    userId: number
): Promise<any> {
    const shipment = await shipmentDB.getShipmentById(conn, payload.shipmentId);
    if (!shipment) {
        throwValidationError(`Shipment with id ${payload.shipmentId} was not found.`);
    }

    if (!shipment.isScanned || shipment.isScanned.toUpperCase() !== "Y") {
        throwValidationError(`Shipment with id ${payload.shipmentId} is not fully scanned. Cannot create pickup entry.`);
    }

    if (!shipment.isShipped || shipment.isShipped.toUpperCase() !== "Y") {
        throwValidationError(`Shipment with id ${payload.shipmentId} is not fully shipped. Cannot create pickup entry.`);
    }

    if (shipment.pickupEntry === "Y") {
        throwValidationError(`Pickup entry for shipment with id ${payload.shipmentId} already exists.`);
    }

    const duplicatePickupField = await shipmentDB.checkShipmentPickupEntryUniqueFields(conn, {
        barcodeNumber: payload.barcodeNumber
    });
    if (duplicatePickupField === "barcodeNumber") {
        throwValidationError(`Pickup entry barcode number "${payload.barcodeNumber}" already exists.`);
    }

    try {
        await conn.beginTransaction();

        console.log(`Creating pickup entry for shipmentId: ${payload.shipmentId} by userId: ${userId}`);

        const pickupEntry = await shipmentDB.createShipmentPickupEntry(conn, {
            ...payload,
            pickupDate: normalizeDateOnly(payload.pickupDate),
            readyDate: normalizeDateOnly(payload.readyDate),
            closeDate: normalizeDateOnly(payload.closeDate),
            loDate: normalizeDateOnly(payload.loDate),
        }, userId);

        console.log(`Created pickup entry for shipmentId: ${payload.shipmentId}, pickupEntryId: ${pickupEntry.pickupEntryId}`);

        await generatePickupEDI({
            ...payload,
            ...pickupEntry,
        });
        await shipmentDB.updateShipment(conn, payload.shipmentId, {
            pickupEntry: "Y"
        }, userId);
        await conn.commit();
        return pickupEntry;
    } catch (error) {
        await conn.rollback();
        throw error;
    }
}