import { formatDate } from './helpers';

/**
 * Shared LC value calculation utilities.
 * Used by LCManagement and MarginReturn to produce consistent Total Value figures.
 */

export const getMilestoneTotalDollar = (mil, defaultLc) => {
    if (!mil) return 0;
    const products = mil.productsList?.length > 0 ? mil.productsList : [];
    if (products.length > 0) {
        const prodSum = products.reduce((acc, p) => {
            const pDol = parseFloat(p.totalDollar);
            if (!isNaN(pDol) && pDol > 0) return acc + pDol;
            const q = parseFloat(p.quantity) || 0;
            const r = parseFloat(p.rate) || 0;
            const f = parseFloat(p.freight) || 0;
            const rScaled = r > 0 ? (r < 10 ? r * 1000 : r) : 0;
            const fScaled = f < 0.1 ? f * 1000 : f;
            return acc + q * (rScaled + fScaled);
        }, 0);
        if (prodSum > 0) return prodSum;
    }
    if (mil.totalDollar) {
        const val = parseFloat(mil.totalDollar);
        if (val > 0) return val;
    }
    const qty = parseFloat(mil.quantity || 0);
    const rVal = parseFloat(mil.rate || 0);
    const rateScaled = rVal > 0 ? (rVal < 10 ? rVal * 1000 : rVal) : 0;
    return qty * rateScaled;
};

export const getLCHistoryTimeline = (lc) => {
    if (!lc) return [];

    const amendments = lc.amendments || [];
    const hasOriginal = amendments.some(a => a.amendmentNo === 'Original LC');

    let baseTimeline = [];

    if (hasOriginal) {
        baseTimeline = amendments.map(amnd => ({
            ...amnd,
            isOriginal: amnd.amendmentNo === 'Original LC'
        }));
    } else if (amendments.length === 0) {
        const totalQty = lc.productsList && lc.productsList.length > 0
            ? lc.productsList.reduce((sum, p) => sum + (parseFloat(p.quantity) || 0), 0)
            : lc.quantity;
        const totalDollarVal = lc.productsList && lc.productsList.length > 0
            ? lc.productsList.reduce((sum, p) => sum + (parseFloat(p.totalDollar) || 0), 0)
            : parseFloat(lc.totalDollar || 0);
        const openingDRate = parseFloat(lc.openingDollarRate || lc.dollarRate || 0);
        const calcOrigAmount = (totalDollarVal > 0 && openingDRate > 0) ? (totalDollarVal * openingDRate).toFixed(2) : '';
        const resolvedOrigTotalAmount = calcOrigAmount || lc.openingTotalAmount || lc.totalAmount;
        baseTimeline = [{
            amendmentNo: 'Original LC',
            amendmentDate: lc.openingDate,
            expiryDate: lc.expiryDate,
            quantity: totalQty,
            rate: lc.rate,
            dollarRate: lc.openingDollarRate || lc.dollarRate,
            totalDollar: totalDollarVal > 0 ? totalDollarVal.toFixed(2) : lc.totalDollar,
            totalAmount: resolvedOrigTotalAmount,
            netPremium: lc.netPremium,
            expectedReturnAmount: lc.expectedReturnAmount,
            grossPremium: lc.grossPremium,
            piNo: lc.piNo || '',
            port: lc.port || '',
            latestShipmentDate: lc.latestShipmentDate || '',
            remarks: 'Original LC Details',
            isOriginal: true,
            productsList: lc.productsList || []
        }];
    } else {
        const origQty = amendments[0]?.productsList && amendments[0].productsList.length > 0
            ? amendments[0].productsList.reduce((sum, p) => sum + (parseFloat(p.quantity) || 0), 0)
            : (lc.productsList && lc.productsList.length > 0
                ? lc.productsList.reduce((sum, p) => sum + (parseFloat(p.quantity) || 0), 0)
                : (amendments[0]?.quantity || lc.quantity));

        baseTimeline.push({
            amendmentNo: 'Original LC',
            amendmentDate: lc.openingDate,
            expiryDate: lc.openingDate,
            quantity: origQty,
            rate: amendments[0]?.rate || lc.rate,
            dollarRate: lc.openingDollarRate || amendments[0]?.dollarRate || lc.dollarRate,
            totalDollar: amendments[0]?.totalDollar || lc.totalDollar,
            totalAmount: amendments[0]?.totalAmount || lc.totalAmount,
            netPremium: lc.netPremium,
            expectedReturnAmount: lc.expectedReturnAmount,
            grossPremium: lc.grossPremium,
            piNo: lc.piNo || '',
            port: lc.port || '',
            latestShipmentDate: lc.latestShipmentDate || '',
            remarks: 'Original LC Details (Estimated)',
            isOriginal: true,
            productsList: amendments[0]?.productsList || lc.productsList || []
        });

        amendments.forEach(amnd => {
            baseTimeline.push({ ...amnd, isOriginal: false });
        });
    }

    // Enrich baseTimeline with calculated premiums
    return baseTimeline.map((item, idx) => {
        let netPremium = item.netPremium;
        let expectedReturnAmount = item.expectedReturnAmount;
        let grossPremium = item.grossPremium;

        if (lc.insuranceCo) {
            let baseAmount = 0;
            if (item.isOriginal) {
                const itemTotalDollar = (item.productsList && item.productsList.length > 0)
                    ? item.productsList.reduce((sum, p) => sum + (parseFloat(p.totalDollar) || 0), 0)
                    : (parseFloat(item.totalDollar) || 0);
                const itemDollarRate = parseFloat(item.dollarRate || lc.openingDollarRate || lc.dollarRate || 0);
                const calcBase = (itemTotalDollar > 0 && itemDollarRate > 0) ? (itemTotalDollar * itemDollarRate) : 0;
                baseAmount = calcBase > 0 ? calcBase : (parseFloat(lc.openingTotalAmount) || parseFloat(item.totalAmount) || parseFloat(lc.totalAmount) || 0);
            } else {
                const prevMilestone = idx > 0 ? baseTimeline[idx - 1] : null;
                const prevDollarValue = getMilestoneTotalDollar(prevMilestone, lc);
                const newDollarValue = getMilestoneTotalDollar(item, lc);
                const diffDollar = newDollarValue - prevDollarValue;
                const dollarRate = parseFloat(item.dollarRate || lc.dollarRate || 0);
                const diffAmount = diffDollar * dollarRate;
                baseAmount = Math.abs(diffAmount);
            }

            if (baseAmount > 0) {
                const prem = parseFloat(lc.premium) || 0;
                const exPct = parseFloat(lc.extraPercent) || 0;
                const premRet = parseFloat(lc.premiumReturn) || 0;
                const pVat = parseFloat(lc.premiumVat) || 15;
                const stamp = item.isOriginal ? (parseFloat(lc.stampCharge) || 0) : 0;

                const baseNetPrem = (baseAmount * (prem / 100)) / 100;
                const netP = baseNetPrem + (baseNetPrem * (exPct / 100));
                netPremium = netP > 0 ? String(Math.round(netP)) : '0';

                const expRet = netP * (premRet / 100);
                expectedReturnAmount = expRet > 0 ? String(Math.round(expRet)) : '0';

                const vatAmount = netP * (pVat / 100);
                const gPrem = netP + vatAmount + stamp;
                grossPremium = gPrem > 0 ? String(Math.round(gPrem)) : '0';
            }
        } else {
            netPremium = '0';
            expectedReturnAmount = '0';
            grossPremium = '0';
        }

        return {
            ...item,
            netPremium: netPremium ? String(Math.round(parseFloat(netPremium) || 0)) : (item.netPremium ? String(Math.round(parseFloat(item.netPremium) || 0)) : '0'),
            expectedReturnAmount: expectedReturnAmount ? String(Math.round(parseFloat(expectedReturnAmount) || 0)) : (item.expectedReturnAmount ? String(Math.round(parseFloat(item.expectedReturnAmount) || 0)) : '0'),
            grossPremium: grossPremium ? String(Math.round(parseFloat(grossPremium) || 0)) : (item.grossPremium ? String(Math.round(parseFloat(item.grossPremium) || 0)) : '0')
        };
    });
};

