import { NextFunction, Request, Response } from 'express';
import { Connection } from 'odbc';
import { db } from '../config/db2';
import * as authorizationRepository from '../database/authorization/authorizationRepository';

export interface DataScope {
    restricted: boolean;
    customerId: number | null;
    stationIds: number[];
    stationId: number | null;
}

declare global {
    namespace Express {
        interface Request {
            dataScope?: DataScope;
        }
    }
}

function getRequestedIds(req: Request, field: 'customerId' | 'stationId'): unknown[] {
    const values: unknown[] = [];
    const add = (value: unknown) => {
        if (value !== undefined && value !== null && value !== '') values.push(value);
    };

    add(req.params?.[field]);
    add(req.query?.[field]);
    add(req.body?.[field]);

    const freightDetails = req.body?.freightDetails;
    if (Array.isArray(freightDetails)) {
        for (const detail of freightDetails) add(detail?.[field]);
    }

    return values;
}

export function applyDataScope() {
    return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
        let conn: Connection | null = null;
        try {
            const userId = Number((req as any).user?.userId);
            if (!Number.isSafeInteger(userId) || userId <= 0) {
                res.status(401).json({ success: false, message: 'Unauthorized' });
                return;
            }

            conn = await db();
            const user = await authorizationRepository.getUserById(conn, userId);
            if (!user || user.activeStatus !== 'Y') {
                res.status(401).json({ success: false, message: 'Unauthorized' });
                return;
            }

            if (user.userType === 'EMPLOYEE') {
                req.dataScope = {
                    restricted: false,
                    customerId: null,
                    stationIds: [],
                    stationId: null,
                };
                next();
                return;
            }

            if (!Number.isSafeInteger(Number(user.customerId)) || Number(user.customerId) <= 0) {
                res.status(403).json({ success: false, message: 'Forbidden: Customer account is not assigned to a customer' });
                return;
            }

            const customerId = Number(user.customerId);

            const requestedCustomerIds = getRequestedIds(req, 'customerId');
            if (requestedCustomerIds.some((rawCustomerId) => {
                const requestedCustomerId = Number(rawCustomerId);
                return !Number.isSafeInteger(requestedCustomerId) || requestedCustomerId !== customerId;
            })) {
                res.status(403).json({ success: false, message: 'Forbidden: Customer does not own this resource' });
                return;
            }

            const stationIds = await authorizationRepository.getCustomerAssignedStationIds(conn, userId, customerId);

            const requestedStationIds = getRequestedIds(req, 'stationId');
            let stationId: number | null = null;

            if (requestedStationIds.length > 0) {
                const stationValues = requestedStationIds.map((rawStationId) => Number(rawStationId));
                if (stationValues.some((requestedStationId) =>
                    !Number.isSafeInteger(requestedStationId) || !stationIds.includes(requestedStationId)
                )) {
                    res.status(403).json({ success: false, message: 'Forbidden: Station is not assigned to this customer' });
                    return;
                }

                if (stationValues.length === 1) stationId = stationValues[0];
                if (stationValues.length > 1 && new Set(stationValues).size === 1) stationId = stationValues[0];
            }

            req.dataScope = {
                restricted: true,
                customerId,
                stationIds,
                stationId,
            };
            next();
        } catch (error: any) {
            res.status(500).json({ success: false, message: error?.message || 'Failed to apply data scope' });
        } finally {
            if (conn) await conn.close();
        }
    };
}
