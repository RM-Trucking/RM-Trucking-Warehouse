import { forwardRef } from 'react';
import PropTypes from 'prop-types';
import Barcode from 'react-barcode';
import RMLogo from '../../assets/RM.png';

const TITLES = {
    AIR: 'Airport Transfer',
    LCL: 'Ocean Export LCL',
    OCEAN_LCL: 'Ocean Export LCL',
    FCL: 'Ocean Export FCL',
    OCEAN_FCL: 'Ocean Export FCL',
};

const border = '1px solid #111';
const cell = { border, padding: '4px 6px', fontSize: 11, lineHeight: 1.3, verticalAlign: 'top' };
const baseHeading = { ...cell, background: '#cccccc', color: '#000', fontWeight: 700, textAlign: 'center', fontSize: 11, letterSpacing: 0.2 };
const valueOrBlank = (value) => value ?? '';
const firstValue = (data, fields) => fields.find((field) => data?.[field] !== undefined && data?.[field] !== null && data?.[field] !== '')
    ? data[fields.find((field) => data?.[field] !== undefined && data?.[field] !== null && data?.[field] !== '')]
    : '';
const formatDate = (value) => {
    if (!value) return '';
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? valueOrBlank(value) : date.toLocaleDateString('en-US', { month: '2-digit', day: '2-digit', year: 'numeric' });
};
const getReceiptNumber = (receipt) => typeof receipt === 'object'
    ? firstValue(receipt, ['receiptNumber', 'warehouseReceiptNumber', 'warehouseNo'])
    : receipt;
const getContainerNumber = (container) => typeof container === 'object'
    ? firstValue(container, ['container', 'containerNo', 'containerNumber'])
    : container;