/**
 * Helper to calculate Cost/KG in BDT for a Cost of Goods (COG) record.
 */
export const getRecCostingKg = (rec) => {
    if (!rec) return 0;
    let cost = 0;
    if (rec.costingKg !== undefined && rec.costingKg !== null && rec.costingKg !== '') {
        cost = parseFloat(rec.costingKg) || 0;
    } else {
        const isChina = rec.country === 'CHINA';
        const amount = parseFloat(rec.amount) || 0;
        const qty = parseFloat(rec.quantity) || 0;
        const bdtRate = parseFloat(rec.dollarRateBdt) || 0;
        const expense = parseFloat(rec.cfOtherExpense !== undefined ? rec.cfOtherExpense : 9) || 0;

        if (isChina) {
            const rateKgUsd = qty ? (amount / qty) : 0;
            const rateKgBdt = rateKgUsd * bdtRate;
            cost = rateKgBdt + expense;
        } else {
            const indTruckFare = parseFloat(rec.indTruckFare) || 0;
            const truckChangeFare = parseFloat(rec.truckChangeFare) || 0;
            const slofCf = parseFloat(rec.slofCf) || 0;
            const totalBill = rec.totalBill !== undefined ? parseFloat(rec.totalBill) : (amount + indTruckFare + truckChangeFare + slofCf);
            const rebatePct = parseFloat(rec.rebate !== undefined ? rec.rebate : (rec.redate !== undefined ? rec.redate : 2.9)) || 0;
            const rebateAmount = rec.rebateAmount !== undefined ? parseFloat(rec.rebateAmount) : (rec.redateAmount !== undefined ? parseFloat(rec.redateAmount) : ((totalBill * rebatePct) / 100));
            const netBill = rec.netBill !== undefined && rec.netBill !== null && rec.netBill !== '' ? parseFloat(rec.netBill) : (totalBill - rebateAmount);
            const rateKg = qty ? (netBill / qty) : 0;
            const dollarRate = parseFloat(rec.rsToDollar) || 0;
            const rateKgUsd = dollarRate ? (rateKg / dollarRate) : 0;
            const rateKgBdt = rateKgUsd * bdtRate;
            cost = rateKgBdt + expense;
        }
    }
    return Math.round(cost * 100) / 100;
};

/**
 * Helper to calculate Net Bill in BDT for a Cost of Goods (COG) record.
 * Net Bill BDT = Cost/KG (BDT) * Quantity (KG).
 */
export const getCogNetBillBdt = (rec) => {
    if (!rec) return 0;
    const qty = parseFloat(rec.quantity) || 0;
    const costingKg = getRecCostingKg(rec);
    return costingKg * qty;
};

const KNOWN_PRODUCT_TRADE_ALIASES = {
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
    'groundnut': 'GROUND NUT',
    'non basmati boiled rice': 'RICE',
    'rice': 'RICE',
    'fresh tomato': 'TOMATO',
    'tomato': 'TOMATO',
    'fresh valencia oranges (malta)': 'MALTA',
    'malta': 'MALTA',
    'fresh orange': 'ORANGE',
    'orange': 'ORANGE',
    'fresh anar (pomegranate)': 'ANAR (POMEGRANATE)',
    'anar': 'ANAR (POMEGRANATE)',
    'anar (pomegranate)': 'ANAR (POMEGRANATE)',
    'drum stick (sozna data)': 'DRUM STICK',
    'drum stick': 'DRUM STICK',
    'fresh ginger (non-seed)': 'GINGER',
    'ginger': 'GINGER',
    'fresh kinnow': 'KINNOW',
    'kinnow': 'KINNOW',
    'fresh dates': 'FRESH DATES',
    'fresh apple': 'FRESH APPLE',
    'fresh grapes': 'FRESH GRAPES',
    'grapes grade b': 'FRESH GRAPES',
    'chick peas': 'CHICK PEAS',
    'moth dal': 'MOTH DAL',
    'mung dal': 'MUNG DAL',
    'maize': 'MAIZE',
    'wheat': 'WHEAT',
    'yellow pea bran': 'YELLOW PEA BRAN',
    'black matpe': 'BLACK MATPE'
};

const GENERIC_PRODUCT_WORDS = new Set([
    'dal', 'fresh', 'whole', 'red', 'yellow', 'green', 'black', 'white',
    'grade', 'feed', 'shell', 'non', 'seed', 'boiled', 'pea', 'peas',
    'bran', 'oil', 'mix', 'in'
]);

/**
 * Normalizes IP/trade product names (e.g. "RED WHOLE LENTILS") to their canonical
 * internal ERP catalog product name (e.g. "MOSUR DAL") so Stock, Sales, COG, and LC
 * records always group and match consistently regardless of whether data was healed.
 */
export const normalizeProductName = (name, products = []) => {
    if (!name) return '';
    const trimmed = String(name).trim();
    if (!trimmed) return '';
    const lower = trimmed.toLowerCase().replace(/\s+/g, ' ');

    if (KNOWN_PRODUCT_TRADE_ALIASES[lower]) {
        return KNOWN_PRODUCT_TRADE_ALIASES[lower];
    }

    if (Array.isArray(products) && products.length > 0) {
        for (const p of products) {
            if (!p) continue;
            const cName = String(p.name || p.productName || p.product || '').trim();
            const ipName = String(p.ipName || p.ipProductName || p.tradeName || '').trim();
            if (cName && cName.toLowerCase().replace(/\s+/g, ' ') === lower) {
                return cName.toUpperCase();
            }
            if (ipName && cName && ipName.toLowerCase().replace(/\s+/g, ' ') === lower) {
                return cName.toUpperCase();
            }
        }
    }

    return trimmed.toUpperCase();
};

export const isProductMatch = (p1, p2, products = []) => {
    if (!p1 || !p2) return false;
    const n1 = normalizeProductName(p1, products);
    const n2 = normalizeProductName(p2, products);
    const s1 = n1.toLowerCase().replace(/[^a-z0-9]/g, '');
    const s2 = n2.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (!s1 || !s2) return false;
    if (s1 === s2) return true;
    if (s1.includes(s2) || s2.includes(s1)) return true;
    const w1 = n1.toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length > 2 && !GENERIC_PRODUCT_WORDS.has(w));
    const w2 = n2.toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length > 2 && !GENERIC_PRODUCT_WORDS.has(w));
    return w1.length > 0 && w2.length > 0 && w1.some(w => w2.includes(w));
};

const adjustedLcValuesCache = new Map();

export const clearAdjustedLcValuesCache = () => {
    adjustedLcValuesCache.clear();
};

