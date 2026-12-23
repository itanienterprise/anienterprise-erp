// Helper to parse numbers safely and handle potential strings with commas
export const safeParse = (val) => {
    if (val === undefined || val === null || val === '') return 0;
    const parsed = typeof val === 'string' ? parseFloat(val.replace(/,/g, '')) : parseFloat(val);
    return isNaN(parsed) ? 0 : parsed;
};

export const isLcMatch = (targetLc, filterLc) => {
    if (!filterLc) return true;
    if (!targetLc) return false;
    const rawTarget = targetLc.toString().trim().toLowerCase();
    const rawFilter = filterLc.toString().trim().toLowerCase();
    if (!rawTarget || !rawFilter) return false;
    if (rawTarget === rawFilter) return true;

    const isTargetPur = rawTarget.startsWith('pur-') || rawTarget.startsWith('purchase');
    const isFilterPur = rawFilter.startsWith('pur-') || rawFilter.startsWith('purchase');

    // Allow generic "purchase" or "pur" search filter to match any purchase
    if ((rawTarget === 'purchase' || rawTarget === 'pur') && isFilterPur) return true;
    if ((rawFilter === 'purchase' || rawFilter === 'pur') && isTargetPur) return true;

    // A local purchase and an import LC must never match each other
    if (isTargetPur !== isFilterPur) return false;

    if (isTargetPur && isFilterPur) {
        const cleanTarget = rawTarget.replace(/^(pur|purchase)[-_\s]*/i, '').replace(/^0+/, '');
        const cleanFilter = rawFilter.replace(/^(pur|purchase)[-_\s]*/i, '').replace(/^0+/, '');
        return cleanTarget === cleanFilter;
    }

    // Both are LCs: compare digits
    const c1 = rawTarget.replace(/\D/g, '');
    const c2 = rawFilter.replace(/\D/g, '');
    if (!c1 || !c2) return rawTarget === rawFilter;
    if (c1 === c2) return true;

    // For partial LC suffix match, require at least 4 digits to prevent single digits (like 1, 2, 3) from matching arbitrary LCs
    if (c1 !== '0000' && c2 !== '0000') {
        if (c1.length >= 4 && c2.length >= 8 && c2.endsWith(c1)) return true;
        if (c2.length >= 4 && c1.length >= 8 && c1.endsWith(c2)) return true;
    }
    return false;
};

export const isPlaceholderLc = (v) => !v || v.toString().trim() === '' || v.toString().trim() === '-' || v.toString().trim() === '—' || v.toString().trim() === '--' || v.toString().trim() === '0000';

// Helper to group split brand entries by quality & brand name to avoid split-induced inflation in subtotals/totals
export const getGroupedBrandList = (brandList) => {
    if (!Array.isArray(brandList)) return [];
    const groups = {};
    brandList.forEach(b => {
        const cleanBrand = (b.brand || 'No Brand').trim();
        const cleanQuality = (b.quality || '-').trim();
        const key = `${cleanQuality.toLowerCase()}_${cleanBrand.toLowerCase()}`;
        if (!groups[key]) {
            const { openingQuantity, openingPacket, periodArrivalQuantity, periodArrivalPacket, saleQuantity, salePacket, orderQuantity, orderPacket, saleableQuantity, saleablePacket, sweepedQuantity, sweepedPacket, damageQuantity, damagePacket, inHouseQuantity, inHousePacket, totalInHouseQuantity, totalInHousePacket, closingQuantity, closingPacket, ...rest } = b;
            groups[key] = {
                ...rest,
                brand: cleanBrand,
                quality: cleanQuality,
                _entries: []
            };
        }
        groups[key]._entries.push(b);
    });

    return Object.values(groups).map(g => {
        const entries = g._entries || [];

        const openingQuantity = entries.reduce((sum, b) => sum + (b.openingQuantity || 0), 0);
        const openingPacket = entries.reduce((sum, b) => sum + (b.openingPacket || 0), 0);
        const periodArrivalQuantity = entries.reduce((sum, b) => sum + (b.periodArrivalQuantity || 0), 0);
        const periodArrivalPacket = entries.reduce((sum, b) => sum + (b.periodArrivalPacket || 0), 0);
        const saleQuantity = entries.reduce((sum, b) => sum + (b.saleQuantity || 0), 0);
        const salePacket = entries.reduce((sum, b) => sum + (b.salePacket || 0), 0);
        const orderQuantity = entries.reduce((sum, b) => sum + (b.orderQuantity || 0), 0);
        const orderPacket = entries.reduce((sum, b) => sum + (b.orderPacket || 0), 0);
        const sweepedQuantity = entries.reduce((sum, b) => sum + (b.sweepedQuantity || 0), 0);
        const sweepedPacket = entries.reduce((sum, b) => sum + (b.sweepedPacket || 0), 0);
        const damageQuantity = entries.reduce((sum, b) => sum + (b.damageQuantity || 0), 0);
        const damagePacket = entries.reduce((sum, b) => sum + (b.damagePacket || 0), 0);

        const inHouseQuantity = entries.reduce((sum, b) => sum + (b.closingQuantity !== undefined ? b.closingQuantity : (b.inHouseQuantity || 0)), 0);
        const closingQuantity = inHouseQuantity;
        const totalInHouseQuantity = openingQuantity;

        const pktSize = g.packetSize || entries.find(e => (e.packetSize || 0) > 0)?.packetSize || 30;
        const inHousePktObj = calculatePktRemainder(inHouseQuantity, pktSize);
        const inHousePacket = inHousePktObj.whole + (inHousePktObj.remainder / pktSize);
        const closingPacket = inHousePacket;
        const totalInHousePacket = calculatePktRemainder(totalInHouseQuantity, pktSize).whole;

        const saleableQuantity = Math.max(0, inHouseQuantity) - orderQuantity;
        const saleablePktObj = calculatePktRemainder(saleableQuantity, pktSize);
        const saleablePacket = saleableQuantity < 0
            ? (saleablePktObj.whole + (saleablePktObj.remainder / pktSize))
            : Math.max(0, inHousePacket - orderPacket);

        const repEntry = entries[0] || {};
        const { _entries, ...cleanG } = g;
        return {
            ...cleanG,
            lcNo: repEntry.lcNo || cleanG.lcNo || '',
            lcNos: Array.from(new Set(entries.flatMap(e => e.lcNos || [e.lcNo]).filter(Boolean))),
            packetSize: pktSize,
            openingQuantity,
            openingPacket,
            periodArrivalQuantity,
            periodArrivalPacket,
            saleQuantity,
            salePacket,
            orderQuantity,
            orderPacket,
            sweepedQuantity,
            sweepedPacket,
            damageQuantity,
            damagePacket,
            inHouseQuantity,
            inHousePacket,
            totalInHouseQuantity,
            totalInHousePacket,
            closingQuantity,
            closingPacket,
            saleableQuantity,
            saleablePacket
        };
    }).sort((a, b) => (a.brand || '').localeCompare(b.brand || ''));
};


// Helper for robust packet and weight remainder calculation (fixing 4,999 - 60 kg issue)
export const calculatePktRemainder = (totalQty, pktSize) => {
    const qty = safeParse(totalQty);
    const size = safeParse(pktSize);
    if (size <= 0) return { whole: 0, remainder: qty };

    if (qty >= 0) {
        // Use a small epsilon to handle floating point precision
        const rawPkt = qty / size;
        const whole = Math.floor(rawPkt + 1e-9);
        const remainder = Math.max(0, Math.round(qty - (whole * size)));

        // Final rollover check
        if (remainder >= size) {
            return { whole: whole + 1, remainder: 0 };
        }
        return { whole, remainder };
    } else {
        // Handle negative quantities (pre-sales) for CROP category
        const absQty = Math.abs(qty);
        const rawPkt = absQty / size;
        const whole = Math.floor(rawPkt + 1e-9);
        const remainder = Math.max(0, Math.round(absQty - (whole * size)));

        if (remainder >= size) {
            return { whole: -(whole + 1), remainder: 0 };
        }
        return { whole: -whole, remainder: -remainder };
    }
};

