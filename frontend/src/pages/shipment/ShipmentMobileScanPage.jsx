import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useReactToPrint } from 'react-to-print';
import {
    Alert, Badge, Box, Button, CircularProgress, Dialog, DialogContent, DialogTitle, IconButton, InputAdornment, Link, Snackbar,
    Stack, Tab, Table, TableBody, TableCell, TableContainer, TableFooter, TableHead, TableRow, Tabs, TextField, Typography,
} from '@mui/material';
import { useDispatch, useSelector } from '../../redux/store';
import { getShipmentData } from '../../redux/slices/shipment';
import ShipmentScanStatus from './ShipmentScanStatus';
import ShipmentPrintTemplate from './ShipmentPrintTemplate';
import ShipmentImageUploadDialog from './ShipmentImageUploadDialog';
import ShipmentImageGalleryDialog from './ShipmentImageGalleryDialog';
import Iconify from '../../components/iconify';

const actionButtonSx = {
    minWidth: 56,
    height: 24,
    px: 1.2,
    bgcolor: '#A22',
    color: '#fff',
    fontSize: 11,
    textTransform: 'none',
    boxShadow: 'none',
    '&:hover': { bgcolor: '#8b1c1c', boxShadow: 'none' },
};

const formTabs = [
    { value: 'AIR', label: 'Air Form', countKey: 'air' },
    { value: 'OCEAN_LCL', label: 'LCL Form', countKey: 'lcl' },
    { value: 'OCEAN_FCL', label: 'FCL Form', countKey: 'fcl' },
];

const PAGE_SIZE = 50;