/**
 * Calculate adjusted LC values (received qty, bill value USD, total value BDT).
 * Matches the TOTAL VALUE column in the LC Management table.
 */
export const getAdjustedLcValues = (record, allStockRecords = [], allSalesRecords = [], allCostOfGoodsRecords = []) => {
    if (!record) return { adjustedTotalAmount: 0, billValueUsd: 0, dollarRate: 0, openingValue: 0 };

    const parseNum = (val) => {
        if (val === null || val === undefined) return 0;
        return parseFloat(String(val).replace(/[^0-9.]/g, '')) || 0;
    };
    const cleanLc = (val) => String(val || '').replace(/\D/g, '');
    const lcNoClean = cleanLc(record.lcNo);

    // Fast Cache Check
    const lcId = record._id || record.id || record.lcNo || '';
    const cacheKey = `${lcId}_${record.updatedAt || ''}_${record.updatedLcReceive || ''}_${record.updatedDollarRate || record.dollarRate || ''}_${record.enableValueQtyAdjustment ? 1 : 0}_${(record.productsList || []).length}_${allStockRecords.length}_${allSalesRecords.length}_${allCostOfGoodsRecords.length}`;
    if (adjustedLcValuesCache.has(cacheKey)) {
        return adjustedLcValuesCache.get(cacheKey);
    }

    const totalQtyTons = record.productsList && record.productsList.length > 0
        ? record.productsList.reduce((sum, p) => sum + (parseFloat(p.quantity) || 0), 0)
        : (parseFloat(record.quantity) || 0);
    const openingQtyKg = totalQtyTons * 1000;
    const openingValue = parseFloat(record.totalAmount) || 0;

    // Pre-filter stocks and border sales for this LC ONCE instead of in every loop
    const matchingStocks = allStockRecords.filter(s => {
        const recordLcNoClean = cleanLc(s.lcNo);
        const status = (s.status || '').toLowerCase();
        return recordLcNoClean === lcNoClean && (status === 'accepted' || status === 'in stock');
    });

    const matchingBorderSales = allSalesRecords.filter(s => {
        const matchesLc = !!lcNoClean && (
            (s.lcNo && cleanLc(s.lcNo) === lcNoClean) ||
            (s.lcNumber && cleanLc(s.lcNumber) === lcNoClean) ||
            (s.lc_no && cleanLc(s.lc_no) === lcNoClean) ||
            (s.items && s.items.some(i => (i.lcNo && cleanLc(i.lcNo) === lcNoClean) || (i.brandEntries && i.brandEntries.some(b => b.lcNo && cleanLc(b.lcNo) === lcNoClean))))
        );
        const sTypeLow = (s.saleType || '').toLowerCase().trim();
        const isBorder = (sTypeLow === 'border' || sTypeLow === 'border sale' || (s.invoiceNo || '').toUpperCase().startsWith('BS') || s.isBorderSale === true) && sTypeLow !== 'general' && sTypeLow !== 'warehouse';
        const status = (s.status || '').toLowerCase();
        const isValidStatus = !status.includes('rejected') && status !== 'requested';
        return matchesLc && isValidStatus && isBorder;
    });

    const receiptsMapForBalance = {};
    matchingStocks.forEach(s => {
        const rawDate = s.date || s.receiveDate || s.createdAt || '';
        const dateStr = typeof rawDate === 'string' && rawDate.includes('T') ? rawDate.split('T')[0] : rawDate;
        const groupVal = s.totalLcQuantity || s.billOfEntry || s.totalLcTruck || s.truckNo || s.truck || 'single';
        const key = `${dateStr}_${groupVal}`;
        if (!receiptsMapForBalance[key]) {
            const itemSubtotal = (s.entries || []).reduce((iSum, item) => iSum + parseNum(item.inHouseQuantity || item.quantity), 0);
            receiptsMapForBalance[key] = parseNum(s.totalLcQuantity) || itemSubtotal || parseNum(s.inHouseQuantity) || parseNum(s.quantity);
        } else {
            if (!s.totalLcQuantity) {
                receiptsMapForBalance[key] += parseNum(s.inHouseQuantity) || parseNum(s.quantity);
            }
        }
    });
    const receivedQtyKg = Object.values(receiptsMapForBalance).reduce((sum, qty) => sum + qty, 0);

    const borderSaleQtyKg = matchingBorderSales.reduce((sum, s) => {
        const itemSubtotal = (s.items || []).reduce((iSum, item) => {
            const brandSubtotal = (item.brandEntries || []).reduce((bSum, b) => bSum + parseNum(b.quantity), 0);
            return iSum + (brandSubtotal || parseNum(item.quantity));
        }, 0);
        return sum + (parseNum(s.currentTotalQty) || parseNum(s.totalQuantity) || parseNum(s.totalQty) || parseNum(s.qty) || parseNum(s.quantity) || parseNum(s.total) || itemSubtotal);
    }, 0);

    const hasCustomReceive = record?.updatedLcReceive !== undefined && record?.updatedLcReceive !== null && record?.updatedLcReceive !== '';
    const totalReceivedQtyKg = hasCustomReceive
        ? (parseFloat(record.updatedLcReceive) || 0)
        : (receivedQtyKg + borderSaleQtyKg);
    const rawBalanceKg = openingQtyKg - totalReceivedQtyKg;

    let adjustmentQtyKg = 0;
    if (rawBalanceKg < 0) {
        const excessQtyKg = -rawBalanceKg;
        const maxAdjustmentKg = openingQtyKg * 0.10;
        adjustmentQtyKg = Math.min(excessQtyKg, maxAdjustmentKg);
    }

    const isEnabled = !!record.enableValueQtyAdjustment;
    const actualAdjustmentQtyKg = isEnabled ? adjustmentQtyKg : 0;
    const adjustedQtyKg = openingQtyKg + actualAdjustmentQtyKg;

    const timeline = getLCHistoryTimeline(record);
    const latestMilestone = timeline[timeline.length - 1] || {};
    const totalDollar = getMilestoneTotalDollar(latestMilestone, record);
    const dollarRate = parseFloat(record.updatedDollarRate || record.dollarRate || latestMilestone.dollarRate || 0);

    const matchingCogRecords = (allCostOfGoodsRecords || []).filter(cog => cleanLc(cog.lcNo) === lcNoClean);
    const totalCogNetBill = matchingCogRecords.reduce((sum, rec) => sum + getCogNetBillBdt(rec, dollarRate), 0);

    const getRatePerTon = (rVal) => {
        const r = parseFloat(rVal) || 0;
        return r > 0 && r < 10 ? r * 1000 : r;
    };
    const getFreightPerTon = (fVal) => {
        const f = parseFloat(fVal) || 0;
        return f > 0 && f < 0.1 ? f * 1000 : f;
    };

    const getProductReceivedQtyKg = (pName) => {
        const receiptsMap = {};
        let directProductQty = 0;
        let hasDirectQty = false;
        matchingStocks.forEach(s => {
            const rawDate = s.date || s.receiveDate || s.createdAt || '';
            const dateStr = typeof rawDate === 'string' && rawDate.includes('T') ? rawDate.split('T')[0] : rawDate;
            const groupVal = s.totalLcQuantity || s.billOfEntry || s.totalLcTruck || s.truckNo || s.truck || 'single';
            const key = `${dateStr}_${groupVal}`;
            if (s.entries && s.entries.length > 0) {
                const matchingEntries = s.entries.filter(item => {
                    const itemPName = item.productName || s.productName || s.product || '';
                    return !pName || isProductMatch(pName, itemPName);
                });
                const itemQty = matchingEntries.reduce((iSum, item) => iSum + parseNum(item.quantity || item.inHouseQuantity), 0);
                receiptsMap[key] = (receiptsMap[key] || 0) + itemQty;
            } else {
                const rootPName = s.productName || s.product || '';
                if (!pName || isProductMatch(pName, rootPName)) {
                    // For product-specific matching, never use totalLcQuantity (which is the combined
                    // shipment total across all products in multi-product LCs). Use this record's own qty.
                    const ownQty = parseNum(s.quantity) || parseNum(s.inHouseQuantity);
                    if (pName && ownQty > 0) {
                        directProductQty += ownQty;
                        hasDirectQty = true;
                    } else {
                        const itemQty = parseNum(s.totalLcQuantity) || ownQty;
                        if (!receiptsMap[key]) {
                            receiptsMap[key] = itemQty;
                        } else if (!s.totalLcQuantity) {
                            receiptsMap[key] += itemQty;
                        }
                    }
                }
            }
        });
        const rQty = directProductQty + Object.values(receiptsMap).reduce((sum, qty) => sum + qty, 0);

        const bQty = matchingBorderSales.reduce((sum, s) => {
            if (s.items && s.items.length > 0) {
                const matchingItems = s.items.filter(item => {
                    const itemPName = item.productName || s.productName || s.product || '';
                    return !pName || isProductMatch(pName, itemPName);
                });
                const itemSubtotal = matchingItems.reduce((iSum, item) => {
                    const brandSubtotal = (item.brandEntries || []).reduce((bSum, b) => bSum + parseNum(b.quantity), 0);
                    return iSum + (brandSubtotal || parseNum(item.quantity));
                }, 0);
                return sum + itemSubtotal;
            } else {
                const rootPName = s.productName || s.product || '';
                if (!pName || isProductMatch(pName, rootPName)) {
                    return sum + (parseNum(s.currentTotalQty) || parseNum(s.totalQuantity) || parseNum(s.totalQty) || parseNum(s.qty) || parseNum(s.quantity) || parseNum(s.total));
                }
                return sum;
            }
        }, 0);

        return rQty + bQty;
    };

    const originalLc = timeline.find(m => m.isOriginal) || timeline[0] || record;
    const origProducts = (originalLc.productsList && originalLc.productsList.length > 0)
        ? originalLc.productsList
        : (record.productsList && record.productsList.length > 0 ? record.productsList : []);

    let billValueUsd = parseFloat(record.billValueUsd) || 0;
    if (billValueUsd === 0 && origProducts.length > 0) {
        const productRecMap = origProducts.map(p => ({
            product: p,
            recKg: getProductReceivedQtyKg(p.productName)
        }));
        const totalProdRecKg = productRecMap.reduce((sum, item) => sum + item.recKg, 0);

        origProducts.forEach(p => {
            let pRecQtyKg = 0;
            const pQtyKg = (parseFloat(p.quantity) || 0) * 1000;
            if (totalProdRecKg > 0) {
                const foundRec = productRecMap.find(item => item.product === p)?.recKg || 0;
                if (hasCustomReceive && totalReceivedQtyKg > 0 && totalProdRecKg > 0) {
                    pRecQtyKg = foundRec * (totalReceivedQtyKg / totalProdRecKg);
                } else {
                    pRecQtyKg = foundRec;
                }
            } else if (totalReceivedQtyKg > 0 && openingQtyKg > 0) {
                pRecQtyKg = totalReceivedQtyKg * (pQtyKg / openingQtyKg);
            } else if (totalReceivedQtyKg > 0) {
                pRecQtyKg = totalReceivedQtyKg / origProducts.length;
            }

            const pRecQtyTons = pRecQtyKg / 1000;
            let pRate = getRatePerTon(p.rate);
            let pFreight = getFreightPerTon(p.freight);
            if (pRate === 0) {
                const rootRate = getRatePerTon(originalLc.rate || record.rate);
                const rootFreight = getFreightPerTon(originalLc.freight || record.freight);
                if (rootFreight > 0 && rootRate > rootFreight) {
                    pRate = rootRate - rootFreight;
                    pFreight = rootFreight;
                } else {
                    pRate = rootRate;
                    pFreight = rootFreight;
                }
            }
            billValueUsd += pRecQtyTons * (pRate + pFreight);
        });
    }

    if (billValueUsd === 0 && totalReceivedQtyKg > 0) {
        const pRecQtyTons = totalReceivedQtyKg / 1000;
        const rootRateVal = originalLc.rate || record.rate || (origProducts[0]?.rate);
        const rootFreightVal = originalLc.freight || record.freight || (origProducts[0]?.freight);
        let pRate = getRatePerTon(rootRateVal);
        let pFreight = getFreightPerTon(rootFreightVal);
        if (pFreight > 0 && pRate > pFreight) {
            pRate = pRate - pFreight;
        }
        billValueUsd = pRecQtyTons * (pRate + pFreight);
    }

    const adjustedTotalAmount = dollarRate > 0 && billValueUsd > 0
        ? billValueUsd * dollarRate
        : (isEnabled && openingQtyKg > 0
            ? openingValue + (actualAdjustmentQtyKg * (openingValue / openingQtyKg))
            : openingValue);

    const combinedRemKg = adjustedQtyKg - totalReceivedQtyKg;
    const lessDollar = adjustedQtyKg > 0 ? (totalReceivedQtyKg / adjustedQtyKg) * billValueUsd : 0;

    const result = {
        openingQtyKg,
        openingValue,
        receivedQtyKg,
        borderSaleQtyKg,
        totalReceivedQtyKg,
        rawBalanceKg,
        adjustmentQtyKg,
        actualAdjustmentQtyKg,
        adjustedQtyKg,
        adjustedQtyTons: adjustedQtyKg / 1000,
        adjustedTotalAmount,
        combinedRemKg,
        isEnabled,
        totalDollar,
        billValueUsd,
        lessDollar,
        dollarRate
    };

    if (adjustedLcValuesCache.size > 500) {
        adjustedLcValuesCache.clear();
    }
    adjustedLcValuesCache.set(cacheKey, result);

    return result;
};

