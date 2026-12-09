import { Connection } from "odbc";
import fs from "fs";
import path from "path";
import { Socket } from "net";
import * as warehouseReceiptDB from "../../database/warehouse-receipt";
import * as idVerificationDB from "../../database/id-verification";
import { dataToZPL } from "../../utils/labelPrintHandler";
import * as entityDB from "../../database/maintanance/entity";
import * as noteDB from "../../database/maintanance/note";
import * as customerDB from "../../database/maintanance/customer";
import * as carrierDB from "../../database/maintanance/carrier";
import * as userDB from "../../database/authorization/authorizationRepository";
import { emitAuditLog, emitEmail, sendStatusUpdateEmail } from "../../utils/email";
import { WarehouseReceipt, FreightInfo, AuditLog, WarehouseReceiptRate, WarehouseReceiptTemp } from "../../entities/warehouse-receipt";
import { getProDetailFromCsv, validateProCsvData, findProCsvFile, ProCsvData } from "../../utils/pro-csv-handler";
import { createWarehouseReceiptPDF } from "../../utils/warehouseReceiptPDFHandler";
import { ensureUploadDirExists } from "../../config/multer";
import ExcelJS from 'exceljs';
import { DataScope } from '../../middleware/dataScope';


export async function getWarehouseReceiptWithDetailsService(conn: Connection, receiptId: number) {
    const receipt = await warehouseReceiptDB.getWarehouseReceiptByReceiptNumberForInitiated(conn, receiptId);
    if (!receipt) return null;

    const freightInformation = await warehouseReceiptDB.getFreightInfosByReceipt(conn, receiptId);

    // Fetch images for each freight
    const freightWithImages = await Promise.all(
        freightInformation.map(async (freight) => ({
            ...freight,
            images: await warehouseReceiptDB.getFreightImages(conn, freight.freightId)
        }))
    );

    const rate = await warehouseReceiptDB.getWarehouseReceiptRate(conn, receiptId);
    const auditLogs = await warehouseReceiptDB.getAuditLogsByReceipt(conn, receiptId);
    const emails = await customerDB.getDepartmentAndPersonnelEmails(conn, receipt.stationId);
    const stationDefaultEmails = await customerDB.getStationDefaultEmails(conn, receipt.stationId);

    return {
        ...receipt,
        freightInformation: freightWithImages,
        rate,
        auditLogs,
        customerEmails: emails,
        stationDefaultEmails: stationDefaultEmails
    };
}

/**
 * GET WAREHOUSE RECEIPT BY PRO NUMBER WITH ALL DETAILS
 * - Fetches receipt by PRO number, including freight info with images, rates, and audit logs
 */
export async function getWarehouseReceiptsByProService(conn: Connection, proNumber: string) {
    const receipts = await warehouseReceiptDB.getWarehouseReceiptsByProNumberForInitiated(conn, proNumber);
    if (!receipts || receipts.length === 0) return [];

    return Promise.all(
        receipts.map(async (receipt) => {
            const freightInformation = await warehouseReceiptDB.getFreightInfosByReceipt(conn, receipt.receiptId);

            const freightWithImages = await Promise.all(
                freightInformation.map(async (freight) => ({
                    ...freight,
                    images: await warehouseReceiptDB.getFreightImages(conn, freight.freightId)
                }))
            );

            const rate = await warehouseReceiptDB.getWarehouseReceiptRate(conn, receipt.receiptId);
            const auditLogs = await warehouseReceiptDB.getAuditLogsByReceipt(conn, receipt.receiptId);
            const emails = await customerDB.getDepartmentAndPersonnelEmails(conn, receipt.stationId);
            const stationDefaultEmails = await customerDB.getStationDefaultEmails(conn, receipt.stationId);
            return {
                ...receipt,
                freightInformation: freightWithImages,
                rate,
                auditLogs,
                customerEmails: emails,
                stationDefaultEmails: stationDefaultEmails
            };
        })
    );
}


/**
 * LIST WAREHOUSE RECEIPTS WITH PAGINATION & FILTERING
 */
export async function listWarehouseReceiptsService(
    conn: Connection,
    page: number = 1,
    pageSize: number = 10,
    status?: string,
    approvalStatus?: string,
    receiptNumber?: string,
    accounting?: boolean,
    filters?: {
        startDate?: string;
        endDate?: string;
        customerId?: number;
        stationId?: number;
        carrierId?: number;
        location?: string;
        proNumber?: string;
        verificationId?: number;
        destination?: string;
        packageId?: string;
        customerRefNumber?: string;
        shipper?: string;
    },
    dataScope?: DataScope,
) {
    const offset = (page - 1) * pageSize;
    let data = [];
    const { data: receipts, total } = await warehouseReceiptDB.listWarehouseReceipts(conn, pageSize, offset, status, approvalStatus, receiptNumber, accounting, filters, "AND", dataScope);
    data = receipts;

    data = await Promise.all(
        data.map(async (receipt) => {
            const badFreightConditionImages = await warehouseReceiptDB.getBadFreightConditionImages(conn, receipt.receiptId);
            return { ...receipt, badFreightConditionImages };
        })
    );

    data = await Promise.all(
        data.map(async (receipt) => {
            const documents = await warehouseReceiptDB.getDocumentsByReceiptId(conn, receipt.receiptId);
            return { ...receipt, uploadedDocuments: documents };
        })
    );

    data = await Promise.all(
        data.map(async (receipt) => {
            const emails = receipt
                ? await customerDB.getDepartmentAndPersonnelEmails(conn, receipt.stationId)
                : [];
            const stationDefaultEmails = receipt
                ? await customerDB.getStationDefaultEmails(conn, receipt.stationId)
                : { hasDefaultEmails: 'N', emails: [] };
            return { ...receipt, customerEmails: emails, stationDefaultEmails: stationDefaultEmails };
        })
    );

    data = await Promise.all(
        data.map(async (receipt) => {
            const freightInfos = await warehouseReceiptDB.getFreightInfosByReceipt(conn, receipt.receiptId);
            const freightWithImages = await Promise.all(
                freightInfos.map(async (freight) => ({
                    ...freight,
                    images: await warehouseReceiptDB.getFreightImages(conn, freight.freightId)
                }))
            );
            return { ...receipt, freightInformation: freightWithImages };
        })
    );
    const DIM_FACTOR = 166;

    data = await Promise.all(
        data.map(async (receipt) => {
            let rate: {
                minRate: number;
                maxRate: number;
                baseRate: number;
                finalRate?: number;
                department?: string;
                warehouse?: string;
            } | null = null;

            // ✅ Step 1: Try warehouse rate first
            rate = await warehouseReceiptDB.getWarehouseReceiptRate(conn, receipt.receiptId);

            console.log(`Processing receipt ${receipt.receiptNumber} with warehouse rate:`, rate);

            // ✅ Step 2: If warehouse rate exists and flat rate applies
            if (rate && receipt.hasFlatRate === "Y" && rate.finalRate) {
                let totalActualWeight = 0;
                let totalDimensionalWeight = 0;

                const freightBreakdown: any[] = (receipt.freightInformation || []).map((freight) => {
                    const {
                        pieces = 0,
                        length = 0,
                        width = 0,
                        height = 0,
                        weight = 0,
                        type = "UNKNOWN",
                    } = freight;

                    const actualWeight = pieces * weight;
                    const dimensionalWeight = (pieces * length * width * height) / DIM_FACTOR;

                    totalActualWeight += actualWeight;
                    totalDimensionalWeight += dimensionalWeight;


                    return {
                        pieces,
                        type,
                        length,
                        width,
                        height,
                        actualWeight,
                        dimensionalWeight,
                    };
                });

                return {
                    ...receipt,
                    rateInformation: {
                        minRate: rate.minRate,
                        maxRate: rate.maxRate,
                        baseRate: rate.baseRate,
                        baseRatePerPound: rate.baseRate / 100, // Assuming rate is in cents per pound
                        finalRate: rate.finalRate, // ✅ override with flat rate
                        rateCalculatedBy: "FLAT_RATE",
                        totalActualWeight,
                        totalDimensionalWeight,
                        dimFactor: DIM_FACTOR,
                        freightBreakdown,
                    },
                };
            }

            // ✅ Step 3: If no warehouse rate, check station rate
            if (!rate) {
                rate = await customerDB.getStationRateDetails(conn, receipt.stationId);
            }

            // ✅ Step 4: If we have a rate (station or warehouse without flat rate), calculate
            if (rate) {
                let totalActualWeight = 0;
                let totalDimensionalWeight = 0;

                const freightBreakdown: any[] = (receipt.freightInformation || []).map((freight) => {
                    const {
                        pieces = 0,
                        length = 0,
                        width = 0,
                        height = 0,
                        weight = 0,
                        type = "UNKNOWN",
                    } = freight;

                    const actualWeight = pieces * weight;
                    const dimensionalWeight = (pieces * length * width * height) / DIM_FACTOR;

                    totalActualWeight += actualWeight;
                    totalDimensionalWeight += dimensionalWeight;

                    return {
                        pieces,
                        type,
                        length,
                        width,
                        height,
                        actualWeight,
                        dimensionalWeight,
                    };
                });

                const chargeableWeight = Math.max(totalActualWeight, totalDimensionalWeight);
                const baseRatePerPound = rate.baseRate / 100; // Assuming rate is in cents per pound

                let rateInformation = {
                    minRate: rate.minRate,
                    maxRate: rate.maxRate,
                    baseRate: rate.baseRate,
                    baseRatePerPound,
                    finalRate: chargeableWeight * baseRatePerPound,
                    rateCalculatedBy:
                        totalActualWeight >= totalDimensionalWeight ? "ACTUAL_WEIGHT" : "DIMENSIONAL_WEIGHT",

                    totalActualWeight,
                    totalDimensionalWeight,
                    dimFactor: DIM_FACTOR,
                    freightBreakdown,
                };

                // ✅ Apply min/max constraints
                if (rateInformation.minRate && rateInformation.finalRate < rateInformation.minRate) {
                    rateInformation.finalRate = rateInformation.minRate;
                }

                if (rateInformation.maxRate && rateInformation.finalRate > rateInformation.maxRate) {
                    rateInformation.finalRate = rateInformation.maxRate;
                }

                return { ...receipt, rateInformation };
            }

            // ✅ Step 5: No rate found at all
            return { ...receipt, rateInformation: null };
        })
    );


    const pagination = {
        page: page,
        pageSize: pageSize,
        total: total
    }
    console.log(`Fetched ${data.length} receipts for page ${page} with pageSize ${pageSize}. Total receipts: ${total}.`);

    const countList = await warehouseReceiptDB.getCountOfWarehouseReceipts(conn, dataScope);

    console.log(`Count list of warehouse receipts:`, countList);

    return { data, ...pagination, countList };
}