const ShipmentPrintTemplate = forwardRef(({ data }, ref) => {
    const isFcl = ['FCL', 'OCEAN_FCL'].includes(data?.shipmentType);
    const isLcl = ['LCL', 'OCEAN_LCL'].includes(data?.shipmentType);
    const warehouseOnly = isFcl || isLcl;
    const heading = isFcl ? { ...baseHeading, background: '#000', color: '#fff' } : baseHeading;
    const title = TITLES[data?.shipmentType] || '';
    const barcode = firstValue(data, ['barcodeNumber', 'rmNumber', 'rmProNo']);
    const hasReceipts = Array.isArray(data?.receipts);
    const receipts = hasReceipts ? data.receipts : [];
    const containers = Array.isArray(data?.containers) ? data.containers : [];
    const totalPieces = firstValue(data, ['pieces', 'totalPieces']);
    const totalWeight = firstValue(data, ['weight', 'totalWeight']);
    const companyAddressLine1 = firstValue(data, ['companyAddressLine1']);
    const companyAddressLine2 = firstValue(data, ['companyAddressLine2']);
    const companyPhoneNumber = firstValue(data, ['companyPhoneNumber']);
    const companyFaxNumber = firstValue(data, ['companyFaxNumber']);
    const shipperName = firstValue(data, ['shipperName']);
    const shipperAddress = firstValue(data, ['shipperAddress']);
    const shipperCityStateZip = firstValue(data, ['shipperCityStateZip']);
    const shipperContact = firstValue(data, ['shipperContact']);
    const oceanConsignee = warehouseOnly ? firstValue(data, ['consigneeForOcean']) : '';
    const consigneeName = oceanConsignee || firstValue(data, isFcl ? ['destinationRailYardName', 'railYardName', 'consigneeName', 'airlineName'] : ['airlineName', 'consigneeName', 'consignee', 'consigneeId']);
    const consigneeAddress = firstValue(data, isFcl ? ['destinationRailYardAddress', 'railYardAddress', 'consigneeAddress', 'airlineAddress'] : ['consigneeAddress', 'airlineAddress', 'destination']);
    const consigneeCity = firstValue(data, isFcl ? ['destinationRailYardCityStateZip', 'consigneeCityStateZip', 'airlineCityStateZip'] : ['consigneeCityStateZip', 'airlineCityStateZip']);
    const consigneeContact = firstValue(data, isFcl ? ['destinationRailYardContact', 'consigneeContact', 'airlineContact'] : ['consigneeContact', 'airlineContact']);
    const instructions = firstValue(data, ['instructions', 'specialInstructions', 'remarks', 'notes']);
    const receiptNumbers = receipts.map(getReceiptNumber).filter(Boolean);
    const containerNumbers = containers.map(getContainerNumber).filter(Boolean);
    const receiptContainerPageCount = Math.max(
        1,
        warehouseOnly ? Math.ceil(receiptNumbers.length / 40)
            : Math.ceil(Math.max(receiptNumbers.length, containerNumbers.length) / 20)
    );

    return (
        <div ref={ref} style={{ width: 760, minHeight: 1040, margin: '0 auto', padding: 14, boxSizing: 'border-box', color: '#000', background: '#fff', fontFamily: 'Arial, sans-serif', ...(isFcl ? { printColorAdjust: 'exact', WebkitPrintColorAdjust: 'exact' } : {}) }}>
            <style>{`
                @page { size: A4 portrait; margin: 8mm; }
                .shipment-barcode svg { width: 100%; height: 38px; display: block; }
                .fcl-print-table td { overflow-wrap: anywhere; }
                .fcl-print-table { break-inside: avoid; }
                @media print { .fcl-print-table th, .fcl-print-table td { print-color-adjust: exact; -webkit-print-color-adjust: exact; } }
                @media print { body { margin: 0; } }
            `}</style>

            {Array.from({ length: receiptContainerPageCount }, (_, pageIndex) => (
                <div
                    key={pageIndex}
                    style={{
                        minHeight: 1012,
                        ...(pageIndex > 0 ? { pageBreakBefore: 'always', breakBefore: 'page' } : {}),
                    }}
                >

            <table style={{ width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed' }}>
                <tbody>
                    <tr>
                        <td style={{ ...cell, border: 'none', width: isFcl ? '65%' : '58%', height: 92, verticalAlign: 'middle', padding: 8 }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 15 }}>
                                <img src={RMLogo} alt="R&M Trucking" style={{ width: 160, height: 60, objectFit: 'contain' }} />
                                <div style={{ fontSize: 12, lineHeight: 1.35, fontWeight: 700 }}>
                                    {companyAddressLine1}<br />
                                    {companyAddressLine2}<br />
                                    {companyPhoneNumber}{companyPhoneNumber && companyFaxNumber ? '  ' : ''}{companyFaxNumber}
                                </div>
                            </div>
                        </td>
                        <td style={{ ...cell, width: isFcl ? '35%' : '42%', padding: 8 }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
                                <strong style={{ fontSize: 16 }}>{title}</strong>
                                <span style={{ fontSize: 9.5 }}>Date : {formatDate(firstValue(data, ['createdAt', 'shipmentDate', 'bookingDate']))}</span>
                            </div>
                            <div style={{ display: 'grid', gridTemplateColumns: '72px minmax(0, 1fr)', alignItems: 'center', marginTop: 7 }}>
                                <span style={{ fontSize: 11 }}>Bar Code :</span>
                                <div className="shipment-barcode">
                                    {barcode ? <Barcode value={String(barcode)} format="CODE128" width={2.5} height={38} margin={0} displayValue={false} /> : null}
                                </div>
                            </div>
                            <div style={{ marginTop: 4, fontSize: 11 }}>RM PRO No : <strong style={{ marginLeft: 12, fontSize: 12 }}>{barcode}</strong></div>
                        </td>
                    </tr>
                </tbody>
            </table>

            <table style={{ width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed', marginTop: 26 }}>
                <tbody>
                    <tr>
                        <td style={{ ...heading, width: '50%', fontSize: 11, padding: '5px 7px' }}>SHIPPER</td>
                        <td style={{ ...heading, width: '50%', fontSize: 11, padding: '5px 7px' }}>{isFcl ? 'DESTINATION RAIL YARD' : 'CONSIGNEE'}</td>
                    </tr>
                    <tr>
                        <td style={{ ...cell, fontSize: 11 }}><strong>Bill To :</strong>&nbsp; {firstValue(data, ['customerName', 'customer', 'customerId'])}</td>
                        <td style={{ ...cell, fontSize: 11 }}><strong>Name :</strong>&nbsp; {consigneeName}</td>
                    </tr>
                    <tr>
                        <td style={{ ...cell, fontSize: 11 }}><strong>Name :</strong>&nbsp; {shipperName}</td>
                        <td style={{ ...cell, fontSize: 11 }}><strong>Address :</strong>&nbsp; {consigneeAddress}</td>
                    </tr>
                    <tr>
                        <td style={{ ...cell, fontSize: 11 }}><strong>Address :</strong>&nbsp; {shipperAddress}</td>
                        <td style={{ ...cell, fontSize: 11 }}><strong>City/State/Zip :</strong>&nbsp; {consigneeCity}</td>
                    </tr>
                    <tr>
                        <td style={{ ...cell, fontSize: 11 }}><strong>City/State/Zip :</strong>&nbsp; {shipperCityStateZip}&nbsp;&nbsp;&nbsp; <strong>Contact :</strong>&nbsp; {shipperContact}</td>
                        <td style={{ ...cell, fontSize: 11 }}><strong>Contact :</strong>&nbsp; {consigneeContact}</td>
                    </tr>
                </tbody>
            </table>

            {isFcl ? (
                <>
                    <table className="fcl-print-table" style={{ width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed', marginTop: 30 }}>
                        <colgroup><col style={{ width: '13%' }} /><col style={{ width: '37%' }} /><col style={{ width: '14%' }} /><col style={{ width: '36%' }} /></colgroup>
                        <tbody>
                            <tr>
                                <td style={cell}>Container #</td><td style={cell}>{containerNumbers.join(', ') || firstValue(data, ['containerNo', 'containerNumber'])}</td>
                                <td style={cell}>Booking #</td><td style={cell}>{firstValue(data, ['booking', 'bookingNumber'])}</td>
                            </tr>
                            <tr>
                                <td style={cell}>Customer Ref #</td><td style={cell}>{firstValue(data, ['customerRefNumber'])}</td>
                                <td style={cell}>Early Return Date</td><td style={cell}>{formatDate(data?.earlyReturnDate)}</td>
                            </tr>
                            <tr>
                                <td style={cell}>Seal #</td><td style={cell}>{firstValue(data, ['sealNumber', 'sealNo'])}</td>
                                <td style={cell}>Drop by Date</td><td style={cell}>{formatDate(data?.dropByDate)}</td>
                            </tr>
                            <tr>
                                <td style={cell}>MISC</td><td style={cell}></td>
                                <td style={heading} colSpan={2}>SPECIAL INSTRUCTIONS / REMARKS</td>
                            </tr>
                            <tr>
                                <td colSpan={2} style={{ padding: 0, verticalAlign: 'top' }}>
                                    <table style={{ width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed' }}>
                                        <tbody>
                                            <tr>
                                                <td style={{ ...heading, textAlign: 'left', width: '30%' }}>Total<br />No of Pieces</td>
                                                <td style={{ ...heading, textAlign: 'left', width: '30%' }}>Total<br />Weight</td>
                                                <td style={{ ...heading, textAlign: 'left', width: '40%' }}>Total<br />No of Warehouse Receipt</td>
                                            </tr>
                                            <tr>
                                                <td style={{ ...cell, height: 54 }}>{totalPieces}</td>
                                                <td style={cell}>{totalWeight}</td>
                                                <td style={cell}>{hasReceipts ? receipts.length : ''}</td>
                                            </tr>
                                        </tbody>
                                    </table>
                                </td>
                                <td colSpan={2} style={{ ...cell, whiteSpace: 'pre-wrap' }}>{instructions}</td>
                            </tr>
                        </tbody>
                    </table>
                    <div style={{ border, borderTop: '6px solid #000', padding: '24px 12px', textAlign: 'center', fontSize: 10, lineHeight: 1.5, breakInside: 'avoid' }}>
                        <strong>SUBJECT TO ALL GOVERNING TARIFFS PUBLISHED BY R&amp;M TRUCKING, INC.</strong>
                        <div style={{ marginTop: 12 }}>ALL LOADS: SHIPPER LOAD, STOW, AND COUNT HAZARDOUS GOODS MUST BE SECURE TO PREVENT MOVEMENT DURING TRANSPORT.</div>
                        <div>IF DROPPED EMPTY/LOADED MUST BE SENT VIA EMAIL TO RAILDISPATCH@RMTRUCKING.COM - RECOVERY WITHIN 36 BUSINESS HOURS</div>
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 16, padding: '18px 6px 24px', fontSize: 11, breakInside: 'avoid' }}>
                        {[
                            ['Driver', firstValue(data, ['driverName', 'driverNumber', 'driver'])],
                            ['Received By', firstValue(data, ['receivedBy'])],
                            ['Date', ''],
                            ['Time', ''],
                        ].map(([label, value]) => (
                            <div key={label}>
                                <span>{label}</span>
                                <div style={{ minHeight: 22, borderBottom: border, marginTop: 6, overflowWrap: 'anywhere' }}>{value}</div>
                            </div>
                        ))}
                    </div>
                </>
            ) : (<>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr' }}>
                <div>
                    <table style={{ width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed' }}>
                        <tbody>
                            <tr><td style={{ ...heading, width: '23%' }}>Total<br />No of Pieces</td><td style={{ ...heading, width: '34%' }}>Total<br />Weight</td><td style={{ ...heading, width: '43%' }}>Total<br />No of Warehouse Receipt</td></tr>
                            <tr><td style={{ ...cell, height: 43, textAlign: 'center', fontWeight: 700 }}>{totalPieces}</td><td style={{ ...cell, textAlign: 'center', fontWeight: 700 }}>{totalWeight}</td><td style={{ ...cell, textAlign: 'center', fontWeight: 700 }}>{hasReceipts ? receipts.length : ''}</td></tr>
                            <tr><td style={{ ...cell, height: 22 }} colSpan={1}>Booking #</td><td style={cell} colSpan={2}>{firstValue(data, ['booking', 'bookingNumber'])}</td></tr>
                            <tr><td style={{ ...cell, height: 22, fontSize: 10 }} colSpan={1}>Customer Ref #</td><td style={{ ...cell, fontSize: 9 }} colSpan={2}>{firstValue(data, ['customerRefNumber'])}</td></tr>
                            <tr><td style={{ ...cell, height: 22 }} colSpan={1}>MISC</td><td style={cell} colSpan={2}></td></tr>
                            <tr><td style={heading} colSpan={3}>RECEIVED IN GOOD ORDER EXCEPT AS NOTED</td></tr>
                            <tr><td style={{ ...cell, height: 80 }} colSpan={3}>{firstValue(data, ['receivedConditionNotes', 'conditionNotes'])}</td></tr>
                            <tr><td style={cell}>Received By</td><td style={cell} colSpan={2}>{firstValue(data, ['receivedBy'])}</td></tr>
                            <tr><td style={cell}>Date</td><td style={cell} colSpan={2}></td></tr>
                            <tr><td style={cell}>Time</td><td style={cell} colSpan={2}></td></tr>
                        </tbody>
                    </table>
                </div>
                <div>
                    <table style={{ width: '100%', height: '100%', borderCollapse: 'collapse', tableLayout: 'fixed' }}>
                        <tbody>
                            <tr><td style={heading} colSpan={3}>SPECIAL INSTRUCTIONS / REMARKS</td></tr>
                            <tr><td style={{ ...cell, height: 177, whiteSpace: 'pre-wrap' }} colSpan={3}>{instructions}</td></tr>
                            {isLcl ? (
                                <>
                                    <tr><td style={{ ...cell, width: '34%' }}>Time IN</td><td style={cell} colSpan={2}></td></tr>
                                    <tr><td style={cell}>Time OUT</td><td style={cell} colSpan={2}></td></tr>
                                </>
                            ) : (
                                <>
                                    <tr><td style={{ ...cell, width: '34%' }}>Forwarder</td><td style={{ ...cell, width: '33%' }}>Time IN</td><td style={{ ...cell, width: '33%' }}>Time OUT</td></tr>
                                    <tr><td style={cell}>Airline</td><td style={cell}>Time IN</td><td style={cell}>Time OUT</td></tr>
                                </>
                            )}
                            <tr><td style={heading} colSpan={3}>DRIVER NUMBER &amp; INITIALS</td></tr>
                            <tr><td style={{ ...cell, height: 52 }} colSpan={3}>{firstValue(data, ['driverNumber', 'driverName', 'driver'])}</td></tr>
                        </tbody>
                    </table>
                </div>
            </div>

            <div style={{ border, borderTop: 0, padding: '10px 16px', textAlign: 'center', fontSize: 10, lineHeight: 1.5 }}>
                <strong>SUBJECT TO ALL GOVERNING TARIFFS PUBLISHED BY R&amp;M TRUCKING, INC.</strong>
                <div style={{ marginTop: 13, fontSize: 12 }}>The Liability of R&amp;M Trucking including negligence is limited to the sum of 8.50 cents per pound or $250 maximum unless a greater valuation shall be paid for or agreed to be pay in writing prior to shipping by emailing info@rmtrucking.com Visit www.rmtrucking.com for our governing provisions.</div>
            </div>
            </>)}

            <table style={{ width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed' }}>
                <tbody>
                    <tr>
                        {warehouseOnly ? (
                            <td style={{ ...heading, textAlign: 'center' }} colSpan={4}>WAREHOUSE RECEIPT NUMBERS</td>
                        ) : (
                            <>
                                <td style={heading} colSpan={2}>WAREHOUSE RECEIPT NUMBERS</td>
                                <td style={heading} colSpan={2}>CONTAINER NUMBERS</td>
                            </>
                        )}
                    </tr>
                    {Array.from({ length: 10 }, (_, rowIndex) => {
                        const pageOffset = pageIndex * (warehouseOnly ? 40 : 20);
                        return (
                            <tr key={rowIndex}>
                                <td style={{ ...cell, width: '25%', height: 20, padding: '2px 5px', lineHeight: 1.1 }}>{valueOrBlank(receiptNumbers[pageOffset + rowIndex])}</td>
                                <td style={{ ...cell, width: '25%', height: 20, padding: '2px 5px', lineHeight: 1.1 }}>{valueOrBlank(receiptNumbers[pageOffset + 10 + rowIndex])}</td>
                                <td style={{ ...cell, width: '25%', height: 20, padding: '2px 5px', lineHeight: 1.1 }}>{valueOrBlank(warehouseOnly ? receiptNumbers[pageOffset + 20 + rowIndex] : containerNumbers[pageOffset + rowIndex])}</td>
                                <td style={{ ...cell, width: '25%', height: 20, padding: '2px 5px', lineHeight: 1.1 }}>{valueOrBlank(warehouseOnly ? receiptNumbers[pageOffset + 30 + rowIndex] : containerNumbers[pageOffset + 10 + rowIndex])}</td>
                            </tr>
                        );
                    })}
                </tbody>
            </table>
            <div style={{ marginTop: 8, textAlign: 'right', fontSize: 10, fontWeight: 700 }}>
                Pages {String(pageIndex + 1).padStart(2, '0')}/{String(receiptContainerPageCount).padStart(2, '0')}
            </div>
                </div>
            ))}
        </div>
    );
});

ShipmentPrintTemplate.displayName = 'ShipmentPrintTemplate';

ShipmentPrintTemplate.propTypes = {
    data: PropTypes.object,
};

export default ShipmentPrintTemplate;