export const getLcMilestoneFinances = (lc, amendmentNo) => {
    if (!lc) return { grossPrem: 0, expReturn: 0, netPayable: 0, netPrem: 0 };
    const timeline = getLCHistoryTimeline(lc);
    if (!timeline || timeline.length === 0) {
        const grossPrem = Math.round(parseFloat(lc.grossPremium || 0));
        const expReturn = Math.round(parseFloat(lc.expectedReturnAmount || 0));
        const netPrem = Math.round(parseFloat(lc.netPremium || 0));
        return {
            grossPrem,
            expReturn,
            netPayable: Math.max(0, grossPrem - expReturn),
            netPrem
        };
    }

    if (amendmentNo === 'All (Entire LC)') {
        let grossPrem = 0;
        let expReturn = 0;
        let netPrem = 0;
        timeline.forEach(m => {
            grossPrem += Math.round(parseFloat(m.grossPremium || 0));
            expReturn += Math.round(parseFloat(m.expectedReturnAmount || 0));
            netPrem += Math.round(parseFloat(m.netPremium || 0));
        });
        return {
            grossPrem,
            expReturn,
            netPayable: Math.max(0, grossPrem - expReturn),
            netPrem
        };
    }

    let milestone = null;
    if (amendmentNo && amendmentNo !== 'Original LC') {
        const cleanTarget = String(amendmentNo).trim().toLowerCase();
        milestone = timeline.find(m => !m.isOriginal && (
            String(m.amendmentNo || '').trim().toLowerCase() === cleanTarget ||
            String(m.label || '').trim().toLowerCase() === cleanTarget
        ));
    }

    if (!milestone) {
        milestone = timeline.find(m => m.isOriginal || m.amendmentNo === 'Original LC') || timeline[0];
    }

    if (milestone) {
        const grossPrem = Math.round(parseFloat(milestone.grossPremium || 0));
        const expReturn = Math.round(parseFloat(milestone.expectedReturnAmount || 0));
        const netPrem = Math.round(parseFloat(milestone.netPremium || 0));
        return {
            grossPrem,
            expReturn,
            netPayable: Math.max(0, grossPrem - expReturn),
            netPrem
        };
    }

    return { grossPrem: 0, expReturn: 0, netPayable: 0, netPrem: 0 };
};