export async function getWarehouseReceiptByIdOrReceiptNumberService(conn: Connection, id: number, searchBy: string = "receiptId", dataScope?: DataScope) {


    let receipt: WarehouseReceipt | null = null;

    if (searchBy === "receiptId") {
        receipt = await warehouseReceiptDB.getWarehouseReceiptById(conn, id, dataScope);
    } else if (searchBy === "receiptNumber") {
        receipt = await warehouseReceiptDB.getWarehouseReceiptByReceiptNumber(conn, id, dataScope);
    }

    if (!receipt) {
        return null;
    }

    const freightInformation = await warehouseReceiptDB.getFreightInfosByReceipt(conn, receipt.receiptId);
    const freightWithImages = await Promise.all(
        freightInformation.map(async (freight) => ({
            ...freight,
            images: await warehouseReceiptDB.getFreightImages(conn, freight.freightId)
        }))
    );

    const [badFreightConditionImages, uploadedDocuments, customerEmails, stationDefaultEmails] = await Promise.all([
        warehouseReceiptDB.getBadFreightConditionImages(conn, receipt.receiptId),
        warehouseReceiptDB.getDocumentsByReceiptId(conn, receipt.receiptId),
        customerDB.getDepartmentAndPersonnelEmails(conn, receipt.stationId),
        customerDB.getStationDefaultEmails(conn, receipt.stationId)
    ]);

    const warehouseRate = await warehouseReceiptDB.getWarehouseReceiptRate(conn, receipt.receiptId);
    const rate = warehouseRate || await customerDB.getStationRateDetails(conn, receipt.stationId);
    const dimFactor = 166;
    const freightBreakdown = freightInformation.map((freight) => {
        const pieces = freight.pieces || 0;
        const length = freight.length || 0;
        const width = freight.width || 0;
        const height = freight.height || 0;
        const weight = freight.weight || 0;
        const actualWeight = pieces * weight;
        const dimensionalWeight = (pieces * length * width * height) / dimFactor;

        return {
            pieces,
            type: freight.type || "UNKNOWN",
            length,
            width,
            height,
            actualWeight,
            dimensionalWeight
        };
    });

    const totalActualWeight = freightBreakdown.reduce((sum, freight) => sum + freight.actualWeight, 0);
    const totalDimensionalWeight = freightBreakdown.reduce((sum, freight) => sum + freight.dimensionalWeight, 0);
    let rateInformation: any = null;

    if (rate) {
        const finalRate = receipt.hasFlatRate === "Y" && warehouseRate?.finalRate
            ? warehouseRate.finalRate
            : Math.max(totalActualWeight, totalDimensionalWeight) * (rate.baseRate / 100);

        rateInformation = {
            minRate: rate.minRate,
            maxRate: rate.maxRate,
            baseRate: rate.baseRate,
            baseRatePerPound: rate.baseRate / 100,
            finalRate,
            rateCalculatedBy: receipt.hasFlatRate === "Y" && warehouseRate?.finalRate
                ? "FLAT_RATE"
                : totalActualWeight >= totalDimensionalWeight ? "ACTUAL_WEIGHT" : "DIMENSIONAL_WEIGHT",
            totalActualWeight,
            totalDimensionalWeight,
            dimFactor,
            freightBreakdown
        };

        if (rateInformation.minRate && rateInformation.finalRate < rateInformation.minRate) {
            rateInformation.finalRate = rateInformation.minRate;
        }
        if (rateInformation.maxRate && rateInformation.finalRate > rateInformation.maxRate) {
            rateInformation.finalRate = rateInformation.maxRate;
        }
    }

    return {
        ...receipt,
        badFreightConditionImages,
        uploadedDocuments,
        customerEmails,
        stationDefaultEmails,
        freightInformation: freightWithImages,
        rateInformation
    };
}



/**
 * GET RECEIPTS BY VERIFICATION ID
 */
export async function getReceiptsByVerificationService(conn: Connection, verificationId: number) {
    return await warehouseReceiptDB.getWarehouseReceiptsByVerification(conn, verificationId);
}

/**
 * GET RECEIPTS BY CUSTOMER & STATION
 */
export async function getReceiptsByCustomerStationService(conn: Connection, customerId: number, stationId: number) {
    return await warehouseReceiptDB.getWarehouseReceiptsByCustomerStation(conn, customerId, stationId);
}

export async function getWarehouseReceiptDestinationsService(
    conn: Connection,
    customerId: number,
    stationScope: "ALL" | "SPECIFIC",
    stationId?: number,
    search?: string,
) {
    return await warehouseReceiptDB.getWarehouseReceiptDestinations(
        conn,
        customerId,
        stationScope,
        stationId,
        search,
    );
}

/**
 * UPDATE WAREHOUSE RECEIPT
 * - If status is updated, automatically create an audit log for the status change
 */
export async function updateWarehouseReceiptInvoiceNumberService(
    conn: Connection,
    receiptId: number,
    invoiceNumber: string | null
) {
    const currentReceipt = await getWarehouseReceiptByIdOrReceiptNumberService(conn, receiptId, "receiptId");
    if (!currentReceipt) {
        return null;
    }

    await warehouseReceiptDB.updateWarehouseReceipt(conn, receiptId, { invoiceNumber });
    return await getWarehouseReceiptByIdOrReceiptNumberService(conn, receiptId, "receiptId");
}

export async function updateWarehouseReceiptProNumberService(
    conn: Connection,
    receiptId: number,
    proNumber: string | null
) {
    const currentReceipt = await getWarehouseReceiptByIdOrReceiptNumberService(conn, receiptId, "receiptId");
    if (!currentReceipt) {
        return null;
    }

    await warehouseReceiptDB.updateWarehouseReceipt(conn, receiptId, { proNumber });
    return await getWarehouseReceiptByIdOrReceiptNumberService(conn, receiptId, "receiptId");
}

export async function updateWarehouseReceiptService(
    conn: Connection,
    receiptId: number,
    payload: any,
    userId: number | undefined
) {
    const currentReceipt = await warehouseReceiptDB.getWarehouseReceiptById(conn, receiptId);
    if (!currentReceipt) {
        throw new Error(`Receipt with ID ${receiptId} not found`);
    }

    console.log("Current Receipt:", currentReceipt);
    console.log("Payload:", payload);

    await conn.beginTransaction();
    try {
        const receiptPayload = payload.receipt || payload;
        const excludedFields = [
            "receiptId",
            "createdAt",
            "createdBy",
            "freightDetails",
            "removeFreightIds",
            "badFreightImages",
            "removeBadFreightImagePaths"
        ];

        const receiptUpdates: any = {};
        for (const [key, value] of Object.entries(receiptPayload || {})) {
            if (!excludedFields.includes(key)) {
                receiptUpdates[key] = value;
            }
        }

        if (Object.keys(receiptUpdates).length > 0) {
            if (userId !== undefined) {
                receiptUpdates.updatedBy = userId;
            }
            console.log("Updating receipt with:", receiptUpdates);
            await warehouseReceiptDB.updateWarehouseReceipt(conn, receiptId, receiptUpdates);
            console.log("Receipt updated successfully.");

            if (receiptUpdates.status && receiptUpdates.status !== currentReceipt.status) {
                emitAuditLog({
                    receiptNumber: currentReceipt.receiptNumber,
                    receiptId,
                    proNumber: currentReceipt.proNumber || undefined,
                    userId: userId || currentReceipt.createdBy,
                    status: receiptUpdates.status,
                    description: `Status changed from ${currentReceipt.status} to ${receiptUpdates.status}`,
                    level: "INFO"
                });
            }
        }

        if (Array.isArray(payload.removeFreightIds) && payload.removeFreightIds.length > 0) {
            console.log("Removing freight info for IDs:", payload.removeFreightIds);
            for (const rawId of payload.removeFreightIds) {
                const freightId = Number(rawId);
                if (isNaN(freightId)) continue;
                console.log(`Removing freight info with ID: ${freightId}`);
                await warehouseReceiptDB.deleteFreightImagesByFreight(conn, freightId);
                console.log(`Deleted images for freight ID: ${freightId}`);
                await warehouseReceiptDB.deleteFreightInfo(conn, freightId);
                console.log(`Deleted freight info with ID: ${freightId}`);
            }
        }

        const receiptFreightDetails = Array.isArray(receiptPayload.freightDetails) ? receiptPayload.freightDetails : [];
        const topLevelFreightDetails = Array.isArray(payload.freightDetails) ? payload.freightDetails : [];
        const freightProcessingQueue = [
            ...receiptFreightDetails.map((item: any, index: number) => ({ item, payloadIndex: index, source: "receipt" })),
            ...topLevelFreightDetails.map((item: any, index: number) => ({ item, payloadIndex: index, source: "payload" }))
        ];
        const allFreightDetailsToProcess = freightProcessingQueue.map((entry) => entry?.item);
        console.log("All freight details to process:", allFreightDetailsToProcess);

        const currentFreightInfos = await warehouseReceiptDB.getFreightInfosByReceipt(conn, receiptId);
        const currentFreightIds = currentFreightInfos
            .map((freight: any) => Number(freight?.freightId))
            .filter((id) => !isNaN(id));

        const referencedFreightIds = new Set(
            allFreightDetailsToProcess
                .map((item: any) => Number(item?.freightId))
                .filter((id) => !isNaN(id))
        );
        const unreferencedFreightIds = currentFreightIds.filter((id) => !referencedFreightIds.has(id));

        const requiredFieldsForNewFreight = ["pieces", "type", "length", "width", "height", "weight", "cubicMeter", "freightBarcodeValue"];
        const normalizePaths = (paths: any[]) =>
            paths
                .filter((path) => typeof path === "string" && path.trim())
                .map((path) => path.trim());

        const countImageOnlyItems = freightProcessingQueue.reduce((count: number, entry) => {
            if (!entry) return count;
            const freightItem = entry.item || {};
            const newImages = normalizePaths(Array.isArray(freightItem.newImages) ? freightItem.newImages : []);
            const imagePaths = normalizePaths(Array.isArray(freightItem.images) ? freightItem.images : []);
            const removeImagePaths = normalizePaths(Array.isArray(freightItem.removeImagePaths) ? freightItem.removeImagePaths : []);
            const hasAnyImageOps = newImages.length > 0 || imagePaths.length > 0 || removeImagePaths.length > 0;
            const hasFreightDetails = requiredFieldsForNewFreight.some((field) => freightItem[field] !== undefined);
            const freightIdValue = Number(freightItem?.freightId);
            const hasFreightId = !isNaN(freightIdValue) && freightIdValue > 0;
            return count + (hasAnyImageOps && !hasFreightDetails && !hasFreightId ? 1 : 0);
        }, 0);

        if (allFreightDetailsToProcess.length > 0) {
            console.log("Processing all freight details:", allFreightDetailsToProcess);
            let assignedFreightIndex = 0;
            for (const entry of freightProcessingQueue) {
                if (!entry) continue;
                const freightItem = entry.item || {};
                const payloadIndex = entry.payloadIndex;
                let freightId = Number(freightItem?.freightId);
                const hasFreightId = !isNaN(freightId) && freightId > 0;
                const newImages = normalizePaths(Array.isArray(freightItem?.newImages) ? freightItem?.newImages : []);
                const imagePaths = normalizePaths(Array.isArray(freightItem?.images) ? freightItem?.images : []);
                const removeImagePaths = normalizePaths(Array.isArray(freightItem?.removeImagePaths) ? freightItem?.removeImagePaths : []);

                const hasFreightDetails = requiredFieldsForNewFreight.some((field) => freightItem[field] !== undefined);
                const hasImageOps = newImages.length > 0 || imagePaths.length > 0 || removeImagePaths.length > 0;

                if (!hasFreightId && !hasFreightDetails && hasImageOps) {
                    const indexedFreight = currentFreightInfos[payloadIndex];
                    const indexedFreightId = Number(indexedFreight?.freightId);

                    if (!isNaN(indexedFreightId) && indexedFreightId > 0) {
                        freightId = indexedFreightId;
                        console.log(`Assigning image-only freight payload at index ${payloadIndex} from ${entry.source} to freightId: ${freightId}`);
                    } else if (currentFreightIds.length === 1) {
                        freightId = currentFreightIds[0];
                        console.log(`Assigning image-only freight payload to only existing freightId: ${freightId}`);
                    } else if (unreferencedFreightIds.length === 1 && countImageOnlyItems === 1) {
                        freightId = unreferencedFreightIds[0];
                        console.log(`Assigning image-only freight payload to unreferenced freightId: ${freightId}`);
                    } else {
                        throw new Error(
                            "Invalid freight detail entry: freightId is required when only image operations are provided unless the receipt has a single freight item or the payload index maps to an existing freight row."
                        );
                    }
                }

                const freightBarcodeValue = `FRT${assignedFreightIndex + 1}`;
                assignedFreightIndex += 1;

                const updateData: any = {};
                const fields = ["pieces", "type", "length", "width", "height", "weight", "cubicMeter", "freightBarcodeValue"];
                for (const field of fields) {
                    if (freightItem[field] !== undefined) {
                        updateData[field] = freightItem[field];
                    }
                }
                updateData.freightBarcodeValue = freightBarcodeValue;

                if (freightId && !isNaN(freightId)) {
                    if (Object.keys(updateData).length > 0) {
                        console.log(`Updating freight info with ID: ${freightId} and data:`, updateData);
                        console.log("updateData", updateData);
                        await warehouseReceiptDB.updateFreightInfo(conn, freightId, updateData);
                        console.log(`Freight info with ID: ${freightId} updated successfully.`);
                    }

                    if (removeImagePaths.length > 0) {
                        console.log(`Removing freight images for freight ID: ${freightId} with paths:`, removeImagePaths);
                        for (const imagePath of removeImagePaths) {
                            console.log(`Removing freight image for freight ID: ${freightId} with path: ${imagePath}`);
                            await warehouseReceiptDB.deleteFreightImageByPath(conn, freightId, imagePath);
                            console.log(`Removed freight image for freight ID: ${freightId} with path: ${imagePath}`);
                        }
                    }

                    if (newImages.length > 0 || imagePaths.length > 0) {
                        const existingImages = await warehouseReceiptDB.getFreightImages(conn, freightId);
                        const existingPaths = existingImages.map((image: any) => image.imagePath || image.imageUrl || "");
                        for (const imagePath of [...imagePaths, ...newImages]) {
                            if (!existingPaths.includes(imagePath)) {
                                console.log(`Creating freight image for freight ID: ${freightId} with path: ${imagePath} (length: ${imagePath.length})`);
                                await warehouseReceiptDB.createFreightImage(conn, freightId, imagePath);
                                console.log(`Created freight image for freight ID: ${freightId} with path: ${imagePath}`);
                                existingPaths.push(imagePath);
                            }
                        }
                    }
                } else {
                    const newFreightData: any = {
                        receiptId,
                        pieces: freightItem.pieces,
                        type: freightItem.type,
                        length: freightItem.length,
                        width: freightItem.width,
                        height: freightItem.height,
                        weight: freightItem.weight,
                        cubicMeter: freightItem.cubicMeter,
                        freightBarcodeValue
                    };

                    const missingFields = requiredFieldsForNewFreight.filter((field) => newFreightData[field] === undefined);
                    if (missingFields.length > 0) {
                        throw new Error(
                            `Cannot create new freight item without required fields: ${missingFields.join(", ")}`
                        );
                    }

                    console.log("Creating new freight info with data:", newFreightData);

                    const createdFreightId = await warehouseReceiptDB.createFreightInfo(conn, newFreightData);
                    console.log(`Created freight info with ID: ${createdFreightId}`);
                    for (const imagePath of [...imagePaths, ...newImages]) {
                        console.log(`Creating freight image for new freight ID: ${createdFreightId} with path: ${imagePath}`);
                        await warehouseReceiptDB.createFreightImage(conn, createdFreightId, imagePath);
                        console.log(`Created freight image for freight ID: ${createdFreightId} with path: ${imagePath}`);
                    }
                }
            }
        }

        console.log("Handling bad freight condition images for receipt ID:", receiptId);

        if (Array.isArray(payload.removeBadFreightImagePaths) && payload.removeBadFreightImagePaths.length > 0) {
            for (const imagePath of payload.removeBadFreightImagePaths) {
                if (typeof imagePath !== "string" || !imagePath.trim()) continue;
                await warehouseReceiptDB.deleteBadFreightConditionImageByPath(conn, receiptId, imagePath.trim());
                console.log(`Removed bad freight image for receipt ID: ${receiptId} with path: ${imagePath.trim()}`);
            }
        }

        console.log("Adding new bad freight condition images for receipt ID:", receiptId);

        if (Array.isArray(payload.badFreightImages)) {
            const existingBadImages = await warehouseReceiptDB.getBadFreightConditionImages(conn, receiptId);
            const existingBadPaths = existingBadImages.map((image: any) => image.imagePath || image.imageUrl);

            for (const imagePath of payload.badFreightImages) {
                if (typeof imagePath !== "string" || !imagePath.trim()) continue;
                const normalizedPath = imagePath.trim();
                if (!existingBadPaths.includes(normalizedPath)) {
                    await warehouseReceiptDB.createBadFreightConditionImage(conn, receiptId, normalizedPath);
                    console.log(`Created bad freight image for receipt ID: ${receiptId} with path: ${normalizedPath}`);
                    existingBadPaths.push(normalizedPath);
                }
            }
        }

        await conn.commit();
        return await getWarehouseReceiptWithDetailsService(conn, receiptId);
    } catch (error) {
        console.error("Error in updateWarehouseReceiptService:", error);
        await conn.rollback();
        throw error;
    }
}