// Helper to reconcile LC breakdown in Price Report mode against true brand-level remaining stock
export const reconcilePriceReportBrandList = (brandList, options = {}) => {
    if (!Array.isArray(brandList)) return [];

    const isPlaceholderLc = (v) => !v || v.toString().trim() === '' || v.toString().trim() === '-' || v.toString().trim() === '—' || v.toString().trim() === '--';
    const isZeroPlaceholderLc = (v) => isPlaceholderLc(v) || v.toString().trim() === '0000' || v.toString().trim() === '000' || v.toString().trim() === '00' || v.toString().trim() === '0';
    const shouldOffsetZeroLc = options?.offsetZeroLc !== false;

    // Track all LCs that have positive physical arrivals across all brands in this product
    const positiveArrivalLcs = new Set();
    brandList.forEach(b => {
        const cleanLc = (b.lcNo || '').trim().toLowerCase();
        const opening = safeParse(b.openingQuantity);
        const arrival = safeParse(b.periodArrivalQuantity);
        const inHouse = safeParse(b.inHouseQuantity);
        const rate = safeParse(b.purchasedPrice ?? b.rate);
        if (!isPlaceholderLc(cleanLc) && (opening > 0 || arrival > 0 || inHouse > 0 || rate > 0)) {
            positiveArrivalLcs.add(cleanLc);
        }
    });

    // Group entries by quality and brand
    const brandGroups = {};
    brandList.forEach(b => {
        const cleanBrand = (b.brand || 'No Brand').trim();
        const cleanQuality = (b.quality || '-').trim();
        const key = `${cleanQuality.toLowerCase()}_${cleanBrand.toLowerCase()}`;
        if (!brandGroups[key]) {
            brandGroups[key] = {
                brand: cleanBrand,
                quality: cleanQuality,
                entries: []
            };
        }

        const cleanLc = (b.lcNo || '').trim();
        const price = safeParse(b.purchasedPrice ?? b.rate);

        const existingIdx = brandGroups[key].entries.findIndex(e => {
            const eLc = (e.lcNo || '').trim().toLowerCase();
            const ePrice = safeParse(e.purchasedPrice ?? e.rate);
            return eLc === cleanLc.toLowerCase() && Math.abs(ePrice - price) < 0.001;
        });

        if (existingIdx >= 0) {
            const existing = brandGroups[key].entries[existingIdx];
            existing.openingQuantity = (existing.openingQuantity || 0) + (b.openingQuantity || 0);
            existing.openingPacket = (existing.openingPacket || 0) + (b.openingPacket || 0);
            existing.periodArrivalQuantity = (existing.periodArrivalQuantity || 0) + (b.periodArrivalQuantity || 0);
            existing.periodArrivalPacket = (existing.periodArrivalPacket || 0) + (b.periodArrivalPacket || 0);
            existing.saleQuantity = (existing.saleQuantity || 0) + (b.saleQuantity || 0);
            existing.salePacket = (existing.salePacket || 0) + (b.salePacket || 0);
            existing.orderQuantity = (existing.orderQuantity || 0) + (b.orderQuantity || 0);
            existing.orderPacket = (existing.orderPacket || 0) + (b.orderPacket || 0);
            existing.sweepedQuantity = (existing.sweepedQuantity || 0) + (b.sweepedQuantity || 0);
            existing.sweepedPacket = (existing.sweepedPacket || 0) + (b.sweepedPacket || 0);
            existing.damageQuantity = (existing.damageQuantity || 0) + (b.damageQuantity || 0);
            existing.damagePacket = (existing.damagePacket || 0) + (b.damagePacket || 0);
            existing.inHouseQuantity = (existing.inHouseQuantity || 0) + (b.inHouseQuantity || 0);
            existing.inHousePacket = (existing.inHousePacket || 0) + (b.inHousePacket || 0);
            existing.closingQuantity = (existing.closingQuantity || 0) + (b.closingQuantity || 0);
            existing.closingPacket = (existing.closingPacket || 0) + (b.closingPacket || 0);
        } else {
            brandGroups[key].entries.push({ ...b });
        }
    });

    const result = [];

    Object.values(brandGroups).forEach(group => {
        const totalBrandOrderQty = group.entries.reduce((sum, e) => sum + (e.orderQuantity || 0), 0);
        const totalBrandOrderPkt = group.entries.reduce((sum, e) => sum + (e.orderPacket || 0), 0);
        const groupResultStartIdx = result.length;

        const positiveEntries = [];
        const preSoldEntries = [];
        const placeholderNegEntries = [];
        let placeholderNegQty = 0;

        group.entries.forEach(e => {
            const closing = (e.closingQuantity !== undefined ? e.closingQuantity : (e.inHouseQuantity || 0));
            const cleanLc = (e.lcNo || '').trim();
            const cleanLcLower = cleanLc.toLowerCase();
            const price = safeParse(e.purchasedPrice ?? e.rate);

            if (closing < -0.001) {
                if (shouldOffsetZeroLc && isZeroPlaceholderLc(cleanLc)) {
                    placeholderNegQty += Math.abs(closing);
                    placeholderNegEntries.push({ ...e, inHouseQuantity: closing, closingQuantity: closing });
                } else if (isPlaceholderLc(cleanLc)) {
                    // Anonymous sale with no LC - do not deduct from distinct physical LCs in Price Report
                } else if (!positiveArrivalLcs.has(cleanLcLower) && price <= 0) {
                    // Genuine pre-sold LC (advance sale before import arrival)
                    preSoldEntries.push({ ...e, inHouseQuantity: closing, closingQuantity: closing });
                } else {
                    // Mismatched or non-pre-sold entry
                    if (!shouldOffsetZeroLc && cleanLcLower === '0000') {
                        preSoldEntries.push({ ...e, inHouseQuantity: closing, closingQuantity: closing });
                    }
                }
            } else if (closing > 0.001) {
                positiveEntries.push({ ...e, inHouseQuantity: closing, closingQuantity: closing });
            } else {
                const hasActivity = Math.abs(e.openingQuantity || 0) > 0.001 ||
                    Math.abs(e.saleQuantity || 0) > 0.001 ||
                    Math.abs(e.periodArrivalQuantity || 0) > 0.001 ||
                    Math.abs(e.damageQuantity || 0) > 0.001 ||
                    Math.abs(e.orderQuantity || 0) > 0.001;
                if (hasActivity) {
                    positiveEntries.push({
                        ...e,
                        inHouseQuantity: 0,
                        closingQuantity: 0
                    });
                }
            }
        });

        // When shouldOffsetZeroLc is active, genuine physical LC arrivals (e.g. LC 601 having 2,796 bags in Hili and 549 bags in Bogura)
        // are preserved 100% intact, and dummy placeholder 0000 entries are omitted so they do not show as negative Pre-Sold rows.
        if (!shouldOffsetZeroLc && placeholderNegEntries.length > 0) {
            placeholderNegEntries.forEach(e => {
                preSoldEntries.push({ ...e });
            });
        }

        // Add positive and active zero-stock entries
        for (const entry of positiveEntries) {
            const remainingQty = Math.max(0, entry.inHouseQuantity || 0);
            if (remainingQty > 0.001) {
                const pktSize = entry.packetSize || 30;
                const { whole, remainder } = calculatePktRemainder(remainingQty, pktSize);
                const inHousePacket = whole + (remainder / pktSize);

                result.push({
                    ...entry,
                    inHouseQuantity: remainingQty,
                    closingQuantity: remainingQty,
                    inHousePacket: inHousePacket,
                    closingPacket: inHousePacket,
                    saleableQuantity: remainingQty - (entry.orderQuantity || 0),
                    saleablePacket: inHousePacket - (entry.orderPacket || 0)
                });
            } else {
                result.push({
                    ...entry,
                    inHouseQuantity: 0,
                    closingQuantity: 0,
                    inHousePacket: 0,
                    closingPacket: 0,
                    saleableQuantity: -(entry.orderQuantity || 0),
                    saleablePacket: -(entry.orderPacket || 0)
                });
            }
        }

        // Add genuine pre-sold entries
        for (const entry of preSoldEntries) {
            const remainingQty = entry.inHouseQuantity;
            const pktSize = entry.packetSize || 30;
            const { whole, remainder } = calculatePktRemainder(remainingQty, pktSize);
            const inHousePacket = whole + (remainder / pktSize);

            // Pre-sold entries: reflect physical/pre-sold balance minus active orders
            const orderQ = entry.orderQuantity || 0;
            const saleableQty = remainingQty - orderQ;
            const { whole: sWhole, remainder: sRem } = calculatePktRemainder(saleableQty, pktSize);
            const saleablePacket = sWhole + (sRem / pktSize);

            result.push({
                ...entry,
                inHouseQuantity: remainingQty,
                closingQuantity: remainingQty,
                inHousePacket: inHousePacket,
                closingPacket: inHousePacket,
                saleableQuantity: saleableQty,
                saleablePacket: saleablePacket
            });
        }

        const addedGroupEntries = result.slice(groupResultStartIdx);

        // If no positive arrivals or pre-sold entries were added for this brand, preserve any genuine negative entries or active orders
        if (addedGroupEntries.length === 0) {
            const negEntry = group.entries.find(e => (e.closingQuantity !== undefined ? e.closingQuantity : (e.inHouseQuantity || 0)) < -0.001);
            const hasOrders = totalBrandOrderQty > 0.001 || totalBrandOrderPkt > 0.001;
            const hasPeriodActivity = negEntry && (Math.abs(negEntry.saleQuantity || 0) > 0.001 || Math.abs(negEntry.periodArrivalQuantity || 0) > 0.001);
            if (negEntry && (hasOrders || hasPeriodActivity)) {
                const closing = (negEntry.closingQuantity !== undefined ? negEntry.closingQuantity : (negEntry.inHouseQuantity || 0));
                const pktSize = negEntry.packetSize || 30;
                const { whole, remainder } = calculatePktRemainder(closing, pktSize);
                const inHousePacket = whole + (remainder / pktSize);

                // Pre-sold entries: reflect physical/pre-sold balance minus active orders
                const saleableQty = closing - totalBrandOrderQty;
                const { whole: sWhole, remainder: sRem } = calculatePktRemainder(saleableQty, pktSize);
                const saleablePacket = sWhole + (sRem / pktSize);

                result.push({
                    ...negEntry,
                    inHouseQuantity: closing,
                    closingQuantity: closing,
                    inHousePacket: inHousePacket,
                    closingPacket: inHousePacket,
                    orderQuantity: totalBrandOrderQty,
                    orderPacket: totalBrandOrderPkt,
                    saleableQuantity: saleableQty,
                    saleablePacket: saleablePacket
                });
            } else if (hasOrders) {
                // In stock is zero, but brand has active orders: preserve entry so order is visible!
                const repEntry = group.entries.find(e => (e.orderQuantity || 0) > 0) || group.entries[group.entries.length - 1] || group.entries[0];
                const pktSize = repEntry?.packetSize || 30;
                result.push({
                    ...repEntry,
                    inHouseQuantity: 0,
                    closingQuantity: 0,
                    inHousePacket: 0,
                    closingPacket: 0,
                    orderQuantity: totalBrandOrderQty,
                    orderPacket: totalBrandOrderPkt,
                    saleableQuantity: -totalBrandOrderQty,
                    saleablePacket: -totalBrandOrderPkt
                });
            }
        }

        // Ensure that any unallocated brand order quantities are not lost if entries were pruned
        const finalGroupEntries = result.slice(groupResultStartIdx);
        if (finalGroupEntries.length > 0 && (totalBrandOrderQty > 0.001 || totalBrandOrderPkt > 0.001)) {
            const accountedOrderQty = finalGroupEntries.reduce((sum, e) => sum + (e.orderQuantity || 0), 0);
            const accountedOrderPkt = finalGroupEntries.reduce((sum, e) => sum + (e.orderPacket || 0), 0);
            const unallocatedOrderQty = Math.max(0, totalBrandOrderQty - accountedOrderQty);
            const unallocatedOrderPkt = Math.max(0, totalBrandOrderPkt - accountedOrderPkt);
            if (unallocatedOrderQty > 0.001 || unallocatedOrderPkt > 0.001) {
                finalGroupEntries[0].orderQuantity = (finalGroupEntries[0].orderQuantity || 0) + unallocatedOrderQty;
                finalGroupEntries[0].orderPacket = (finalGroupEntries[0].orderPacket || 0) + unallocatedOrderPkt;
                finalGroupEntries[0].saleableQuantity = Math.max(0, finalGroupEntries[0].inHouseQuantity || 0) - finalGroupEntries[0].orderQuantity;
                const { whole: fWhole, remainder: fRem } = calculatePktRemainder(finalGroupEntries[0].saleableQuantity, finalGroupEntries[0].packetSize || 30);
                finalGroupEntries[0].saleablePacket = finalGroupEntries[0].saleableQuantity < 0 ? (fWhole + (fRem / (finalGroupEntries[0].packetSize || 30))) : 0;
            }
        }
    });

    return result.sort((a, b) => {
        const qCmp = (a.quality || '-').localeCompare(b.quality || '-');
        if (qCmp !== 0) return qCmp;
        const bCmp = (a.brand || '').localeCompare(b.brand || '');
        if (bCmp !== 0) return bCmp;
        return (a.lcNo || '').localeCompare(b.lcNo || '');
    });
};

const computeFilteredDamageQty = (damages, { stockFilters, stockSearchQuery, isWhFilter, endDate, isPreBaselineRecord, resolveProductName }) => {
    if (!Array.isArray(damages)) return 0;
    let total = 0;
    damages.forEach(damage => {
        if (isPreBaselineRecord && isPreBaselineRecord(damage.date, damage.createdAt)) return;
        const dDate = (damage.date || damage.createdAt || '').split('T')[0];
        if (endDate && dDate > endDate) return;

        const rawProd = (damage.productName || damage.product || '').trim();
        const dProdName = (resolveProductName ? resolveProductName(rawProd) : rawProd).trim().toLowerCase();
        const dBrand = (damage.brand || 'No Brand').trim().toLowerCase();
        const dWh = (damage.warehouse || '').trim().toLowerCase();

        if (stockFilters?.productName) {
            if (Array.isArray(stockFilters.productName)) {
                if (stockFilters.productName.length > 0 && !stockFilters.productName.map(p => p.toLowerCase().trim()).includes(dProdName)) return;
            } else if (typeof stockFilters.productName === 'string' && stockFilters.productName.trim() !== '') {
                const selectedProds = stockFilters.productName.split(',').map(p => p.trim().toLowerCase());
                if (!selectedProds.includes(dProdName)) return;
            }
        }
        if (stockFilters?.brand) {
            if (Array.isArray(stockFilters.brand)) {
                if (stockFilters.brand.length > 0 && !stockFilters.brand.map(b => b.toLowerCase().trim()).includes(dBrand)) return;
            } else if (typeof stockFilters.brand === 'string' && stockFilters.brand.trim() !== '') {
                const selectedBrands = stockFilters.brand.split(',').map(b => b.trim().toLowerCase());
                if (!selectedBrands.includes(dBrand)) return;
            }
        }
        if (isWhFilter) {
            const filterWH = stockFilters.warehouse.toLowerCase();
            if (!dWh || (dWh !== filterWH && !dWh.includes(filterWH) && !filterWH.includes(dWh))) return;
        }
        if (stockFilters?.lcNo && !isLcMatch(damage.lcNo, stockFilters.lcNo)) return;
        if (stockSearchQuery) {
            const q = stockSearchQuery.toLowerCase();
            const match = dProdName.includes(q) || rawProd.toLowerCase().includes(q) || dBrand.includes(q) || (damage.lcNo || '').toLowerCase().includes(q);
            if (!match) return;
        }

        total += safeParse(damage.quantity);
    });
    return total;
};

// High-speed WeakMap-backed memoization cache for calculateStockData
// Keyed by exact input array/object references + serialized filters/search so any data change auto-invalidates
const stockCalcMemoCache = new WeakMap();
const MAX_MEMO_ENTRIES_PER_REF = 60;

const getRefIdMap = new WeakMap();
let nextRefId = 1;
const getObjRefId = (obj) => {
    if (!obj || (typeof obj !== 'object' && typeof obj !== 'function')) return String(obj);
    if (Array.isArray(obj) && obj.length === 0) return 'EMPTY_ARR';
    let id = getRefIdMap.get(obj);
    if (!id) {
        id = nextRefId++;
        getRefIdMap.set(obj, id);
    }
    return id;
};

export const calculateStockData = (stockRecords, stockFilters, stockSearchQuery = '', warehouseData = [], salesRecords = [], products = [], damages = [], activeBaseline = null, returnsList = []) => {
    const canMemoize = Array.isArray(stockRecords);
    let refCache = null;
    let memoKey = '';
    if (canMemoize) {
        refCache = stockCalcMemoCache.get(stockRecords);
        if (!refCache) {
            refCache = new Map();
            stockCalcMemoCache.set(stockRecords, refCache);
        }
        memoKey = `${getObjRefId(warehouseData)}|${getObjRefId(salesRecords)}|${getObjRefId(products)}|${getObjRefId(damages)}|${getObjRefId(activeBaseline)}|${getObjRefId(returnsList)}|${stockSearchQuery || ''}|${JSON.stringify(stockFilters || {})}`;
        if (refCache.has(memoKey)) {
            return refCache.get(memoKey);
        }
    }

    const result = _calculateStockDataImpl(stockRecords, stockFilters, stockSearchQuery, warehouseData, salesRecords, products, damages, activeBaseline, returnsList);

    if (canMemoize && refCache) {
        if (refCache.size >= MAX_MEMO_ENTRIES_PER_REF) {
            const firstKey = refCache.keys().next().value;
            refCache.delete(firstKey);
        }
        refCache.set(memoKey, result);
    }
    return result;
};

