import React, { useState, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import {
    SearchIcon,
    XIcon,
    ChevronDownIcon,
    ChevronUpIcon,
    FunnelIcon,
    FileTextIcon,
    EyeIcon,
    ShoppingCartIcon,
    TrendingUpIcon
} from '../Icons';
import CustomDatePicker from './CustomDatePicker';
import { calculatePktRemainder } from '../../utils/stockHelpers';
import { formatDate } from '../../utils/helpers';

const SortIcon = ({ config, columnKey }) => {
    if (!config || config.key !== columnKey) return <ChevronDownIcon className="w-3 h-3 ml-1 text-gray-300 opacity-0 group-hover:opacity-100" />;
    return config.direction === 'asc'
        ? <ChevronUpIcon className="w-3 h-3 ml-1 text-blue-500" />
        : <ChevronDownIcon className="w-3 h-3 ml-1 text-blue-500" />;
};

const isLcMatch = (targetLc, filterLc) => {
    if (!filterLc) return true;
    if (!targetLc) return false;
    const rawTarget = targetLc.toString().trim().toLowerCase();
    const rawFilter = filterLc.toString().trim().toLowerCase();
    if (!rawTarget || !rawFilter) return false;
    if (rawTarget === rawFilter) return true;

    if (rawTarget.endsWith(rawFilter) || rawFilter.endsWith(rawTarget)) return true;
    if (rawTarget.includes(rawFilter) || rawFilter.includes(rawTarget)) return true;

    const normTarget = rawTarget.replace(/^0+/, '');
    const normFilter = rawFilter.replace(/^0+/, '');
    if (normTarget && normFilter) {
        if (normTarget === normFilter) return true;
        if (normTarget.endsWith(normFilter) || normFilter.endsWith(normTarget)) return true;
        if (normTarget.includes(normFilter) || normFilter.includes(normTarget)) return true;
    }
    return false;
};

const parseDate = (dateVal) => {
    if (!dateVal) return new Date(0);
    if (dateVal instanceof Date) return dateVal;
    const str = String(dateVal).trim();
    if (!str || str === '-') return new Date(0);

    if (/^\d{1,2}[\/\-]\d{1,2}[\/\-]\d{4}/.test(str)) {
        const parts = str.split(/[\/\-]/);
        const p1 = parseInt(parts[0], 10);
        const p2 = parseInt(parts[1], 10);
        const year = parseInt(parts[2], 10);

        if (p1 > 12) return new Date(year, p2 - 1, p1);
        if (p2 > 12) return new Date(year, p1 - 1, p2);
        return new Date(year, p2 - 1, p1);
    }

    if (/^\d{4}-\d{2}-\d{2}/.test(str)) {
        const parts = str.split('T')[0].split('-');
        const year = parseInt(parts[0], 10);
        const month = parseInt(parts[1], 10) - 1;
        const day = parseInt(parts[2], 10);
        return new Date(year, month, day);
    }

    const d = new Date(str);
    return isNaN(d.getTime()) ? new Date(0) : d;
};

const isBeforeDate = (dateVal, filterDateStr) => {
    if (!dateVal || !filterDateStr) return false;
    const itemTime = parseDate(dateVal).getTime();
    const filterTime = parseDate(filterDateStr).getTime();
    if (itemTime === 0 || filterTime === 0) return false;
    return itemTime < filterTime;
};

const isAfterDate = (dateVal, filterDateStr) => {
    if (!dateVal || !filterDateStr) return false;
    const itemTime = parseDate(dateVal).getTime();
    const filterTime = parseDate(filterDateStr).getTime();
    if (itemTime === 0 || filterTime === 0) return false;
    return itemTime > filterTime;
};

const StockHistoryModal = ({
    viewRecord,
    setViewRecord,
    stockRecords,
    salesRecords,
    warehouseData,
    damages,
    products = [],
    setShowProductHistoryReport,
    setProductHistoryReportData
}) => {
    const [historySearchQuery, setHistorySearchQuery] = useState('');
    const [showHistoryFilterPanel, setShowHistoryFilterPanel] = useState(false);
    const [historyFilters, setHistoryFilters] = useState({ startDate: '', endDate: '', lcNo: '', port: '', brand: '', warehouse: '' });
    const [historyTab, setHistoryTab] = useState('purchase'); // 'purchase' or 'sale'
    const [sortConfig, setSortConfig] = useState({ key: 'date', direction: 'asc' });
    const [filterDropdownOpen, setFilterDropdownOpen] = useState({ lcNo: false, port: false, brand: false, warehouse: false });
    const initialFilterDropdownState = { lcNo: false, port: false, brand: false, warehouse: false };

    const [expandedHistoryId, setExpandedHistoryId] = useState(null);
    const [expandedSaleId, setExpandedSaleId] = useState(null);

    const historyFilterRef = useRef(null);
    const filterButtonRef = useRef(null);
    const lcNoFilterRef = useRef(null);
    const portFilterRef = useRef(null);
    const brandFilterRef = useRef(null);
    const warehouseFilterRef = useRef(null);

    const requestSort = (key) => {
        setSortConfig(prev => {
            let direction = 'asc';
            if (prev.key === key && prev.direction === 'asc') {
                direction = 'desc';
            }
            return { key, direction };
        });
    };

    const toggleHistoryExpansion = (historyId) => {
        setExpandedHistoryId(prev => prev === historyId ? null : historyId);
        setExpandedSaleId(null);
    };

    const toggleSaleExpansion = (saleId) => {
        setExpandedSaleId(prev => prev === saleId ? null : saleId);
        setExpandedHistoryId(null);
    };

    const productNameMap = useMemo(() => {
        const map = new Map();
        const knownAliases = {
            'wheat bran': 'BRAN',
            'wheat bran (feed grade)': 'BRAN',
            'bran': 'BRAN',
            'red whole lentils': 'MOSUR DAL',
            'red whole lentils (masur)': 'MOSUR DAL',
            'mosur dal': 'MOSUR DAL',
            'masur dal': 'MOSUR DAL',
            'grass pea': 'KHESHARI DAL',
            'grass pea (khesari dal)': 'KHESHARI DAL',
            'kheshari dal': 'KHESHARI DAL',
            'khesari dal': 'KHESHARI DAL',
            'groundnut (in shell)': 'GROUND NUT',
            'ground nut': 'GROUND NUT',
            'non basmati boiled rice': 'RICE',
            'fresh tomato': 'TOMATO',
            'fresh valencia oranges (malta)': 'MALTA',
            'malta': 'MALTA',
            'fresh orange': 'ORANGE',
            'orange': 'ORANGE',
            'fresh anar (pomegranate)': 'ANAR (POMEGRANATE)',
            'anar': 'ANAR (POMEGRANATE)',
            'drum stick (sozna data)': 'DRUM STICK',
            'fresh ginger (non-seed)': 'GINGER',
            'grapes grade b': 'FRESH GRAPES'
        };
        Object.entries(knownAliases).forEach(([k, v]) => {
            map.set(k.trim().toLowerCase(), v);
        });
        (products || []).forEach(p => {
            if (p.name) {
                const n = p.name.trim().toLowerCase();
                map.set(n, p.name);
                if (n.endsWith('s')) map.set(n.slice(0, -1), p.name);
            }
            if (p.ipName) {
                const ip = p.ipName.trim().toLowerCase();
                map.set(ip, p.name);
                if (ip.endsWith('s')) map.set(ip.slice(0, -1), p.name);
                const stripped = ip.replace(/\(.*?\)/g, '').trim();
                if (stripped) {
                    map.set(stripped, p.name);
                    if (stripped.endsWith('s')) map.set(stripped.slice(0, -1), p.name);
                }
            }
        });
        return map;
    }, [products]);

    const resolveHistoryProductName = (name) => {
        if (!name) return '';
        const key = String(name).trim().toLowerCase();
        const direct = productNameMap.get(key);
        if (direct) return direct.trim().toLowerCase();
        if (key.endsWith('s')) {
            const sing = productNameMap.get(key.slice(0, -1));
            if (sing) return sing.trim().toLowerCase();
        }
        return key;
    };

    const activePurchaseHistory = useMemo(() => {
        if (!viewRecord) return [];
        const searchLower = historySearchQuery.toLowerCase().trim();
        const productName = resolveHistoryProductName(viewRecord.productName || viewRecord.name);
        const consumedWhIds = new Set();

        const filteredRaw = (stockRecords || []).filter(item => {
            const status = (item.status || '').toLowerCase();
            if (status.includes('requested') || status.includes('rejected') || status.includes('deleted')) return false;

            const matchesProduct = resolveHistoryProductName(item.productName || item.product) === productName;
            if (!matchesProduct) return false;

            if (historyFilters.startDate && isBeforeDate(item.date, historyFilters.startDate)) return false;
            if (historyFilters.endDate && isAfterDate(item.date, historyFilters.endDate)) return false;
            if (historyFilters.lcNo && !isLcMatch(item.lcNo, historyFilters.lcNo)) return false;
            if (historyFilters.port && (item.port || '').trim() !== historyFilters.port) return false;
            if (historyFilters.warehouse && (item.warehouse || item.whName || '').trim().toLowerCase() !== historyFilters.warehouse.toLowerCase()) return false;
            if (historyFilters.brand) {
                const brandLower = historyFilters.brand.toLowerCase();
                const hasBrand = (item.brand || '').trim().toLowerCase() === brandLower ||
                    (item.entries || []).some(e => (e.brand || '').trim().toLowerCase() === brandLower) ||
                    (item.brandEntries || []).some(e => (e.brand || '').trim().toLowerCase() === brandLower);
                if (!hasBrand) return false;
            }

            if (!searchLower) return true;
            const matchesLC = (item.lcNo || '').trim().toLowerCase().includes(searchLower);
            const matchesPort = (item.port || '').trim().toLowerCase().includes(searchLower);
            const matchesImporter = (item.importer || '').trim().toLowerCase().includes(searchLower);
            const matchesTruck = (item.truckNo || '').trim().toLowerCase().includes(searchLower);
            const brandList = [
                item.brand,
                ...(item.entries || []).map(e => e.brand),
                ...(item.brandEntries || []).map(e => e.brand)
            ].filter(Boolean);
            const matchesBrand = brandList.some(b => (b || '').trim().toLowerCase().includes(searchLower));
            return matchesLC || matchesPort || matchesImporter || matchesTruck || matchesBrand;
        });

        const groupedMap = filteredRaw.reduce((acc, item) => {
            const key = `${item.date}_${item.lcNo}_${item.truckNo}`;
            const normalizeStr = (s) => (s || '').toString().trim().toLowerCase();
            const targetLC = normalizeStr(item.lcNo);
            const targetTruck = normalizeStr(item.truckNo);
            const targetProd = resolveHistoryProductName(item.productName || item.product);
            const targetBrand = normalizeStr(item.brand);

            const relatedWhRecords = (warehouseData || []).filter(w => {
                if (w.recordType !== 'warehouse') return false;
                if (w.isTransferLog) return false;
                const wLC = normalizeStr(w.lcNo);
                const wTruck = normalizeStr(w.truckNo);
                const wProd = resolveHistoryProductName(w.productName || w.product);
                const wBrand = normalizeStr(w.brand);
                const wWh = normalizeStr(w.whName || w.warehouse);
                const itemWh = normalizeStr(item.whName || item.warehouse);
                const whMatch = !historyFilters.warehouse || !wWh || !itemWh || wWh === itemWh;
                const isBasicMatch = whMatch && wLC === targetLC && wProd === targetProd && wBrand === targetBrand && (wTruck === targetTruck || (!wTruck && !targetTruck));
                if (!isBasicMatch) return false;

                // Date-aware matching to prevent duplicate assignment when same LC/Truck/Brand/Prod has multiple arrival dates
                const wDateVal = w.date || w.createdAt || w.updatedAt;
                const wDate = wDateVal ? wDateVal.toString().split('T')[0] : '';
                const itemDate = (item.date || '').split('T')[0];
                if (wDate && itemDate && wDate < itemDate) return false;

                // Find all matching stock arrivals
                const otherMatchingStocks = filteredRaw.filter(s => {
                    const sLC = normalizeStr(s.lcNo);
                    const sTruck = normalizeStr(s.truckNo);
                    const sProd = resolveHistoryProductName(s.productName || s.product);
                    const sBrand = normalizeStr(s.brand);
                    return sLC === wLC && sProd === wProd && sBrand === wBrand && (sTruck === wTruck || (!sTruck && !wTruck));
                });

                // Find the latest arrival that happened before or on the transfer date
                let bestStock = null;
                let bestStockDate = '';
                for (const s of otherMatchingStocks) {
                    const sDate = (s.date || '').split('T')[0];
                    if (wDate && sDate && sDate <= wDate) {
                        if (!bestStockDate || sDate > bestStockDate) {
                            bestStock = s;
                            bestStockDate = sDate;
                        }
                    }
                }

                if (bestStock) {
                    const matches = bestStock._id === item._id;
                    if (matches) consumedWhIds.add(w._id);
                    return matches;
                }
                consumedWhIds.add(w._id);
                return true;
            });

            const whOnlyQty = relatedWhRecords.reduce((sum, r) => sum + (parseFloat(r.whQty) || 0), 0);
            const whOnlyPkt = relatedWhRecords.reduce((sum, r) => sum + (parseFloat(r.whPkt) || 0), 0);
            
            const itemInHouseQty = parseFloat(item.inHouseQuantity) || 0;
            const itemInHousePkt = parseFloat(item.inHousePacket) || 0;

            const physicalWhQty = itemInHouseQty + whOnlyQty;
            const physicalWhPkt = itemInHousePkt + whOnlyPkt;
            const saleQty = relatedWhRecords.reduce((sum, r) => sum + (parseFloat(r.saleQuantity) || 0), 0);
            const salePkt = relatedWhRecords.reduce((sum, r) => sum + (parseFloat(r.salePacket) || 0), 0);
            const shortageQty = parseFloat(item.sweepedQuantity) || 0;

            if (!acc[key]) {
                acc[key] = {
                    ...item,
                    allIds: [item._id],
                    brandsProcessed: new Set([targetBrand]),
                    totalQuantity: parseFloat(item.quantity) || 0,
                    totalPacket: parseFloat(item.packet) || 0,
                    totalInHousePacket: physicalWhPkt,
                    totalInHouseQuantity: physicalWhQty,
                    totalShortage: shortageQty,
                    totalSaleQuantity: saleQty,
                    totalSalePacket: salePkt,
                    entries: [{
                        _id: item._id,
                        purchaseReceiveId: item.purchaseReceiveId,
                        brand: item.brand || item.productName,
                        purchasedPrice: item.purchasedPrice,
                        packet: item.packet,
                        packetSize: item.packetSize,
                        quantity: item.quantity,
                        inHousePacket: physicalWhPkt,
                        inHouseQuantity: physicalWhQty,
                        sweepedPacket: item.sweepedPacket,
                        sweepedQuantity: item.sweepedQuantity,
                        saleQuantity: saleQty,
                        salePacket: salePkt,
                        unit: item.unit
                    }]
                };
            } else {
                const isDuplicateDoc = (item._id && acc[key].allIds.includes(item._id)) || (
                    Boolean(item.purchaseReceiveId) && acc[key].entries.some(e => e.purchaseReceiveId === item.purchaseReceiveId && (e.brand || '').trim().toLowerCase() === targetBrand)
                );
                if (isDuplicateDoc) {
                    return acc;
                }

                acc[key].allIds.push(item._id);
                acc[key].totalQuantity += parseFloat(item.quantity) || 0;
                acc[key].totalPacket += parseFloat(item.packet) || 0;
                
                if (!acc[key].brandsProcessed.has(targetBrand)) {
                    acc[key].totalInHousePacket += physicalWhPkt;
                    acc[key].totalInHouseQuantity += physicalWhQty;
                    acc[key].brandsProcessed.add(targetBrand);
                } else {
                    acc[key].totalInHousePacket += itemInHousePkt;
                    acc[key].totalInHouseQuantity += itemInHouseQty;
                }
                
                acc[key].totalShortage += shortageQty;
                acc[key].totalSaleQuantity += saleQty;
                acc[key].totalSalePacket += salePkt;
                acc[key].entries.push({
                    _id: item._id,
                    purchaseReceiveId: item.purchaseReceiveId,
                    brand: item.brand || item.productName,
                    purchasedPrice: item.purchasedPrice,
                    packet: item.packet,
                    packetSize: item.packetSize,
                    quantity: item.quantity,
                    inHousePacket: physicalWhPkt,
                    inHouseQuantity: physicalWhQty,
                    sweepedPacket: item.sweepedPacket,
                    sweepedQuantity: item.sweepedQuantity,
                    saleQuantity: saleQty,
                    salePacket: salePkt,
                    unit: item.unit
                });
            }
            return acc;
        }, {});

        const transferDestKeys = new Set(
            (warehouseData || [])
                .filter(t => t.isTransferLog)
                .map(t => `${(t.toWh || t.warehouse || '').trim().toLowerCase()}_${(t.productName || t.product || '').trim().toLowerCase()}_${(t.brand || '').trim().toLowerCase()}_${(t.lcNo || '').trim().toLowerCase()}`)
        );

        const knownLcSet = new Set(
            (stockRecords || [])
                .map(s => (s.lcNo || '').trim())
                .filter(v => v && v !== '-' && v !== '—' && v !== '--')
        );

        // Include unmatched warehouse records
        const unmatchedWhRecords = (warehouseData || []).filter(w => {
            if (w.recordType !== 'warehouse') return false;
            if (w.isTransferLog) return false;
            if (w.isTransferredEntry) return false;
            if (consumedWhIds.has(w._id)) return false;

            const wLc = (w.lcNo || '').trim();
            if (wLc && knownLcSet.has(wLc)) return false;

            const wWh = (w.whName || w.warehouse || '').trim().toLowerCase();
            const wProd = resolveHistoryProductName(w.productName || w.product);
            const wBrand = (w.brand || '').trim().toLowerCase();
            const destKey = `${wWh}_${wProd}_${wBrand}_${wLc}`;
            if (transferDestKeys.has(destKey)) return false;

            if (wProd !== productName) return false;

            // Apply filters
            const wDateVal = w.date || w.createdAt || w.updatedAt;
            const wDate = wDateVal ? wDateVal.toString().split('T')[0] : '';
            if (historyFilters.startDate && isBeforeDate(wDateVal, historyFilters.startDate)) return false;
            if (historyFilters.endDate && isAfterDate(wDateVal, historyFilters.endDate)) return false;
            if (historyFilters.lcNo && !isLcMatch(w.lcNo, historyFilters.lcNo)) return false;
            if (historyFilters.port && (w.port || '').trim() !== historyFilters.port) return false;
            if (historyFilters.warehouse && (w.whName || w.warehouse || '').trim().toLowerCase() !== historyFilters.warehouse.toLowerCase()) return false;
            if (historyFilters.brand && (w.brand || '').trim().toLowerCase() !== historyFilters.brand.toLowerCase()) return false;

            if (searchLower) {
                const matchesLC = (w.lcNo || '').trim().toLowerCase().includes(searchLower);
                const matchesWh = (w.whName || w.warehouse || '').trim().toLowerCase().includes(searchLower);
                const matchesBrand = (w.brand || '').trim().toLowerCase().includes(searchLower);
                if (!matchesLC && !matchesWh && !matchesBrand) return false;
            }

            return true;
        });

        unmatchedWhRecords.forEach(w => {
            const wDateVal = w.date || w.createdAt || w.updatedAt;
            const wDate = wDateVal ? wDateVal.toString().split('T')[0] : new Date().toISOString().split('T')[0];
            const wBrand = w.brand || 'No Brand';
            const key = `${wDate}_${w.lcNo || 'adjustment'}_wh_${w._id}`;

            const whQty = parseFloat(w.whQty) || parseFloat(w.quantity) || 0;
            const whPkt = parseFloat(w.whPkt) || parseFloat(w.packet) || 0;

            groupedMap[key] = {
                ...w,
                _id: w._id,
                date: wDate,
                lcNo: w.lcNo || '-',
                truckNo: w.truckNo || '-',
                allIds: [w._id],
                brandsProcessed: new Set([wBrand.trim().toLowerCase()]),
                totalQuantity: whQty,
                totalPacket: whPkt,
                totalInHousePacket: whPkt,
                totalInHouseQuantity: whQty,
                totalShortage: 0,
                totalSaleQuantity: 0,
                totalSalePacket: 0,
                entries: [{
                    brand: wBrand,
                    purchasedPrice: w.purchasedPrice || '',
                    packet: whPkt,
                    packetSize: w.packetSize || 30,
                    quantity: whQty,
                    inHousePacket: whPkt,
                    inHouseQuantity: whQty,
                    sweepedPacket: 0,
                    sweepedQuantity: 0,
                    saleQuantity: 0,
                    salePacket: 0,
                    unit: w.unit || 'kg'
                }]
            };
        });

        return Object.values(groupedMap).sort((a, b) => {
            const aVal = a[sortConfig.key];
            const bVal = b[sortConfig.key];
            if (aVal < bVal) return sortConfig.direction === 'asc' ? -1 : 1;
            if (aVal > bVal) return sortConfig.direction === 'asc' ? 1 : -1;
            return 0;
        });
    }, [viewRecord, stockRecords, historySearchQuery, historyFilters, warehouseData, sortConfig, productNameMap]);

    const activeSaleHistory = useMemo(() => {
        if (!viewRecord) return [];
        const searchLower = historySearchQuery.toLowerCase().trim();
        const productName = resolveHistoryProductName(viewRecord.productName || viewRecord.name);

        const filteredSales = (salesRecords || []).filter(sale => {
            const status = (sale.status || '').toLowerCase();
            if (status && (status.includes('rejected') || status.includes('deleted'))) return false;

            const matchingItems = (sale.items || []).filter(item =>
                resolveHistoryProductName(item.productName || item.product) === productName
            );
            if (matchingItems.length === 0) return false;

            if (historyFilters.startDate && isBeforeDate(sale.date, historyFilters.startDate)) return false;
            if (historyFilters.endDate && isAfterDate(sale.date, historyFilters.endDate)) return false;
            
            if (historyFilters.lcNo) {
                const filterLc = historyFilters.lcNo;
                const matchesLc = isLcMatch(sale.lcNo, filterLc) ||
                    matchingItems.some(item =>
                        isLcMatch(item.lcNo, filterLc) ||
                        (item.brandEntries || []).some(entry => isLcMatch(entry.lcNo, filterLc))
                    );
                if (!matchesLc) return false;
            }
            if (historyFilters.port && (sale.port || '').trim() !== historyFilters.port) return false;

            if (searchLower) {
                const matchesInvoice = (sale.invoiceNo || '').toLowerCase().includes(searchLower);
                const matchesCompany = (sale.companyName || '').toLowerCase().includes(searchLower);
                const matchesCustomer = (sale.customerName || '').toLowerCase().includes(searchLower);
                const matchesPhone = (sale.contact || '').toLowerCase().includes(searchLower);
                const matchesLC = isLcMatch(sale.lcNo, searchLower) ||
                    matchingItems.some(item =>
                        isLcMatch(item.lcNo, searchLower) ||
                        (item.brandEntries || []).some(entry => isLcMatch(entry.lcNo, searchLower))
                    );
                const matchesItemBrand = matchingItems.some(item =>
                    (item.brand || '').toLowerCase().includes(searchLower) ||
                    (item.brandEntries || []).some(entry => (entry.brand || '').toLowerCase().includes(searchLower))
                );
                return matchesInvoice || matchesCompany || matchesCustomer || matchesPhone || matchesItemBrand || matchesLC;
            }
            return true;
        });

        const flattened = [];
        filteredSales.forEach(sale => {
            const matchingItems = (sale.items || []).filter(item =>
                resolveHistoryProductName(item.productName || item.product) === productName
            );
            matchingItems.forEach(item => {
                const itemBrandEntries = (item.brandEntries && item.brandEntries.length > 0) 
                    ? item.brandEntries 
                    : [{ brand: item.brand || '', quantity: item.quantity, packet: item.packet, warehouseName: item.whName || item.warehouse || sale.whName || sale.warehouse || '', lcNo: item.lcNo || sale.lcNo || '' }];

                itemBrandEntries.forEach(entry => {
                    const entryQty = parseFloat(entry.quantity) || parseFloat(item.quantity) || 0;
                    if (entryQty <= 0) return;
                    const rawEntryLc = (entry.lcNo || '').trim();
                    const rawItemLc = (item.lcNo || '').trim();
                    const rawSaleLc = (sale.lcNo || '').trim();
                    const entryLc = rawEntryLc || rawItemLc || rawSaleLc || '';

                    if (historyFilters.lcNo && !isLcMatch(entryLc, historyFilters.lcNo) && !isLcMatch(sale.lcNo, historyFilters.lcNo)) return;
                    if (historyFilters.brand && (entry.brand || '').trim().toLowerCase() !== historyFilters.brand.toLowerCase()) return;
                    if (historyFilters.warehouse && (entry.warehouseName || sale.whName || sale.warehouse || '').trim().toLowerCase() !== historyFilters.warehouse.toLowerCase()) return;

                    if (searchLower) {
                        const matchesInvoice = (sale.invoiceNo || '').toLowerCase().includes(searchLower);
                        const matchesCompany = (sale.companyName || '').toLowerCase().includes(searchLower);
                        const matchesCustomer = (sale.customerName || '').toLowerCase().includes(searchLower);
                        const matchesPhone = (sale.contact || '').toLowerCase().includes(searchLower);
                        const matchesLC = isLcMatch(entryLc, searchLower) || isLcMatch(sale.lcNo, searchLower);
                        const matchesBrand = (entry.brand || '').toLowerCase().includes(searchLower);
                        if (!matchesInvoice && !matchesCompany && !matchesCustomer && !matchesPhone && !matchesLC && !matchesBrand) return;
                    }
                    if (historyFilters.brand && (entry.brand || '').trim().toLowerCase() !== historyFilters.brand.toLowerCase()) return;
                    if (historyFilters.warehouse && (entry.warehouseName || sale.whName || sale.warehouse || '').trim().toLowerCase() !== historyFilters.warehouse.toLowerCase()) return;
                    
                    const brandLower = (entry.brand || '').trim().toLowerCase();
                    let purchaseRecord = stockRecords.find(s =>
                        resolveHistoryProductName(s.productName || s.product) === productName &&
                        (s.brand || '').trim().toLowerCase() === brandLower
                    );
                    if (!purchaseRecord) {
                        purchaseRecord = stockRecords.find(s =>
                            resolveHistoryProductName(s.productName || s.product) === productName
                        );
                    }
                    const pktSize = parseFloat(purchaseRecord?.packetSize) || 0;
                    const qty = parseFloat(entry.quantity) || 0;
                    const calculatedPacket = pktSize > 0 ? (qty / pktSize) : 0;

                    flattened.push({
                        ...sale,
                        lcNo: entryLc,
                        itemBrand: entry.brand,
                        itemTruck: entry.truck,
                        itemPacket: calculatedPacket,
                        itemQty: qty,
                        itemPrice: parseFloat(entry.unitPrice) || 0,
                        itemTotal: parseFloat(entry.totalAmount) || 0,
                        itemWarehouse: entry.warehouseName || '',
                        unit: 'kg'
                    });
                });
            });
        });

        return flattened.sort((a, b) => {
            const aVal = a[sortConfig.key];
            const bVal = b[sortConfig.key];
            if (aVal < bVal) return sortConfig.direction === 'asc' ? -1 : 1;
            if (aVal > bVal) return sortConfig.direction === 'asc' ? 1 : -1;
            return 0;
        });
    }, [viewRecord, salesRecords, stockRecords, historySearchQuery, historyFilters, sortConfig, productNameMap]);

    const historyOptions = useMemo(() => {
        if (!viewRecord) return { lcNos: [], ports: [], brands: [], warehouses: [] };
        const productName = resolveHistoryProductName(viewRecord.productName || viewRecord.name);
        const records = stockRecords.filter(r => resolveHistoryProductName(r.productName || r.product) === productName);
        
        const whFromStock = records.map(r => r.warehouse || r.whName).filter(Boolean);
        const whFromWh = (warehouseData || []).filter(w => resolveHistoryProductName(w.productName || w.product) === productName).map(w => w.whName || w.warehouse).filter(Boolean);
        const warehouses = [...new Set([...whFromStock, ...whFromWh])].sort();

        // Collect LC Nos from purchase records
        const lcNosFromPurchase = records.map(r => r.lcNo).filter(Boolean);
        // Also collect LC Nos from sale brand entries for this product
        const lcNosFromSales = (salesRecords || []).flatMap(sale =>
            (sale.items || []).flatMap(item => {
                if (resolveHistoryProductName(item.productName || item.product) !== productName) return [];
                return [
                    item.lcNo,
                    sale.lcNo,
                    ...(item.brandEntries || []).map(e => e.lcNo)
                ].filter(Boolean);
            })
        );

        const isPlaceholder = (v) => !v || v.toString().trim() === '-' || v.toString().trim() === '—' || v.toString().trim() === '--';
        return {
            lcNos: [...new Set([...lcNosFromPurchase, ...lcNosFromSales])].filter(v => !isPlaceholder(v)).sort(),
            ports: [...new Set(records.map(r => r.port).filter(Boolean))].sort(),
            brands: [...new Set(records.flatMap(r => [r.brand, ...(r.entries || []).map(e => e.brand), ...(r.brandEntries || []).map(e => e.brand)]).filter(Boolean))].sort(),
            warehouses
        };
    }, [viewRecord, stockRecords, warehouseData, salesRecords, productNameMap]);

    const handleGenerateProductReport = () => {
        if (!viewRecord) return;
        const purchaseFlattened = [];
        activePurchaseHistory.forEach(record => {
            const entries = record.brandEntries || record.entries || [];
            entries.forEach(entry => {
                const brandMatch = !historyFilters.brand || (entry.brand || '').trim().toLowerCase() === historyFilters.brand.toLowerCase();
                if (brandMatch) {
                    purchaseFlattened.push({
                        ...record,
                        itemBrand: entry.brand,
                        itemPurchasedPrice: entry.purchasedPrice,
                        itemPacket: entry.packet,
                        itemQty: entry.quantity,
                        itemInHouseQty: entry.inHouseQuantity,
                        itemShortageQty: entry.sweepedQuantity,
                        itemExporter: record.exporter,
                        unit: entry.unit
                    });
                }
            });
        });

        const productName = (viewRecord.productName || viewRecord.name || '').trim().toLowerCase();
        
        // Filter Damage History
        const damageFlattened = (damages || []).filter(d => {
            const pMatch = (d.productName || '').trim().toLowerCase() === productName;
            const bMatch = !historyFilters.brand || (d.brand || '').trim().toLowerCase() === historyFilters.brand.toLowerCase();
            const lcMatch = !historyFilters.lcNo || isLcMatch(d.lcNo, historyFilters.lcNo);
            return pMatch && bMatch && lcMatch;
        }).map(d => ({
            ...d,
            itemBrand: d.brand,
            itemQty: d.quantity,
            itemPacket: d.packet,
            type: 'damage'
        }));

        // 4. Flatten Transfer History (combining explicit transfer logs and legacy transferred warehouse records)
        const explicitTransferLogs = (warehouseData || []).filter(w => w.isTransferLog);
        const explicitLogKeys = new Set(
            explicitTransferLogs.map(t => `${(t.fromWh || '').trim().toLowerCase()}_${(t.toWh || '').trim().toLowerCase()}_${(t.productName || t.product || '').trim().toLowerCase()}_${(t.brand || '').trim().toLowerCase()}_${(t.lcNo || '').trim()}`)
        );

        const synthesizedTransfers = [...explicitTransferLogs];
        (warehouseData || []).forEach(w => {
            if (w.isTransferLog) return;
            if (w.recordType === 'warehouse' || (!w.recordType && (w.whName || w.warehouse) && (w.productName || w.product))) {
                const wWh = (w.whName || w.warehouse || '').trim();
                const wLc = (w.lcNo || '').trim();
                const wProd = (w.productName || w.product || '').trim();
                const wBrand = (w.brand || '').trim();

                const parentStock = (stockRecords || []).find(s => {
                    const sLc = (s.lcNo || '').trim();
                    const sProd = (s.productName || s.product || '').trim();
                    const sBrand = (s.brand || '').trim();
                    return sLc === wLc && sProd.toLowerCase() === wProd.toLowerCase() && sBrand.toLowerCase() === wBrand.toLowerCase() && sLc !== '' && sLc !== '-';
                });

                if (parentStock) {
                    const parentWh = (parentStock.whName || parentStock.warehouse || 'HILI').trim();
                    if (parentWh.toLowerCase() !== wWh.toLowerCase()) {
                        const synthKey = `${parentWh.toLowerCase()}_${wWh.toLowerCase()}_${wProd.toLowerCase()}_${wBrand.toLowerCase()}_${wLc}`;
                        if (!explicitLogKeys.has(synthKey)) {
                            synthesizedTransfers.push({
                                ...w,
                                isTransferLog: true,
                                fromWh: parentWh,
                                toWh: wWh,
                                productName: wProd,
                                brand: wBrand,
                                lcNo: wLc,
                                date: w.date || w.createdAt || parentStock.date || new Date().toISOString(),
                                whQty: parseFloat(w.whQty || w.quantity) || 0,
                                whPkt: parseFloat(w.whPkt || w.packet) || 0
                            });
                        }
                    }
                }
            }
        });

        const transferFlattened = synthesizedTransfers.filter(w => {
            const pMatch = (w.productName || w.product || '').trim().toLowerCase() === productName;
            if (!pMatch) return false;
            if (historyFilters.brand && (w.brand || '').trim().toLowerCase() !== historyFilters.brand.trim().toLowerCase()) return false;
            if (historyFilters.lcNo && !isLcMatch(w.lcNo, historyFilters.lcNo)) return false;
            return true;
        }).map(t => ({
            ...t,
            type: 'transfer',
            date: t.date ? t.date.split('T')[0] : (t.createdAt ? t.createdAt.split('T')[0] : ''),
            itemQty: parseFloat(t.whQty) || parseFloat(t.quantity) || 0,
            itemPacket: parseFloat(t.whPkt) || parseFloat(t.packet) || 0,
            fromWh: (t.fromWh || t.fromWarehouse || '').trim(),
            toWh: (t.toWh || t.toWarehouse || '').trim()
        }));

        setProductHistoryReportData({
            productName: viewRecord.productName || viewRecord.name,
            category: viewRecord.category,
            filters: historyFilters,
            purchaseHistory: purchaseFlattened,
            saleHistory: activeSaleHistory,
            damageHistory: damageFlattened,
            transferHistory: transferFlattened
        });
        setShowProductHistoryReport(true);
    };

    if (!viewRecord) return null;

    return createPortal(
        <div className="fixed inset-0 z-[5000] flex items-center justify-center p-4 max-md:p-2 app-modal-overlay">
            <div className="absolute inset-0 bg-gray-900/60 backdrop-blur-sm" onClick={() => setViewRecord(null)}></div>
            <div className="relative bg-white/95 backdrop-blur-2xl border border-white/50 rounded-3xl shadow-2xl max-w-[95vw] max-md:max-w-[96vw] max-md:rounded-2xl max-md:max-h-[94vh] max-md:bg-white max-md:border-gray-100 w-full animate-in zoom-in duration-300 flex flex-col max-h-[90vh]">
                {/* Modal Header */}
                <div className="px-4 sm:px-8 pt-2 pb-4 sm:pt-4 sm:pb-6 max-md:px-3 max-md:py-2.5 border-b border-gray-100 flex items-center justify-between bg-white rounded-t-3xl max-md:rounded-t-2xl gap-3 max-md:gap-1.5 flex-shrink-0 z-50 relative">
                    <div className="flex-shrink-0 min-w-0 max-md:flex-1 max-md:mr-1">
                        {/* Desktop view: single line */}
                        <h3 className="hidden md:block text-lg sm:text-2xl font-bold text-gray-900 truncate">
                            Stock History - {viewRecord.productName || viewRecord.name}
                        </h3>
                        {/* Mobile view: Product Name in next line */}
                        <div className="md:hidden flex flex-col min-w-0">
                            <span className="text-xs font-bold text-gray-500 uppercase tracking-wider leading-tight">
                                Stock History
                            </span>
                            <h3 className="text-base font-bold text-gray-900 truncate leading-snug" title={viewRecord.productName || viewRecord.name}>
                                {viewRecord.productName || viewRecord.name}
                            </h3>
                        </div>
                    </div>

                    <div className="hidden lg:flex flex-1 max-w-xl mx-auto flex-col items-center gap-4">
                        <div className="w-full max-w-md relative group">
                            <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none">
                                <SearchIcon className="h-4 w-4 text-gray-400 group-focus-within:text-blue-500 transition-colors" />
                            </div>
                            <input
                                type="text"
                                placeholder={historyTab === 'purchase' ? "Search by LC No, Brand, Port or Truck..." : "Search by LC No, Invoice, Company, Customer, Phone or Brand..."}
                                value={historySearchQuery}
                                onChange={(e) => setHistorySearchQuery(e.target.value)}
                                className="block w-full pl-10 pr-4 py-2 bg-gray-50/50 border border-gray-200 rounded-xl text-[13px] placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 focus:bg-white transition-all outline-none"
                            />
                        </div>
                        <div className="flex items-center gap-2 p-1 bg-gray-50 rounded-xl border border-gray-100">
                            <button
                                onClick={() => setHistoryTab('purchase')}
                                className={`px-6 py-1.5 rounded-lg text-xs font-bold transition-all ${historyTab === 'purchase' ? 'bg-white text-blue-600 shadow-sm border border-gray-100' : 'text-gray-400 hover:text-gray-600'}`}
                            >
                                Purchase
                            </button>
                            <button
                                onClick={() => setHistoryTab('sale')}
                                className={`px-6 py-1.5 rounded-lg text-xs font-bold transition-all ${historyTab === 'sale' ? 'bg-white text-blue-600 shadow-sm border border-gray-100' : 'text-gray-400 hover:text-gray-600'}`}
                            >
                                Sale
                            </button>
                        </div>
                    </div>

                    <div className="flex items-center gap-2 max-md:gap-1.5 shrink-0">
                        <div className="relative">
                            <button
                                ref={filterButtonRef}
                                onClick={() => setShowHistoryFilterPanel(!showHistoryFilterPanel)}
                                className={`flex items-center justify-center sm:gap-2 w-9 h-9 sm:w-auto sm:h-10 sm:px-4 rounded-xl transition-all border ${showHistoryFilterPanel || Object.values(historyFilters).some(v => v !== '') ? 'bg-blue-600 border-blue-600 text-white shadow-lg shadow-blue-500/30' : 'bg-white border-gray-200 text-gray-600 hover:bg-gray-50'}`}
                            >
                                <FunnelIcon className={`w-4 h-4 ${showHistoryFilterPanel || Object.values(historyFilters).some(v => v !== '') ? 'text-white' : 'text-gray-400'}`} />
                                <span className="hidden sm:block text-sm font-medium">Filter</span>
                            </button>

                            {/* Mobile Filter Overlay Backdrop */}
                            {showHistoryFilterPanel && (
                                <div className="fixed inset-0 bg-black/20 backdrop-blur-[2px] z-[55] lg:hidden" onClick={() => setShowHistoryFilterPanel(false)}></div>
                            )}

                            {showHistoryFilterPanel && (
                                <div ref={historyFilterRef} className="fixed inset-x-4 top-24 lg:absolute lg:inset-auto lg:right-0 lg:mt-3 w-auto lg:w-[420px] bg-white border border-gray-200 rounded-2xl shadow-2xl z-[60] p-5 animate-in fade-in zoom-in duration-200 overflow-y-auto lg:overflow-visible max-h-[70vh]">
                                    <div className="flex items-center justify-between mb-4 pb-2 border-b border-gray-50">
                                        <h4 className="font-bold text-gray-900">Advanced Filters</h4>
                                        <button
                                            onClick={() => {
                                                setHistoryFilters({ startDate: '', endDate: '', lcNo: '', port: '', brand: '', warehouse: '' });
                                                setShowHistoryFilterPanel(false);
                                            }}
                                            className="text-[11px] font-bold text-blue-600 hover:text-blue-700 uppercase tracking-wider"
                                        >
                                            Reset All
                                        </button>
                                    </div>

                                    <div className="space-y-4">
                                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                            <CustomDatePicker
                                                label="FROM DATE"
                                                value={historyFilters.startDate}
                                                onChange={(e) => setHistoryFilters({ ...historyFilters, startDate: e.target.value })}
                                                placeholder="Select start date"
                                                compact={true}
                                                fullWidth={true}
                                            />
                                            <CustomDatePicker
                                                label="TO DATE"
                                                value={historyFilters.endDate}
                                                onChange={(e) => setHistoryFilters({ ...historyFilters, endDate: e.target.value })}
                                                placeholder="Select end date"
                                                compact={true}
                                                fullWidth={true}
                                            />
                                        </div>

                                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                            <div className="space-y-1.5 relative" ref={lcNoFilterRef}>
                                                <label className="text-[11px] font-bold text-gray-400 uppercase tracking-wider pl-1">LC No</label>
                                                <div className="relative">
                                                    <input
                                                        type="text"
                                                        readOnly
                                                        value={historyFilters.lcNo}
                                                        onClick={() => setFilterDropdownOpen({ ...initialFilterDropdownState, lcNo: !filterDropdownOpen.lcNo })}
                                                        placeholder="Select LC No..."
                                                        className={`w-full px-4 py-2 bg-white border border-gray-100 rounded-xl text-sm focus:ring-2 focus:ring-blue-500/10 focus:border-blue-500 outline-none transition-all shadow-sm cursor-pointer ${historyFilters.lcNo ? 'text-gray-900 font-medium' : 'text-gray-500'}`}
                                                    />
                                                    <ChevronDownIcon className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400 pointer-events-none" />
                                                    {filterDropdownOpen.lcNo && (
                                                        <div className="absolute z-[70] mt-1 w-full bg-white border border-gray-100 rounded-xl shadow-xl max-h-48 overflow-y-auto py-1">
                                                            <button onClick={() => { setHistoryFilters({ ...historyFilters, lcNo: '' }); setFilterDropdownOpen(initialFilterDropdownState); }} className="w-full px-4 py-2 text-left text-sm text-gray-500 hover:bg-gray-50 font-medium border-b border-gray-50">All LCs</button>
                                                            {historyOptions.lcNos.map(lc => (
                                                                <button key={lc} onClick={() => { setHistoryFilters({ ...historyFilters, lcNo: lc }); setFilterDropdownOpen(initialFilterDropdownState); }} className={`w-full px-4 py-2 text-left text-sm hover:bg-blue-50 transition-colors ${historyFilters.lcNo === lc ? 'bg-blue-50 text-blue-600 font-medium' : 'text-gray-600'}`}>{lc}</button>
                                                            ))}
                                                        </div>
                                                    )}
                                                </div>
                                            </div>

                                            <div className="space-y-1.5 relative" ref={portFilterRef}>
                                                <label className="text-[11px] font-bold text-gray-400 uppercase tracking-wider pl-1">Port</label>
                                                <div className="relative">
                                                    <input
                                                        type="text"
                                                        readOnly
                                                        value={historyFilters.port}
                                                        onClick={() => setFilterDropdownOpen({ ...initialFilterDropdownState, port: !filterDropdownOpen.port })}
                                                        placeholder="Select Port..."
                                                        className={`w-full px-4 py-2 bg-white border border-gray-100 rounded-xl text-sm focus:ring-2 focus:ring-blue-500/10 focus:border-blue-500 outline-none transition-all shadow-sm cursor-pointer ${historyFilters.port ? 'text-gray-900 font-medium' : 'text-gray-500'}`}
                                                    />
                                                    <ChevronDownIcon className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400 pointer-events-none" />
                                                    {filterDropdownOpen.port && (
                                                        <div className="absolute z-[70] mt-1 w-full bg-white border border-gray-100 rounded-xl shadow-xl max-h-48 overflow-y-auto py-1">
                                                            <button onClick={() => { setHistoryFilters({ ...historyFilters, port: '' }); setFilterDropdownOpen(initialFilterDropdownState); }} className="w-full px-4 py-2 text-left text-sm text-gray-500 hover:bg-gray-50 font-medium border-b border-gray-50">All Ports</button>
                                                            {historyOptions.ports.map(port => (
                                                                <button key={port} onClick={() => { setHistoryFilters({ ...historyFilters, port: port }); setFilterDropdownOpen(initialFilterDropdownState); }} className={`w-full px-4 py-2 text-left text-sm hover:bg-blue-50 transition-colors ${historyFilters.port === port ? 'bg-blue-50 text-blue-600 font-medium' : 'text-gray-600'}`}>{port}</button>
                                                            ))}
                                                        </div>
                                                    )}
                                                </div>
                                            </div>
                                        </div>

                                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                            <div className="space-y-1.5 relative" ref={brandFilterRef}>
                                                <label className="text-[11px] font-bold text-gray-400 uppercase tracking-wider pl-1">Brand</label>
                                                <div className="relative">
                                                    <input
                                                        type="text"
                                                        readOnly
                                                        value={historyFilters.brand}
                                                        onClick={() => setFilterDropdownOpen({ ...initialFilterDropdownState, brand: !filterDropdownOpen.brand })}
                                                        placeholder="Select Brand..."
                                                        className={`w-full px-4 py-2 bg-white border border-gray-100 rounded-xl text-sm focus:ring-2 focus:ring-blue-500/10 focus:border-blue-500 outline-none transition-all shadow-sm cursor-pointer ${historyFilters.brand ? 'text-gray-900 font-medium' : 'text-gray-500'}`}
                                                    />
                                                    <ChevronDownIcon className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400 pointer-events-none" />
                                                    {filterDropdownOpen.brand && (
                                                        <div className="absolute z-[70] mt-1 w-full bg-white border border-gray-100 rounded-xl shadow-xl max-h-48 overflow-y-auto py-1">
                                                            <button onClick={() => { setHistoryFilters({ ...historyFilters, brand: '' }); setFilterDropdownOpen(initialFilterDropdownState); }} className="w-full px-4 py-2 text-left text-sm text-gray-500 hover:bg-gray-50 font-medium border-b border-gray-50">All Brands</button>
                                                            {historyOptions.brands.map(brand => (
                                                                <button key={brand} onClick={() => { setHistoryFilters({ ...historyFilters, brand: brand }); setFilterDropdownOpen(initialFilterDropdownState); }} className={`w-full px-4 py-2 text-left text-sm hover:bg-blue-50 transition-colors ${historyFilters.brand === brand ? 'bg-blue-50 text-blue-600 font-medium' : 'text-gray-600'}`}>{brand}</button>
                                                            ))}
                                                        </div>
                                                    )}
                                                </div>
                                            </div>

                                            <div className="space-y-1.5 relative" ref={warehouseFilterRef}>
                                                <label className="text-[11px] font-bold text-gray-400 uppercase tracking-wider pl-1">Warehouse</label>
                                                <div className="relative">
                                                    <input
                                                        type="text"
                                                        readOnly
                                                        value={historyFilters.warehouse}
                                                        onClick={() => setFilterDropdownOpen({ ...initialFilterDropdownState, warehouse: !filterDropdownOpen.warehouse })}
                                                        placeholder="Select Warehouse..."
                                                        className={`w-full px-4 py-2 bg-white border border-gray-100 rounded-xl text-sm focus:ring-2 focus:ring-blue-500/10 focus:border-blue-500 outline-none transition-all shadow-sm cursor-pointer ${historyFilters.warehouse ? 'text-gray-900 font-medium' : 'text-gray-500'}`}
                                                    />
                                                    <ChevronDownIcon className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400 pointer-events-none" />
                                                    {filterDropdownOpen.warehouse && (
                                                        <div className="absolute z-[70] mt-1 w-full bg-white border border-gray-100 rounded-xl shadow-xl max-h-48 overflow-y-auto py-1">
                                                            <button onClick={() => { setHistoryFilters({ ...historyFilters, warehouse: '' }); setFilterDropdownOpen(initialFilterDropdownState); }} className="w-full px-4 py-2 text-left text-sm text-gray-500 hover:bg-gray-50 font-medium border-b border-gray-50">All Warehouses</button>
                                                            {historyOptions.warehouses.map(wh => (
                                                                <button key={wh} onClick={() => { setHistoryFilters({ ...historyFilters, warehouse: wh }); setFilterDropdownOpen(initialFilterDropdownState); }} className={`w-full px-4 py-2 text-left text-sm hover:bg-blue-50 transition-colors ${historyFilters.warehouse === wh ? 'bg-blue-50 text-blue-600 font-medium' : 'text-gray-600'}`}>{wh}</button>
                                                            ))}
                                                        </div>
                                                    )}
                                                </div>
                                            </div>
                                        </div>

                                        <button onClick={() => setShowHistoryFilterPanel(false)} className="w-full py-2 bg-gray-900 text-white rounded-xl text-sm font-medium hover:bg-gray-800 transition-all mt-2">Apply Filters</button>
                                    </div>
                                </div>
                            )}
                        </div>

                        <button onClick={handleGenerateProductReport} className="flex items-center justify-center w-9 h-9 sm:w-auto sm:h-10 sm:px-4 bg-blue-50 border border-blue-100 text-blue-600 rounded-xl hover:bg-blue-100 transition-all shadow-sm">
                            <FileTextIcon className="w-4 h-4" />
                            <span className="hidden sm:block text-sm font-medium ml-2">Report</span>
                        </button>

                        <button onClick={() => setViewRecord(null)} className="w-9 h-9 flex items-center justify-center hover:bg-gray-100 rounded-full transition-colors text-gray-400 hover:text-gray-600 shrink-0">
                            <XIcon className="w-6 h-6 text-gray-400" />
                        </button>
                    </div>
                </div>

                {/* Mobile Tabs & Search Unified - Visible only on mobile */}
                <div className="lg:hidden px-4 pb-4 border-b border-gray-100 flex-shrink-0 bg-white">
                    <div className="bg-gray-50 rounded-2xl border border-gray-200/60 p-2 space-y-2.5 shadow-inner-sm">
                        <div className="w-full relative group">
                            <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none">
                                <SearchIcon className="h-4 w-4 text-gray-400 group-focus-within:text-blue-500 transition-colors" />
                            </div>
                            <input
                                type="text"
                                placeholder="Search..."
                                value={historySearchQuery}
                                onChange={(e) => setHistorySearchQuery(e.target.value)}
                                className="block w-full pl-10 pr-4 py-2.5 bg-white border border-gray-200 rounded-xl text-[13px] outline-none shadow-sm focus:ring-1 focus:ring-blue-500/20 focus:border-blue-400 transition-all placeholder-gray-400"
                            />
                        </div>
                        <div className="flex items-center justify-center gap-12 pt-1 pb-0.5">
                            {/* Purchase */}
                            <button
                                type="button"
                                onClick={() => setHistoryTab('purchase')}
                                className="group flex flex-col items-center justify-center gap-1.5 transition-transform active:scale-95 cursor-pointer bg-transparent border-0"
                            >
                                <div className={`w-12 h-12 rounded-full flex items-center justify-center transition-all duration-200 ${
                                    historyTab === 'purchase'
                                        ? 'bg-gradient-to-br from-blue-700 to-blue-500 text-white shadow-md shadow-blue-500/35'
                                        : 'bg-[#f8fafc] border border-[#e2e8f0] text-[#475569] shadow-[0_2px_6px_rgba(0,0,0,0.04)] hover:bg-[#f1f5f9]'
                                }`}>
                                    <ShoppingCartIcon className="w-5 h-5 transition-transform duration-150" />
                                </div>
                                <span className={`text-[12px] tracking-tight transition-colors ${
                                    historyTab === 'purchase'
                                        ? 'font-bold text-[#1e40af]'
                                        : 'font-semibold text-[#475569] group-hover:text-[#1e293b]'
                                }`}>
                                    Purchase
                                </span>
                            </button>

                            {/* Sale */}
                            <button
                                type="button"
                                onClick={() => setHistoryTab('sale')}
                                className="group flex flex-col items-center justify-center gap-1.5 transition-transform active:scale-95 cursor-pointer bg-transparent border-0"
                            >
                                <div className={`w-12 h-12 rounded-full flex items-center justify-center transition-all duration-200 ${
                                    historyTab === 'sale'
                                        ? 'bg-gradient-to-br from-blue-700 to-blue-500 text-white shadow-md shadow-blue-500/35'
                                        : 'bg-[#f8fafc] border border-[#e2e8f0] text-[#475569] shadow-[0_2px_6px_rgba(0,0,0,0.04)] hover:bg-[#f1f5f9]'
                                }`}>
                                    <TrendingUpIcon className="w-5 h-5 transition-transform duration-150" />
                                </div>
                                <span className={`text-[12px] tracking-tight transition-colors ${
                                    historyTab === 'sale'
                                        ? 'font-bold text-[#1e40af]'
                                        : 'font-semibold text-[#475569] group-hover:text-[#1e293b]'
                                }`}>
                                    Sale
                                </span>
                            </button>
                        </div>
                    </div>
                </div>

                {/* Modal Content */}
                <div className="px-4 sm:px-8 py-6 sm:py-8 flex-1 overflow-y-auto custom-scrollbar min-h-0">
                    {historyTab === 'purchase' ? (() => {
                        const history = activePurchaseHistory;
                        const unit = history[0]?.unit || 'kg';

                        const tPkts = history.reduce((sum, item) => sum + (parseFloat(item.totalPacket) || 0), 0);
                        const tQty = history.reduce((sum, item) => sum + (parseFloat(item.totalQuantity) || 0), 0);
                        const tShort = history.reduce((sum, item) => sum + (parseFloat(item.totalShortage) || 0), 0);

                        const productName = (viewRecord.productName || viewRecord.name || '').trim().toLowerCase();
                        const shownLCTrucks = new Set(history.map(item => `${(item.lcNo || '').trim()}_${(item.truckNo || '').trim()}`));
                        
                        const historyInHouseQty = history.reduce((sum, h) => {
                            return sum + (h.entries || []).reduce((eSum, e) => eSum + (parseFloat(e.inHouseQuantity) || 0), 0);
                        }, 0);
                        const historyInHousePkt = history.reduce((sum, h) => {
                            return sum + (h.entries || []).reduce((eSum, e) => eSum + (parseFloat(e.inHousePacket) || 0), 0);
                        }, 0);

                        const tIHQty = historyInHouseQty;
                        const tIHPkt = historyInHousePkt;

                        return (
                            <div className="space-y-6">
                                <div className="grid grid-cols-2 md:flex md:flex-row gap-3 sm:gap-4 w-full">
                                    {[
                                        { label: 'TOTAL BAG', value: tPkts.toLocaleString('en-US'), bgColor: 'bg-white', borderColor: 'border-gray-200', textColor: 'text-gray-900', labelColor: 'text-gray-400' },
                                        { label: 'TOTAL QTY', value: `${Math.round(tQty).toLocaleString('en-US')} ${unit}`, bgColor: 'bg-emerald-50/10', borderColor: 'border-emerald-100', textColor: 'text-emerald-700', labelColor: 'text-emerald-600' },
                                        { label: 'INHOUSE BAG', value: tIHPkt.toLocaleString('en-US'), bgColor: 'bg-amber-50/10', borderColor: 'border-amber-100', textColor: 'text-amber-700', labelColor: 'text-amber-600' },
                                        { label: 'INHOUSE QTY', value: `${Math.round(tIHQty).toLocaleString('en-US')} ${unit}`, bgColor: 'bg-blue-50/10', borderColor: 'border-blue-100', textColor: 'text-blue-700', labelColor: 'text-blue-600' },
                                        { label: 'SHORTAGE', value: `${Math.round(tShort).toLocaleString('en-US')} ${unit}`, bgColor: 'bg-rose-50/10', borderColor: 'border-rose-100', textColor: 'text-rose-700', labelColor: 'text-rose-600', span: 'col-span-2 md:col-auto' },
                                    ].map((card, i) => (
                                        <div key={i} className={`bg-white border ${card.bgColor} ${card.borderColor} p-3 sm:p-4 rounded-xl shadow-sm transition-all hover:shadow-md ${card.span || ''} md:flex-1 min-w-[120px]`}>
                                            <div className={`text-[10px] sm:text-[11px] font-bold ${card.labelColor} uppercase tracking-wider mb-0.5 sm:mb-1`}>{card.label}</div>
                                            <div className={`text-sm sm:text-xl font-bold ${card.textColor}`}>{card.value}</div>
                                        </div>
                                    ))}
                                </div>

                                <div className="bg-gray-50 rounded-2xl border border-gray-100 overflow-hidden">
                                    <div className="hidden md:block overflow-x-auto">
                                        <table className="w-full text-left min-w-[1000px]">
                                            <thead>
                                                <tr className="bg-white border-b border-gray-100">
                                                    <th onClick={() => requestSort('date')} className="px-3 py-3 text-left text-xs font-bold text-gray-500 uppercase tracking-wider cursor-pointer hover:bg-gray-50 transition-colors">
                                                        <div className="flex items-center">Date <SortIcon config={sortConfig} columnKey="date" /></div>
                                                    </th>
                                                    <th onClick={() => requestSort('lcNo')} className="px-3 py-3 text-left text-xs font-bold text-gray-500 uppercase tracking-wider cursor-pointer hover:bg-gray-50 transition-colors">
                                                        <div className="flex items-center">LC No <SortIcon config={sortConfig} columnKey="lcNo" /></div>
                                                    </th>
                                                    <th onClick={() => requestSort('port')} className="px-3 py-3 text-left text-xs font-bold text-gray-500 uppercase tracking-wider cursor-pointer hover:bg-gray-50 transition-colors">
                                                        <div className="flex items-center">Port <SortIcon config={sortConfig} columnKey="port" /></div>
                                                    </th>
                                                    <th onClick={() => requestSort('importer')} className="px-3 py-3 text-left text-xs font-bold text-gray-500 uppercase tracking-wider cursor-pointer hover:bg-gray-50 transition-colors">
                                                        <div className="flex items-center">Importer <SortIcon config={sortConfig} columnKey="importer" /></div>
                                                    </th>
                                                    <th onClick={() => requestSort('exporter')} className="px-3 py-3 text-left text-xs font-bold text-gray-500 uppercase tracking-wider cursor-pointer hover:bg-gray-50 transition-colors">
                                                        <div className="flex items-center">Exporter <SortIcon config={sortConfig} columnKey="exporter" /></div>
                                                    </th>
                                                    <th onClick={() => requestSort('truckNo')} className="px-3 py-3 text-left text-xs font-bold text-gray-500 uppercase tracking-wider cursor-pointer hover:bg-gray-50 transition-colors">
                                                        <div className="flex items-center">Truck <SortIcon config={sortConfig} columnKey="truckNo" /></div>
                                                    </th>
                                                    <th className="px-3 py-3 text-left text-xs font-bold text-gray-500 uppercase tracking-wider">Brand</th>
                                                    <th className="px-3 py-3 text-left text-xs font-bold text-gray-500 uppercase tracking-wider">Purchase Price</th>
                                                    <th className="px-3 py-3 text-left text-xs font-bold text-gray-500 uppercase tracking-wider">BAG</th>
                                                    <th className="px-3 py-3 text-left text-xs font-bold text-gray-500 uppercase tracking-wider">Quantity</th>
                                                    <th className="px-3 py-3 text-left text-xs font-bold text-gray-500 uppercase tracking-wider">InHouse Pkt</th>
                                                    <th className="px-3 py-3 text-left text-xs font-bold text-gray-500 uppercase tracking-wider">InHouse Qty</th>
                                                    <th className="px-3 py-3 text-left text-xs font-bold text-gray-500 uppercase tracking-wider text-rose-600">Shortage</th>
                                                </tr>
                                            </thead>
                                            <tbody className="divide-y divide-gray-100">
                                                {history.length === 0 ? (
                                                    <tr>
                                                        <td colSpan="14" className="px-6 py-12 text-center text-gray-400 font-medium italic">No history records found</td>
                                                    </tr>
                                                ) : (
                                                    history.map((item, idx) => (
                                                        <tr key={item._id || idx} className="hover:bg-gray-50/30 transition-colors group border-b border-gray-50">
                                                            <td className="px-3 py-3 whitespace-nowrap text-sm text-gray-600">{formatDate(item.date)}</td>
                                                            <td className="px-3 py-3 whitespace-nowrap text-sm text-gray-600 font-semibold">{item.lcNo}</td>
                                                            <td className="px-3 py-3 whitespace-nowrap text-sm text-gray-600">{item.port}</td>
                                                            <td className="px-3 py-3 whitespace-nowrap text-sm text-gray-600 truncate max-w-[120px]" title={item.importer}>{item.importer}</td>
                                                            <td className="px-3 py-3 whitespace-nowrap text-sm text-gray-600 truncate max-w-[120px]" title={item.exporter}>{item.exporter || '-'}</td>
                                                            <td className="px-3 py-3 text-sm text-gray-600 font-medium">
                                                                {item.truckNo ? (
                                                                    item.truckNo.split(/(.{14})/).filter(Boolean).map((chunk, idx) => (
                                                                        <div key={idx}>{chunk}</div>
                                                                    ))
                                                                ) : (
                                                                    '-'
                                                                )}
                                                            </td>
                                                            <td className="px-3 py-3 align-top whitespace-nowrap">
                                                                <div className="space-y-1">
                                                                    {item.entries.map((entry, eIdx) => (
                                                                        <div key={eIdx} className="text-sm text-gray-600 font-medium">{entry.brand}</div>
                                                                    ))}
                                                                </div>
                                                            </td>
                                                            <td className="px-3 py-3 align-top">
                                                                <div className="space-y-1">
                                                                    {item.entries.map((entry, eIdx) => (
                                                                        <div key={eIdx} className="text-sm text-gray-600">৳{parseFloat(entry.purchasedPrice || 0).toLocaleString('en-IN')}</div>
                                                                    ))}
                                                                </div>
                                                            </td>
                                                            <td className="px-3 py-3 align-top font-bold">
                                                                <div className="space-y-1">
                                                                    {item.entries.map((entry, eIdx) => (
                                                                        <div key={eIdx} className="text-sm text-gray-900">{entry.packet}</div>
                                                                    ))}
                                                                </div>
                                                            </td>
                                                            <td className="px-3 py-3 align-top font-bold">
                                                                <div className="space-y-1">
                                                                    {item.entries.map((entry, eIdx) => (
                                                                        <div key={eIdx} className="text-sm text-gray-900">{Math.round(parseFloat(entry.quantity || 0)).toLocaleString('en-US')} {entry.unit}</div>
                                                                    ))}
                                                                </div>
                                                            </td>
                                                            <td className="px-3 py-3 align-top">
                                                                <div className="space-y-1">
                                                                    {item.entries.map((entry, eIdx) => (
                                                                        <div key={eIdx} className="text-sm text-amber-600 font-bold">{entry.inHousePacket}</div>
                                                                    ))}
                                                                </div>
                                                            </td>
                                                            <td className="px-3 py-3 align-top">
                                                                <div className="space-y-1">
                                                                    {item.entries.map((entry, eIdx) => (
                                                                        <div key={eIdx} className="text-sm text-blue-600 font-bold">{Math.round(parseFloat(entry.inHouseQuantity || 0)).toLocaleString('en-US')} {entry.unit}</div>
                                                                    ))}
                                                                </div>
                                                            </td>
                                                            <td className="px-3 py-3 align-top text-rose-600 font-black">
                                                                <div className="space-y-1">
                                                                    {item.entries.map((entry, eIdx) => (
                                                                        <div key={eIdx} className="text-sm">{Math.round(parseFloat(entry.sweepedQuantity || 0)).toLocaleString('en-US')} {entry.unit}</div>
                                                                    ))}
                                                                </div>
                                                            </td>
                                                        </tr>
                                                    ))
                                                )}
                                            </tbody>
                                        </table>
                                    </div>

                                    {/* Mobile Card View (simplified) */}
                                    <div className="md:hidden space-y-4">
                                        {history.length === 0 ? (
                                            <div className="p-8 text-center text-gray-400 font-medium italic bg-white rounded-xl border border-gray-100">No history records found</div>
                                        ) : (
                                            history.map((item, idx) => {
                                                const historyId = item._id || idx;
                                                const isExpanded = expandedHistoryId === historyId;
                                                return (
                                                    <div key={historyId} onClick={() => toggleHistoryExpansion(historyId)} className={`bg-white rounded-2xl border border-gray-100 p-4 shadow-sm transition-all duration-200 cursor-pointer hover:border-blue-100 ${isExpanded ? 'ring-1 ring-blue-500/10' : ''}`}>
                                                        {/* Summary Header */}
                                                        <div className="flex items-start justify-between gap-2 select-none">
                                                            <div className="grid grid-cols-[85px_8px_1fr] gap-y-1.5 text-xs items-baseline text-left flex-1 min-w-0">
                                                                <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">DATE</span>
                                                                <span className="text-gray-400 font-bold">:</span>
                                                                <span className="font-bold text-gray-900">{formatDate(item.date)}</span>

                                                                <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">LC NO</span>
                                                                <span className="text-gray-400 font-bold">:</span>
                                                                <span className="font-bold text-blue-600 font-mono tracking-tight break-all">{item.lcNo || '—'}</span>

                                                                <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">TOTAL QTY</span>
                                                                <span className="text-gray-400 font-bold">:</span>
                                                                <span className="font-bold text-gray-900 break-words">{(item.totalInHouseQuantity || 0).toLocaleString()} {unit}</span>
                                                            </div>

                                                            <div className={`p-1.5 rounded-full transition-colors shrink-0 self-start mt-0.5 ${isExpanded ? 'bg-blue-50 text-blue-500' : 'text-gray-400'}`}>
                                                                {isExpanded ? (
                                                                    <ChevronUpIcon className="w-5 h-5" />
                                                                ) : (
                                                                    <ChevronDownIcon className="w-5 h-5" />
                                                                )}
                                                            </div>
                                                        </div>
                                                        {isExpanded && (
                                                            <div className="mt-4 pt-4 border-t border-gray-50 space-y-3">
                                                                <div className="grid grid-cols-[85px_8px_1fr] gap-y-2 p-3 bg-gray-50/70 rounded-xl border border-gray-100 text-xs items-baseline text-left">
                                                                    <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">PORT</span>
                                                                    <span className="text-gray-400 font-bold">:</span>
                                                                    <span className="font-semibold text-blue-600 truncate">{item.port || '-'}</span>

                                                                    <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">TRUCK</span>
                                                                    <span className="text-gray-400 font-bold">:</span>
                                                                    <span className="font-bold text-gray-900">{item.truckNo || '-'}</span>
                                                                </div>
                                                                <div className="space-y-2">
                                                                    {item.entries.map((entry, eIdx) => (
                                                                        <div key={eIdx} className="bg-gray-50 p-2.5 rounded-xl text-xs space-y-1 border border-gray-100">
                                                                            <div className="flex justify-between font-bold"><span>{entry.brand}</span><span>৳{parseFloat(entry.purchasedPrice).toLocaleString()}</span></div>
                                                                            <div className="flex justify-between text-gray-500"><span>Bag: {entry.packet}</span><span>Qty: {entry.quantity} {entry.unit}</span></div>
                                                                        </div>
                                                                    ))}
                                                                </div>
                                                            </div>
                                                        )}
                                                    </div>
                                                );
                                            })
                                        )}
                                    </div>
                                </div>
                            </div>
                        );
                    })() : (() => {
                        const history = activeSaleHistory;
                        const unit = history[0]?.unit || 'kg';

                        const tPkts = history.reduce((sum, item) => sum + (parseFloat(item.itemPacket) || 0), 0);
                        const tQty = history.reduce((sum, item) => sum + (parseFloat(item.itemQty) || 0), 0);
                        const tAmount = history.reduce((sum, item) => sum + (parseFloat(item.itemTotal) || 0), 0);

                        return (
                            <div className="space-y-6">
                                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 sm:gap-4 w-full">
                                    {[
                                        { label: 'TOTAL SALE BAG', value: Math.round(tPkts).toLocaleString('en-US'), bgColor: 'bg-white', borderColor: 'border-gray-200', textColor: 'text-gray-900', labelColor: 'text-gray-400' },
                                        { label: 'TOTAL SALE QTY', value: `${Math.round(tQty).toLocaleString('en-US')} ${unit}`, bgColor: 'bg-blue-50/10', borderColor: 'border-blue-100', textColor: 'text-blue-700', labelColor: 'text-blue-600' },
                                        { label: 'TOTAL AMOUNT', value: `৳${Math.round(tAmount).toLocaleString('en-IN')}`, bgColor: 'bg-emerald-50/10', borderColor: 'border-emerald-100', textColor: 'text-emerald-700', labelColor: 'text-emerald-600' },
                                    ].map((card, i) => (
                                        <div key={i} className={`bg-white border ${card.bgColor} ${card.borderColor} p-3 sm:p-4 rounded-xl shadow-sm transition-all hover:shadow-md md:flex-1`}>
                                            <div className={`text-[10px] sm:text-[11px] font-bold ${card.labelColor} uppercase tracking-wider mb-0.5 sm:mb-1`}>{card.label}</div>
                                            <div className={`text-sm sm:text-xl font-bold ${card.textColor}`}>{card.value}</div>
                                        </div>
                                    ))}
                                </div>

                                <div className="bg-gray-50 rounded-2xl border border-gray-100 overflow-hidden">
                                    <div className="hidden md:block overflow-x-auto">
                                        <table className="w-full text-left min-w-[1000px]">
                                            <thead>
                                                <tr className="bg-white border-b border-gray-100">
                                                    <th onClick={() => requestSort('date')} className="px-3 py-3 text-left text-xs font-bold text-gray-500 uppercase tracking-wider cursor-pointer hover:bg-gray-50 transition-colors">
                                                        <div className="flex items-center">Date <SortIcon config={sortConfig} columnKey="date" /></div>
                                                    </th>
                                                    <th onClick={() => requestSort('lcNo')} className="px-3 py-3 text-left text-xs font-bold text-gray-500 uppercase tracking-wider cursor-pointer hover:bg-gray-50 transition-colors">
                                                        <div className="flex items-center">LC No <SortIcon config={sortConfig} columnKey="lcNo" /></div>
                                                    </th>
                                                    <th onClick={() => requestSort('invoiceNo')} className="px-3 py-3 text-left text-xs font-bold text-gray-500 uppercase tracking-wider cursor-pointer hover:bg-gray-50 transition-colors">
                                                        <div className="flex items-center">Invoice <SortIcon config={sortConfig} columnKey="invoiceNo" /></div>
                                                    </th>
                                                    <th onClick={() => requestSort('companyName')} className="px-3 py-3 text-left text-xs font-bold text-gray-500 uppercase tracking-wider cursor-pointer hover:bg-gray-50 transition-colors">
                                                        <div className="flex items-center">Company <SortIcon config={sortConfig} columnKey="companyName" /></div>
                                                    </th>
                                                    <th onClick={() => requestSort('customerName')} className="px-3 py-3 text-left text-xs font-bold text-gray-500 uppercase tracking-wider cursor-pointer hover:bg-gray-50 transition-colors">
                                                        <div className="flex items-center">Customer <SortIcon config={sortConfig} columnKey="customerName" /></div>
                                                    </th>
                                                    <th onClick={() => requestSort('itemBrand')} className="px-3 py-3 text-left text-xs font-bold text-gray-500 uppercase tracking-wider cursor-pointer hover:bg-gray-50 transition-colors">
                                                        <div className="flex items-center">Brand <SortIcon config={sortConfig} columnKey="itemBrand" /></div>
                                                    </th>
                                                    <th onClick={() => requestSort('itemPacket')} className="px-3 py-3 text-left text-xs font-bold text-gray-500 uppercase tracking-wider cursor-pointer hover:bg-gray-50 transition-colors">
                                                        <div className="flex items-center">BAG <SortIcon config={sortConfig} columnKey="itemPacket" /></div>
                                                    </th>
                                                    <th onClick={() => requestSort('itemQty')} className="px-3 py-3 text-left text-xs font-bold text-gray-500 uppercase tracking-wider cursor-pointer hover:bg-gray-50 transition-colors">
                                                        <div className="flex items-center">Quantity <SortIcon config={sortConfig} columnKey="itemQty" /></div>
                                                    </th>
                                                    <th onClick={() => requestSort('itemPrice')} className="px-3 py-3 text-left text-xs font-bold text-gray-500 uppercase tracking-wider cursor-pointer hover:bg-gray-50 transition-colors">
                                                        <div className="flex items-center">Price <SortIcon config={sortConfig} columnKey="itemPrice" /></div>
                                                    </th>
                                                    <th onClick={() => requestSort('itemTotal')} className="px-3 py-3 text-left text-xs font-bold text-gray-500 uppercase tracking-wider cursor-pointer hover:bg-gray-50 transition-colors">
                                                        <div className="flex items-center">Total <SortIcon config={sortConfig} columnKey="itemTotal" /></div>
                                                    </th>
                                                </tr>
                                            </thead>
                                            <tbody className="divide-y divide-gray-100">
                                                {history.length === 0 ? (
                                                    <tr><td colSpan="10" className="px-6 py-12 text-center text-gray-400 font-medium italic">No sale records found</td></tr>
                                                ) : (
                                                    history.map((item, idx) => (
                                                        <tr key={item._id || idx} className="hover:bg-gray-50/30 transition-colors border-b border-gray-50">
                                                            <td className="px-3 py-3 whitespace-nowrap text-sm text-gray-600">{formatDate(item.date)}</td>
                                                            <td className="px-3 py-3 whitespace-nowrap text-sm text-gray-600 font-semibold">{item.lcNo ? item.lcNo.slice(-4) : '-'}</td>
                                                            <td className="px-3 py-3 whitespace-nowrap text-sm text-blue-600 font-bold">{item.invoiceNo}</td>
                                                            <td className="px-3 py-3 whitespace-nowrap text-sm text-gray-900 font-semibold truncate max-w-[150px]" title={item.companyName}>{item.companyName}</td>
                                                            <td className="px-3 py-3 whitespace-nowrap text-sm text-gray-600 truncate max-w-[120px]" title={item.customerName}>{item.customerName}</td>
                                                            <td className="px-3 py-3 whitespace-nowrap text-sm text-gray-600">{item.itemBrand}</td>
                                                            <td className="px-3 py-3 whitespace-nowrap text-sm text-gray-900 font-bold">{Math.round(item.itemPacket)}</td>
                                                            <td className="px-3 py-3 whitespace-nowrap text-sm text-gray-900 font-bold">{Math.round(item.itemQty).toLocaleString()} {item.unit}</td>
                                                            <td className="px-3 py-3 whitespace-nowrap text-sm text-gray-600">৳{item.itemPrice.toLocaleString()}</td>
                                                            <td className="px-3 py-3 whitespace-nowrap text-sm text-blue-600 font-black">৳{item.itemTotal.toLocaleString()}</td>
                                                        </tr>
                                                    ))
                                                )}
                                            </tbody>
                                        </table>
                                    </div>
 
                                    {/* Mobile Card View (simplified) */}
                                    <div className="md:hidden space-y-4">
                                        {history.length === 0 ? (
                                            <div className="p-8 text-center text-gray-400 font-medium italic bg-white rounded-xl border border-gray-100">No sale records found</div>
                                        ) : (
                                            history.map((item, idx) => {
                                                const saleId = item._id || idx;
                                                const isExpanded = expandedSaleId === saleId;
                                                return (
                                                    <div key={saleId} onClick={() => toggleSaleExpansion(saleId)} className={`bg-white rounded-2xl border border-gray-100 p-4 shadow-sm transition-all duration-200 cursor-pointer hover:border-blue-100 ${isExpanded ? 'ring-1 ring-blue-500/10' : ''}`}>
                                                        {/* Summary Header */}
                                                        <div className="flex items-start justify-between gap-2 select-none">
                                                            <div className="grid grid-cols-[85px_8px_1fr] gap-y-1.5 text-xs items-baseline text-left flex-1 min-w-0">
                                                                <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">DATE</span>
                                                                <span className="text-gray-400 font-bold">:</span>
                                                                <span className="font-bold text-gray-900">{formatDate(item.date)}</span>

                                                                <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">INVOICE</span>
                                                                <span className="text-gray-400 font-bold">:</span>
                                                                <span className="font-bold text-blue-600 font-mono tracking-tight break-all">{item.invoiceNo || '—'}</span>

                                                                <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">TOTAL</span>
                                                                <span className="text-gray-400 font-bold">:</span>
                                                                <span className="font-bold text-blue-600 break-words">৳{(item.itemTotal || 0).toLocaleString()}</span>
                                                            </div>

                                                            <div className={`p-1.5 rounded-full transition-colors shrink-0 self-start mt-0.5 ${isExpanded ? 'bg-blue-50 text-blue-500' : 'text-gray-400'}`}>
                                                                {isExpanded ? (
                                                                    <ChevronUpIcon className="w-5 h-5" />
                                                                ) : (
                                                                    <ChevronDownIcon className="w-5 h-5" />
                                                                )}
                                                            </div>
                                                        </div>
                                                        {isExpanded && (
                                                            <div className="mt-4 pt-4 border-t border-gray-50 space-y-3">
                                                                <div className="grid grid-cols-[85px_8px_1fr] gap-y-2 p-3 bg-gray-50/70 rounded-xl border border-gray-100 text-xs items-baseline text-left">
                                                                    <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">COMPANY</span>
                                                                    <span className="text-gray-400 font-bold">:</span>
                                                                    <span className="font-bold text-gray-900 break-words">{item.companyName || '-'}</span>

                                                                    <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">CUSTOMER</span>
                                                                    <span className="text-gray-400 font-bold">:</span>
                                                                    <span className="font-semibold text-gray-800 break-words">{item.customerName || '-'}</span>

                                                                    <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">BRAND</span>
                                                                    <span className="text-gray-400 font-bold">:</span>
                                                                    <span className="font-semibold text-gray-800 break-words">{item.itemBrand || '-'}</span>

                                                                    <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">LC NO</span>
                                                                    <span className="text-gray-400 font-bold">:</span>
                                                                    <span className="font-semibold text-blue-600 truncate">{item.lcNo || '-'}</span>
                                                                </div>
                                                                <div className="flex justify-between items-center bg-gray-50 p-2.5 rounded-xl border border-gray-100">
                                                                    <div className="text-xs text-gray-500 font-medium">Qty: {Math.round(item.itemQty)} {item.unit}</div>
                                                                    <div className="text-xs text-gray-900 font-bold">৳{item.itemPrice.toLocaleString()} / {item.unit}</div>
                                                                </div>
                                                            </div>
                                                        )}
                                                    </div>
                                                );
                                            })
                                        )}
                                    </div>
                                </div>
                            </div>
                        );
                    })()}
                </div>
            </div>
        </div>,
        document.body
    );
};

export default StockHistoryModal;