/**
 * ADD FREIGHT INFO TO RECEIPT
 */
export async function addFreightInfoService(conn: Connection, freightData: Omit<FreightInfo, "freightId">) {
    const freightBarcodeValue = await getGeneratedFreightBarcodeValue(
        conn,
        freightData.receiptId,
        freightData.freightBarcodeValue
    );
    const freightId = await warehouseReceiptDB.createFreightInfo(conn, {
        ...freightData,
        freightBarcodeValue
    });

    console.log(`Creating freight info for receipt ID: ${freightData.receiptId} with data:`, freightData);
    // Handle images if provided
    const images = (freightData as any).images || [];
    if (Array.isArray(images)) {
        for (const imagePath of images) {
            await warehouseReceiptDB.createFreightImage(conn, freightId, imagePath);
        }
    }

    return { freightId };
}

/**
 * UPDATE FREIGHT INFO
 */
export async function updateFreightInfoService(conn: Connection, freightId: number, updates: any) {
    const { images, ...updateData } = updates;

    // Update freight info
    await warehouseReceiptDB.updateFreightInfo(conn, freightId, updateData);

    // Handle images if provided
    if (Array.isArray(images)) {
        // Delete existing images
        await warehouseReceiptDB.deleteFreightImagesByFreight(conn, freightId);

        // Create new images
        for (const imagePath of images) {
            await warehouseReceiptDB.createFreightImage(conn, freightId, imagePath);
        }
    }
}

/**
 * GET FREIGHT INFO WITH IMAGES
 */
export async function getFreightInfoWithImagesService(conn: Connection, freightId: number) {
    const freight = await warehouseReceiptDB.getFreightInfoById(conn, freightId);
    if (!freight) return null;

    const images = await warehouseReceiptDB.getFreightImages(conn, freightId);
    return {
        ...freight,
        images
    };
}

/**
 * ADD AUDIT LOG
 * Emits audit log event for asynchronous centralized processing
 */
// export async function addAuditLogService(conn: Connection, logData: Omit<AuditLog, "auditLogId" | "eventTime">) {
//     emitAuditLog({
//         receiptNumber: logData.receiptNumber,
//         receiptId: logData.receiptId,
//         proNumber: logData.proNumber,
//         userId: logData.userId,
//         status: logData.status,
//         description: logData.description,
//         level: logData.level
//     });
//     return { message: 'Audit log queued for processing' };
// }

/**
 * ADD RATE TO RECEIPT
 */
export async function addWarehouseReceiptRateService(conn: Connection, rateData: Omit<WarehouseReceiptRate, "rateId">) {
    const rateId = await warehouseReceiptDB.createWarehouseReceiptRate(conn, rateData);
    return { rateId };
}

/**
 * GET RECEIPT SUMMARY (STATUS, COUNTS, TOTALS)
 */
export async function getReceiptSummaryService(conn: Connection, receiptId: number) {
    const receipt = await warehouseReceiptDB.getWarehouseReceiptById(conn, receiptId);
    if (!receipt) return null;

    const freightInformation = await warehouseReceiptDB.getFreightInfosByReceipt(conn, receiptId);
    const totalPieces = freightInformation.reduce((sum, f) => sum + f.pieces, 0);
    const totalWeight = freightInformation.reduce((sum, f) => sum + (f.weight || 0), 0);

    // Count total images across all freight items
    let totalImages = 0;
    for (const freight of freightInformation) {
        const images = await warehouseReceiptDB.getFreightImages(conn, freight.freightId);
        totalImages += images.length;
    }

    return {
        receiptNumber: receipt.receiptNumber,
        proNumber: receipt.proNumber,
        status: receipt.status,
        customerId: receipt.customerId,
        stationId: receipt.stationId,
        carrierId: receipt.carrierId,
        totalPieces,
        totalWeight,
        freightCount: freightInformation.length,
        totalImages,
        createdAt: receipt.createdAt,
        createdBy: receipt.createdBy
    };
}

/**
 * CREATE TEMPORARY WAREHOUSE RECEIPT
 * - Creates temp receipt and returns all data
 */
/**
 * CREATE TEMPORARY WAREHOUSE RECEIPT
 * - Creates temp receipt and returns all data
 * - createdBy comes from authenticated user
 */
export async function createTemporaryWarehouseReceiptService(conn: Connection, tempData: Omit<WarehouseReceiptTemp, "receiptNumber">, userId: number) {
    const dataWithUser = {
        ...tempData,
        receiptDate: new Date(),
        createdBy: userId
    };
    const receiptNumber = await warehouseReceiptDB.createWarehouseReceiptTemp(conn, dataWithUser);
    const tempReceipt = await warehouseReceiptDB.getWarehouseReceiptTempByNumber(conn, receiptNumber);
    const emails = tempReceipt
        ? await customerDB.getDepartmentAndPersonnelEmails(conn, tempReceipt.stationId)
        : [];
    const stationDefaultEmails = tempReceipt
        ? await customerDB.getStationDefaultEmails(conn, tempReceipt.stationId)
        : { hasDefaultEmails: 'N', emails: [] };
    return { ...tempReceipt, customerEmails: emails, stationDefaultEmails: stationDefaultEmails };
}

/**
 * CREATE WAREHOUSE RECEIPT WITH FREIGHT INFO
 * - Creates receipt, adds all freight info, and returns receipt with freight details
 * - createdBy comes from authenticated user
 */
function getDocumentFileType(file: { originalname?: string; mimetype?: string }): string {
    const extension = path.extname(file.originalname || "").toLowerCase();

    switch (extension) {
        case ".pdf":
            return "PDF";
        case ".doc":
            return "DOC";
        case ".docx":
            return "DOCX";
        case ".txt":
            return "TXT";
        case ".jpg":
        case ".jpeg":
            return "JPG";
        case ".png":
            return "PNG";
        default:
            return extension ? extension.replace(".", "").toUpperCase() : "UNKNOWN";
    }
}

export async function uploadWarehouseReceiptDocumentsService(
    conn: Connection,
    receiptId: number,
    files: Array<{ filename: string; originalname?: string; mimetype?: string }>,
    userId: number
) {
    const existingReceipt = await warehouseReceiptDB.getWarehouseReceiptById(conn, receiptId);
    if (!existingReceipt) {
        throw new Error(`Receipt with ID ${receiptId} not found`);
    }

    if (!files || files.length === 0) {
        throw new Error("No documents were provided for upload");
    }

    const documents: any[] = [];

    await conn.beginTransaction();
    try {
        for (const file of files) {
            const storedFileName = file.filename || path.basename(file.originalname || "");
            console.log("type", getDocumentFileType(file), "file", file);
            const documentId = await warehouseReceiptDB.createWarehouseReceiptDocument(
                conn,
                receiptId,
                storedFileName,
                getDocumentFileType(file),
                userId
            );
            documents.push({ documentId: documentId.documentId, filePath: documentId.filePath, fileType: documentId.fileType, uploadedAt: documentId.uploadedAt, uploadedBy: await userDB.getUserName(conn, userId) });
        }

        await conn.commit();
        return documents;
    } catch (error) {
        await conn.rollback();
        throw error;
    }
}