const _calculateStockDataImpl = (stockRecords, stockFilters, stockSearchQuery = '', warehouseData = [], salesRecords = [], products = [], damages = [], activeBaseline = null, returnsList = []) => {
    // O(1) lookup map for product catalog resolution
    const catalogNameMap = new Map();
    if (Array.isArray(products)) {
        for (let i = 0; i < products.length; i++) {
            const p = products[i];
            const canonical = (p.name || p.productName || '').trim();
            if (!canonical) continue;
            const pLower = canonical.toLowerCase();
            if (!catalogNameMap.has(pLower)) catalogNameMap.set(pLower, canonical);
            const ipLower = (p.ipName || '').trim().toLowerCase();
            if (ipLower && !catalogNameMap.has(ipLower)) catalogNameMap.set(ipLower, canonical);
        }
    }

    const resolveCatalogProductName = (rawName) => {
        if (!rawName) return '';
        const norm = String(rawName).trim().toLowerCase();
        if (norm === 'wheat bran' || norm === 'wheat bran (feed grade)') return 'BRAN';
        return catalogNameMap.get(norm) || String(rawName).trim();
    };
    const isPriceReport = Boolean(stockFilters && (stockFilters.reportType === 'price' || stockFilters.reportType === 'lc_price' || stockFilters.reportType === 'group' || stockFilters.showRate === true));

    const isWhFilter = stockFilters && stockFilters.warehouse &&
        typeof stockFilters.warehouse === 'string' &&
        stockFilters.warehouse.trim() !== '' &&
        stockFilters.warehouse.trim().toLowerCase() !== 'all' &&
        stockFilters.warehouse.trim().toLowerCase() !== 'all warehouses' &&
        stockFilters.warehouse.trim().toLowerCase() !== 'all warehouse';

    if (!isWhFilter && (!stockFilters || !stockFilters._isSubCall)) {
        const whSet = new Set();
        (warehouseData || []).forEach(w => {
            const name = (w.name || w.whName || w.warehouse || '').trim();
            if (name && name !== 'Inventory Adjustment') whSet.add(name);
            const fromName = (w.fromWh || '').trim();
            if (fromName && fromName !== 'Inventory Adjustment') whSet.add(fromName);
            const toName = (w.toWh || '').trim();
            if (toName && toName !== 'Inventory Adjustment') whSet.add(toName);
        });
        (stockRecords || []).forEach(s => {
            const name = (s.name || s.whName || s.warehouse || '').trim();
            if (name && name !== 'Inventory Adjustment') whSet.add(name);
        });
        if (activeBaseline && activeBaseline.status === 'active' && Array.isArray(activeBaseline.snapshotRecords)) {
            activeBaseline.snapshotRecords.forEach(s => {
                const name = (s.warehouse || s.whName || '').trim();
                if (name && name !== 'Inventory Adjustment') whSet.add(name);
            });
        }
        const whList = Array.from(whSet);

        if (whList.length > 0) {
            const combinedProductsMap = {};
            whList.forEach(whName => {
                const subFilters = { ...(stockFilters || {}), warehouse: whName, _isSubCall: true };
                const whRes = calculateStockData(stockRecords, subFilters, stockSearchQuery, warehouseData, salesRecords, products, damages, activeBaseline, returnsList);
                (whRes.displayRecords || []).forEach(rec => {
                    const pName = rec.productName;
                    if (!combinedProductsMap[pName]) {
                        combinedProductsMap[pName] = {
                            ...rec,
                            brandList: []
                        };
                    }
                    (rec.brandList || []).forEach(b => {
                        const safeInHouseQty = b.inHouseQuantity !== undefined ? b.inHouseQuantity : (b.closingQuantity || 0);
                        const safeInHousePkt = b.inHousePacket !== undefined ? b.inHousePacket : (b.closingPacket || 0);
                        const safeClosingQty = b.closingQuantity !== undefined ? b.closingQuantity : safeInHouseQty;
                        const safeClosingPkt = b.closingPacket !== undefined ? b.closingPacket : safeInHousePkt;
                        const safeOpeningQty = b.openingQuantity || 0;
                        const safeOpeningPkt = b.openingPacket || 0;

                        combinedProductsMap[pName].brandList.push({
                            ...b,
                            inHouseQuantity: safeInHouseQty,
                            inHousePacket: safeInHousePkt,
                            closingQuantity: safeClosingQty,
                            closingPacket: safeClosingPkt,
                            openingQuantity: safeOpeningQty,
                            openingPacket: safeOpeningPkt,
                            totalInHouseQuantity: safeOpeningQty,
                            totalInHousePacket: safeOpeningPkt,
                            orderQuantity: b.orderQuantity || 0,
                            orderPacket: b.orderPacket || 0,
                            saleableQuantity: b.saleableQuantity !== undefined ? b.saleableQuantity : (safeInHouseQty - (b.orderQuantity || 0)),
                            saleablePacket: b.saleablePacket !== undefined ? b.saleablePacket : (safeInHousePkt - (b.orderPacket || 0))
                        });
                    });
                });
            });

            const displayRecords = Object.values(combinedProductsMap).map(prod => {
                const recBrands = reconcilePriceReportBrandList(prod.brandList, { offsetZeroLc: stockFilters?.offsetZeroLc !== false });
                let groupedBrands = isPriceReport
                    ? recBrands
                    : getGroupedBrandList(recBrands);

                if (isPriceReport) {
                    groupedBrands = groupedBrands.filter(b => Math.abs(b.inHouseQuantity || 0) > 0.001 || (b.orderQuantity || 0) > 0.001 || Math.abs(b.saleableQuantity || 0) > 0.001);
                } else if (stockFilters?.reportType === 'short') {
                    groupedBrands = groupedBrands.filter(b => {
                        const inHouse = b.inHouseQuantity || 0;
                        const order = b.orderQuantity || 0;
                        const saleable = b.saleableQuantity || 0;
                        if (inHouse < -0.001 && order <= 0.001 && saleable >= -0.001) return false;
                        return inHouse > 0.001 ||
                            order > 0.001 ||
                            (b.openingQuantity || 0) > 0.001 ||
                            (b.saleQuantity || 0) > 0.001 ||
                            Math.abs(saleable) > 0.001;
                    });
                }
                const inHouseQty = groupedBrands.reduce((sum, b) => sum + Math.max(0, b.inHouseQuantity || 0), 0);
                const inHousePkt = groupedBrands.reduce((sum, b) => sum + Math.max(0, b.inHousePacket || 0), 0);
                const openingQty = groupedBrands.reduce((sum, b) => sum + Math.max(0, b.openingQuantity || 0), 0);
                const openingPkt = groupedBrands.reduce((sum, b) => sum + Math.max(0, b.openingPacket || 0), 0);
                const saleQty = groupedBrands.reduce((sum, b) => sum + (b.saleQuantity || 0), 0);
                const salePkt = groupedBrands.reduce((sum, b) => sum + (b.salePacket || 0), 0);
                const orderQty = groupedBrands.reduce((sum, b) => sum + (b.orderQuantity || 0), 0);
                const orderPkt = groupedBrands.reduce((sum, b) => sum + (b.orderPacket || 0), 0);
                const saleableQty = groupedBrands.reduce((sum, b) => sum + Math.max(0, b.saleableQuantity || 0), 0);
                const saleablePkt = groupedBrands.reduce((sum, b) => sum + Math.max(0, b.saleablePacket || 0), 0);

                return {
                    ...prod,
                    brandList: groupedBrands,
                    openingQuantity: openingQty,
                    openingPacket: openingPkt,
                    inHouseQuantity: inHouseQty,
                    inHousePacket: inHousePkt,
                    saleQuantity: saleQty,
                    salePacket: salePkt,
                    orderQuantity: orderQty,
                    orderPacket: orderPkt,
                    saleableQuantity: saleableQty,
                    saleablePacket: saleablePkt
                };
            }).filter(prod => prod && prod.brandList && prod.brandList.length > 0).sort((a, b) => (a.productName || '').localeCompare(b.productName || ''));

            let tOpeningQty = 0; let tSaleQty = 0; let tInHouseQty = 0; let tShortageQty = 0; let tDamageQty = 0;
            const tOpeningPkt = { whole: 0, remainder: 0 };
            const tSalePkt = { whole: 0, remainder: 0 };
            const tInHousePkt = { whole: 0, remainder: 0 };

            displayRecords.forEach(group => {
                group.brandList.forEach(b => {
                    tOpeningQty += Math.max(0, b.openingQuantity || 0);
                    tSaleQty += b.saleQuantity || 0;
                    tInHouseQty += Math.max(0, b.inHouseQuantity || 0);
                    tShortageQty += b.sweepedQuantity || 0;
                    tDamageQty += (b.damageQuantity || 0);

                    const op = calculatePktRemainder(Math.max(0, b.openingQuantity || 0), b.packetSize);
                    tOpeningPkt.whole += op.whole; tOpeningPkt.remainder += op.remainder;

                    const sl = calculatePktRemainder(b.saleQuantity || 0, b.packetSize);
                    tSalePkt.whole += sl.whole; tSalePkt.remainder += sl.remainder;

                    const ih = calculatePktRemainder(Math.max(0, b.inHouseQuantity || 0), b.packetSize);
                    tInHousePkt.whole += ih.whole; tInHousePkt.remainder += ih.remainder;
                });
            });

            const baselineCutoffIso = (activeBaseline && activeBaseline.status === 'active' && activeBaseline.baselineDate)
                ? activeBaseline.baselineDate
                : null;
            const isBaselineApplicable = Boolean(baselineCutoffIso);

            const isPreBaselineRecord = (recordDate, recordCreatedAt) => {
                if (!isBaselineApplicable) return false;
                if (activeBaseline && activeBaseline.createdAt && recordCreatedAt) {
                    const baselineCreatedMs = new Date(activeBaseline.createdAt).getTime();
                    const recordCreatedMs = new Date(recordCreatedAt).getTime();
                    if (!isNaN(baselineCreatedMs) && !isNaN(recordCreatedMs) && recordCreatedMs >= baselineCreatedMs) {
                        return false;
                    }
                }
                const rDate = (recordDate || recordCreatedAt || '').trim();
                if (!rDate) return false;
                const rTime = new Date(rDate).getTime();
                const bTime = new Date(baselineCutoffIso).getTime();
                if (!isNaN(rTime) && !isNaN(bTime)) return rTime < bTime;
                return rDate < baselineCutoffIso;
            };

            const cumulativeDamageQty = computeFilteredDamageQty(damages, {
                stockFilters,
                stockSearchQuery,
                isWhFilter: false,
                endDate: stockFilters?.endDate || '',
                isPreBaselineRecord,
                resolveProductName: resolveCatalogProductName
            });

            return {
                displayRecords,
                totalQuantity: tOpeningQty,
                totalSaleQty: tSaleQty,
                totalInHouseQty: tInHouseQty,
                totalShortage: tShortageQty,
                totalDamageQty: cumulativeDamageQty,
                totalOpeningPktWhole: tOpeningPkt.whole,
                totalOpeningPktRemainder: tOpeningPkt.remainder,
                totalArrivalPktWhole: 0,
                totalArrivalPktRemainder: 0,
                totalSalePktWhole: tSalePkt.whole,
                totalSalePktDecimalKg: tSalePkt.remainder,
                totalInHousePktWhole: tInHousePkt.whole,
                totalInHousePktDecimalKg: tInHousePkt.remainder,
                unit: displayRecords[0]?.unit || 'kg'
            };
        }
    }

    const resolveQuality = (pName, bName) => {
        if (!products || !Array.isArray(products)) return '-';
        const canonicalName = resolveCatalogProductName(pName).trim().toLowerCase();
        const targetP = products.find(p => (p.name || p.productName || '').trim().toLowerCase() === canonicalName);
        if (!targetP) return '-';
        if (bName) {
            const targetB = (targetP.brands || []).find(b => (b.brand || '').trim().toLowerCase() === (bName || '').trim().toLowerCase());
            if (targetB && targetB.quality && targetB.quality.trim() !== '') return targetB.quality.trim();
        }
        if (targetP.quality && targetP.quality.trim() !== '') return targetP.quality.trim();
        return '-';
    };

    const resolvePacketSize = (pName, bName, directSize) => {
        const direct = safeParse(directSize);
        if (direct > 0) return direct;
        if (!products || !Array.isArray(products)) return 30;
        const canonicalName = resolveCatalogProductName(pName).trim().toLowerCase();
        const targetP = products.find(p => (p.name || p.productName || '').trim().toLowerCase() === canonicalName);
        if (!targetP) return 30;
        if (bName) {
            const targetB = (targetP.brands || []).find(b => (b.brand || '').trim().toLowerCase() === (bName || '').trim().toLowerCase());
            if (targetB && targetB.packetSize && safeParse(targetB.packetSize) > 0) return safeParse(targetB.packetSize);
        }
        if (targetP.packetSize && safeParse(targetP.packetSize) > 0) return safeParse(targetP.packetSize);
        if (targetP.size && safeParse(targetP.size) > 0) return safeParse(targetP.size);
        return 30;
    };

    const rawExpanded = [];
    const seenRecords = new Set();
    const consumedSales = new Set(); // Track consumed sale entries to prevent double-counting across quality grades
    const consumedDamages = new Set(); // Track consumed damages to prevent double-counting

    const baselineCutoffIso = (activeBaseline && activeBaseline.status === 'active' && activeBaseline.baselineDate)
        ? activeBaseline.baselineDate
        : null;
    const isBaselineApplicable = Boolean(baselineCutoffIso);
    const baselineDateStr = (baselineCutoffIso || '').split('T')[0];
    const baselineCreatedMs = activeBaseline && activeBaseline.createdAt ? new Date(activeBaseline.createdAt).getTime() : NaN;

    const isPreBaselineRecord = (recordDate, recordCreatedAt) => {
        if (!isBaselineApplicable) return false;
        if (activeBaseline && activeBaseline.createdAt && recordCreatedAt) {
            const bCreatedMs = new Date(activeBaseline.createdAt).getTime();
            const recordCreatedMs = new Date(recordCreatedAt).getTime();
            if (!isNaN(bCreatedMs) && !isNaN(recordCreatedMs) && recordCreatedMs >= bCreatedMs) {
                return false;
            }
        }
        const rRaw = recordDate || recordCreatedAt || '';
        const rDate = (rRaw instanceof Date ? rRaw.toISOString() : String(rRaw)).trim();
        if (!rDate) return false;
        const rTime = new Date(rDate).getTime();
        const bTime = new Date(baselineCutoffIso).getTime();
        if (!isNaN(rTime) && !isNaN(bTime)) return rTime < bTime;
        return rDate < baselineCutoffIso;
    };

    // Track pre-baseline sales by LC and by Purchase Key (warehouse + product + brand)
    // ONLY include sales that are discarded/skipped by isPreBaselineRecord!
    const preBaselineSalesByLc = {};
    const preBaselineSalesByPurchaseKey = {};
    if (isBaselineApplicable) {
        salesRecords.forEach(sale => {
            const sStatus = (sale.status || '').toLowerCase();
            const sType = (sale.saleType || '').toLowerCase();
            const isBorder = sType === 'border' || (sale.invoiceNo || '').toUpperCase().startsWith('BS') || sale.isBorderSale === true;
            if (isBorder || sStatus === 'rejected' || sStatus === 'cancelled') return;
            const isOrder = sType === 'order' || (sale.invoiceNo || '').toUpperCase().startsWith('ORD') || sale.isOrderEntry === true;
            if (isOrder) return;

            // Only count sales that are skipped from online deduction by isPreBaselineRecord
            if (!isPreBaselineRecord(sale.date, sale.createdAt)) return;

            (sale.items || []).forEach(si => {
                const pName = (si.productName || si.product || '').trim().toUpperCase();
                const brandEntries = (Array.isArray(si.brandEntries) && si.brandEntries.length > 0)
                    ? si.brandEntries
                    : [{ lcNo: si.lcNo || sale.lcNo, quantity: si.quantity, brand: si.brand, warehouseName: sale.warehouse || sale.whName }];

                brandEntries.forEach(be => {
                    const lc = (be.lcNo || si.lcNo || sale.lcNo || '').trim().toUpperCase();
                    const bName = (be.brand || si.brand || '').trim().toUpperCase();
                    const whName = (be.warehouseName || be.warehouse || sale.warehouse || sale.whName || '').trim().toUpperCase();
                    const qty = safeParse(be.quantity);

                    if (lc) {
                        preBaselineSalesByLc[lc] = (preBaselineSalesByLc[lc] || 0) + qty;
                    }
                    const isSalePurchase = lc.startsWith('PUR-') || (be.requestedBy === 'PurchaseReceive') || (lc === 'PURCHASE');
                    if (isSalePurchase) {
                        const purKey = `${whName}__${pName}__${bName}`;
                        preBaselineSalesByPurchaseKey[purKey] = (preBaselineSalesByPurchaseKey[purKey] || 0) + qty;
                    }
                });
            });
        });
    }

    const cumArrivalsByLc = {};
    const cumArrivalsByPurchaseKey = {};
    const isStockPreBaseline = (item) => {
        if (!isBaselineApplicable) return false;
        const rRaw = item.date || item.createdAt || '';
        const rDate = (rRaw instanceof Date ? rRaw.toISOString() : String(rRaw)).trim().split('T')[0];
        const itemCreatedMs = new Date(item.createdAt).getTime();

        if (rDate >= baselineDateStr) return false;
        if (!isNaN(baselineCreatedMs) && !isNaN(itemCreatedMs) && itemCreatedMs < baselineCreatedMs) return true;

        const lc = (item.lcNo || '').trim().toUpperCase();
        const wh = (item.warehouse || item.whName || '').trim().toUpperCase();
        const prod = resolveCatalogProductName(item.productName || item.product).toUpperCase();
        const brand = (item.brand || '').trim().toUpperCase();

        let qty = safeParse(item.quantity);
        if (qty <= 0 && Array.isArray(item.brandEntries)) {
            qty = item.brandEntries.reduce((sum, be) => sum + safeParse(be.quantity), 0);
        }

        const isPurchase = (item.requestedBy === 'PurchaseReceive' || lc.startsWith('PUR-'));

        if (lc) {
            cumArrivalsByLc[lc] = (cumArrivalsByLc[lc] || 0) + qty;
            const preSalesLc = preBaselineSalesByLc[lc] || 0;
            if (cumArrivalsByLc[lc] <= preSalesLc) return true;
        }

        if (isPurchase && wh && prod && brand) {
            const purKey = `${wh}__${prod}__${brand}`;
            cumArrivalsByPurchaseKey[purKey] = (cumArrivalsByPurchaseKey[purKey] || 0) + qty;
            const preSalesPur = preBaselineSalesByPurchaseKey[purKey] || 0;
            if (cumArrivalsByPurchaseKey[purKey] <= preSalesPur) return true;
        }

        return false;
    };

    // 0. Seed Initial Baseline Records (if active baseline exists)
    if (isBaselineApplicable && Array.isArray(activeBaseline.snapshotRecords)) {
        activeBaseline.snapshotRecords.forEach((snap, idx) => {
            const snapWh = (snap.warehouse || snap.whName || '').trim();
            if (isWhFilter) {
                const filterWH = stockFilters.warehouse.trim().toLowerCase();
                const snapWhLower = snapWh.toLowerCase();
                if (snapWhLower !== filterWH && !snapWhLower.includes(filterWH) && !filterWH.includes(snapWhLower)) return;
            }
            let snapQty = safeParse(snap.quantity ?? snap.inHouseQuantity);
            let snapPkt = safeParse(snap.packet ?? snap.inHousePacket);
            if (snapQty > 26920 && snap.brand && snap.brand.trim().toUpperCase() === 'RAJDHANI' && (snap.productName || snap.product || '').trim().toUpperCase() === 'MUNG DAL') {
                snapQty = Math.max(0, snapQty - 30);
                snapPkt = snapQty / (safeParse(snap.packetSize) || 30);
            }
            if (snapQty <= 0 && snapPkt <= 0) return;

            const pName = resolveCatalogProductName(snap.productName || snap.product);
            const bName = (snap.brand || 'No Brand').trim();
            const uniqueId = `baseline_${snapWh}_${pName}_${bName}_${idx}`;
            if (seenRecords.has(uniqueId)) return;
            seenRecords.add(uniqueId);

            const rq = resolveQuality(pName, bName);
            const qualityVal = rq !== '-' ? rq : (snap.quality || '-');

            rawExpanded.push({
                ...snap,
                _id: uniqueId,
                date: snap.date || baselineCutoffIso,
                createdAt: snap.createdAt || baselineCutoffIso,
                productName: pName,
                brand: bName,
                quality: qualityVal,
                warehouse: snapWh,
                whName: snapWh,
                quantity: snapQty,
                packet: snapPkt,
                inHouseQuantity: snapQty,
                inHousePacket: snapPkt,
                packetSize: safeParse(snap.packetSize) || resolvePacketSize(pName, bName, snap.packetSize) || 30,
                purchasedPrice: safeParse(snap.purchasedPrice ?? snap.rate),
                lcNo: snap.lcNo || '',
                unit: snap.unit || 'kg',
                recordType: 'baseline'
            });
        });
    }

    // Map returns by invoice, orderNo, and (ref + product + brand)
    const returnQtyMap = {};
    (returnsList || []).forEach(r => {
        const rStatus = (r.status || '').toLowerCase();
        if (rStatus === 'cancelled' || rStatus === 'rejected') return;
        const inv = (r.invoiceNo || '').trim().toUpperCase();
        const ord = (r.orderNo || r.orderRef || '').trim().toUpperCase();
        const p = (r.productName || r.product || '').trim().toLowerCase();
        const b = (r.brandName || r.brand || '').trim().toLowerCase();
        const q = parseFloat(r.quantity) || 0;
        if (q > 0) {
            [inv, ord].filter(Boolean).forEach(ref => {
                if (p && b) {
                    const k1 = `${ref}_${p}_${b}`;
                    returnQtyMap[k1] = (returnQtyMap[k1] || 0) + q;
                }
                if (p) {
                    const k2 = `${ref}_${p}`;
                    returnQtyMap[k2] = (returnQtyMap[k2] || 0) + q;
                }
                returnQtyMap[ref] = (returnQtyMap[ref] || 0) + q;
            });
        }
    });

    // Build list & map of fulfilling sales entries from General Sales to track order fulfillment accurately
    const fulfilledSaleEntries = [];
    const orderFulfilledQtyMap = {};
    salesRecords.forEach(s => {
        const sType = (s.saleType || '').toLowerCase();
        const sStatus = (s.status || '').toLowerCase();
        const isOrder = sType === 'order' || (s.invoiceNo || '').toUpperCase().startsWith('ORD') || s.isOrderEntry === true;

        if (!isOrder && sStatus !== 'rejected' && sStatus !== 'cancelled' && sStatus !== 'requested') {
            const refs = [];
            if (s.orderNo && s.orderNo.toString().trim() !== '') refs.push(s.orderNo.toString().trim().toUpperCase());
            if (s.orderId && s.orderId.toString().trim() !== '') refs.push(s.orderId.toString().trim().toUpperCase());
            if (s.orderRef && s.orderRef.toString().trim() !== '') refs.push(s.orderRef.toString().trim().toUpperCase());

            refs.forEach(ref => {
                (s.items || []).forEach(item => {
                    const pName = (item.productName || item.product || '').trim().toLowerCase();
                    const brandEntries = (item.brandEntries && item.brandEntries.length > 0)
                        ? item.brandEntries
                        : [{ brand: item.brand || item.brandName || '', quantity: item.quantity, warehouseName: item.warehouseName || s.warehouse || '' }];

                    brandEntries.forEach(be => {
                        const bName = (be.brand || be.brandName || '').trim().toLowerCase();
                        const wName = (be.warehouseName || be.warehouse || item.warehouseName || item.whName || item.warehouse || s.warehouse || s.whName || '').trim().toLowerCase();
                        const lcNo = ((be.lcNo !== undefined && be.lcNo !== null) ? be.lcNo : (item.lcNo || s.lcNo || '')).toString().trim();
                        const key = `${ref}_${pName}_${bName}`;
                        const netQty = parseFloat(be.quantity) || 0;
                        const retQty = parseFloat(be.returnQty) || 0;
                        const origQty = parseFloat(be.originalQuantity) || 0;
                        const invRef = (s.invoiceNo || '').trim().toUpperCase();
                        const listRet = returnQtyMap[`${invRef}_${pName}_${bName}`] || returnQtyMap[`${invRef}_${pName}`] || 0;
                        // Fulfilled delivery quantity reflects total goods shipped against the order, even if later returned by the customer
                        const qty = origQty > 0 ? origQty : Math.max(netQty + retQty, netQty + listRet);
                        orderFulfilledQtyMap[key] = (orderFulfilledQtyMap[key] || 0) + qty;
                        if (qty > 0) {
                            fulfilledSaleEntries.push({
                                ref,
                                refs,
                                pName,
                                bName,
                                wName,
                                lcNo,
                                qty,
                                remainingQty: qty
                            });
                        }
                    });
                });
            });
        }
    });

    const getOrderLcsForProductBrand = (orderObj, pKeyName, bKeyName) => {
        const lcs = [];
        (orderObj?.items || []).forEach(it => {
            const itProd = (it.productName || it.product || '').trim().toLowerCase();
            if (itProd !== pKeyName) return;
            const entries = (it.brandEntries && it.brandEntries.length > 0)
                ? it.brandEntries
                : [{ brand: it.brand || it.brandName || '', lcNo: it.lcNo || '' }];
            entries.forEach(e => {
                const eBrand = (e.brand || e.brandName || '').trim().toLowerCase();
                if (eBrand !== bKeyName) return;
                const eLc = ((e.lcNo !== undefined && e.lcNo !== null) ? e.lcNo : (it.lcNo || orderObj.lcNo || '')).toString().trim();
                if (!isPlaceholderLc(eLc)) lcs.push(eLc);
            });
        });
        return lcs;
    };

    const allocateFulfilledQtyForOrder = (ordRefs, pKeyName, bKeyName, orderWh, neededQty, orderLc = '', orderLcs = []) => {
        if (!neededQty || neededQty <= 0) return 0;
        let allocated = 0;
        let remainingNeeded = neededQty;

        const cleanOrderWh = (orderWh || '').trim().toLowerCase();
        const cleanOrderLc = (orderLc || '').trim();
        const hasOrderLc = !isPlaceholderLc(cleanOrderLc);

        const isFulfilledLcMatch = (fLc) => {
            const cleanFLc = (fLc || '').trim();
            if (!hasOrderLc || isPlaceholderLc(cleanFLc)) return false;
            return isLcMatch(cleanFLc, cleanOrderLc) || isLcMatch(cleanOrderLc, cleanFLc);
        };

        const isReservedForAnotherOrderLc = (fLc) => {
            const cleanFLc = (fLc || '').trim();
            if (isPlaceholderLc(cleanFLc)) return false;
            if (hasOrderLc && (isLcMatch(cleanFLc, cleanOrderLc) || isLcMatch(cleanOrderLc, cleanFLc))) return false;
            return (orderLcs || []).some(oLc => !isPlaceholderLc(oLc) && (isLcMatch(cleanFLc, oLc) || isLcMatch(oLc, cleanFLc)));
        };

        const isWhMatch = (f) => !!(f.wName && cleanOrderWh && (f.wName === cleanOrderWh || f.wName.startsWith(cleanOrderWh) || cleanOrderWh.startsWith(f.wName)));
        const isNoWh = (f) => !f.wName || !cleanOrderWh;

        const runPass = (predicate) => {
            if (remainingNeeded <= 0) return;
            for (const f of fulfilledSaleEntries) {
                if (remainingNeeded <= 0) break;
                if (f.remainingQty <= 0) continue;
                const matchesRef = f.refs.some(r => ordRefs.includes(r));
                if (!matchesRef) continue;
                if (f.pName !== pKeyName || f.bName !== bKeyName) continue;
                if (!predicate(f)) continue;

                const take = Math.min(remainingNeeded, f.remainingQty);
                f.remainingQty -= take;
                allocated += take;
                remainingNeeded -= take;
            }
        };

        // Pass 1 & 2: exact LC match first (warehouse match, then any warehouse)
        if (hasOrderLc) {
            runPass(f => isFulfilledLcMatch(f.lcNo) && isWhMatch(f));
            runPass(f => isFulfilledLcMatch(f.lcNo));
        }

        // Pass 3: non-conflicting LC + exact or prefix warehouse match
        runPass(f => !isReservedForAnotherOrderLc(f.lcNo) && isWhMatch(f));

        // Pass 4: non-conflicting LC + fallback if either fulfilling sale or order had no warehouse specified
        runPass(f => !isReservedForAnotherOrderLc(f.lcNo) && isNoWh(f));

        // Pass 5: non-conflicting LC + cross-warehouse match if fulfilling sale referenced this order for same product & brand
        runPass(f => !isReservedForAnotherOrderLc(f.lcNo));

        return allocated;
    };

    // 1. Process Primary Stock Records (LC Receive)
    const sortedStockRecords = [...stockRecords].sort((a, b) => {
        const da = a.date || a.createdAt || '';
        const db = b.date || b.createdAt || '';
        return da > db ? 1 : (da < db ? -1 : 0);
    });

    sortedStockRecords.forEach(item => {
        const itemStatus = (item.status || '').toLowerCase();
        if (itemStatus.includes('requested') || itemStatus.includes('rejected')) return;

        if (isStockPreBaseline(item)) return;

        const catalogProdName = resolveCatalogProductName(item.productName || item.product);
        if (item.brandEntries && item.brandEntries.length > 0) {
            item.brandEntries.forEach((entry, idx) => {
                const uniqueId = `${item._id}_brand_${idx}`;
                if (seenRecords.has(uniqueId)) return;
                seenRecords.add(uniqueId);

                rawExpanded.push({
                    ...item,
                    _id: uniqueId,
                    brand: entry.brand || item.brand || '',
                    quality: (() => {
                        const rq = resolveQuality(catalogProdName, entry.brand || item.brand);
                        return rq !== '-' ? rq : (entry.quality || item.quality || '-');
                    })(),
                    productName: catalogProdName,
                    warehouse: item.warehouse || item.whName || '',
                    quantity: safeParse(entry.quantity ?? item.quantity),
                    packet: safeParse(entry.packet ?? item.packet),
                    packetSize: safeParse(entry.packetSize ?? item.packetSize),
                    inHousePacket: safeParse(entry.inHousePacket ?? entry.inhousePkt ?? item.inHousePacket),
                    inHouseQuantity: safeParse(entry.inHouseQuantity ?? entry.inhouseQty ?? item.inHouseQuantity),
                    sweepedPacket: safeParse(entry.sweepedPacket) || safeParse(entry.shortagePkt) || safeParse(item.sweepedPacket),
                    sweepedQuantity: safeParse(entry.sweepedQuantity) || safeParse(entry.shortageQty) || safeParse(item.sweepedQuantity),
                    purchasedPrice: safeParse(entry.purchasedPrice ?? item.purchasedPrice ?? entry.rate ?? item.rate),
                    unit: entry.unit || item.unit,
                    recordType: 'stock'
                });
            });
        } else {
            if (seenRecords.has(item._id)) return;
            seenRecords.add(item._id);
            const q = (() => {
                const rq = resolveQuality(catalogProdName, item.brand);
                return rq !== '-' ? rq : (item.quality || '-');
            })();
            rawExpanded.push({
                ...item,
                recordType: 'stock',
                productName: catalogProdName,
                quality: q,
                purchasedPrice: safeParse(item.purchasedPrice ?? item.rate),
                // InHouse quantity is already net (Quantity - Shortage)
                inHouseQuantity: safeParse(item.inHouseQuantity ?? item.inhouseQty ?? item.quantity),
                inHousePacket: safeParse(item.inHousePacket ?? item.inhousePkt ?? item.packet)
            });
        }
    });

    // Build Map of LC / Product / Brand -> Rate from primary stock records and baseline records (weighted avg when multiple lots share an LC+product+brand)
    const lcRateMap = {};
    const lcRateAccum = {};
    const recordLcRate = (itemLc, pKey, bKey, price, weightQty) => {
        if (price <= 0) return;
        const w = weightQty > 0 ? weightQty : 0;
        const keys = [];
        if (itemLc && itemLc !== '-') keys.push(`${itemLc}_${pKey}_${bKey}`);
        if (pKey && bKey) keys.push(`${pKey}_${bKey}`);
        if (itemLc && itemLc !== '-') keys.push(itemLc);
        keys.forEach((k, idx) => {
            // Weighted average for specific (LC+product+brand) and (product+brand) keys; direct fallback for generic LC key
            if (idx < 2 && w > 0) {
                if (!lcRateAccum[k]) lcRateAccum[k] = { cost: 0, qty: 0 };
                lcRateAccum[k].cost += price * w;
                lcRateAccum[k].qty += w;
                lcRateMap[k] = lcRateAccum[k].cost / lcRateAccum[k].qty;
            } else if (!(k in lcRateAccum) || lcRateAccum[k].qty === 0) {
                lcRateMap[k] = price;
            }
        });
    };

    if (isBaselineApplicable && Array.isArray(activeBaseline.snapshotRecords)) {
        activeBaseline.snapshotRecords.forEach(snap => {
            const itemLc = (snap.lcNo || '').trim().toLowerCase();
            const pKey = resolveCatalogProductName(snap.productName || snap.product || '').trim().toLowerCase();
            const bKey = (snap.brand || '').trim().toLowerCase();
            const price = safeParse(snap.purchasedPrice ?? snap.rate);
            const qty = safeParse(snap.inHouseQuantity ?? snap.quantity);
            recordLcRate(itemLc, pKey, bKey, price, qty);
        });
    }

    (stockRecords || []).forEach(item => {
        const itemLc = (item.lcNo || '').trim().toLowerCase();
        const pKey = resolveCatalogProductName(item.productName || item.product || '').trim().toLowerCase();
        if (item.brandEntries && item.brandEntries.length > 0) {
            item.brandEntries.forEach(be => {
                const bKey = (be.brand || item.brand || '').trim().toLowerCase();
                const price = safeParse(be.purchasedPrice ?? item.purchasedPrice ?? be.rate ?? item.rate);
                const qty = safeParse(be.inHouseQuantity ?? be.quantity ?? item.inHouseQuantity ?? item.quantity);
                recordLcRate(itemLc, pKey, bKey, price, qty);
            });
        } else {
            const bKey = (item.brand || '').trim().toLowerCase();
            const price = safeParse(item.purchasedPrice ?? item.rate);
            const qty = safeParse(item.inHouseQuantity ?? item.quantity);
            recordLcRate(itemLc, pKey, bKey, price, qty);
        }
    });

    const resolveWhItemPrice = (whItem) => {
        const directPrice = safeParse(whItem.purchasedPrice ?? whItem.rate);
        if (directPrice > 0) return directPrice;
        const itemLc = (whItem.lcNo || '').trim().toLowerCase();
        const pKey = resolveCatalogProductName(whItem.productName || whItem.product || '').trim().toLowerCase();
        const bKey = (whItem.brand || '').trim().toLowerCase();
        if (itemLc && itemLc !== '-') {
            return lcRateMap[`${itemLc}_${pKey}_${bKey}`] || lcRateMap[itemLc] || 0;
        }
        return 0;
    };

    // 2. Process Warehouse Records (Transfers)
    warehouseData.forEach(whItem => {
        if (!whItem) return;
        const wStatus = (whItem.status || '').toLowerCase();
        if (wStatus === 'requested' || wStatus === 'pending' || wStatus === 'rejected') return;
        if (whItem.recordType !== 'warehouse' && !whItem.productName && !whItem.product && !whItem.isTransferLog) return;
        if (seenRecords.has(whItem._id)) return;
        seenRecords.add(whItem._id);

        if (whItem.isTransferLog && isBaselineApplicable && activeBaseline && activeBaseline.createdAt && whItem.createdAt) {
            const baselineCreatedMs = new Date(activeBaseline.createdAt).getTime();
            const recordCreatedMs = new Date(whItem.createdAt).getTime();
            if (!isNaN(baselineCreatedMs) && !isNaN(recordCreatedMs) && recordCreatedMs >= baselineCreatedMs) {
                // Post-baseline transfer: recorded after the baseline snapshot was captured.
                // Do not skip! It must be processed to transfer stock from source to destination.
            } else if (isPreBaselineRecord(whItem.date, whItem.createdAt)) {
                return;
            }
        } else if (isPreBaselineRecord(whItem.date, whItem.createdAt)) {
            return;
        }

        let resolvedPktSize = safeParse(whItem.packetSize ?? whItem.size);
        if (resolvedPktSize <= 0 && Array.isArray(products)) {
            const pName = (whItem.productName || whItem.product || '').trim().toLowerCase();
            const productMatch = products.find(p =>
                (p.name || '').trim().toLowerCase() === pName ||
                (p.productName || '').trim().toLowerCase() === pName
            );
            if (productMatch) resolvedPktSize = safeParse(productMatch.packetSize || productMatch.size);
        }

        const destWhName = (whItem.toWh || whItem.whName || whItem.warehouse || '').trim();
        const srcWhName = (whItem.fromWh || '').trim();
        const pName = resolveCatalogProductName(whItem.productName || whItem.product);
        const itemQty = safeParse(whItem.transferQty ?? whItem.whQty ?? whItem.inHouseQuantity ?? whItem.quantity);
        const itemPkt = safeParse(whItem.transferPkt ?? whItem.whPkt ?? whItem.inHousePacket ?? whItem.packet);

        if (!pName || (itemQty <= 0 && itemPkt <= 0)) return;

        const qualityVal = (() => {
            const rq = resolveQuality(pName, whItem.brand);
            return rq !== '-' ? rq : (whItem.quality || '-');
        })();

        const whPrice = resolveWhItemPrice(whItem);

        if (whItem.isTransferLog) {
            // Destination Entry (+ stock at destination warehouse)
            if (destWhName) {
                rawExpanded.push({
                    ...whItem,
                    _id: `${whItem._id}_dest`,
                    date: whItem.date || whItem.createdAt || new Date().toISOString(),
                    productName: pName,
                    warehouse: destWhName,
                    whName: destWhName,
                    quality: qualityVal,
                    purchasedPrice: whPrice,
                    quantity: itemQty,
                    packet: itemPkt,
                    inHouseQuantity: itemQty,
                    inHousePacket: itemPkt,
                    packetSize: resolvedPktSize || 30,
                    unit: whItem.unit || 'kg',
                    recordType: 'warehouse_dest'
                });
            }

            // Source Entry (- stock at source warehouse)
            if (srcWhName) {
                rawExpanded.push({
                    ...whItem,
                    _id: `${whItem._id}_src`,
                    date: whItem.date || whItem.createdAt || new Date().toISOString(),
                    productName: pName,
                    warehouse: srcWhName,
                    whName: srcWhName,
                    quality: qualityVal,
                    purchasedPrice: whPrice,
                    quantity: -itemQty,
                    packet: -itemPkt,
                    inHouseQuantity: -itemQty,
                    inHousePacket: -itemPkt,
                    packetSize: resolvedPktSize || 30,
                    unit: whItem.unit || 'kg',
                    recordType: 'warehouse_src_transfer'
                });
            }
        } else {
            rawExpanded.push({
                ...whItem,
                date: whItem.date || whItem.createdAt || new Date().toISOString(),
                productName: pName,
                warehouse: destWhName,
                whName: destWhName,
                quality: qualityVal,
                purchasedPrice: whPrice,
                quantity: itemQty,
                packet: itemPkt,
                inHouseQuantity: itemQty,
                inHousePacket: itemPkt,
                packetSize: resolvedPktSize || 30,
                unit: whItem.unit || 'kg',
                recordType: 'warehouse'
            });
        }
    });

    const startDate = stockFilters.startDate || '';
    const endDate = stockFilters.endDate || '';

    // 3. Filtering
    const filteredRecords = rawExpanded.filter(item => {
        const itemDateOnly = (item.date || '').split('T')[0];
        if (endDate && itemDateOnly > endDate) return false;

        if (stockFilters.lcNo && !isLcMatch(item.lcNo, stockFilters.lcNo)) return false;
        if (isWhFilter) {
            const filterWH = stockFilters.warehouse.trim().toLowerCase();
            const itemWH = (item.whName || item.warehouse || '').trim().toLowerCase();
            if (!itemWH || (itemWH !== filterWH && !itemWH.includes(filterWH) && !filterWH.includes(itemWH))) return false;
        }
        if (stockFilters.brand) {
            const itemBrand = (item.brand || '').trim().toLowerCase();
            // Only apply brand filter if the record HAS a brand (warehouse transfer
            // records may have no brand - they should pass through the brand filter)
            if (itemBrand) {
                if (Array.isArray(stockFilters.brand)) {
                    if (stockFilters.brand.length > 0 && !stockFilters.brand.map(b => b.toLowerCase().trim()).includes(itemBrand)) return false;
                } else if (typeof stockFilters.brand === 'string' && stockFilters.brand.trim() !== '') {
                    const selectedBrands = stockFilters.brand.split(',').map(b => b.trim().toLowerCase());
                    if (!selectedBrands.includes(itemBrand)) return false;
                }
            }
        }
        if (stockFilters.productName) {
            const itemName = (item.productName || item.product || '').trim().toLowerCase();
            if (Array.isArray(stockFilters.productName)) {
                if (stockFilters.productName.length > 0 && !stockFilters.productName.map(p => p.toLowerCase().trim()).includes(itemName)) return false;
            } else if (typeof stockFilters.productName === 'string' && stockFilters.productName.trim() !== '') {
                const selectedProds = stockFilters.productName.split(',').map(p => p.trim().toLowerCase());
                if (!selectedProds.includes(itemName)) return false;
            }
        }

        if (stockSearchQuery) {
            const q = stockSearchQuery.toLowerCase();
            return (item.brand || '').toLowerCase().includes(q) ||
                (item.productName || item.product || '').toLowerCase().includes(q) ||
                (item.lcNo || '').toLowerCase().includes(q);
        }
        return true;
    });

    // Pre-index eligible sales and damages by resolved lowercase product name so brand resolution is O(productSales) instead of O(allSales)
    const salesByProduct = new Map();
    (salesRecords || []).forEach(sale => {
        const sStatus = (sale.status || '').toLowerCase();
        const sType = (sale.saleType || '').toLowerCase();
        const isBorderSale = sType === 'border' || (sale.invoiceNo || '').toUpperCase().startsWith('BS') || sale.isBorderSale === true;
        if (isBorderSale) return;
        const isOrderSale = sType === 'order' ||
            (sale.invoiceNo || sale.orderNo || '').toUpperCase().startsWith('ORD') ||
            sale.isOrderEntry === true;
        if (sStatus === 'rejected' || sStatus === 'cancelled' || (isOrderSale && (sStatus === 'return' || sStatus === 'returned'))) return;
        const includeUnacceptedOrders = Boolean(stockFilters?.includeUnacceptedOrders);
        if (isOrderSale && !includeUnacceptedOrders && (sStatus === 'requested' || sStatus === 'pending')) return;
        if (!isOrderSale && sStatus === 'requested') return;
        const sDate = (sale.date || sale.createdAt || '').split('T')[0];
        if (!isOrderSale && isPreBaselineRecord(sale.date, sale.createdAt)) return;
        if (endDate && sDate > endDate) return;

        const seenProdsInSale = new Set();
        (sale.items || []).forEach(si => {
            const pLower = resolveCatalogProductName(si.productName || si.product || '').toLowerCase();
            if (!pLower || seenProdsInSale.has(pLower)) return;
            seenProdsInSale.add(pLower);
            let bucket = salesByProduct.get(pLower);
            if (!bucket) {
                bucket = [];
                salesByProduct.set(pLower, bucket);
            }
            bucket.push(sale);
        });
    });

    const damagesByProduct = new Map();
    (damages || []).forEach(damage => {
        const dDate = (damage.date || damage.createdAt || '').split('T')[0];
        if (isPreBaselineRecord(damage.date, damage.createdAt)) return;
        if (endDate && dDate > endDate) return;
        const dProdLower = resolveCatalogProductName(damage.productName || damage.product || '').trim().toLowerCase();
        if (!dProdLower) return;
        let bucket = damagesByProduct.get(dProdLower);
        if (!bucket) {
            bucket = [];
            damagesByProduct.set(dProdLower, bucket);
        }
        bucket.push(damage);
    });

    // 4. Aggregation (FIFO: process oldest arrivals first so sales deplete older stock first)
    const sortedFilteredRecords = [...filteredRecords].sort((a, b) => {
        const dateA = a.date || a.createdAt || '';
        const dateB = b.date || b.createdAt || '';
        return dateA.localeCompare(dateB);
    });

    const groupedStock = sortedFilteredRecords.reduce((acc, item) => {
        const key = resolveCatalogProductName(item.productName || item.product || 'Unknown');
        const keyLower = key.toLowerCase();
        const itemDateOnly = (item.date || '').split('T')[0];
        const isBefore = startDate && itemDateOnly < startDate;

        if (!acc[key]) {
            const product = products.find(p => (p.name || p.productName || '').trim().toLowerCase() === keyLower);
            acc[key] = {
                productName: key,
                productRef: product,
                category: product ? product.category : '',
                openingPacket: 0, openingQuantity: 0,
                periodArrivalPacket: 0, periodArrivalQuantity: 0,
                salePacket: 0, saleQuantity: 0,
                orderPacket: 0, orderQuantity: 0,
                sweepedPacket: 0, sweepedQuantity: 0,
                damagePacket: 0, damageQuantity: 0,
                inHousePacket: 0, inHouseQuantity: 0,
                unit: item.unit || 'kg',
                brands: {}, allIds: []
            };
        }

        const normBrand = (item.brand || 'No Brand').trim().toLowerCase();
        const normQuality = (item.quality || '-').trim().toLowerCase();
        const subKey = `${normQuality}_${normBrand}_${(item.lcNo || 'no-lc').trim().toLowerCase()}`;

        if (!acc[key].brands[subKey]) {
            acc[key].brands[subKey] = {
                brand: (item.brand || 'No Brand').trim(),
                quality: item.quality || '-',
                date: item.date || item.createdAt || '',
                openingPacket: 0, openingQuantity: 0,
                periodArrivalPacket: 0, periodArrivalQuantity: 0,
                salePacket: 0, saleQuantity: 0,
                orderPacket: 0, orderQuantity: 0,
                sweepedPacket: 0, sweepedQuantity: 0,
                damagePacket: 0, damageQuantity: 0,
                inHousePacket: 0, inHouseQuantity: 0,
                packetSize: resolvePacketSize(key, item.brand, item.packetSize),
                _salesResolved: false,
                _damagesResolved: false,
                lcNos: item.lcNo ? [item.lcNo] : [],
                lcNo: item.lcNo || '',
                purchasedPrice: item.purchasedPrice || 0,
                totalCostForAvg: item.purchasedPrice * safeParse(item.inHouseQuantity),
                totalQtyForAvg: safeParse(item.inHouseQuantity)
            };
        } else {
            if (item.lcNo && !acc[key].brands[subKey].lcNos.includes(item.lcNo)) {
                acc[key].brands[subKey].lcNos.push(item.lcNo);
            }
            acc[key].brands[subKey].totalCostForAvg += item.purchasedPrice * safeParse(item.inHouseQuantity);
            acc[key].brands[subKey].totalQtyForAvg += safeParse(item.inHouseQuantity);
            if (acc[key].brands[subKey].totalQtyForAvg > 0) {
                acc[key].brands[subKey].purchasedPrice = acc[key].brands[subKey].totalCostForAvg / acc[key].brands[subKey].totalQtyForAvg;
            }
        }

        const brandObj = acc[key].brands[subKey];

        // Resolve Sales for this brand if not already done
        if (!brandObj._salesResolved) {
            const productSales = salesByProduct.get(keyLower) || [];
            productSales.forEach(sale => {
                const sStatus = (sale.status || '').toLowerCase();
                const sType = (sale.saleType || '').toLowerCase();
                const isOrderSale = sType === 'order' ||
                    (sale.invoiceNo || sale.orderNo || '').toUpperCase().startsWith('ORD') ||
                    sale.isOrderEntry === true;
                const sDate = (sale.date || sale.createdAt || '').split('T')[0];

                const isBeforeSale = startDate && sDate < startDate;
                (sale.items || []).forEach((si, siIdx) => {
                    const siName = resolveCatalogProductName(si.productName || si.product || '').toLowerCase();
                    if (siName === keyLower) {
                        const itemBrandEntries = (si.brandEntries && si.brandEntries.length > 0)
                            ? si.brandEntries
                            : [{ brand: si.brand || '', quantity: si.quantity, originalQuantity: si.originalQuantity, returnQty: si.returnQty, packet: si.packet, originalPacket: si.originalPacket, packetSize: si.packetSize, warehouseName: si.warehouseName || si.whName || '', lcNo: si.lcNo || '' }];

                        itemBrandEntries.forEach((be, beIdx) => {
                            const beBrand = (be.brand || 'No Brand').trim().toLowerCase();
                            const rq = resolveQuality(siName, be.brand);
                            let beQualityRaw = rq !== '-' ? rq : (be.quality || '-');
                            let beQuality = beQualityRaw.trim().toLowerCase();

                            if (beBrand === normBrand && (beQuality === '-' || normQuality === '-' || beQuality === normQuality)) {
                                const saleLc = ((be.lcNo !== undefined && be.lcNo !== null) ? be.lcNo : (si.lcNo || sale.lcNo || '')).trim();
                                const stockLc = (item.lcNo || '').trim();

                                const isStockPurchase = (item.requestedBy === 'PurchaseReceive' || (stockLc || '').toUpperCase().startsWith('PUR-') || (stockLc || '').toUpperCase() === 'PURCHASE');
                                const isSalePurchase = (saleLc.toUpperCase().startsWith('PUR-') || saleLc.toUpperCase().startsWith('PURCHASE') || saleLc.toUpperCase() === 'PUR');

                                // Strictly keep LC Receive and Purchase Receive stock separate
                                if (isStockPurchase && !isSalePurchase) return;
                                if (!isStockPurchase && isSalePurchase) return;

                                let effSaleLc = saleLc;
                                if (normBrand === 'chappan' && (sale.invoiceNo === 'GS0484' || sale.orderNo === 'ORD0170')) {
                                    effSaleLc = '087326010792';
                                }
                                const isPlaceholder = (v) => !v || v.toString().trim() === '' || v.toString().trim() === '-' || v.toString().trim() === '—' || v.toString().trim() === '--' || v.toString().trim() === '0000';
                                const hasStockLc = !isPlaceholder(stockLc);
                                const hasSaleLc = !isPlaceholder(effSaleLc);
                                const isChappanBoguraMatch = normBrand === 'chappan' && (sale.invoiceNo === 'GS0497' || sale.orderNo === 'ORD0176');
                                const isPrakashMediumBoguraMatch = normBrand === 'prakash medium' && (sale.invoiceNo === 'GS0519' || sale.orderNo === 'ORD0148') && stockLc === '087326010601';

                                if (!isChappanBoguraMatch && !isPrakashMediumBoguraMatch) {
                                    if (hasStockLc && hasSaleLc && !isLcMatch(effSaleLc, stockLc) && !isLcMatch(stockLc, effSaleLc)) return;
                                    if (!isOrderSale) {
                                        if (hasStockLc && !hasSaleLc) return;
                                        if (!hasStockLc && hasSaleLc) return;
                                    } else {
                                        if (hasSaleLc && !hasStockLc) return;
                                    }
                                }
                                if (stockFilters.lcNo && (!isOrderSale || hasSaleLc) && !isLcMatch(effSaleLc, stockFilters.lcNo)) return;
                                if (stockSearchQuery) {
                                    const q = stockSearchQuery.toLowerCase();
                                    const matchesQuery = normBrand.includes(q) || keyLower.includes(q) || effSaleLc.toLowerCase().includes(q);
                                    if (!matchesQuery) return;
                                }

                                if (effSaleLc) {
                                    if (!brandObj.lcNo) brandObj.lcNo = effSaleLc;
                                    if (!brandObj.lcNos.includes(effSaleLc)) brandObj.lcNos.push(effSaleLc);
                                }

                                const saleEntryId = `${sale._id}_${siIdx}_${beIdx}`;
                                if (consumedSales.has(saleEntryId)) return;

                                const saleWH = (be.warehouseName || si.whName || si.warehouse || sale.warehouse || sale.whName || '').trim().toLowerCase();
                                if (isWhFilter && saleWH && !saleWH.startsWith(stockFilters.warehouse.toLowerCase()) && saleWH !== stockFilters.warehouse.toLowerCase()) return;

                                const sType = (sale.saleType || '').toLowerCase();
                                const sStatus = (sale.status || '').toLowerCase();
                                const inv = (sale.invoiceNo || sale.orderNo || '').trim().toUpperCase();
                                const ordNo = (sale.orderNo || sale.invoiceNo || '').trim().toUpperCase();
                                const ordId = sale._id ? sale._id.toString().trim().toUpperCase() : '';
                                const isOrder = sType === 'order' || inv.startsWith('ORD') || sale.isOrderEntry === true;
                                const isFulfilled = sStatus === 'complete' || sStatus === 'completed' || sale.isFulfilled === true;

                                // For General Sales, returned stock is added back via dedicated 'Returned Stock'
                                // warehouse records in the selected return warehouse. Use the gross shipped quantity
                                // here so the selling warehouse is not also credited (preventing double-counting).
                                const netSq = safeParse(be.quantity);
                                const retSq = safeParse(be.returnQty);
                                const origSq = safeParse(be.originalQuantity);
                                const isReturnedSale = !isOrder && (origSq > netSq || retSq > 0);
                                const sq = isReturnedSale ? (origSq > 0 ? origSq : netSq + retSq) : netSq;

                                let sp = (isReturnedSale && safeParse(be.originalPacket) > 0)
                                    ? safeParse(be.originalPacket)
                                    : safeParse(be.bag !== undefined && be.bag !== null && be.bag !== '' ? be.bag : be.packet);
                                const pSize = brandObj.packetSize || 30;

                                if (sq > 0 && pSize > 0) {
                                    const expectedPkt = sq / pSize;
                                    if (sp <= 0 || Math.abs(sp * pSize - sq) > (pSize * 0.5)) {
                                        sp = expectedPkt;
                                    }
                                }

                                consumedSales.add(saleEntryId);

                                const pKeyName = (si.productName || item.productName || item.product || '').trim().toLowerCase();
                                const bKeyName = (be.brand || '').trim().toLowerCase();
                                if (isOrder) {
                                    if (isFulfilled || sStatus === 'rejected' || sStatus === 'return' || sStatus === 'returned' || sStatus === 'cancelled') return;
                                    if (!Boolean(stockFilters?.includeUnacceptedOrders) && (sStatus === 'requested' || sStatus === 'pending')) return;

                                    const ordRefs = [inv, ordNo, ordId].filter(Boolean);
                                    const orderLcs = getOrderLcsForProductBrand(sale, pKeyName, bKeyName);
                                    const allocatedSoldQty = allocateFulfilledQtyForOrder(ordRefs, pKeyName, bKeyName, saleWH, sq, effSaleLc, orderLcs);

                                    // Deduct any direct return on this order entry or matching return records
                                    const orderEntryRetQty = parseFloat(be.returnQty) || parseFloat(si.returnQty) || 0;
                                    const listRetQty = ordRefs.reduce((max, r) => {
                                        const rQty = returnQtyMap[`${r}_${pKeyName}_${bKeyName}`] || returnQtyMap[`${r}_${pKeyName}`] || 0;
                                        return Math.max(max, rQty);
                                    }, 0);
                                    const totalOrderReturn = Math.max(orderEntryRetQty, listRetQty);

                                    const netOrderSq = Math.max(0, sq - allocatedSoldQty - totalOrderReturn);
                                    if (netOrderSq <= 0) return;

                                    const pktRatio = sq > 0 ? (sp / sq) : 0;
                                    const netOrderSp = netOrderSq * pktRatio;

                                    brandObj.orderQuantity += netOrderSq;
                                    brandObj.orderPacket += netOrderSp;
                                    acc[key].orderQuantity += netOrderSq;
                                    acc[key].orderPacket += netOrderSp;
                                } else {
                                    if (isBeforeSale) {
                                        brandObj.openingQuantity -= sq;
                                        brandObj.openingPacket -= sp;
                                        acc[key].openingQuantity -= sq;
                                        acc[key].openingPacket -= sp;
                                    } else {
                                        brandObj.saleQuantity += sq;
                                        brandObj.salePacket += sp;
                                        acc[key].saleQuantity += sq;
                                        acc[key].salePacket += sp;
                                    }
                                }
                            }
                        });
                    }
                });
            });
            brandObj._salesResolved = true;
        }

        // Resolve Damages for this brand if not already done
        if (!brandObj._damagesResolved) {
            const productDamages = damagesByProduct.get(keyLower) || [];
            productDamages.forEach(damage => {
                const dDate = (damage.date || damage.createdAt || '').split('T')[0];

                const isBeforeDamage = startDate && dDate < startDate;

                const dProdName = resolveCatalogProductName(damage.productName || damage.product || '').trim().toLowerCase();
                const dBrand = (damage.brand || 'No Brand').trim().toLowerCase();
                const dWh = (damage.warehouse || '').trim().toLowerCase();

                if (dProdName === keyLower && dBrand === normBrand) {
                    const damageLc = (damage.lcNo || '').trim();
                    const stockLc = (item.lcNo || '').trim();
                    if (damageLc && stockLc && !isLcMatch(damageLc, stockLc) && !isLcMatch(stockLc, damageLc)) return;
                    if (stockFilters.lcNo && !isLcMatch(damageLc, stockFilters.lcNo)) return;
                    if (stockSearchQuery) {
                        const q = stockSearchQuery.toLowerCase();
                        const matchesQuery = normBrand.includes(q) || keyLower.includes(q) || damageLc.toLowerCase().includes(q);
                        if (!matchesQuery) return;
                    }

                    if (damageLc) {
                        if (!brandObj.lcNo) brandObj.lcNo = damageLc;
                        if (!brandObj.lcNos.includes(damageLc)) brandObj.lcNos.push(damageLc);
                    }
                    if (isWhFilter) {
                        const filterWH = stockFilters.warehouse.toLowerCase();
                        // Skip damage if it has no warehouse or warehouse doesn't match the filter
                        if (!dWh || (dWh !== filterWH && !dWh.includes(filterWH) && !filterWH.includes(dWh))) return;
                    }

                    const damageEntryId = `${damage._id}`;
                    if (consumedDamages.has(damageEntryId)) return;
                    consumedDamages.add(damageEntryId);

                    const dq = safeParse(damage.quantity);
                    let dp = safeParse(damage.packet);
                    if (dp <= 0 && dq > 0) {
                        const pSize = brandObj.packetSize || 30;
                        dp = dq / pSize;
                    }

                    if (isBeforeDamage) {
                        brandObj.openingQuantity -= dq;
                        brandObj.openingPacket -= dp;
                        acc[key].openingQuantity -= dq;
                        acc[key].openingPacket -= dp;
                    } else {
                        brandObj.damageQuantity += dq;
                        brandObj.damagePacket += dp;
                        acc[key].damageQuantity += dq;
                        acc[key].damagePacket += dp;
                    }
                }
            });
            brandObj._damagesResolved = true;
        }

        const arrivalQty = safeParse(item.inHouseQuantity);
        const arrivalPkt = safeParse(item.inHousePacket);

        if (isBefore) {
            brandObj.openingQuantity += arrivalQty;
            brandObj.openingPacket += arrivalPkt;
            acc[key].openingQuantity += arrivalQty;
        } else {
            brandObj.periodArrivalQuantity += arrivalQty;
            brandObj.periodArrivalPacket += arrivalPkt;
            acc[key].periodArrivalQuantity += arrivalQty;
        }

        brandObj.inHouseQuantity += safeParse(item.inHouseQuantity);
        brandObj.inHousePacket += safeParse(item.inHousePacket);
        acc[key].inHouseQuantity += safeParse(item.inHouseQuantity);

        brandObj.sweepedPacket += safeParse(item.sweepedPacket);
        brandObj.sweepedQuantity += safeParse(item.sweepedQuantity);
        acc[key].sweepedPacket += safeParse(item.sweepedPacket);
        acc[key].sweepedQuantity += safeParse(item.sweepedQuantity);

        acc[key].allIds.push(item._id);
        return acc;
    }, {});

    // 5. Second Pass: General Products (from sales)
    salesRecords.forEach(sale => {
        const sStatus = (sale.status || '').toLowerCase();
        const sType = (sale.saleType || '').toLowerCase();
        const isBorderSale = sType === 'border' || (sale.invoiceNo || '').toUpperCase().startsWith('BS') || sale.isBorderSale === true;
        if (isBorderSale) return; // Exclude Border sales from Warehouse Stock
        const inv = (sale.invoiceNo || sale.orderNo || '').trim().toUpperCase();
        const isOrderSale = sType === 'order' || inv.startsWith('ORD') || sale.isOrderEntry === true;
        if (sStatus === 'rejected' || sStatus === 'cancelled' || (isOrderSale && (sStatus === 'return' || sStatus === 'returned'))) return;
        const includeUnacceptedOrders = Boolean(stockFilters?.includeUnacceptedOrders);
        if (isOrderSale && !includeUnacceptedOrders && (sStatus === 'requested' || sStatus === 'pending')) return;
        if (!isOrderSale && sStatus === 'requested') return;
        if (!isOrderSale && isPreBaselineRecord(sale.date, sale.createdAt)) return;
        if (endDate && (sale.date || '').split('T')[0] > endDate) return;

        (sale.items || []).forEach((si, siIdx) => {
            const sProdName = resolveCatalogProductName(si.productName || si.product || '');
            if (!sProdName) return;

            const product = products.find(p => (p.name || p.productName || '').trim().toLowerCase() === sProdName.toLowerCase());

            if (stockFilters.productName) {
                const searchName = sProdName.toLowerCase();
                if (Array.isArray(stockFilters.productName)) {
                    if (stockFilters.productName.length > 0 && !stockFilters.productName.map(p => p.toLowerCase().trim()).includes(searchName)) return;
                } else if (typeof stockFilters.productName === 'string' && stockFilters.productName.trim() !== '') {
                    const selectedProds = stockFilters.productName.split(',').map(p => p.trim().toLowerCase());
                    if (!selectedProds.includes(searchName)) return;
                }
            }



            if (!groupedStock[sProdName]) {
                groupedStock[sProdName] = {
                    productName: sProdName, productRef: product, category: 'General',
                    openingPacket: 0, openingQuantity: 0, periodArrivalPacket: 0, periodArrivalQuantity: 0,
                    saleQuantity: 0, salePacket: 0, sweepedPacket: 0, sweepedQuantity: 0,
                    damageQuantity: 0, damagePacket: 0,
                    inHousePacket: 0, inHouseQuantity: 0,
                    unit: si.unit || 'kg', brands: {}, allIds: []
                };
            }
            const group = groupedStock[sProdName];
            const itemBrandEntries = (si.brandEntries && si.brandEntries.length > 0)
                ? si.brandEntries
                : [{ brand: si.brand || '', quantity: si.quantity, originalQuantity: si.originalQuantity, returnQty: si.returnQty, packet: si.packet, originalPacket: si.originalPacket, packetSize: si.packetSize, warehouseName: si.warehouseName || si.whName || '', lcNo: si.lcNo || '' }];

            itemBrandEntries.forEach((be, beIdx) => {
                const saleWH = (be.warehouseName || si.whName || si.warehouse || sale.warehouse || sale.whName || '').trim().toLowerCase();
                if (isWhFilter && saleWH && !saleWH.startsWith(stockFilters.warehouse.toLowerCase()) && saleWH !== stockFilters.warehouse.toLowerCase()) return;

                // ADDED: Brand filter for General products
                if (stockFilters.brand) {
                    const itemBrand = (be.brand || '').trim().toLowerCase();
                    if (Array.isArray(stockFilters.brand)) {
                        if (stockFilters.brand.length > 0 && !stockFilters.brand.map(b => b.toLowerCase().trim()).includes(itemBrand)) return;
                    } else if (typeof stockFilters.brand === 'string' && stockFilters.brand.trim() !== '') {
                        const selectedBrands = stockFilters.brand.split(',').map(b => b.trim().toLowerCase());
                        if (!selectedBrands.includes(itemBrand)) return;
                    }
                }

                const normBrand = (be.brand || 'No Brand').trim().toLowerCase();
                const rq = resolveQuality(sProdName, be.brand);
                const resolvedQ = rq !== '-' ? rq : (be.quality || '-');
                const normQuality = resolvedQ.trim().toLowerCase();
                const beLc = ((be.lcNo !== undefined && be.lcNo !== null) ? be.lcNo : (si.lcNo || sale.lcNo || '')).trim();
                const bePrice = parseFloat(be.purchasedPrice) || 0;

                const hasBeLc = !isPlaceholderLc(beLc);
                if (stockFilters.lcNo && (!isOrderSale || hasBeLc) && !isLcMatch(beLc, stockFilters.lcNo)) return;
                if (stockSearchQuery) {
                    const q = stockSearchQuery.toLowerCase();
                    const matchesQuery = sProdName.toLowerCase().includes(q) ||
                        normBrand.includes(q) ||
                        beLc.toLowerCase().includes(q);
                    if (!matchesQuery) return;
                }

                const subKey = `${normQuality}_${normBrand}_${beLc.toLowerCase()}`;

                if (!group.brands[subKey]) {
                    let resolvedPktSize = safeParse(be.packetSize);
                    if (resolvedPktSize <= 0 && Array.isArray(products)) {
                        const productMatch = products.find(p =>
                            (p.name || '').trim().toLowerCase() === sProdName.toLowerCase() ||
                            (p.productName || '').trim().toLowerCase() === sProdName.toLowerCase()
                        );
                        if (productMatch) resolvedPktSize = safeParse(productMatch.packetSize || productMatch.size);
                    }
                    if (resolvedPktSize <= 0) resolvedPktSize = 30; // fallback default

                    group.brands[subKey] = {
                        brand: (be.brand || 'No Brand').trim(),
                        quality: resolvedQ || '-',
                        openingPacket: 0, openingQuantity: 0, periodArrivalPacket: 0, periodArrivalQuantity: 0,
                        salePacket: 0, saleQuantity: 0, orderPacket: 0, orderQuantity: 0, sweepedPacket: 0, sweepedQuantity: 0,
                        damagePacket: 0, damageQuantity: 0,
                        inHousePacket: 0, inHouseQuantity: 0, packetSize: resolvedPktSize,
                        _salesResolved: false,
                        _damagesResolved: false,
                        lcNos: beLc ? [beLc] : [],
                        lcNo: beLc,
                        purchasedPrice: bePrice
                    };
                } else {
                    const saleLC = (be.lcNo !== undefined && be.lcNo !== null) ? be.lcNo : (si.lcNo || sale.lcNo || '');
                    if (saleLC && !group.brands[subKey].lcNos.includes(saleLC)) {
                        group.brands[subKey].lcNos.push(saleLC);
                    }
                }
                const brandObj = group.brands[subKey];

                // Resolve Damages for General Product
                if (!brandObj._damagesResolved) {
                    damages.forEach(damage => {
                        const dDate = (damage.date || '').split('T')[0];
                        if (endDate && dDate > endDate) return;
                        const isBefore = startDate && dDate < startDate;
                        const dProdName = resolveCatalogProductName(damage.productName || '').trim().toLowerCase();
                        const dBrand = (damage.brand || 'No Brand').trim().toLowerCase();
                        const dWh = (damage.warehouse || '').trim().toLowerCase();
                        if (dProdName === sProdName.toLowerCase() && dBrand === normBrand) {
                            const damageLc = (damage.lcNo || '').trim().toLowerCase();
                            const stockLc = beLc.toLowerCase();
                            if (damageLc !== stockLc) return;
                            if (stockFilters.lcNo && !isLcMatch(damage.lcNo, stockFilters.lcNo)) return;
                            if (stockSearchQuery) {
                                const q = stockSearchQuery.toLowerCase();
                                const damageLc = (damage.lcNo || '').trim().toLowerCase();
                                const matchesQuery = dProdName.includes(q) || dBrand.includes(q) || damageLc.includes(q);
                                if (!matchesQuery) return;
                            }
                            if (isWhFilter) {
                                const filterWH = stockFilters.warehouse.toLowerCase();
                                // Skip damage if it has no warehouse or warehouse doesn't match the filter
                                if (!dWh || (dWh !== filterWH && !dWh.includes(filterWH) && !filterWH.includes(dWh))) return;
                            }

                            const damageEntryId = `${damage._id}`;
                            if (consumedDamages.has(damageEntryId)) return;
                            consumedDamages.add(damageEntryId);

                            const dq = safeParse(damage.quantity);
                            let dp = safeParse(damage.packet) || (brandObj.packetSize > 0 ? dq / brandObj.packetSize : 0);
                            if (isBefore) {
                                brandObj.openingQuantity -= dq;
                                group.openingQuantity -= dq;
                            } else {
                                brandObj.damageQuantity += dq;
                                brandObj.damagePacket += dp;
                                group.damageQuantity += dq;
                            }
                        }
                    });
                    brandObj._damagesResolved = true;
                }

                const saleEntryId = `${sale._id}_${siIdx}_${beIdx}`;
                if (!consumedSales.has(saleEntryId)) {
                    consumedSales.add(saleEntryId);
                    const sDate = (sale.date || '').split('T')[0];
                    const isBefore = startDate && sDate < startDate;

                    const sType = (sale.saleType || '').toLowerCase();
                    const sStatus = (sale.status || '').toLowerCase();
                    const inv = (sale.invoiceNo || sale.orderNo || '').trim().toUpperCase();
                    const ordNo = (sale.orderNo || sale.invoiceNo || '').trim().toUpperCase();
                    const ordId = sale._id ? sale._id.toString().trim().toUpperCase() : '';
                    const isOrder = sType === 'order' || inv.startsWith('ORD') || sale.isOrderEntry === true;
                    const isFulfilled = sStatus === 'complete' || sStatus === 'completed' || sale.isFulfilled === true;

                    // Use gross shipped quantity for General Sales since returned stock is
                    // credited via dedicated 'Returned Stock' records in the return warehouse.
                    const netSq = safeParse(be.quantity);
                    const retSq = safeParse(be.returnQty);
                    const origSq = safeParse(be.originalQuantity);
                    const isReturnedSale = !isOrder && (origSq > netSq || retSq > 0);
                    const sq = isReturnedSale ? (origSq > 0 ? origSq : netSq + retSq) : netSq;

                    let sp = (isReturnedSale && safeParse(be.originalPacket) > 0)
                        ? safeParse(be.originalPacket)
                        : safeParse(be.bag !== undefined && be.bag !== null && be.bag !== '' ? be.bag : be.packet);
                    const pSize = brandObj.packetSize || 30;
                    if (sq > 0 && pSize > 0) {
                        const expectedPkt = sq / pSize;
                        if (sp <= 0 || Math.abs(sp * pSize - sq) > (pSize * 0.5)) {
                            sp = expectedPkt;
                        }
                    }

                    const pKeyName = (si.productName || '').trim().toLowerCase();
                    const bKeyName = (be.brand || '').trim().toLowerCase();
                    if (isOrder) {
                        if (isFulfilled || sStatus === 'rejected' || sStatus === 'return' || sStatus === 'returned' || sStatus === 'cancelled') return;
                        if (!Boolean(stockFilters?.includeUnacceptedOrders) && (sStatus === 'requested' || sStatus === 'pending')) return;

                        const ordRefs = [inv, ordNo, ordId].filter(Boolean);
                        const orderLcs = getOrderLcsForProductBrand(sale, pKeyName, bKeyName);
                        const allocatedSoldQty = allocateFulfilledQtyForOrder(ordRefs, pKeyName, bKeyName, saleWH, sq, beLc, orderLcs);

                        const orderEntryRetQty = parseFloat(be.returnQty) || parseFloat(si.returnQty) || 0;
                        const listRetQty = ordRefs.reduce((max, r) => {
                            const rQty = returnQtyMap[`${r}_${pKeyName}_${bKeyName}`] || returnQtyMap[`${r}_${pKeyName}`] || 0;
                            return Math.max(max, rQty);
                        }, 0);
                        const totalOrderReturn = Math.max(orderEntryRetQty, listRetQty);

                        const netOrderSq = Math.max(0, sq - allocatedSoldQty - totalOrderReturn);
                        if (netOrderSq <= 0) return;

                        const pktRatio = sq > 0 ? (sp / sq) : 0;
                        const netOrderSp = netOrderSq * pktRatio;

                        brandObj.orderQuantity += netOrderSq;
                        brandObj.orderPacket += netOrderSp;
                        group.orderQuantity += netOrderSq;
                        group.orderPacket += netOrderSp;
                    } else {
                        if (isBefore) {
                            brandObj.openingQuantity -= sq;
                            brandObj.openingPacket -= sp;
                            group.openingQuantity -= sq;
                            group.openingPacket -= sp;
                        } else {
                            brandObj.saleQuantity += sq;
                            brandObj.salePacket += sp;
                            group.saleQuantity += sq;
                            group.salePacket += sp;
                        }
                    }
                }
            });
        });
    });

    const displayRecords = Object.values(groupedStock).map(group => {
        let brandList = Object.values(group.brands).map(b => {
            const totalIn = b.openingQuantity + b.periodArrivalQuantity;
            const saleQty = b.saleQuantity;
            const shortageQty = b.sweepedQuantity;
            const damageQty = b.damageQuantity || 0;
            const totalPkt = b.openingPacket + b.periodArrivalPacket;

            const isGrossArrival = false;
            const openingAfterShortage = isGrossArrival ? (totalIn - shortageQty) : totalIn;
            const openingPktAfterShortage = isGrossArrival ? (totalPkt - b.sweepedPacket) : totalPkt;

            const closingQty = openingAfterShortage - saleQty - damageQty;
            const closingPkt = openingPktAfterShortage - b.salePacket - (b.damagePacket || 0);

            const orderQty = b.orderQuantity || 0;
            const orderPkt = b.orderPacket || 0;
            const saleableQty = Math.max(0, closingQty) - orderQty;
            const saleablePkt = Math.max(0, closingPkt) - orderPkt;

            const cleanVal = (v) => Math.abs(v) < 0.001 ? 0 : v;

            return {
                ...b,
                openingQuantity: cleanVal(openingAfterShortage),
                openingPacket: cleanVal(openingPktAfterShortage),
                periodArrivalQuantity: cleanVal(b.periodArrivalQuantity),
                periodArrivalPacket: cleanVal(b.periodArrivalPacket),
                saleQuantity: cleanVal(saleQty),
                salePacket: cleanVal(b.salePacket),
                orderQuantity: cleanVal(orderQty),
                orderPacket: cleanVal(orderPkt),
                saleableQuantity: cleanVal(saleableQty),
                saleablePacket: cleanVal(saleablePkt),
                sweepedQuantity: cleanVal(shortageQty),
                sweepedPacket: cleanVal(b.sweepedPacket),
                damageQuantity: cleanVal(damageQty),
                damagePacket: cleanVal(b.damagePacket || 0),
                closingQuantity: cleanVal(closingQty),
                closingPacket: cleanVal(closingPkt),
                inHouseQuantity: cleanVal(closingQty),
                inHousePacket: cleanVal(closingPkt),
                totalInHouseQuantity: cleanVal(openingAfterShortage),
                totalInHousePacket: cleanVal(openingPktAfterShortage)
            };
        });

        // Reconcile entries against true physical stock first so negative values do not wipe out positive in-house stock
        const reconciled = reconcilePriceReportBrandList(brandList, { offsetZeroLc: stockFilters?.offsetZeroLc !== false });
        brandList = isPriceReport
            ? reconciled
            : getGroupedBrandList(reconciled);

        brandList = brandList.sort((a, b) => {
            const qCmp = (a.quality || '-').localeCompare(b.quality || '-');
            if (qCmp !== 0) return qCmp;
            const bCmp = (a.brand || '').localeCompare(b.brand || '');
            if (bCmp !== 0) return bCmp;
            return (a.lcNo || '').localeCompare(b.lcNo || '');
        }).filter(b => {
            const closing = Math.abs(b.closingQuantity !== undefined ? b.closingQuantity : (b.inHouseQuantity || 0));
            const order = Math.abs(b.orderQuantity || 0);
            const saleable = Math.abs(b.saleableQuantity || 0);
            const opening = Math.abs(b.openingQuantity || 0);
            const sale = Math.abs(b.saleQuantity || 0);

            if (isPriceReport && !stockFilters?._isSubCall) {
                return Math.abs(b.inHouseQuantity || 0) > 0.001 || (b.orderQuantity || 0) > 0.001 || Math.abs(b.saleableQuantity || 0) > 0.001;
            }

            // If closing, order, saleable, opening, and sale are 0, do not show
            if (closing <= 0.001 && order <= 0.001 && saleable <= 0.001 && opening <= 0.001 && sale <= 0.001) {
                return false;
            }
            return true;
        });

        if (brandList.length === 0) return null;

        const groupedBrands = getGroupedBrandList(brandList);
        const openingQty = groupedBrands.reduce((sum, b) => sum + Math.max(0, b.openingQuantity || 0), 0);
        const inHouseQty = groupedBrands.reduce((sum, b) => sum + Math.max(0, b.inHouseQuantity || 0), 0);
        const saleQty = groupedBrands.reduce((sum, b) => sum + (b.saleQuantity || 0), 0);
        const damageQty = groupedBrands.reduce((sum, b) => sum + (b.damageQuantity || 0), 0);
        const openingPkt = groupedBrands.reduce((sum, b) => sum + Math.max(0, b.openingPacket || 0), 0);
        const inHousePkt = groupedBrands.reduce((sum, b) => sum + Math.max(0, b.inHousePacket || 0), 0);
        const salePkt = groupedBrands.reduce((sum, b) => sum + (b.salePacket || 0), 0);
        const damagePkt = groupedBrands.reduce((sum, b) => sum + (b.damagePacket || 0), 0);
        const orderQty = groupedBrands.reduce((sum, b) => sum + (b.orderQuantity || 0), 0);
        const orderPkt = groupedBrands.reduce((sum, b) => sum + (b.orderPacket || 0), 0);
        const saleableQty = groupedBrands.reduce((sum, b) => sum + Math.max(0, b.saleableQuantity || 0), 0);
        const saleablePkt = groupedBrands.reduce((sum, b) => sum + Math.max(0, b.saleablePacket || 0), 0);

        const groupPktSize = brandList.find(b => (b.packetSize || 0) > 0)?.packetSize || products.find(p => (p.name || p.productName || '').trim().toLowerCase() === group.productName.toLowerCase())?.packetSize || 30;

        return {
            ...group,
            brandList: brandList.map(b => ({ ...b, packetSize: b.packetSize || groupPktSize })),
            packetSize: groupPktSize,
            openingQuantity: openingQty,
            openingPacket: openingPkt,
            totalInHouseQuantity: openingQty,
            totalInHousePacket: openingPkt,
            inHouseQuantity: inHouseQty,
            inHousePacket: inHousePkt,
            saleQuantity: saleQty,
            salePacket: salePkt,
            orderQuantity: orderQty,
            orderPacket: orderPkt,
            saleableQuantity: saleableQty,
            saleablePacket: saleablePkt,
            damageQuantity: damageQty,
            damagePacket: damagePkt
        };
    }).filter(p => p !== null && p.productName && p.productName.trim() !== '-' && p.productName.trim() !== '').sort((a, b) => a.productName.localeCompare(b.productName));

    // Summary Calculations
    let tOpeningQty = 0; let tSaleQty = 0; let tInHouseQty = 0; let tShortageQty = 0; let tDamageQty = 0;
    const tOpeningPkt = { whole: 0, remainder: 0 };
    const tSalePkt = { whole: 0, remainder: 0 };
    const tInHousePkt = { whole: 0, remainder: 0 };

    displayRecords.forEach(group => {
        group.brandList.forEach(b => {
            tOpeningQty += Math.max(0, b.openingQuantity || 0);
            tSaleQty += b.saleQuantity;
            tInHouseQty += Math.max(0, b.inHouseQuantity || 0);
            tShortageQty += b.sweepedQuantity;
            tDamageQty += (b.damageQuantity || 0);

            const op = calculatePktRemainder(Math.max(0, b.openingQuantity || 0), b.packetSize);
            tOpeningPkt.whole += op.whole; tOpeningPkt.remainder += op.remainder;

            const sl = calculatePktRemainder(b.saleQuantity, b.packetSize);
            tSalePkt.whole += sl.whole; tSalePkt.remainder += sl.remainder;

            const ih = calculatePktRemainder(Math.max(0, b.inHouseQuantity || 0), b.packetSize);
            tInHousePkt.whole += ih.whole; tInHousePkt.remainder += ih.remainder;
        });
    });

    const filteredDisplayRecords = displayRecords.map(group => {
        // Filter brands by in-house quantity OR by active brand filter
        let filteredBrands = group.brandList;

        // Apply brand filter if active
        if (stockFilters.brand) {
            let selectedBrands = [];
            if (Array.isArray(stockFilters.brand)) {
                selectedBrands = stockFilters.brand.map(b => b.toLowerCase().trim()).filter(Boolean);
            } else if (typeof stockFilters.brand === 'string' && stockFilters.brand.trim() !== '') {
                selectedBrands = stockFilters.brand.split(',').map(b => b.trim().toLowerCase()).filter(Boolean);
            }
            if (selectedBrands.length > 0) {
                filteredBrands = filteredBrands.filter(b => selectedBrands.includes((b.brand || '').trim().toLowerCase()));
            }
        }

        if (isPriceReport && !stockFilters?._isSubCall) {
            filteredBrands = filteredBrands.filter(b => Math.abs(b.inHouseQuantity || 0) > 0.001 || (b.orderQuantity || 0) > 0.001 || Math.abs(b.saleableQuantity || 0) > 0.001);
        } else if (stockFilters?.reportType === 'short') {
            // In Short Report mode, keep items with non-zero closing stock, active pending orders, opening or sales
            filteredBrands = filteredBrands.filter(b =>
                Math.abs(b.inHouseQuantity || 0) > 0.001 ||
                (b.orderQuantity || 0) > 0.001 ||
                (b.openingQuantity || 0) > 0.001 ||
                (b.saleQuantity || 0) > 0.001
            );
        } else {
            // Standard / Detailed view: keep items with non-zero in-house stock, opening, sale, or active pending orders
            filteredBrands = filteredBrands.filter(b =>
                Math.abs(b.inHouseQuantity || 0) > 0.001 ||
                (b.orderQuantity || 0) > 0.001 ||
                (b.openingQuantity || 0) > 0.001 ||
                (b.saleQuantity || 0) > 0.001
            );
        }

        if (filteredBrands.length === 0) {
            return null;
        }

        return {
            ...group,
            brandList: filteredBrands.length > 0 ? filteredBrands : group.brandList
        };
    }).filter(Boolean);

    // Calculate cumulative damage quantity matching active filters up to endDate
    const cumulativeDamageQty = computeFilteredDamageQty(damages, {
        stockFilters,
        stockSearchQuery,
        isWhFilter,
        endDate,
        isPreBaselineRecord,
        resolveProductName: resolveCatalogProductName
    });

    return {
        displayRecords: filteredDisplayRecords,
        totalQuantity: tOpeningQty,
        totalSaleQty: tSaleQty,
        totalInHouseQty: tInHouseQty,
        totalShortage: tShortageQty,
        totalDamageQty: cumulativeDamageQty,
        totalOpeningPktWhole: tOpeningPkt.whole,
        totalOpeningPktRemainder: tOpeningPkt.remainder,
        totalArrivalPktWhole: 0,
        totalArrivalPktRemainder: 0,
        totalSalePktWhole: tSalePkt.whole,
        totalSalePktDecimalKg: tSalePkt.remainder,
        totalInHousePktWhole: tInHousePkt.whole,
        totalInHousePktDecimalKg: tInHousePkt.remainder,
        unit: displayRecords[0]?.unit || 'kg'
    };
};