export const getLcMilestonesBreakdown = (lc, payments = []) => {
    if (!lc) return [];
    const timeline = getLCHistoryTimeline(lc);
    const lcPayments = payments.filter(p => p.lcNo === lc.lcNo && p.status !== 'Requested');

    const evaluateStatus = (milGross, milNet, milReturn, matchedPayments) => {
        let paid = 0;
        let retCollected = 0;
        matchedPayments.forEach(p => {
            const amt = parseFloat(p.amount || 0);
            const adj = parseFloat(p.adjustedAmount || 0);
            if (p.type === 'Return Collection') {
                retCollected += amt;
            } else {
                paid += amt + adj;
                if (p.isAdjustReturn) {
                    retCollected += adj;
                }
            }
        });
        const isPremDone = paid >= (milNet - 1) || paid >= (milGross - 1);
        const isRetDone = milReturn <= 0 || retCollected >= (milReturn - 1);
        if (isPremDone && isRetDone) return 'complete';
        if (retCollected > 0 && paid > 0) return 'partial';
        if (retCollected > 0) return 'return recived';
        if (paid > 0) return 'premium paid';
        return 'not paid';
    };

    return timeline.map((m, idx) => {
        const isOrig = m.isOriginal || m.amendmentNo === 'Original LC' || idx === 0;
        const matchedPayments = lcPayments.filter(p => {
            if (isOrig) {
                return !p.amendmentNo || p.amendmentNo === 'Original LC';
            }
            return p.amendmentNo === m.amendmentNo;
        });

        const gross = Math.round(parseFloat(m.grossPremium || 0));
        const net = Math.round(parseFloat(m.netPremium || 0));
        const expRet = Math.round(parseFloat(m.expectedReturnAmount || 0));
        const status = evaluateStatus(gross, net, expRet, matchedPayments);

        return {
            isOriginal: isOrig,
            label: m.amendmentNo || (isOrig ? 'Original LC' : `Amendment-${String(idx).padStart(2, '0')}`),
            date: formatDate(m.amendmentDate || m.openingDate || m.addnDate || m.date),
            coverNote: m.addnNo || m.revisedCoverNoteNo || m.revisedCoverNote || m.marineCoverNote || (isOrig ? (lc.marineCoverNote || lc.coverNoteNo || '-') : m.amendmentNo),
            grossPremium: gross,
            netPremium: net,
            expectedReturnAmount: expRet,
            status
        };
    });
};

/**
 * Calculates LC conclusion metrics matching the report conclusion summary statement.
 */