export async function removeWarehouseReceiptDocumentsService(
    conn: Connection,
    receiptId: number,
    documentIds?: number[]
) {
    const existingReceipt = await warehouseReceiptDB.getWarehouseReceiptById(conn, receiptId);
    if (!existingReceipt) {
        throw new Error(`Receipt with ID ${receiptId} not found`);
    }

    const existingDocuments = await warehouseReceiptDB.getDocumentsByReceiptId(conn, receiptId);
    if (!existingDocuments.length) {
        return {
            receiptId,
            removedDocumentIds: [],
            removedCount: 0,
            remainingCount: 0,
            message: "No documents found for this receipt"
        };
    }

    const normalizedDocumentIds = Array.from(new Set((documentIds || []).map((id) => Number(id)).filter((id) => !Number.isNaN(id))));
    const documentsToRemove = normalizedDocumentIds.length > 0
        ? existingDocuments.filter((document) => normalizedDocumentIds.includes(Number(document.documentId)))
        : existingDocuments;

    if (!documentsToRemove.length) {
        throw new Error("No matching documents were found for the provided document IDs");
    }

    await conn.beginTransaction();
    try {
        const removedDocumentIds: number[] = [];

        for (const document of documentsToRemove) {
            await warehouseReceiptDB.deleteWarehouseReceiptDocument(conn, Number(document.documentId));
            removedDocumentIds.push(Number(document.documentId));
        }

        const remainingDocuments = await warehouseReceiptDB.getDocumentsByReceiptId(conn, receiptId);
        await warehouseReceiptDB.updateWarehouseReceipt(conn, receiptId, { documents: remainingDocuments.length > 0 ? 'Y' : 'N' });
        await conn.commit();

        for (const document of documentsToRemove) {
            const filePath = document.filePath?.toString().trim();
            if (!filePath) continue;

            const candidatePaths = new Set<string>();
            if (path.isAbsolute(filePath)) {
                candidatePaths.add(filePath);
            } else {
                candidatePaths.add(path.resolve(process.cwd(), filePath));
                const configuredUploadPath = process.env.WAREHOUSE_DOC_PATH || "uploads/warehouse/documents";
                candidatePaths.add(path.resolve(process.cwd(), configuredUploadPath, filePath));
                candidatePaths.add(path.resolve(process.cwd(), "uploads/warehouse/documents", filePath));
            }

            for (const candidatePath of candidatePaths) {
                try {
                    await fs.promises.unlink(candidatePath);
                    break;
                } catch (error: any) {
                    if (error.code !== "ENOENT") {
                        console.warn(`Failed to delete document file at ${candidatePath}:`, error.message);
                    }
                }
            }
        }

        return {
            receiptId,
            removedDocumentIds,
            removedCount: removedDocumentIds.length,
            remainingCount: remainingDocuments.length,
            message: "Documents removed successfully"
        };
    } catch (error) {
        await conn.rollback();
        throw error;
    }
}

export async function createWarehouseReceiptWithFreightService(
    conn: Connection,
    receiptData: any,
    freightDetails: any[],
    userId: number
) {
    await conn.beginTransaction();
    try {
        // Add createdBy from authenticated user
        const dataWithUser = {
            ...receiptData,
            createdBy: userId
        };

        // Create warehouse receipt
        const receiptId = await warehouseReceiptDB.createWarehouseReceipt(conn, dataWithUser);

        // Create document
        const documentId = await warehouseReceiptDB.createWarehouseReceiptDocument(conn, receiptId);

        // Update receipt with documentId
        await warehouseReceiptDB.updateWarehouseReceipt(conn, receiptId, { documentId });

        // Create freight info records
        const freightIds: number[] = [];
        for (const [index, freight] of freightDetails.entries()) {
            const { images, ...freightData } = freight;
            const freightBarcodeValue = await getGeneratedFreightBarcodeValue(
                conn,
                receiptId,
                freightData.freightBarcodeValue,
                index
            );

            const freightId = await warehouseReceiptDB.createFreightInfo(conn, {
                ...freightData,
                receiptId,
                freightBarcodeValue
            });
            freightIds.push(freightId);

            // Create associated images if provided
            if (Array.isArray(images)) {
                for (const imagePath of images) {
                    await warehouseReceiptDB.createFreightImage(conn, freightId, imagePath);
                }
            }
        }

        await conn.commit();

        // Get complete receipt with all details
        const receipt = await warehouseReceiptDB.getWarehouseReceiptById(conn, receiptId);
        const freightInformation = await warehouseReceiptDB.getFreightInfosByReceipt(conn, receiptId);

        // Fetch images for each freight
        const freightWithImages = await Promise.all(
            freightInformation.map(async (freight) => ({
                ...freight,
                images: await warehouseReceiptDB.getFreightImages(conn, freight.freightId)
            }))
        );

        return {
            ...receipt,
            freightInformation: freightWithImages
        };
    } catch (err) {
        await conn.rollback();
        throw err;
    }
}

/**
 * BATCH PROCESS WAREHOUSE RECEIPTS
 * - Auto-creates ID verification if verificationId not provided
 * - Uses driver name from receipt payload
 * - Uses PRO number from header receipt
 * - Updates reference receipt with provided updates
 * - Creates multiple new warehouse receipts with freight info
 * - Returns updated reference receipt and all newly created receipts
 */
function normalizeReceiptAttachmentPath(value: unknown): string | null {
    if (typeof value !== "string") return null;
    const trimmed = value.trim();
    return trimmed || null;
}

function resolveReceiptAttachmentPath(value: unknown, fallbackBaseDir?: string): string | null {
    const normalizedPath = normalizeReceiptAttachmentPath(value);
    if (!normalizedPath) return null;

    if (path.isAbsolute(normalizedPath)) {
        return path.normalize(normalizedPath);
    }

    if (fallbackBaseDir) {
        return path.resolve(fallbackBaseDir, normalizedPath);
    }

    return path.resolve(process.cwd(), normalizedPath);
}

function buildReceiptEmailAttachmentPath(receiptData: any, pdfDirectory?: string, includeImages = true): string {
    const normalizedPdfDirectory = pdfDirectory || ensureUploadDirExists(process.env.TEMP_RECEIPT_OUTPUT);
    const freightImageBaseDir = process.env.FREIGHT_IMAGE_PATH || process.cwd();
    const badFreightImageBaseDir = process.env.BAD_FREIGHT_IMAGE_PATH || process.cwd();

    const attachmentPaths: string[] = [];

    if (receiptData?.receiptNumber) {
        attachmentPaths.push(path.join(normalizedPdfDirectory, `${receiptData.receiptNumber}.pdf`));
    }

    const freightImagePaths = includeImages && Array.isArray(receiptData?.freightInformation)
        ? receiptData.freightInformation.flatMap((freight: any) => {
            if (!Array.isArray(freight?.images)) return [];
            return freight.images
                .map((image: any) => resolveReceiptAttachmentPath(image?.imagePath || image?.imageUrl || image?.path, freightImageBaseDir))
                .filter((imagePath: string | null): imagePath is string => Boolean(imagePath));
        })
        : [];

    const badFreightImagePaths = includeImages && Array.isArray(receiptData?.badFreightConditionImages)
        ? receiptData.badFreightConditionImages
            .map((image: any) => resolveReceiptAttachmentPath(image?.imagePath || image?.imageUrl || image?.path, badFreightImageBaseDir))
            .filter((imagePath: string | null): imagePath is string => Boolean(imagePath))
        : [];

    return [...new Set([...attachmentPaths, ...freightImagePaths, ...badFreightImagePaths])].join(";");
}