export default function ShipmentMobileScanPage() {
    const dispatch = useDispatch();
    const { shipmentData, isLoading, pagination, countList } = useSelector((state) => state.shipmentdata);
    const [shipmentType, setShipmentType] = useState('AIR');
    const [page, setPage] = useState(1);
    const [searchValue, setSearchValue] = useState('');
    const [searchTerm, setSearchTerm] = useState('');
    const [selectedShipment, setSelectedShipment] = useState(null);
    const [receiptDetailsShipment, setReceiptDetailsShipment] = useState(null);
    const printRef = useRef(null);
    const printShipment = useReactToPrint({ contentRef: printRef });
    const [imageUploadShipment, setImageUploadShipment] = useState(null);
    const [imageGalleryShipment, setImageGalleryShipment] = useState(null);
    const [uploadSuccess, setUploadSuccess] = useState(false);
    const [missingContainerAlert, setMissingContainerAlert] = useState(false);

    const loadShipments = useCallback(() => {
        dispatch(getShipmentData({ shipmentType, pageNo: page, pageSize: PAGE_SIZE, searchTerm }));
    }, [dispatch, shipmentType, page, searchTerm]);

    useEffect(() => {
        loadShipments();
    }, [loadShipments]);

    const submitSearch = useCallback((value) => {
        setSearchTerm(value.trim());
        setPage(1);
    }, []);

    useEffect(() => {
        if (searchValue.trim() === searchTerm) return undefined;
        // Allow scanners without a suffix to finish typing the barcode.
        const timeout = setTimeout(() => submitSearch(searchValue), 250);
        return () => clearTimeout(timeout);
    }, [searchTerm, searchValue, submitSearch]);

    const rowsByType = useMemo(() => formTabs.reduce((groups, tab) => ({
        ...groups,
        [tab.value]: shipmentData.filter((shipment) => shipment.shipmentType === tab.value),
    }), {}), [shipmentData]);

    const handleScannerComplete = () => {
        setSelectedShipment(null);
        loadShipments();
    };

    if (selectedShipment) {
        return (
            <ShipmentScanStatus
                shipment={selectedShipment}
                onClose={() => setSelectedShipment(null)}
                onCompleteSuccess={handleScannerComplete}
                mobile
            />
        );
    }

    const visibleRows = rowsByType[shipmentType] || [];
    const totalRecords = Number(pagination?.totalRecords) || 0;
    const totalPages = Math.max(1, Math.ceil(totalRecords / PAGE_SIZE));
    const receiptRows = (receiptDetailsShipment?.receipts ?? []).map((receipt) => ({
        ...receipt,
        weight: receipt.reWeight ?? receipt.weightInland,
    }));
    const totalPieces = receiptRows.reduce((total, receipt) => total + (Number(receipt.piecesOnReceipt) || 0), 0);
    const totalWeight = receiptRows.reduce((total, receipt) => total + (Number(receipt.weight) || 0), 0);
    const closeReceiptDetails = () => setReceiptDetailsShipment(null);

    return (
        <Box sx={{ minHeight: '100vh', bgcolor: '#fff', pt: 1 }}>
            <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={1} sx={{ px: 1.25, pb: 1 }}>
                <Typography sx={{ fontSize: 13, fontWeight: 700, flexShrink: 0 }}>Shipment Form</Typography>
                <TextField
                    size="small"
                    label="RM Pro No"
                    value={searchValue}
                    onChange={(event) => setSearchValue(event.target.value)}
                    sx={{
                        flex: '0 1 210px',
                        minWidth: 0,
                        '& .MuiOutlinedInput-root': { height: 34 },
                        '& .MuiInputLabel-root:not(.MuiInputLabel-shrink)': { transform: 'translate(14px, 6px) scale(1)' },
                    }}
                    slotProps={{
                        htmlInput: {
                            onKeyDown: (event) => {
                                if (event.key !== 'Enter' && event.key !== 'Tab') return;
                                if (event.key === 'Enter') event.preventDefault();
                                submitSearch(event.currentTarget.value);
                            },
                        },
                        input: {
                            endAdornment: (
                                <InputAdornment position="end">
                                    <IconButton
                                        size="small"
                                        aria-label={searchTerm ? 'Clear RM Pro No search' : 'Search by RM Pro No'}
                                        onClick={() => {
                                            if (searchTerm) {
                                                setSearchValue('');
                                                submitSearch('');
                                                return;
                                            }
                                            submitSearch(searchValue);
                                        }}
                                        sx={{ color: '#A22' }}
                                    >
                                        <Iconify icon={searchTerm ? 'mdi:close' : 'mdi:magnify'} width={20} />
                                    </IconButton>
                                </InputAdornment>
                            ),
                        },
                    }}
                />
            </Stack>
            <Tabs
                value={shipmentType}
                onChange={(event, value) => {
                    setShipmentType(value);
                    setPage(1);
                }}
                variant="fullWidth"
                sx={{
                    minHeight: 38,
                    borderBottom: '1px solid #ccc',
                    '& .MuiTab-root': { minHeight: 38, minWidth: 0, px: 0.5, fontSize: 11, textTransform: 'none' },
                    '& .Mui-selected': { color: '#111 !important', fontWeight: 700 },
                    '& .MuiTabs-indicator': { bgcolor: '#A22', height: 3 },
                }}
            >
                {formTabs.map((tab) => (
                    <Tab
                        key={tab.value}
                        value={tab.value}
                        label={`${tab.label} (${countList?.[tab.countKey] ?? 0})`}
                    />
                ))}
            </Tabs>

            <TableContainer sx={{ width: '100%', overflowX: 'auto' }}>
                <Table size="small" sx={{ tableLayout: 'fixed', minWidth: shipmentType === 'OCEAN_LCL' ? 520 : 650 }}>
                    <TableHead>
                        <TableRow sx={{ bgcolor: '#d1d1d1' }}>
                            <TableCell sx={{ width: 130, px: 1, fontSize: 11, fontWeight: 700 }}>RM Pro No</TableCell>
                            <TableCell sx={{ width: 145, px: 1, fontSize: 11, fontWeight: 700 }}>Customer</TableCell>
                            <TableCell sx={{ width: 120, px: 1, fontSize: 11, fontWeight: 700 }}>Station</TableCell>
                            {shipmentType !== 'OCEAN_LCL' && <TableCell sx={{ width: 130, px: 1, fontSize: 11, fontWeight: 700 }}>
                                {shipmentType === 'OCEAN_FCL' ? 'Destination' : 'Air Bill No.'}
                            </TableCell>}
                            <TableCell align="center" sx={{ position: 'sticky', right: 0, zIndex: 3, width: 135, px: 1, bgcolor: '#d1d1d1', boxShadow: '-4px 0 6px -4px rgba(0,0,0,0.35)', fontSize: 11, fontWeight: 700 }}>Actions</TableCell>
                        </TableRow>
                    </TableHead>
                    <TableBody>
                        {isLoading ? (
                            <TableRow>
                                <TableCell colSpan={shipmentType === 'OCEAN_LCL' ? 4 : 5} align="center" sx={{ py: 5 }}>
                                    <CircularProgress size={24} />
                                </TableCell>
                            </TableRow>
                        ) : visibleRows.length ? visibleRows.map((shipment) => {
                            const isCanceled = shipment.isCanceled === 'Y';
                            const proNumber = shipment.barcodeNumber || shipment.rmNumber;
                            const missingContainer = !isCanceled && shipmentType === 'OCEAN_FCL'
                                && !(Array.isArray(shipment.containers) && shipment.containers.some(
                                    (item) => String(item?.container ?? item?.containerNo ?? '').trim()
                                ));

                            return (
                            <TableRow
                                key={shipment.shipmentId || shipment.id}
                                sx={shipment.isCanceled === 'Y' ? {
                                    bgcolor: '#ffdde2',
                                    '&:hover, &:hover .shipment-action-cell': { bgcolor: '#ffc4cc' },
                                } : undefined}
                            >
                                <TableCell sx={{ px: 1, py: 0.75, fontSize: 10, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                    {proNumber ? (
                                        <Link component="button" type="button" aria-haspopup="dialog" onClick={() => setReceiptDetailsShipment(shipment)}
                                            sx={{ color: '#A22', fontSize: 'inherit', fontWeight: 'inherit', textAlign: 'left' }}>
                                            {proNumber}
                                        </Link>
                                    ) : '-'}
                                </TableCell>
                                <TableCell sx={{ px: 1, py: 0.75, fontSize: 10, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                    {shipment.customerName || shipment.customer || '-'}
                                </TableCell>
                                <TableCell sx={{ px: 1, py: 0.75, fontSize: 10, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                    {shipment.stationName || shipment.station || '-'}
                                </TableCell>
                                {shipmentType !== 'OCEAN_LCL' && <TableCell sx={{ px: 1, py: 0.75, fontSize: 10, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                    {(shipmentType === 'OCEAN_FCL' ? shipment.destination : shipment.airBillNumber) || '-'}
                                </TableCell>}
                                <TableCell className="shipment-action-cell" sx={{ position: 'sticky', right: 0, zIndex: 2, px: 1, py: 0.5, bgcolor: shipment.isCanceled === 'Y' ? '#ffdde2' : '#fff', boxShadow: '-4px 0 6px -4px rgba(0,0,0,0.25)' }}>
                                    <Stack direction="row" spacing={0.5} alignItems="center">
                                        <Button
                                            sx={{ ...actionButtonSx, '&.Mui-disabled, &[aria-disabled="true"]': { bgcolor: '#d0d0d0', color: '#555' } }}
                                            disabled={isCanceled || (!missingContainer && shipment.completeStatus !== 'IDEAL')}
                                            aria-disabled={missingContainer || undefined}
                                            aria-label={missingContainer ? 'No container number' : undefined}
                                            onClick={() => {
                                                if (missingContainer) {
                                                    setMissingContainerAlert(true);
                                                    return;
                                                }
                                                setSelectedShipment(shipment);
                                            }}
                                        >
                                            {isCanceled ? 'Cancelled' : missingContainer ? 'No Cntr' : 'Scan'}
                                        </Button>
                                        {shipment.isCanceled !== 'Y' && <IconButton
                                            size="small"
                                            aria-label="Upload image"
                                            title="Upload image"
                                            onClick={() => setImageUploadShipment(shipment)}
                                            sx={{ p: 0.2, color: '#A22' }}
                                        >
                                            <Iconify icon="mdi:image-plus" width={20} />
                                        </IconButton>}
                                        <IconButton
                                            size="small"
                                            disabled={!Array.isArray(shipment.images) || shipment.images.length === 0}
                                            aria-label={`View shipment images (${shipment.images?.length || 0})`}
                                            title={`View shipment images (${shipment.images?.length || 0})`}
                                            onClick={() => setImageGalleryShipment(shipment)}
                                            sx={{ color: '#A22', mx: 0.5 }}
                                        >
                                            <Badge badgeContent={Array.isArray(shipment.images) ? shipment.images.length : 0} max={9999} sx={{ '& .MuiBadge-badge': { bgcolor: '#A22', color: '#fff', fontSize: 9, minWidth: 15, height: 15, px: 0.4 } }}>
                                                <Iconify icon="mdi:image-multiple" width={20} />
                                            </Badge>
                                        </IconButton>
                                    </Stack>
                                </TableCell>
                            </TableRow>
                            );
                        }) : (
                            <TableRow>
                                <TableCell colSpan={shipmentType === 'OCEAN_LCL' ? 4 : 5} align="center" sx={{ py: 5, fontSize: 12 }}>No shipments found</TableCell>
                            </TableRow>
                        )}
                    </TableBody>
                </Table>
            </TableContainer>
            {receiptDetailsShipment && (
                <div style={{ display: 'none' }}>
                    <ShipmentPrintTemplate ref={printRef} data={receiptDetailsShipment} />
                </div>
            )}
            <Dialog open={Boolean(receiptDetailsShipment)} onClose={closeReceiptDetails} fullWidth maxWidth="xs"
                aria-labelledby="scan-gun-receipt-details-title" slotProps={{ paper: { sx: { m: 1, width: 'calc(100% - 16px)' } } }}>
                <DialogTitle id="scan-gun-receipt-details-title" sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', p: 1, fontSize: 14, borderBottom: '1px solid', borderColor: 'divider' }}>
                    RM PRO {receiptDetailsShipment?.barcodeNumber || receiptDetailsShipment?.rmNumber}
                    <Stack direction="row" spacing={0.5}>
                        <IconButton size="small" aria-label="Print shipment form" onClick={() => printShipment()}>
                            <Iconify icon="mdi:printer" width={18} />
                        </IconButton>
                        <IconButton size="small" aria-label="Close receipt details" onClick={closeReceiptDetails}>
                            <Iconify icon="mdi:close" width={18} />
                        </IconButton>
                    </Stack>
                </DialogTitle>
                <DialogContent sx={{ p: 0.75 }}>
                    <TableContainer>
                        <Table size="small" aria-label="Warehouse receipts" sx={{ '& .MuiTableCell-root': { px: 0.65, py: 0.8, fontSize: 12 }, '& .MuiTableCell-head, & .MuiTableCell-footer': { fontWeight: 700, color: 'text.primary' } }}>
                            <TableHead>
                                <TableRow sx={{ bgcolor: '#d5d5d5' }}>
                                    <TableCell sx={{ width: '35%' }}>Warehouse #</TableCell>
                                    <TableCell sx={{ width: '1%', whiteSpace: 'nowrap' }}>Location</TableCell>
                                    <TableCell align="center" sx={{ width: '14%' }}>Pcs</TableCell>
                                    <TableCell align="center">Wt</TableCell>
                                </TableRow>
                            </TableHead>
                            <TableBody>
                                {receiptRows.map((receipt, index) => (
                                    <TableRow key={receipt.shipmentReceiptId ?? receipt.receiptId ?? index}>
                                        <TableCell sx={{ overflowWrap: 'anywhere' }}>{receipt.receiptNumber ?? '-'}</TableCell>
                                        <TableCell align="center">{receipt.location || '-'}</TableCell>
                                        <TableCell align="center">{receipt.piecesOnReceipt ?? '-'}</TableCell>
                                        <TableCell align="center">{receipt.weight ?? '-'}</TableCell>
                                    </TableRow>
                                ))}
                                {!receiptRows.length && <TableRow><TableCell colSpan={4} align="center">No warehouse receipts</TableCell></TableRow>}
                            </TableBody>
                            {receiptRows.length > 0 && (
                                <TableFooter>
                                    <TableRow>
                                        <TableCell colSpan={2}>Total</TableCell>
                                        <TableCell align="center">{totalPieces.toLocaleString()}</TableCell>
                                        <TableCell align="center">{totalWeight.toLocaleString()}</TableCell>
                                    </TableRow>
                                </TableFooter>
                            )}
                        </Table>
                    </TableContainer>
                </DialogContent>
            </Dialog>
            {imageUploadShipment && (
                <ShipmentImageUploadDialog
                    shipment={imageUploadShipment}
                    onClose={() => setImageUploadShipment(null)}
                    onUploaded={() => {
                        setUploadSuccess(true);
                        loadShipments();
                    }}
                />
            )}
            {imageGalleryShipment && (
                <ShipmentImageGalleryDialog shipment={imageGalleryShipment} onClose={() => setImageGalleryShipment(null)} />
            )}
            <Snackbar open={uploadSuccess} autoHideDuration={4000} onClose={() => setUploadSuccess(false)} anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}>
                <Alert severity="success" onClose={() => setUploadSuccess(false)}>
                    Shipment images uploaded successfully.
                </Alert>
            </Snackbar>
            <Snackbar open={missingContainerAlert} autoHideDuration={4000} onClose={() => setMissingContainerAlert(false)} anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}>
                <Alert severity="warning" onClose={() => setMissingContainerAlert(false)}>
                    No container number. Contact the office.
                </Alert>
            </Snackbar>
            <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={1} sx={{ px: 1.25, py: 2 }}>
                <Button
                    variant="outlined"
                    size="small"
                    disabled={isLoading || page <= 1}
                    onClick={() => setPage((currentPage) => Math.max(1, currentPage - 1))}
                    sx={{ textTransform: 'none', minHeight: 44 }}
                >
                    Previous
                </Button>
                <Typography sx={{ fontSize: 12 }} aria-live="polite">
                    {isLoading ? `Page ${page}` : `Page ${page} of ${totalPages}`}
                </Typography>
                <Button
                    variant="outlined"
                    size="small"
                    disabled={isLoading || page >= totalPages}
                    onClick={() => setPage((currentPage) => currentPage + 1)}
                    sx={{ textTransform: 'none', minHeight: 44 }}
                >
                    Next
                </Button>
            </Stack>
        </Box>
    );
}