export const calculateLcConclusion = ({
    selectedLc,
    adjustedLcValues,
    selectedLcCostOfGoods = [],
    totalLcCostOfGoodsQty = 0,
    totalLcCostOfGoodsAmount = 0,
    selectedLcExpenses = [],
    totalLcExpensesAmount = 0,
    selectedLcStocks = [],
    selectedLcSales = [],
    totalLcSalesAmount = 0,
    totalLcSalesQty = 0,
    productSummary = [],
    profitLossData = null,
    selectedLcDamages = [],
    totalLcDamagesQty = 0
}) => {
    if (!selectedLc) return null;

    const adjValues = adjustedLcValues || (typeof getAdjustedLcValues === 'function' ? getAdjustedLcValues(selectedLc, selectedLcStocks, selectedLcSales) : null);

    const lcNo = selectedLc.lcNo || '-';

    const item = (productSummary && productSummary.length > 0)
        ? productSummary.map(p => p.productName).filter(Boolean).join(', ')
        : (selectedLc.productsList && selectedLc.productsList.length > 0
            ? selectedLc.productsList.map(p => p.productName || p.product || p.name).filter(Boolean).join(', ')
            : (selectedLc.productName || selectedLc.item || selectedLc.product || '-'));

    const supplier = selectedLc.exporterName || selectedLc.supplier || selectedLc.supplierName || '-';

    // Total LC Value (USD)
    const rawTotalLcValue = (typeof getMilestoneTotalDollar === 'function' ? getMilestoneTotalDollar(selectedLc) : 0)
        || parseFloat(selectedLc.totalDollar || selectedLc.lcValueUsd || selectedLc.lcValue || selectedLc.amountUsd || 0)
        || (selectedLc.productsList && selectedLc.productsList.length > 0
            ? selectedLc.productsList.reduce((sum, p) => sum + (parseFloat(p.totalDollar) || ((parseFloat(p.quantity) || 0) * (parseFloat(p.rate) || 0))), 0)
            : 0);
    const totalLcValue = Math.abs(rawTotalLcValue - Math.round(rawTotalLcValue)) < 0.1
        ? Math.round(rawTotalLcValue)
        : Math.round(rawTotalLcValue * 100) / 100;

    const rawBillUsd = parseFloat(adjValues?.billValueUsd || 0)
        || parseFloat(selectedLc.totalDollar || selectedLc.lcValueUsd || selectedLc.lcValue || selectedLc.amountUsd || 0);
    const billValueUsd = Math.abs(rawBillUsd - Math.round(rawBillUsd)) < 0.1
        ? Math.round(rawBillUsd)
        : Math.round(rawBillUsd * 100) / 100;

    const dollarRate = parseFloat(adjValues?.dollarRate || selectedLc.dollarRate || selectedLc.openingDollarRate || selectedLc.exchangeRate || 0);

    const totalRateKgBdt = (totalLcValue > 0 && dollarRate > 0)
        ? Math.round(totalLcValue * dollarRate)
        : ((billValueUsd > 0 && dollarRate > 0)
            ? Math.round(billValueUsd * dollarRate)
            : (parseFloat(adjValues?.adjustedTotalAmount || 0) || parseFloat(selectedLc.totalAmount || 0)));

    // 1. LC Inv Qty in kg = Total COG qty
    const cogQtySum = (parseFloat(totalLcCostOfGoodsQty) || 0)
        || (selectedLcCostOfGoods && selectedLcCostOfGoods.length > 0
            ? selectedLcCostOfGoods.reduce((sum, r) => sum + (parseFloat(r.quantity) || 0), 0)
            : 0);

    const invQtyKg = cogQtySum > 0
        ? cogQtySum
        : (parseFloat(adjValues?.openingQtyKg || 0)
            || (selectedLc.productsList && selectedLc.productsList.length > 0
                ? selectedLc.productsList.reduce((sum, p) => sum + (parseFloat(p.quantity) || 0), 0) * 1000
                : (parseFloat(selectedLc.quantity || 0) * 1000))
            || (productSummary.length > 0
                ? productSummary.reduce((sum, p) => sum + (parseFloat(p.purchaseQty) || 0), 0)
                : 0));

    // 2. Rcv Qty in kg = Total Received inhouse qty
    const inhouseFromSummary = (productSummary && productSummary.length > 0)
        ? productSummary.reduce((sum, p) => sum + (parseFloat(p.inhouseQty) || 0), 0)
        : 0;

    const inhouseFromStocks = (selectedLcStocks && selectedLcStocks.length > 0)
        ? selectedLcStocks.reduce((sum, item) => {
            const qty = parseFloat(item.quantity) || 0;
            const shortQty = parseFloat(item.sweepedQuantity) || 0;
            const inhouseQty = (item.inHouseQuantity !== undefined && item.inHouseQuantity !== null && item.inHouseQuantity !== '')
                ? (parseFloat(item.inHouseQuantity) || 0)
                : Math.max(0, qty - shortQty);
            return sum + inhouseQty;
        }, 0)
        : 0;

    const rcvQtyKg = inhouseFromSummary > 0
        ? inhouseFromSummary
        : (inhouseFromStocks > 0
            ? inhouseFromStocks
            : (parseFloat(adjValues?.totalReceivedQtyKg || 0) || invQtyKg));

    // 3. Insurance
    const insuranceExpenses = (selectedLcExpenses || []).filter(e => (e.expenseHead || '').toLowerCase().includes('insurance'));
    const insuranceAmount = insuranceExpenses.reduce((sum, e) => sum + (parseFloat(e.amount) || 0), 0)
        || parseFloat(selectedLc.insurance || selectedLc.netPremium || selectedLc.grossPremium || 0);

    // 4. CnF & Others (BDT)
    let cnfAndOthersPerKg = 0;
    let cnfAndOthersBdt = 0;

    // Check if Cost of Goods records have cfOtherExpense specified
    const totalCnfFromCog = (selectedLcCostOfGoods || []).reduce((sum, rec) => {
        const expensePerKg = parseFloat(rec.cfOtherExpense !== undefined && rec.cfOtherExpense !== null ? rec.cfOtherExpense : 0) || 0;
        const qty = parseFloat(rec.quantity) || 0;
        return sum + (expensePerKg * qty);
    }, 0);

    if (totalCnfFromCog > 0 && cogQtySum > 0) {
        cnfAndOthersPerKg = totalCnfFromCog / cogQtySum;
        cnfAndOthersBdt = rcvQtyKg > 0 ? (cnfAndOthersPerKg * rcvQtyKg) : totalCnfFromCog;
    } else {
        const expensesTotal = totalLcExpensesAmount || (selectedLcExpenses || []).reduce((sum, e) => sum + (parseFloat(e.amount) || 0), 0);
        const expensesExcludingInsurance = Math.max(0, expensesTotal - insuranceAmount);
        cnfAndOthersBdt = expensesExcludingInsurance;
        cnfAndOthersPerKg = rcvQtyKg > 0 ? (cnfAndOthersBdt / rcvQtyKg) : (invQtyKg > 0 ? (cnfAndOthersBdt / invQtyKg) : 0);
    }

    // 5. Overall rate per kg in BDT: use the Average Cost/KG from Cost of Goods (COG) (Net Bill / Quantity) if available
    const cogNetBillTotal = (parseFloat(totalLcCostOfGoodsAmount) || 0)
        || (selectedLcCostOfGoods && selectedLcCostOfGoods.length > 0
            ? selectedLcCostOfGoods.reduce((sum, rec) => {
                const costingKg = typeof getRecCostingKg === 'function'
                    ? getRecCostingKg(rec)
                    : (Math.round(parseFloat(rec.costingKg || 0) * 100) / 100);
                const qty = parseFloat(rec.quantity || 0);
                return sum + Math.round(costingKg * qty);
            }, 0)
            : 0);

    const cogAvgCostKg = (cogQtySum > 0 && cogNetBillTotal > 0)
        ? (cogNetBillTotal / cogQtySum)
        : 0;

    const totalCogBdt = cogNetBillTotal > 0
        ? Math.round(cogNetBillTotal)
        : Math.round(totalRateKgBdt + (cnfAndOthersBdt || 0));

    const totalRatePerKgBdt = cogAvgCostKg > 0
        ? cogAvgCostKg
        : (rcvQtyKg > 0 ? (totalRateKgBdt / rcvQtyKg) : (invQtyKg > 0 ? (totalRateKgBdt / invQtyKg) : 0));

    // 6. Base Rate/kg in BDT: Since C&F (1.50) is included in rate/kg, Base Rate = Total Rate - CnF
    const rateKgBdt = Math.max(0, totalRatePerKgBdt - cnfAndOthersPerKg);

    // 7. Sales Qty in kg
    const salesQtyKg = parseFloat(totalLcSalesQty || 0)
        || (selectedLcSales.length > 0
            ? selectedLcSales.reduce((sum, s) => sum + (parseFloat(s.quantity) || 0), 0)
            : (productSummary.length > 0
                ? productSummary.reduce((sum, p) => sum + (parseFloat(p.saleQty) || 0), 0)
                : 0));

    // 8. Damage Qty in kg
    const damageFromSummary = (productSummary && productSummary.length > 0)
        ? productSummary.reduce((sum, p) => sum + (parseFloat(p.damageQty) || 0), 0)
        : 0;

    const damageFromRecords = (selectedLcDamages && selectedLcDamages.length > 0)
        ? selectedLcDamages.reduce((sum, d) => sum + (parseFloat(d.quantity || d.itemQty) || 0), 0)
        : 0;

    const damageQtyKg = damageFromSummary > 0
        ? damageFromSummary
        : (damageFromRecords > 0
            ? damageFromRecords
            : (parseFloat(totalLcDamagesQty || 0) || parseFloat(selectedLc?.damageQty || 0)));

    // 9. Short Qty in kg = LC Inv Qty in kg - Rcv Qty in kg
    const shortQtyKg = Math.max(0, invQtyKg - rcvQtyKg);

    // 10. Unsold Stock in kg
    // When multiple products exist under an LC, do not deduct negative stock of an oversold product from other products' unsold stock
    let unsoldStockKg = 0;
    if (productSummary && productSummary.length > 0) {
        unsoldStockKg = productSummary.reduce((sum, p) => {
            const inhouse = parseFloat(p.inhouseQty) || 0;
            const sale = parseFloat(p.saleQty) || 0;
            const damage = parseFloat(p.damageQty) || 0;
            const unsold = Math.max(0, inhouse - sale - damage);
            return sum + unsold;
        }, 0);
    } else if (selectedLcStocks && selectedLcStocks.length > 0) {
        const prodMap = {};
        const normKey = (name) => normalizeProductName(name || 'default') || 'default';
        selectedLcStocks.forEach(item => {
            const prodName = normKey(item.productName || item.product);
            if (!prodMap[prodName]) prodMap[prodName] = { inhouse: 0, sale: 0, damage: 0 };
            const qty = parseFloat(item.quantity) || 0;
            const short = parseFloat(item.sweepedQuantity) || 0;
            const inhouse = (item.inHouseQuantity !== undefined && item.inHouseQuantity !== null && item.inHouseQuantity !== '')
                ? (parseFloat(item.inHouseQuantity) || 0)
                : Math.max(0, qty - short);
            prodMap[prodName].inhouse += inhouse;
        });
        (selectedLcDamages || []).forEach(d => {
            const prodName = normKey(d.productName);
            if (!prodMap[prodName]) prodMap[prodName] = { inhouse: 0, sale: 0, damage: 0 };
            prodMap[prodName].damage += (parseFloat(d.quantity || d.itemQty) || 0);
        });
        (selectedLcSales || []).forEach(s => {
            const prodName = normKey(s.productName || s.product);
            if (!prodMap[prodName]) prodMap[prodName] = { inhouse: 0, sale: 0, damage: 0 };
            prodMap[prodName].sale += (parseFloat(s.quantity) || 0);
        });
        unsoldStockKg = Object.values(prodMap).reduce((sum, p) => {
            return sum + Math.max(0, p.inhouse - p.sale - p.damage);
        }, 0);
    } else {
        unsoldStockKg = Math.max(0, rcvQtyKg - salesQtyKg - damageQtyKg);
    }

    // 11. LC Invest = LC Inv Qty in kg * Total Rate/kg in BDT
    const lcInvest = (invQtyKg > 0 && totalRatePerKgBdt > 0)
        ? Math.round(invQtyKg * totalRatePerKgBdt)
        : totalRateKgBdt;

    // 12. Total Invest = LC Invest + Insurance
    const totalInvest = lcInvest + insuranceAmount;

    // 13. Sales Value
    const salesValue = parseFloat(totalLcSalesAmount || 0) || parseFloat(profitLossData?.summary?.salesRevenue || 0);

    // 14. Sales Value/kg
    const salesValuePerKg = salesQtyKg > 0 ? (salesValue / salesQtyKg) : 0;

    const clean = (val) => normalizeProductName(val).toLowerCase();

    const getProductAvgCost = (prodName, p) => {
        if (selectedLcCostOfGoods && selectedLcCostOfGoods.length > 0) {
            const matchingCog = selectedLcCostOfGoods.filter(rec => isProductMatch(rec.product, prodName));
            if (matchingCog.length > 0) {
                let totalQty = 0;
                let totalBill = 0;
                matchingCog.forEach(rec => {
                    const costingKg = typeof getRecCostingKg === 'function' ? getRecCostingKg(rec) : (parseFloat(rec.costingKg) || 0);
                    const q = parseFloat(rec.quantity) || 0;
                    totalQty += q;
                    totalBill += Math.round(costingKg * q);
                });
                if (totalQty > 0 && totalBill > 0) {
                    return totalBill / totalQty;
                }
            }
        }
        if (p) {
            if (p.inhouseQty > 0 && p.inhousePrice > 0) return p.inhousePrice / p.inhouseQty;
            if (p.purchaseQty > 0 && p.purchasePrice > 0) return p.purchasePrice / p.purchaseQty;
        }
        if (selectedLc?.productsList && Array.isArray(selectedLc.productsList)) {
            const pItem = selectedLc.productsList.find(item => isProductMatch(item.productName || item.product || item.name, prodName));
            if (pItem) {
                const pRateUsd = parseFloat(pItem.rate) || 0;
                const pDollarRate = dollarRate || 0;
                if (pRateUsd > 0 && pDollarRate > 0) {
                    const baseRateKg = (pRateUsd / 1000) * pDollarRate;
                    return baseRateKg + (cnfAndOthersPerKg || 0);
                }
            }
        }
        return totalRatePerKgBdt > 0 ? totalRatePerKgBdt : (rcvQtyKg > 0 ? (totalRateKgBdt / rcvQtyKg) : 0);
    };

    // 15. Unsold Stock Price (Appx) = calculate based on product-wise average cost
    let unsoldStockPriceAppx = 0;
    if (productSummary && productSummary.length > 0) {
        unsoldStockPriceAppx = productSummary.reduce((sum, p) => {
            const inhouse = parseFloat(p.inhouseQty) || 0;
            const sale = parseFloat(p.saleQty) || 0;
            const damage = parseFloat(p.damageQty) || 0;
            const unsold = Math.max(0, inhouse - sale - damage);
            if (unsold <= 0) return sum;
            const costPerKg = getProductAvgCost(p.productName, p);
            return sum + Math.round(unsold * costPerKg);
        }, 0);
    } else {
        unsoldStockPriceAppx = unsoldStockKg > 0
            ? Math.round(unsoldStockKg * totalRatePerKgBdt)
            : 0;
    }

    // 16. Profit/Loss
    const profitOrLoss = (salesValue + unsoldStockPriceAppx) - totalInvest;

    // 17. Product-wise rates and sales values (for multi-product LCs)
    const distinctProductNames = [];
    const seenProds = new Set();
    const registerProd = (name) => {
        if (!name) return;
        const trimmed = String(name).trim();
        const key = clean(trimmed);
        if (!key || seenProds.has(key)) return;
        seenProds.add(key);
        distinctProductNames.push(trimmed);
    };

    if (selectedLc?.productsList && Array.isArray(selectedLc.productsList)) {
        selectedLc.productsList.forEach(p => registerProd(p.productName || p.product || p.name));
    }
    if (productSummary && Array.isArray(productSummary)) {
        productSummary.forEach(p => registerProd(p.productName || p.product));
    }
    if (selectedLcCostOfGoods && Array.isArray(selectedLcCostOfGoods)) {
        selectedLcCostOfGoods.forEach(c => registerProd(c.product));
    }
    if (selectedLcStocks && Array.isArray(selectedLcStocks)) {
        selectedLcStocks.forEach(s => registerProd(s.productName || s.product));
    }
    if (selectedLcSales && Array.isArray(selectedLcSales)) {
        selectedLcSales.forEach(s => registerProd(s.productName || s.product));
    }
    if (distinctProductNames.length === 0 && selectedLc?.productName) {
        registerProd(selectedLc.productName);
    }

    const isMultiProduct = distinctProductNames.length > 1;

    const productWiseRates = distinctProductNames.map(pName => {
        const targetClean = clean(pName);
        const summaryItem = (productSummary || []).find(p => clean(p.productName || p.product) === targetClean);
        const rateKgBdt = getProductAvgCost(pName, summaryItem);

        let pSalesQty = 0;
        let pSalesAmount = 0;
        if (summaryItem && parseFloat(summaryItem.saleQty) > 0) {
            pSalesQty = parseFloat(summaryItem.saleQty) || 0;
            pSalesAmount = parseFloat(summaryItem.salePrice) || 0;
        } else if (selectedLcSales && selectedLcSales.length > 0) {
            const matchingSales = selectedLcSales.filter(s => clean(s.productName || s.product) === targetClean);
            matchingSales.forEach(s => {
                const q = parseFloat(s.quantity) || 0;
                const a = parseFloat(s.totalAmount) || (q * (parseFloat(s.unitPrice) || 0));
                pSalesQty += q;
                pSalesAmount += a;
            });
        }
        const prodSalesValuePerKg = pSalesQty > 0 ? (pSalesAmount / pSalesQty) : 0;

        return {
            productName: pName,
            rateKgBdt,
            rateDisplay: rateKgBdt > 0 ? `৳ ${rateKgBdt.toFixed(2)}` : '-',
            salesQty: pSalesQty,
            salesAmount: pSalesAmount,
            salesValuePerKg: prodSalesValuePerKg,
            salesValueDisplay: (pSalesQty > 0 && prodSalesValuePerKg > 0) ? `৳ ${prodSalesValuePerKg.toFixed(2)}` : '-'
        };
    });

    const totalRatePerKgDisplay = isMultiProduct
        ? productWiseRates.map(p => `${p.productName} (${p.rateDisplay})`).join(' / ')
        : (totalRatePerKgBdt > 0 ? `৳ ${totalRatePerKgBdt.toFixed(2)}` : '-');

    const totalRatePerKgMultiline = isMultiProduct
        ? productWiseRates.map(p => `${p.productName} (${p.rateDisplay})`).join('\n')
        : (totalRatePerKgBdt > 0 ? `৳ ${totalRatePerKgBdt.toFixed(2)}` : '-');

    const salesValuePerKgDisplay = isMultiProduct
        ? productWiseRates.map(p => `${p.productName} (${p.salesValueDisplay})`).join(' / ')
        : (salesValuePerKg > 0 ? `৳ ${salesValuePerKg.toFixed(2)}` : '-');

    const salesValuePerKgMultiline = isMultiProduct
        ? productWiseRates.map(p => `${p.productName} (${p.salesValueDisplay})`).join('\n')
        : (salesValuePerKg > 0 ? `৳ ${salesValuePerKg.toFixed(2)}` : '-');

    return {
        lcNo,
        item,
        supplier,
        totalLcValue,
        billValueUsd,
        dollarRate,
        totalRateKgBdt,
        totalCogBdt,
        invQtyKg,
        rcvQtyKg,
        rateKgBdt,
        cnfAndOthersPerKg,
        cnfAndOthersBdt,
        totalRatePerKgBdt,
        totalRatePerKgDisplay,
        totalRatePerKgMultiline,
        shortQtyKg,
        damageQtyKg,
        salesQtyKg,
        unsoldStockKg,
        lcInvest,
        insuranceAmount,
        totalInvest,
        salesValue,
        salesValuePerKg,
        salesValuePerKgDisplay,
        salesValuePerKgMultiline,
        isMultiProduct,
        productWiseRates,
        unsoldStockPriceAppx,
        profitOrLoss
    };
};