export async function batchProcessWarehouseReceiptsService(
    conn: Connection,
    receipts: any[],
    userId: number,
    split?: boolean,
    parentReceiptId?: number | undefined
) {
    await conn.beginTransaction();
    try {
        const updatedReceipts = [];
        const createdReceipts = [];
        let verificationId = 0;
        let parentReceipt: WarehouseReceipt | null = null;

        if (split && parentReceiptId) {
            parentReceipt = await warehouseReceiptDB.getWarehouseReceiptById(conn, parentReceiptId);
            console.log("Parent Receipt:", parentReceipt);
        }

        // Process each receipt in the array
        for (const item of receipts) {
            let { receipt, freightDetails } = item;

            if (!receipt || !Array.isArray(freightDetails)) {
                throw new Error("Each item must have receipt object and freightDetails array");
            }



            // Auto-create ID verification if verificationId not provided
            if (!receipt.verificationId || receipt.verificationId === 0 || receipt.verificationId === null || receipt.verificationId === undefined) {

                if (verificationId === 0 || verificationId === null || verificationId === undefined) {
                    if (!receipt.driverName) {
                        throw new Error("Driver name is required to create ID verification");
                    }

                    // Create driver with just driver name (no signature)
                    const driverId = await idVerificationDB.createDriver(conn, {
                        driverName: receipt.driverName,
                        driverSignature: null
                    });

                    // Create ID verification
                    verificationId = await idVerificationDB.createIDVerification(conn, {
                        carrierId: receipt.carrierId,
                        customerId: receipt.customerId,
                        stationId: receipt.stationId,
                        driverId: driverId,
                        doorNo: receipt.doorNo || "0",
                        firstIdType: receipt.firstIdType || "UNKNOWN",
                        secondIdType: receipt.secondIdType || "NA",
                        firstIdPhotoMatch: receipt.firstIdPhotoMatch ? 'Y' : 'N',
                        secondIdPhotoMatch: receipt.secondIdPhotoMatch ? 'Y' : 'N',
                        shipperCompanyName: receipt.shipperCompanyName || "Listed Above",
                        verifiedByEmployee: "System Auto-Verification",
                        createdBy: userId
                    });

                    const proDetailId = await idVerificationDB.createProDetail(conn, {
                        verificationId,
                        pieces: receipt.piecesInland,
                        weight: receipt.weightInland,
                        shipper: receipt.shipper,
                        proNumber: receipt.proNumber,
                    });

                    receipt.verificationId = verificationId;
                }
                else {
                    receipt.verificationId = verificationId;
                }
            }

            receipt.status = receipt.isPending ? "PENDING" : "ON_HAND";
            if (split && parentReceiptId && parentReceipt) {
                if (parentReceipt.createdAt) {
                    receipt.createdAt = parentReceipt.createdAt;
                }
                receipt.parentReceipt = parentReceiptId;
                receipt.onHandDate = parentReceipt.onHandDate ?? null;
            }

            // Check if this is an update (receipt has receiptId) or create (doesn't have receiptId)
            if (receipt.receiptId && receipt.receiptId !== 0) {
                // UPDATE operation
                const receiptId = receipt.receiptId;

                // Get all existing receipt data
                const existingReceipt = await warehouseReceiptDB.getWarehouseReceiptById(conn, receiptId);
                if (!existingReceipt) {
                    throw new Error(`Receipt with ID ${receiptId} not found`);
                }

                // System fields that should NOT be updated
                const systemFields = ['receiptId', 'receiptNumber', 'createdAt', 'createdBy', 'entityId', 'noteThreadId', 'receiptDate'];

                // Extract only updateable fields from provided receipt
                const updateData: any = {};
                Object.keys(receipt).forEach(key => {
                    if (!systemFields.includes(key)) {
                        updateData[key] = receipt[key];
                    }
                });

                // Set updatedBy to current user
                updateData.updatedBy = userId;

                // Update the receipt with filtered data
                await warehouseReceiptDB.updateWarehouseReceipt(conn, receiptId, updateData);


                if (Array.isArray(receipt.badFreightImages)) {

                    for (const imagePath of receipt.badFreightImages) {
                        await warehouseReceiptDB.createBadFreightConditionImage(conn, receiptId, imagePath);
                    }
                }

                // Delete existing freight details and create new ones
                await warehouseReceiptDB.deleteFreightInfoByReceipt(conn, receiptId);

                // Create new freight details with images
                for (const [index, freight] of freightDetails.entries()) {
                    const { images, ...freightData } = freight;
                    const freightBarcodeValue = await getGeneratedFreightBarcodeValue(
                        conn,
                        receiptId,
                        freightData.freightBarcodeValue,
                        index
                    );

                    console.log("Creating freight info for receipt ID:", receiptId, "with data:", freightData, "and images:", images);

                    const freightId = await warehouseReceiptDB.createFreightInfo(conn, {
                        ...freightData,
                        receiptId,
                        freightBarcodeValue
                    });

                    // Create associated images if provided
                    if (Array.isArray(images)) {
                        for (const imagePath of images) {
                            await warehouseReceiptDB.createFreightImage(conn, freightId, imagePath);
                        }
                    }

                }

                // Get updated receipt with all details
                const updatedReceipt = await warehouseReceiptDB.getWarehouseReceiptById(conn, receiptId);
                const badFreightConditionImages = await warehouseReceiptDB.getBadFreightConditionImages(conn, receiptId);
                const updatedFreightInfos = await warehouseReceiptDB.getFreightInfosByReceipt(conn, receiptId);

                // Fetch images for each freight
                const updatedFreightWithImages = await Promise.all(
                    updatedFreightInfos.map(async (freight) => ({
                        ...freight,
                        images: await warehouseReceiptDB.getFreightImages(conn, freight.freightId)
                    }))
                );

                const updatedReceiptData = {
                    ...updatedReceipt,
                    badFreightConditionImages,
                    freightInformation: updatedFreightWithImages
                }

                updatedReceipts.push(updatedReceiptData);



                //Generate PDF for updated receipt
                //While calling the procedure you should pass the path with the file name where you want to save the generated PDF. For example: /home/warehouse-app-docs/temp-receipt-output/receipt-123.pdf
                //If it is the multiple file send you should separate the file path with the ";" For example: /home/warehouse-app-docs/temp-receipt-output/receipt-123.pdf;/home/warehouse-app-docs/temp-receipt-output/receipt-124.pdf
                const tempReceiptOutPath = ensureUploadDirExists(process.env.TEMP_RECEIPT_OUTPUT);

                await createWarehouseReceiptPDF(updatedReceiptData, false, tempReceiptOutPath);

                if (split && parentReceiptId) {
                    emitAuditLog({
                        receiptNumber: updatedReceiptData.receiptNumber ? updatedReceiptData.receiptNumber : 0,
                        receiptId,
                        proNumber: updatedReceiptData.proNumber,
                        userId: userId,
                        status: "SPLIT",
                        description: `Receipt created as part of SPLIT operation from parent receipt ID ${parentReceiptId}`,
                        level: "INFO"
                    });
                }


                emitAuditLog({
                    receiptNumber: updatedReceiptData.receiptNumber ? updatedReceiptData.receiptNumber : 0,
                    receiptId,
                    proNumber: updatedReceiptData.proNumber,
                    userId: userId,
                    status: receipt.status,
                    description: receipt.status === "PENDING"
                        ? `Receipt marked as PENDING for verification ID ${updatedReceiptData.verificationId}`
                        : `Receipt now ON-HAND for verification ID ${updatedReceiptData.verificationId}`,
                    level: "INFO"
                });

                if ((updatedReceiptData.toEmails && Array.isArray(updatedReceiptData.toEmails) && updatedReceiptData.toEmails.length > 0) || (receipt.tempEmails && Array.isArray(receipt.tempEmails) && receipt.tempEmails.length > 0)) {

                    let emails: string[] = [];
                    if (updatedReceiptData.toEmails && Array.isArray(updatedReceiptData.toEmails)) {
                        emails = [...updatedReceiptData.toEmails];
                    }
                    if (receipt.tempEmails && Array.isArray(receipt.tempEmails)) {
                        emails = [...emails, ...receipt.tempEmails];
                    }

                    emails = [...new Set(emails.map((email) => email.trim()).filter(Boolean))];

                    console.log("Sending emails for updated receipt with ID:", receiptId, "to recipients:", emails);

                    for (const emailRecipient of emails) {
                        const attachmentPath = buildReceiptEmailAttachmentPath(
                            updatedReceiptData,
                            tempReceiptOutPath,
                            updatedReceiptData.freightInformation?.length === 1
                        );
                        emitEmail({
                            receiptNumber: updatedReceiptData.receiptNumber ? updatedReceiptData.receiptNumber : 0,
                            to: emailRecipient,
                            shipper: updatedReceiptData.shipper,
                            status: updateData.status,
                            hasAttachment: true,
                            attachmentPath
                        });
                    }
                }

            } else {

                console.log("Creating new warehouse receipt with freight details...");

                const entityId = await entityDB.createWarehouseEntity(conn, 'WAREHOUSE_RECEIPT', receipt.receiptNumber.toString());

                console.log("Created warehouse entity with ID:", entityId);

                const noteThreadId = await noteDB.createWarehouseNoteThread(conn, entityId, userId);

                console.log("Created warehouse note thread with ID:", noteThreadId);

                // Add createdBy from authenticated user
                const dataWithUser = {
                    ...receipt,
                    receiptDate: new Date(),
                    createdBy: userId,
                    entityId,
                    noteThreadId
                };

                // Create warehouse receipt
                const receiptId = await warehouseReceiptDB.createWarehouseReceipt(conn, dataWithUser);

                console.log("Created warehouse receipt with ID:", receiptId);

                if (Array.isArray(dataWithUser.badFreightImages)) {
                    for (const imagePath of dataWithUser.badFreightImages) {
                        await warehouseReceiptDB.createBadFreightConditionImage(conn, receiptId, imagePath);
                    }
                }

                // Create freight info records with images
                for (const [index, freight] of freightDetails.entries()) {

                    const { images, ...freightData } = freight;
                    const freightBarcodeValue = await getGeneratedFreightBarcodeValue(
                        conn,
                        receiptId,
                        freightData.freightBarcodeValue,
                        index
                    );

                    console.log("Creating freight info for receipt ID:", receiptId, "with data:", freightData, "and images:", images);

                    const freightId = await warehouseReceiptDB.createFreightInfo(conn, {
                        ...freightData,
                        receiptId,
                        freightBarcodeValue
                    });

                    console.log("Created freight info with ID:", freightId);

                    console.log("Freight info created with ID", freightId, "for receipt ID", receiptId);

                    console.log("Images for freight ID", freightId, ":", images);

                    // Create associated images if provided
                    if (Array.isArray(images)) {
                        for (const imagePath of images) {
                            const imageId = await warehouseReceiptDB.createFreightImage(conn, freightId, imagePath);
                            console.log(`Freight image created with ID ${imageId} for freight ID ${freightId}`);
                        }
                    }

                    console.log(`Freight info created with ID ${freightId} for receipt ID ${receiptId}`);
                }

                // Get complete receipt with all details
                const createdReceipt = await warehouseReceiptDB.getWarehouseReceiptById(conn, receiptId);
                const badFreightConditionImages = await warehouseReceiptDB.getBadFreightConditionImages(conn, receiptId);
                const createdFreightInfos = await warehouseReceiptDB.getFreightInfosByReceipt(conn, receiptId);

                console.log("Created Receipt:", createdReceipt);
                console.log("Bad Freight Condition Images:", badFreightConditionImages);
                console.log("Created Freight Infos:", createdFreightInfos);

                // Fetch images for each freight
                const createdFreightWithImages = await Promise.all(
                    createdFreightInfos.map(async (freight) => ({
                        ...freight,
                        images: await warehouseReceiptDB.getFreightImages(conn, freight.freightId)
                    }))
                );

                const createdReceiptData = {
                    ...createdReceipt,
                    badFreightConditionImages,
                    freightInformation: createdFreightWithImages
                }

                createdReceipts.push(createdReceiptData);

                const tempReceiptOutPath = ensureUploadDirExists(process.env.TEMP_RECEIPT_OUTPUT);
                await createWarehouseReceiptPDF(createdReceiptData, false, tempReceiptOutPath);

                if (split && parentReceiptId) {
                    emitAuditLog({
                        receiptNumber: createdReceiptData.receiptNumber ? createdReceiptData.receiptNumber : 0,
                        receiptId,
                        proNumber: createdReceiptData.proNumber,
                        userId: userId,
                        status: "SPLIT-FROM",
                        description: `Receipt created as part of SPLIT operation from parent receipt ID ${parentReceipt?.receiptNumber}`,
                        level: "INFO"
                    });
                }



                emitAuditLog({
                    receiptNumber: createdReceiptData.receiptNumber ? createdReceiptData.receiptNumber : 0,
                    receiptId,
                    proNumber: createdReceiptData.proNumber,
                    userId: userId,
                    status: receipt.status,
                    description: receipt.status === "PENDING"
                        ? `Receipt marked as PENDING for verification ID ${createdReceiptData.verificationId}`
                        : `Receipt now ON-HAND for verification ID ${createdReceiptData.verificationId}`,
                    level: "INFO"
                });

                if ((createdReceiptData.toEmails && Array.isArray(createdReceiptData.toEmails) && createdReceiptData.toEmails.length > 0) || (receipt.tempEmails && Array.isArray(receipt.tempEmails) && receipt.tempEmails.length > 0)) {

                    let emails: string[] = [];
                    if (createdReceiptData.toEmails && Array.isArray(createdReceiptData.toEmails)) {
                        emails = [...createdReceiptData.toEmails];
                    }
                    if (receipt.tempEmails && Array.isArray(receipt.tempEmails)) {
                        emails = [...emails, ...receipt.tempEmails];
                    }
                    emails = [...new Set(emails.map((email) => email.trim()).filter(Boolean))];

                    console.log("Sending emails for created receipt with ID:", receiptId, "to recipients:", emails);

                    for (const emailRecipient of emails) {
                        const attachmentPath = buildReceiptEmailAttachmentPath(
                            createdReceiptData,
                            tempReceiptOutPath,
                            createdReceiptData.freightInformation?.length === 1
                        );
                        emitEmail({
                            receiptNumber: dataWithUser.receiptNumber,
                            to: emailRecipient,
                            shipper: createdReceiptData.shipper,
                            status: dataWithUser.status,
                            hasAttachment: true,
                            attachmentPath
                        });
                    }
                }

            }
        }

        // Collect all receipt numbers from updated and created receipts
        const receiptNumbers = [
            ...updatedReceipts.map(r => r.receiptNumber).filter(Boolean),
            ...createdReceipts.map(r => r.receiptNumber).filter(Boolean)
        ];

        console.log("Updating parent receipt status to ARCHIVED for split operation, if applicable...");

        if (split && parentReceiptId) {
            console.log(`Parent receipt fetched: ${parentReceipt ? `Receipt Number ${parentReceipt.receiptNumber}` : 'Not found'}`);
            await warehouseReceiptDB.updateWarehouseReceipt(conn, parentReceiptId, { status: "ARCHIVED", updatedBy: userId });
            console.log(`Parent receipt ID ${parentReceiptId} archived successfully.`);
            if (parentReceipt) {
                console.log(`Emitting audit log for parent receipt ID ${parentReceiptId} with receipt number ${parentReceipt.receiptNumber}...`);
                emitAuditLog({
                    receiptNumber: parentReceipt.receiptNumber ? parentReceipt.receiptNumber : 0,
                    receiptId: parentReceiptId,
                    proNumber: parentReceipt.proNumber,
                    userId: userId,
                    status: "ARCHIVED",
                    description: `Receipt ${parentReceipt.receiptNumber} has been split into ${receiptNumbers.join(', ')}`,
                    level: "INFO"
                });
            }
        }

        await conn.commit();



        return {
            updated: updatedReceipts,
            created: createdReceipts,
            totalUpdated: updatedReceipts.length,
            totalCreated: createdReceipts.length,
            receiptNumbers
        };
    } catch (err) {
        console.error("Error during batch processing of warehouse receipts:", err);
        await conn.rollback();
        throw err;
    }
}



