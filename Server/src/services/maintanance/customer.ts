import { Connection } from 'odbc';
import * as customerDB from '../../database/maintanance';
import { DataScope } from '../../middleware/dataScope';

export async function getCustomerWithStationDropdownService(
    conn: Connection,
    search: string,
    dataScope?: DataScope,
): Promise<{
    stationId: number;
    stationName: string;
    customerId: number;
    customerName: string;
    emails: {
        entryId: number;
        entryType: "Department" | "Personnel";
        entryEmail: string;
    }[];
}[]> {
    // Step 1: Get customer + station list
    const stations = await customerDB.getCustomerWithStationDropdown(conn, search, dataScope);

    // Step 2: For each station, fetch deduplicated emails
    const enrichedResult = await Promise.all(
        stations.map(async (station) => {
            const emails = await customerDB.getDepartmentAndPersonnelEmails(conn, station.stationId);

            const stationDefaultEmails = await customerDB.getStationDefaultEmails(conn, station.stationId);

            return {
                ...station,
                emails, // already deduplicated by query
                stationDefaultEmails
            };
        })
    );

    return enrichedResult;
}

export async function getCustomerDropdown(conn: Connection, search: string, getAll: boolean, dataScope?: DataScope): Promise<{ customerId: number, customerName: string }[]> {
    const customers = await customerDB.getCustomerDropdown(conn, search, getAll, dataScope)
    return customers;
}

export async function getStationDropdown(conn: Connection, customerId: number, search: string, getAll: boolean, dataScope?: DataScope): Promise<{ stationId: number, stationName: string }[]> {
    const customers = await customerDB.getStationDropdown(conn, customerId, search, getAll, dataScope)
    return customers;
}