/**
 * Calculate the LC Dollar Cost per Ton based on:
 * - LC rate/ton + freight/ton in dollars
 *
 * Supports product-specific matching within an LC's productsList.
 */
export const calculateLcOpenCost = (lc, productName = '') => {
    if (!lc) return 0;

    const amendments = lc.amendments || [];
    const origAmendment = amendments.find(a => a.amendmentNo === 'Original LC' || a.isOriginal) || amendments[0];

    const getRatePerTon = (rVal) => {
        const r = parseFloat(rVal) || 0;
        return r > 0 && r < 10 ? r * 1000 : r;
    };
    const getFreightPerTon = (fVal) => {
        const f = parseFloat(fVal) || 0;
        return f > 0 && f < 0.1 ? f * 1000 : f;
    };

    const origProducts = (origAmendment?.productsList && origAmendment.productsList.length > 0)
        ? origAmendment.productsList
        : (lc.productsList && lc.productsList.length > 0 ? lc.productsList : []);

    if (origProducts.length > 0 && productName) {
        const matchedProd = origProducts.find(p => isProductMatch(p.productName || p.product, productName));
        if (matchedProd) {
            const pRate = getRatePerTon(matchedProd.rate);
            const pFreight = getFreightPerTon(matchedProd.freight);
            if (pRate > 0) {
                return pRate + pFreight;
            }
            if (matchedProd.totalDollar && matchedProd.quantity) {
                const pQty = parseFloat(matchedProd.quantity) || 0;
                const tDollar = parseFloat(matchedProd.totalDollar) || 0;
                if (pQty > 0 && tDollar > 0) {
                    const normalizedDollar = tDollar < (pQty * 10) ? tDollar * 1000 : tDollar;
                    return normalizedDollar / pQty;
                }
            }
        }
    }

    const rootRate = getRatePerTon(origAmendment?.rate || lc.rate);
    const rootFreight = getFreightPerTon(origAmendment?.freight || lc.freight);
    if (rootRate > 0) {
        return rootRate + rootFreight;
    }

    const openTotalDollar = parseFloat(origAmendment?.totalDollar || lc.totalDollar) || 0;
    const totalQtyTons = parseFloat(origAmendment?.quantity || lc.quantity) || 0;
    if (openTotalDollar > 0 && totalQtyTons > 0) {
        return openTotalDollar / totalQtyTons;
    }

    return 0;
};