export async function approveWarehouseReceiptService(conn: Connection, receiptId: number, userId: number) {
    await conn.beginTransaction();
    try {
        const receipt = await warehouseReceiptDB.getWarehouseReceiptById(conn, receiptId);
        if (!receipt) {
            throw new Error("Receipt not found");
        }

        const previousStatus = String(receipt.status).toUpperCase();
        if (previousStatus !== "PENDING") {
            throw new Error(`Cannot approve receipt with status ${previousStatus}; expected PENDING`);
        }

        await warehouseReceiptDB.updateWarehouseReceipt(conn, receiptId, { status: "ON_HAND" });
        await warehouseReceiptDB.createAuditLog(conn, {
            receiptNumber: receipt.receiptNumber,
            receiptId,
            proNumber: receipt.proNumber,
            level: "INFO",
            userId,
            status: "ON_HAND",
            description: `Warehouse receipt approved: status changed from ${previousStatus} to ON_HAND.`
        });

        const approvedReceipt = await getWarehouseReceiptByIdOrReceiptNumberService(conn, receiptId, "receiptId");
        await conn.commit();
        return approvedReceipt;
    } catch (error) {
        await conn.rollback();
        throw error;
    }
}

export async function rejectWarehouseReceiptService(conn: Connection, receiptId: number, reason: string, userId: number) {
    await conn.beginTransaction();
    try {

        const receipt = await warehouseReceiptDB.getWarehouseReceiptById(conn, receiptId);

        if (!receipt) {
            throw new Error(`Receipt not found`);
        }

        // Update receipt status to REJECTED and add rejection reason
        await warehouseReceiptDB.updateWarehouseReceipt(conn, receiptId, {
            status: 'REJECTED',
            rejectionReason: reason,
            updatedBy: userId
        });

        emitAuditLog({
            receiptNumber: receipt.receiptNumber,
            receiptId,
            proNumber: receipt.proNumber,
            userId: userId,
            status: "REJECTED",
            description: `Receipt rejected with reason: ${reason}`,
            level: "INFO"
        });
        console.log(`📝 Audit log queued for receipt #${receipt.receiptNumber}`);

        if (String(receipt.status).toUpperCase() === "ON_HAND") {
            const initiatedAt = new Date();
            const newReceiptNumber = await warehouseReceiptDB.createWarehouseReceiptTemp(conn, {
                verificationId: receipt.verificationId,
                receiptDate: initiatedAt,
                shipper: receipt.shipper,
                customerId: receipt.customerId,
                stationId: receipt.stationId,
                carrierId: receipt.carrierId,
                createdBy: userId,
                status: "INITIATED",
                destination: null,
                proNumber: receipt.proNumber,
                packageId: null,
                receivedBy: null,
                location: null,
            });
            const entityId = await entityDB.createWarehouseEntity(conn, "WAREHOUSE_RECEIPT", newReceiptNumber.toString());
            const noteThreadId = await noteDB.createWarehouseNoteThread(conn, entityId, userId);
            const newReceipt: Omit<WarehouseReceipt, "receiptId"> = {
                receiptNumber: newReceiptNumber,
                receiptDate: initiatedAt,
                shipper: receipt.shipper,
                customerId: receipt.customerId,
                stationId: receipt.stationId,
                verificationId: receipt.verificationId,
                createdAt: initiatedAt,
                createdBy: userId,
                carrierId: receipt.carrierId,
                piecesInland: receipt.piecesInland,
                weightInland: receipt.weightInland,
                proNumber: receipt.proNumber,
                status: "INITIATED",
                entityId,
                noteThreadId,
                toEmails: receipt.toEmails,
                accountOnHold: "N",
                sendToTellSystem: "N",
                hasFlatRate: "N",
                location: "",
                receivedBy: "",
            };
            const newReceiptId = await warehouseReceiptDB.createWarehouseReceipt(conn, newReceipt);

            emitAuditLog({
                receiptNumber: newReceiptNumber,
                receiptId: newReceiptId,
                proNumber: receipt.proNumber,
                userId,
                status: "INITIATED",
                description: `New initiated receipt created after rejecting ON_HAND receipt ${receipt.receiptNumber}.`,
                level: "INFO",
            });
        }

        await conn.commit();
    } catch (err) {
        await conn.rollback();
        throw err;
    }
}

/**
 * GET PRO HEADER DETAILS SERVICE
 * Retrieves detailed PRO information for a given PRO number
 * Flow:
 * 1. Check database first (Warehouse_RM_Pro_Detail)
 * 2. If not found, read from CSV file in FTP folder
 * 3. Validate CSV data, duplicate receipts, customer/station, and carrier
 * 4. Save valid CSV data to the database
 * 5. Delete the CSV file after saving
 * 6. Create a temporary warehouse receipt
 * 7. Return formatted response with all relevant fields
 */
function mapProCsvDataToDetail(csvData: ProCsvData) {
    return {
        proNumber: csvData.proNumber,
        driverNumber: csvData.driverNumber,
        shipperAccountNumber: csvData.shipperAccountNumber,
        shipperName: csvData.shipperName,
        customrAccountNumber: csvData.fwdrAccountNumber,
        customerName: csvData.fwdrName,
        carrierName: csvData.carrierName,
        piecesInland: csvData.piecesInland,
        weightInland: csvData.weightInland,
        proDate: csvData.proDate,
        customerReferenceNumber: csvData.fwdrRef,
        city: csvData.destCity,
        hazmat: csvData.hazmat
    };
}

async function validateProHeaderDetails(conn: Connection, proDetail: any, proNumber: string) {
    const duplicateReceipt = await warehouseReceiptDB.checkDuplicateProByCarrierName(
        conn,
        proDetail.carrierName,
        proNumber
    );
    if (duplicateReceipt) {
        throw new Error(`Duplicate - Carrier "${proDetail.carrierName}" with PRO "${proNumber}" already added in another Record`);
    }

    const carrier = await carrierDB.getCarrierByName(conn, proDetail.carrierName);
    if (!carrier) {
        throw new Error(`Carrier not found: ${proDetail.carrierName}`);
    }
    return carrier;
}

async function createProHeaderReceiptResponse(conn: Connection, proDetail: any, station: any, carrier: any, userId: number) {
    const receiptNumber = await warehouseReceiptDB.createWarehouseReceiptTemp(conn, {
        verificationId: 0,
        receiptDate: new Date(),
        shipper: proDetail.shipperName,
        customerId: station.customerId,
        stationId: station.stationId,
        carrierId: carrier.carrierId,
        createdBy: userId,
        status: 'INITIATED',
        proNumber: proDetail.proNumber,
        packageId: null,
        receivedBy: null,
        location: null
    });

    const emails = await customerDB.getDepartmentAndPersonnelEmails(conn, station.stationId);
    const stationDefaultEmails = await customerDB.getStationDefaultEmails(conn, station.stationId);

    return {
        proDetailId: proDetail.proDetailId,
        driver: proDetail.driverNumber,
        shipper: proDetail.shipperName,
        shipperAccountNumber: proDetail.shipperAccountNumber,
        customerId: station.customerId,
        customerName: station.customerName,
        stationId: station.stationId,
        stationName: station.stationName,
        customer: station,
        consigneeAccountNumber: proDetail.customrAccountNumber,
        customerReferenceNumber: proDetail.customerReferenceNumber,
        carrierId: carrier.carrierId,
        carrier: carrier.carrierName,
        city: proDetail.city || '',
        weightInland: proDetail.weight || proDetail.weightInland,
        piecesInland: proDetail.pieces || proDetail.piecesInland,
        proNumber: proDetail.proNumber,
        proDate: proDetail.proDate,
        hazmat: proDetail.hazmat || 'N',
        receiptNumber,
        customerEmails: emails,
        stationDefaultEmails
    };
}

async function deleteProcessedProCsv(proNumber: string) {
    const csvFilePath = await findProCsvFile(proNumber);
    if (!csvFilePath || !fs.existsSync(csvFilePath)) return;

    try {
        await fs.promises.unlink(csvFilePath);
        console.log(`CSV file deleted successfully: ${csvFilePath}`);
    } catch (error: any) {
        console.error(`Failed to delete CSV file: ${csvFilePath}`, error.message);
    }
}

export async function getProHeaderDetailsService(conn: Connection, proNumber: string, userId: number) {
    let proDetail = await warehouseReceiptDB.getProHeaderDetailsByProNumber(conn, proNumber);
    console.log(`PRO detail retrieved from database for PRO ${proNumber}:`, proDetail);
    let csvData: ProCsvData | null = null;
    let proDetailFromCsv = false;

    if (!proDetail) {
        try {
            csvData = await getProDetailFromCsv(proNumber);
            console.log(`PRO detail retrieved from CSV for PRO ${proNumber}:`, csvData);
            if (!csvData) {
                throw new Error(`No PRO detail found for PRO number: ${proNumber} (not in database or CSV file)`);
            }

            const validation = validateProCsvData(csvData);
            if (!validation.valid) {
                throw new Error(`Invalid PRO data in CSV: ${validation.errors.join(', ')}`);
            }

            proDetail = mapProCsvDataToDetail(csvData);
            proDetailFromCsv = true;
        } catch (error: any) {
            throw new Error(`Failed to retrieve PRO details: ${error.message}`);
        }
    } else {
        csvData = {
            proNumber: proDetail.proNumber,
            driverNumber: proDetail.driverNumber,
            shipperAccountNumber: proDetail.shipperAccountNumber,
            shipperName: proDetail.shipperName,
            fwdrAccountNumber: proDetail.customrAccountNumber,
            fwdrName: proDetail.customerName,
            fwdrRef: proDetail.customerReferenceNumber,
            piecesInland: proDetail.piecesInland || proDetail.pieces,
            weightInland: proDetail.weightInland || proDetail.weight,
            carrierName: proDetail.carrierName,
            destCity: proDetail.city,
            hazmat: proDetail.hazmat,
            proDate: proDetail.proDate
        };
    }

    if (!proDetail) {
        throw new Error(`Failed to retrieve PRO detail for PRO number: ${proNumber}`);
    }

    const carrier = await validateProHeaderDetails(conn, proDetail, proNumber);
    const station = proDetail.customrAccountNumber
        ? await customerDB.getStationByRmAccountNumber(conn, proDetail.customrAccountNumber)
        : null;
    if (!station) {
        const csvDataForResponse = { ...csvData };
        delete csvDataForResponse.fwdrAccountNumber;
        delete csvDataForResponse.fwdrName;

        return {
            proDetailId: proDetail.proDetailId || null,
            proNumber: proDetail.proNumber,
            driver: proDetail.driverNumber,
            shipper: proDetail.shipperName,
            shipperAccountNumber: proDetail.shipperAccountNumber,
            customerId: null,
            customerName: null,
            stationId: null,
            stationName: null,
            consigneeAccountNumber: proDetail.customrAccountNumber ?? null,
            customerReferenceNumber: proDetail.customerReferenceNumber,
            carrierId: carrier.carrierId,
            carrier: carrier.carrierName,
            city: proDetail.city || '',
            weightInland: proDetail.weightInland || proDetail.weight,
            piecesInland: proDetail.piecesInland || proDetail.pieces,
            proDate: proDetail.proDate,
            hazmat: proDetail.hazmat || 'N',
            receiptNumber: null,
            customerEmails: [],
            stationDefaultEmails: { hasDefaultEmails: 'N', emails: [] },
            csvData: csvDataForResponse
        };
    }

    if (proDetailFromCsv) {
        proDetail.proDetailId = await warehouseReceiptDB.saveProDetail(conn, proDetail);
        await deleteProcessedProCsv(proNumber);
    }

    return createProHeaderReceiptResponse(conn, proDetail, station, carrier, userId);
}

export async function resolveProHeaderCustomerMatchService(
    conn: Connection,
    csvData: ProCsvData,
    customerId: number,
    stationId: number,
    userId: number
) {
    const validation = validateProCsvData(csvData);
    if (!validation.valid) {
        throw new Error(`Invalid PRO data in CSV: ${validation.errors.join(', ')}`);
    }

    const station = await customerDB.getStationByCustomerAndId(conn, customerId, stationId);
    if (!station) {
        throw new Error(`Active station ${stationId} was not found for customer ${customerId}`);
    }

    const proDetail = {
        ...mapProCsvDataToDetail(csvData),
        customrAccountNumber: station.rmAccountNumber ?? "",
        customerName: station.customerName
    };
    const carrier = await validateProHeaderDetails(conn, proDetail, proDetail.proNumber);
    const savedProDetail = {
        ...proDetail,
        proDetailId: await warehouseReceiptDB.saveProDetail(conn, proDetail)
    };
    await deleteProcessedProCsv(proDetail.proNumber);

    return createProHeaderReceiptResponse(conn, savedProDetail, station, carrier, userId);
}