/**
 * Builds a fast lookup map for LC Open Cost per KG.
 * Keys:
 * - `${cleanLc(lcNo)}_${cleanProd(productName)}`
 * - `${cleanLc(lcNo)}`
 */
export const getLcOpenCostMap = (lcRecords = []) => {
    const map = new Map();
    if (!Array.isArray(lcRecords)) return map;

    const cleanLc = (v) => String(v || '').replace(/\D/g, '');
    const cleanProd = (v) => String(v || '').toLowerCase().replace(/[^a-z0-9]/g, '');

    lcRecords.forEach(lc => {
        if (!lc) return;
        const cLc = cleanLc(lc.lcNo);
        if (!cLc) return;

        // Base/root cost
        const baseCost = calculateLcOpenCost(lc, '');
        if (baseCost > 0) {
            map.set(cLc, baseCost);
        }

        // Product-wise costs
        const prods = (lc.productsList && lc.productsList.length > 0) ? lc.productsList : [];
        prods.forEach(p => {
            const pName = p.productName || p.product || '';
            const cP = cleanProd(pName);
            if (cP) {
                const pCost = calculateLcOpenCost(lc, pName);
                if (pCost > 0) {
                    map.set(`${cLc}_${cP}`, pCost);
                }
            }
        });
    });

    return map;
};

/**
 * Resolves the LC Open Cost for an LC number and product from an LC Cost Map or an array of LC records.
 */
export const getLcOpenCost = (lcNo, productName = '', lcRecordsOrMap) => {
    if (!lcNo) return 0;
    const cleanLc = (v) => String(v || '').replace(/\D/g, '');
    const cleanProd = (v) => String(v || '').toLowerCase().replace(/[^a-z0-9]/g, '');

    const cLc = cleanLc(lcNo);
    if (!cLc || cLc === '0000') return 0;

    const cP = cleanProd(productName);

    if (lcRecordsOrMap instanceof Map) {
        if (cP && lcRecordsOrMap.has(`${cLc}_${cP}`)) {
            return lcRecordsOrMap.get(`${cLc}_${cP}`);
        }
        if (lcRecordsOrMap.has(cLc)) {
            return lcRecordsOrMap.get(cLc);
        }
    } else if (Array.isArray(lcRecordsOrMap)) {
        const matched = lcRecordsOrMap.find(l => cleanLc(l.lcNo) === cLc);
        if (matched) {
            return calculateLcOpenCost(matched, productName);
        }
    }
    return 0;
};