/**
 * GET WAREHOUSE RECEIPT WITH ALL DETAILS
 * - Fetches receipt, freight info with images, rates, and audit logs
 */
function sendZplToPrinter(zpl: string, printerIp: string, printerPort: number): Promise<void> {
    return new Promise((resolve, reject) => {
        const client = new Socket();
        client.connect(printerPort, printerIp, () => {
            client.write(zpl, (err) => {
                if (err) {
                    client.destroy();
                    reject(err);
                    return;
                }
                client.end();
                resolve();
            });
        });

        client.on("error", (err) => {
            client.destroy();
            reject(err);
        });

        client.on("timeout", () => {
            client.destroy();
            reject(new Error("Printer connection timed out"));
        });
    });
}

type LabelReceiptData = WarehouseReceipt & {
    customerName?: string;
    carrierName?: string;
};

async function getGeneratedFreightBarcodeValue(
    conn: Connection,
    receiptId: number | bigint | undefined,
    providedBarcode?: string | null,
    index?: number
) {
    const trimmedBarcode = typeof providedBarcode === "string" ? providedBarcode.trim() : "";
    if (trimmedBarcode) {
        return trimmedBarcode;
    }

    if (typeof index === "number") {
        return `FRT${index + 1}`;
    }

    if (receiptId !== undefined && receiptId !== null) {
        const existingFreightInfos = await warehouseReceiptDB.getFreightInfosByReceipt(conn, Number(receiptId));
        return `FRT${existingFreightInfos.length + 1}`;
    }

    return "FRT1";
}

export async function printWarehouseReceiptLabelService(
    conn: Connection,
    payload: {
        printerPort?: number | string;
        printerIP?: string;
        labelCount?: number;
        receiptNumber?: number;
        customerName?: string;
        packageId?: string;
        shipper?: string;
        carrierName?: string;
        proNumber?: string;
        destination?: string;
        pieces?: number;
        freightBarcodeValue?: string;
        type?: string;
        length?: number;
        width?: number;
        weight?: number;
        height?: number;
    }
) {
    const printerPort = payload.printerPort ? Number(payload.printerPort) : undefined;
    const printerIP = payload.printerIP;
    const normalizedReceiptNumber = payload.receiptNumber !== undefined && payload.receiptNumber !== null
        ? Number(payload.receiptNumber)
        : undefined;

    if (!printerPort || !printerIP || !normalizedReceiptNumber) {
        throw new Error("printerPort, printerIP, and receiptNumber are required");
    }

    const printDataList: Array<{
        labelCount: number;
        totalLabelCount?: number;
        labelSequence?: number;
        receiptNumber: number;
        customerName: string;
        packageId: string;
        shipper: string;
        carrierName: string;
        proNumber: string;
        destination: string;
        pieces: number;
        freightBarcodeValue: string;
        type: string;
        length: number;
        width: number;
        weight: number;
        height: number;
    }> = [];

    // If full payload is provided, use it directly and create a single label.
    if (payload.customerName && payload.shipper && payload.carrierName) {
        printDataList.push({
            labelCount: payload.labelCount && payload.labelCount > 0 ? payload.labelCount : 1,
            receiptNumber: normalizedReceiptNumber,
            customerName: payload.customerName,
            packageId: payload.packageId || "",
            shipper: payload.shipper,
            carrierName: payload.carrierName,
            proNumber: payload.proNumber || "",
            destination: payload.destination || "",
            pieces: payload.pieces || 0,
            freightBarcodeValue: payload.freightBarcodeValue || "",
            type: payload.type || "",
            length: payload.length || 0,
            width: payload.width || 0,
            weight: payload.weight || 0,
            height: payload.height || 0
        });
    } else {
        const receipt = await warehouseReceiptDB.getAllWarehouseReceiptByReceiptNumber(conn, normalizedReceiptNumber) as any | null;
        if (!receipt) {
            throw new Error(`Receipt with number ${normalizedReceiptNumber} not found`);
        }

        console.log("Fetched receipt for printing:", receipt);

        const freightInformation = receipt.receiptId
            ? await warehouseReceiptDB.getFreightInfosByReceipt(conn, Number(receipt.receiptId))
            : [];

        if (freightInformation.length > 0) {
            const receiptLabelCount = Number(receipt.labelCount);
            const totalLabelCount = receiptLabelCount > 0 ? receiptLabelCount : freightInformation.length;

            for (const [index, freight] of freightInformation.entries()) {
                printDataList.push({
                    labelCount: 1,
                    totalLabelCount,
                    labelSequence: index + 1,
                    receiptNumber: Number(receipt.receiptNumber),
                    customerName: receipt.customerName || "",
                    packageId: receipt.packageId || "",
                    shipper: receipt.shipper || "",
                    carrierName: receipt.carrierName || "",
                    proNumber: receipt.proNumber || "",
                    destination: receipt.destination || "",
                    pieces: freight.pieces != null ? Number(freight.pieces) : (receipt.piecesInland || 0),
                    freightBarcodeValue: freight.freightBarcodeValue || receipt.freightBarcodeValue || "",
                    type: freight.type || receipt.type || "",
                    length: freight.length != null ? Number(freight.length) : (receipt.length || 0),
                    width: freight.width != null ? Number(freight.width) : (receipt.width || 0),
                    weight: freight.weight != null ? Number(freight.weight) : (receipt.weight || 0),
                    height: freight.height != null ? Number(freight.height) : (receipt.height || 0)
                });
            }
        } else {

            console.log(receipt.labelCount && receipt.labelCount > 0 ? `Using receipt's labelCount: ${receipt.labelCount}` : "No labelCount provided, defaulting to 1");

            printDataList.push({
                labelCount: receipt.labelCount && receipt.labelCount > 0 ? receipt.labelCount : 1,
                receiptNumber: Number(receipt.receiptNumber),
                customerName: receipt.customerName || "",
                packageId: receipt.packageId || "",
                shipper: receipt.shipper || "",
                carrierName: receipt.carrierName || "",
                proNumber: receipt.proNumber || "",
                destination: receipt.destination || "",
                pieces: receipt.piecesInland || 0,
                freightBarcodeValue: receipt.freightBarcodeValue || "",
                type: receipt.type || "",
                length: receipt.length || 0,
                width: receipt.width || 0,
                weight: receipt.weight || 0,
                height: receipt.height || 0
            });
        }
    }

    const zpl = printDataList.map((printData) => dataToZPL(printData)).join("");

    console.log("ZPL to be sent to printer:", zpl);

    await sendZplToPrinter(zpl, printerIP, printerPort);
    return {
        success: true,
        printedTo: printerIP,
        printerPort,
        printData: printDataList.length > 1 ? printDataList : printDataList[0]
    };
}

export async function getAuditLogsForReceiptService(conn: Connection, receiptId: number) {
    const auditLogs = await warehouseReceiptDB.getAuditLogsByReceiptId(conn, receiptId);
    return auditLogs;
}

export async function updateWarehouseReceiptLocationService(
    conn: Connection,
    receiptId: number,
    location: string,
    userId: number,
    badFreightImagePaths: string[] = []
) {
    const receipt = await warehouseReceiptDB.getWarehouseReceiptById(conn, receiptId);

    console.log(`Updating location for receipt ID ${receiptId} to ${location} by user ID ${userId}`);
    if (!receipt) {
        throw new Error(`Receipt with ID ${receiptId} not found`);
    }

    await conn.beginTransaction();
    try {
        await warehouseReceiptDB.updateWarehouseReceiptLocation(conn, receiptId, location);
        for (const imagePath of badFreightImagePaths) {
            await warehouseReceiptDB.createBadFreightConditionImage(conn, receiptId, imagePath);
        }
        await conn.commit();
    } catch (error) {
        await conn.rollback();
        throw error;
    }

    emitAuditLog({
        receiptNumber: receipt.receiptNumber ? receipt.receiptNumber : 0,
        receiptId,
        proNumber: receipt.proNumber,
        userId: userId,
        status: "LOCATION_UPDATED",
        description: `Receipt location updated from ${receipt.location} to ${location}`,
        level: "INFO"
    });

    return { success: true };
}

export async function warehouseReceiptAccountHoldService(conn: Connection, receiptIds: number[], userId: number) {
    console.log(`Updating account hold status for receipts ${receiptIds} by user ID ${userId}`);
    for (const receiptId of receiptIds) {
        const receipt = await warehouseReceiptDB.getWarehouseReceiptById(conn, receiptId);
        if (!receipt) {
            throw new Error(`Receipt with ID ${receiptId} not found`);
        }

        await warehouseReceiptDB.warehouseReceiptAccountHold(conn, receiptId, 'Y', 'PENDING');

        emitAuditLog({
            receiptNumber: receipt.receiptNumber ? receipt.receiptNumber : 0,
            receiptId,
            proNumber: receipt.proNumber,
            userId: userId,
            status: "ACCOUNT_ON_HOLD",
            description: `Receipt account status updated to ON HOLD`,
            level: "INFO"
        });
    }
}

export async function warehouseReceiptAccountHoldRevertService(conn: Connection, receiptIds: number[], userId: number) {
    for (const receiptId of receiptIds) {
        const receipt = await warehouseReceiptDB.getWarehouseReceiptById(conn, receiptId);
        if (!receipt) {
            throw new Error(`Receipt with ID ${receiptId} not found`);
        }

        await warehouseReceiptDB.warehouseReceiptAccountHold(conn, receiptId, 'N', 'APPROVED');

        emitAuditLog({
            receiptNumber: receipt.receiptNumber ? receipt.receiptNumber : 0,
            receiptId,
            proNumber: receipt.proNumber,
            userId: userId,
            status: "ACCOUNT_ON_HOLD_REVERTED",
            description: `Receipt account status reverted to APPROVED`,
            level: "INFO"
        });
    }
}


export async function warehouseReceiptRateReadyForApprovalService(conn: Connection, receiptId: number, rateDetails: { rate: number, dimFactor: number, baseRate: number, minRate: number, maxRate: number, hasFlatRate: 'Y' | 'N', notesForFlatRate: string | null }, userId: number) {

    await conn.beginTransaction();

    try {
        const receipt = await warehouseReceiptDB.getWarehouseReceiptById(conn, receiptId);
        if (!receipt) {
            throw new Error(`Receipt with ID ${receiptId} not found`);
        }

        if (rateDetails.hasFlatRate) {
            await warehouseReceiptDB.updateWarehouseReceiptForReadyForApproval(conn, receiptId, {
                approvalStatus: 'READY',
                hasFlatRate: rateDetails.hasFlatRate,
                notesForFlatRate: rateDetails.notesForFlatRate ? rateDetails.notesForFlatRate : null,
                requestedBy: userId
            });
        }


        const rate = await warehouseReceiptDB.getWarehouseReceiptRate(conn, receiptId);
        if (!rate) {
            await warehouseReceiptDB.createWarehouseReceiptRate(conn, {
                receiptId,
                rate: rateDetails.rate,
                dimFactor: rateDetails.dimFactor,
                baseRate: rateDetails.baseRate,
                minRate: rateDetails.minRate,
                maxRate: rateDetails.maxRate
            });
        } else {
            await warehouseReceiptDB.updateWarehouseReceiptRate(conn, receiptId, {
                rate: rateDetails.rate,
                dimFactor: rateDetails.dimFactor,
                baseRate: rateDetails.baseRate,
                minRate: rateDetails.minRate,
                maxRate: rateDetails.maxRate
            });
        }

        emitAuditLog({
            receiptNumber: receipt.receiptNumber ? receipt.receiptNumber : 0,
            receiptId,
            proNumber: receipt.proNumber,
            userId: userId,
            status: "READY_FOR_APPROVAL",
            description: `Rate details updated and ready for approval by user ID ${await userDB.getUserName(conn, userId)}`,
            level: "INFO"
        });

        await conn.commit();
    }
    catch (err) {
        await conn.rollback();
        throw err;
    }

}

export async function warehouseReceiptRateApproveService(conn: Connection, receiptIds: number[], userId: number) {
    await conn.beginTransaction();
    try {
        const approverName = await userDB.getUserName(conn, userId);

        for (const receiptId of receiptIds) {
            const receipt = await warehouseReceiptDB.getWarehouseReceiptById(conn, receiptId);
            if (!receipt) {
                throw new Error(`Receipt with ID ${receiptId} not found`);
            }
            await warehouseReceiptDB.updateWarehouseReceiptApproval(conn, receiptId, {
                approvalStatus: 'APPROVED',
                accountOnHold: 'N',
                approvedBy: userId
            });

            emitAuditLog({
                receiptNumber: receipt.receiptNumber ? receipt.receiptNumber : 0,
                receiptId,
                proNumber: receipt.proNumber,
                userId: userId,
                status: "RATE_APPROVED",
                description: `Receipt rate approved by user ID ${approverName}`,
                level: "INFO"
            });
        }

        await conn.commit();
    }
    catch (err) {
        await conn.rollback();
        throw err;
    }
}

export async function exportWarehouseReceiptsToSpreadsheetService(
    conn: Connection,
    status?: string,
    approvalStatus?: string,
    receiptNumber?: string,
    accounting?: boolean,
    filters?: {
        startDate?: string;
        endDate?: string;
        customerId?: number;
        stationId?: number;
        carrierId?: number;
        location?: string;
        proNumber?: string;
        verificationId?: number;
        destination?: string;
        packageId?: string;
        customerRefNumber?: string;
        shipper?: string;
    }
) {
    const { data: receipts } = await warehouseReceiptDB.listWarehouseReceipts(
        conn,
        undefined,
        undefined,
        status,
        approvalStatus,
        receiptNumber,
        accounting,
        filters
    );

    if (!receipts || receipts.length === 0) {
        throw new Error("No Record Found");
    }

    const receiptRows = await Promise.all(
        receipts.map(async (receipt: any) => {
            const freightInformation = receipt.receiptId
                ? await warehouseReceiptDB.getFreightInfosByReceipt(conn, Number(receipt.receiptId))
                : [];

            const dims = Array.isArray(freightInformation) && freightInformation.length > 0
                ? freightInformation
                : [null];

            return dims.map((dim: any, index: number) => ({
                receiptNumber: index === 0 ? receipt.receiptNumber ?? "" : "",
                customerName: index === 0 ? receipt.customerName ?? "" : "",
                stationName: index === 0 ? receipt.stationName ?? "" : "",
                carrierName: index === 0 ? receipt.carrierName ?? "" : "",
                location: index === 0 ? receipt.location ?? "" : "",
                proNumber: index === 0 ? receipt.proNumber ?? "" : "",
                destination: index === 0 ? receipt.destination ?? "" : "",
                createdDate: index === 0 && receipt.createdAt ? new Date(receipt.createdAt).toLocaleDateString() : "",
                onHandDate: index === 0 && receipt.onHandDate ? new Date(receipt.onHandDate).toLocaleDateString() : "",
                status: index === 0 ? receipt.status ?? "" : "",
                idVerification: index === 0 ? receipt.verificationId ?? "" : "",
                shipper: index === 0 ? receipt.shipper ?? "" : "",
                packageId: index === 0 ? receipt.packageId ?? "" : "",
                customerRefNumber: index === 0 ? receipt.customerRefNumber ?? "" : "",
                hazmat: index === 0 ? (() => {
                    const value = receipt.hazMat ?? receipt.hazmat ?? "";
                    if (typeof value === "string") {
                        const normalized = value.trim().toUpperCase();
                        if (normalized === "Y") return "Yes";
                        if (normalized === "N") return "No";
                        return value;
                    }
                    return value ?? "";
                })() : "",
                pieces: dim?.pieces ?? "",
                type: dim?.type ?? "",
                length: dim?.length ?? "",
                width: dim?.width ?? "",
                height: dim?.height ?? "",
                weight: dim?.weight ?? "",
            }));
        })
    );

    const rows = receiptRows.flat();

    const workbook = new ExcelJS.Workbook();
    const worksheet = workbook.addWorksheet("Warehouse Receipts");

    worksheet.columns = [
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

    worksheet.addRows(rows);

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

    return workbook;
}


export async function sendWarehouseReceiptToCustomEmailService(
    conn: Connection,
    receiptId: number,
    emails: string[],
    userId: number
) {
    const receipt = await warehouseReceiptDB.getWarehouseReceiptById(conn, receiptId);
    if (!receipt) {
        throw new Error(`Receipt with ID ${receiptId} not found`);
    }

    const freightInformation = await warehouseReceiptDB.getFreightInfosByReceipt(conn, receiptId);
    const freightWithImages = await Promise.all(
        freightInformation.map(async (freight) => ({
            ...freight,
            images: await warehouseReceiptDB.getFreightImages(conn, freight.freightId)
        }))
    );

    const [rate, auditLogs, documents, badFreightConditionImages, customerEmails, stationDefaultEmails] = await Promise.all([
        warehouseReceiptDB.getWarehouseReceiptRate(conn, receiptId),
        warehouseReceiptDB.getAuditLogsByReceipt(conn, receiptId),
        warehouseReceiptDB.getDocumentsByReceiptId(conn, receiptId),
        warehouseReceiptDB.getBadFreightConditionImages(conn, receiptId),
        customerDB.getDepartmentAndPersonnelEmails(conn, receipt.stationId),
        customerDB.getStationDefaultEmails(conn, receipt.stationId)
    ]);

    const receiptWithDetails = {
        ...receipt,
        freightInformation: freightWithImages,
        rate,
        auditLogs,
        uploadedDocuments: documents,
        badFreightConditionImages,
        customerEmails,
        stationDefaultEmails
    };

    const tempReceiptOutPath = ensureUploadDirExists(process.env.TEMP_RECEIPT_OUTPUT);
    const pdfFilePath = await createWarehouseReceiptPDF(receiptWithDetails, false, tempReceiptOutPath);
    const normalizedStatus = typeof receiptWithDetails.status === "string"
        ? receiptWithDetails.status.trim().toUpperCase().replace(/[\s-]+/g, "_")
        : "";
    const supportedEmailStatuses = [
        "INITIATED",
        "ON_HAND",
        "SHIPPED",
        "DISCARDED",
        "REJECTED",
        "ACCEPTED",
        "PREPARED",
        "SCANNED"
    ] as const;
    const emailStatus = supportedEmailStatuses.find((status) => status === normalizedStatus);

    const imageAttachmentPath = buildReceiptEmailAttachmentPath(
        receiptWithDetails,
        tempReceiptOutPath,
        receiptWithDetails.freightInformation?.length === 1
    );
    const attachmentPaths = imageAttachmentPath
        ? imageAttachmentPath.split(";").map((value) => value.trim()).filter(Boolean)
        : [];

    if (pdfFilePath && !attachmentPaths.includes(pdfFilePath)) {
        attachmentPaths.push(pdfFilePath);
    }

    if (Array.isArray(documents) && documents.length > 0) {
        const documentsOutPath = ensureUploadDirExists(process.env.WAREHOUSE_DOC_PATH);
        const fullDocPaths = documents
            .map((doc: any) => (doc?.filePath ? path.join(documentsOutPath, doc.filePath) : null))
            .filter((docPath): docPath is string => Boolean(docPath));

        attachmentPaths.push(...fullDocPaths);
    }

    const attachmentString = [...new Set(attachmentPaths)].join(";");

    for (const emailRecipient of emails) {

        console.log(`Queuing email notification for receipt #${receiptWithDetails.receiptNumber} to ${emailRecipient} with status ${emailStatus} and attachments: ${attachmentString}`);

        console.log(`Email details:
        - Receipt Number: ${receiptWithDetails.receiptNumber}
        - Recipient: ${emailRecipient}
        - Status: ${emailStatus}
        - Attachments: ${attachmentString}`);
        // emitEmail will queue email notification asynchronously
        emitEmail({
            receiptNumber: receiptWithDetails.receiptNumber,
            to: emailRecipient,
            shipper: receiptWithDetails.shipper,
            status: emailStatus,
            hasAttachment: true,
            attachmentPath: attachmentString
        });
    }

}

/**
 * GET RECEIPT FOR SHIPMENT CREATION
 * Accepts optional filters: receiptNumber, startDate, endDate, proNumbers (array)
 */
export async function getWarehouseReceiptForShipmentService(
    conn: Connection,
    filters: {
        shipmentType?: string;
        manifestType?: string;
        receiptNumber?: number;
        customerId?: number;
        destination?: string;
        stationScope?: "ALL" | "SPECIFIC";
        stationId?: number;
        startDate?: string;
        endDate?: string;
        proNumbers?: string[];
    }
) {
    const error = (message: string) => {
        const validationError = new Error(message) as Error & { statusCode?: number };
        validationError.statusCode = 400;
        return validationError;
    };
    const shipmentType = String(filters.shipmentType || "").toUpperCase();
    const manifestType = String(filters.manifestType || "DIRECT").toUpperCase();
    const directShipment = shipmentType === "AIR" || shipmentType === "OCEAN_LCL";
    const fclShipment = shipmentType === "OCEAN_FCL";

    if (!directShipment && !fclShipment) throw error("shipmentType must be AIR, OCEAN_FCL, or OCEAN_LCL");
    if (directShipment && (!Number.isInteger(filters.receiptNumber) || (filters.receiptNumber as number) <= 0)) {
        throw error("receiptNumber is required for AIR and OCEAN_LCL shipments");
    }
    if (fclShipment && (!Number.isInteger(filters.customerId) || (filters.customerId as number) <= 0)) throw error("customerId is required for OCEAN_FCL shipments");
    if (fclShipment && !["DIRECT", "PRO_SEARCH", "DATE_RANGE"].includes(manifestType)) {
        throw error("manifestType must be DIRECT, PRO_SEARCH, or DATE_RANGE for OCEAN_FCL shipments");
    }
    if (fclShipment && !filters.destination?.trim()) throw error("destination is required for OCEAN_FCL shipments");
    if (filters.stationScope !== "ALL" && filters.stationScope !== "SPECIFIC") {
        throw error("stationScope must be ALL or SPECIFIC");
    }
    if (filters.stationScope === "SPECIFIC" && (!Number.isInteger(filters.stationId) || (filters.stationId as number) <= 0)) {
        throw error("stationId is required when stationScope is SPECIFIC");
    }
    if (fclShipment && manifestType === "DATE_RANGE" && (!filters.startDate || !filters.endDate)) {
        throw error("startDate and endDate are required for DATE_RANGE manifest searches");
    }

    const result = await warehouseReceiptDB.getWarehouseReceiptForShipment(conn, {
        ...filters,
        shipmentType,
        manifestType,
        stationScope: filters.stationScope || "ALL",
    });
    if (!result) return null;

    return Promise.all(result.map(async (receipt) => {
        const freightInfo = await warehouseReceiptDB.getFreightInfosByReceipt(conn, receipt.receiptId);
        const scannedItems = freightInfo.filter((freight) => String(freight.isScanned).toUpperCase() === "Y");
        const unscannedItems = freightInfo.filter((freight) => String(freight.isScanned).toUpperCase() !== "Y");

        return {
            ...receipt,
            freightSummary: {
                total: freightInfo.length,
                scanned: scannedItems.length,
                unscanned: unscannedItems.length,
                scannedItems,
                unscannedItems,
            },
        };
    }));
}

export async function createFreightInfoTempService(conn: Connection) {
    await conn.beginTransaction();
    try {
        const freightBarcodeValue = await warehouseReceiptDB.createFreightInfoTemp(conn);
        await conn.commit();
        return freightBarcodeValue;
    } catch (err) {
        await conn.rollback();
        throw err;
    }
}