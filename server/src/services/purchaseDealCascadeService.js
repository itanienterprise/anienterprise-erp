const mongoose = require('mongoose');
const { encryptData, decryptData, decryptRecordWithUnwrap } = require('../utils/encryption');
const LCPurchase = require('../models/LCPurchase');
const DealReceive = require('../models/DealReceive');
const CostOfGoods = require('../models/CostOfGoods');
const Stock = require('../models/Stock');

const normalize = (str) => (str || '').toString().trim().toLowerCase();
const cleanId = (str) => (str || '').toString().replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
// Distinguishes an actual vehicle registration plate (e.g. "WB23C4848") from a numeric truck count (e.g. "1", "2")
const isVehiclePlate = (val) => {
    const s = (val || '').toString().trim();
    return s.length >= 4 && !/^\d{1,3}$/.test(s);
};

const getDecrypted = (doc) => {
    if (!doc) return null;
    if (doc.data) {
        const dec = decryptRecordWithUnwrap(doc.data);
        if (dec) return { ...dec, _id: doc._id };
    }
    return doc.toObject ? doc.toObject() : doc;
};

const saveEncrypted = async (doc, data) => {
    const enc = encryptData(data);
    doc.data = enc;
    await doc.save();
};

/**
 * Calculates financial costing fields for India and China entries matching the ERP formula.
 */
function calculateCostingValues(data) {
    const isChina = (data.country || '').toUpperCase() === 'CHINA';
    const amount = parseFloat(data.amount) || 0;
    const qty = parseFloat(data.quantity) || 0;
    const dollarRate = parseFloat(data.rsToDollar) || 0;
    const bdtRate = parseFloat(data.dollarRateBdt) || 0;
    const expense = parseFloat(data.cfOtherExpense !== undefined && data.cfOtherExpense !== '' ? data.cfOtherExpense : '9') || 0;

    if (isChina) {
        const totalBill = amount;
        const rebateAmount = 0;
        const netBill = amount;
        const rateKg = qty ? (amount / qty) : 0;
        const rateKgUsd = rateKg;
        const rateKgBdt = rateKgUsd * bdtRate;
        const costingKg = rateKgBdt + expense;
        return {
            totalBill,
            rebateAmount,
            netBill,
            rateKg,
            rateKgUsd,
            rateKgBdt,
            costingKg
        };
    } else {
        const indTruckFare = parseFloat(data.indTruckFare) || 0;
        const truckChangeFare = parseFloat(data.truckChangeFare) || 0;
        const slofCf = parseFloat(data.slofCf) || 0;
        const totalBill = amount + indTruckFare + truckChangeFare + slofCf;
        const rebatePct = parseFloat(data.rebate !== undefined && data.rebate !== '' ? data.rebate : '2.9') || 0;
        const rebateAmount = (totalBill * rebatePct) / 100;
        const netBill = totalBill - rebateAmount;
        const rateKg = qty ? (netBill / qty) : 0;
        const rateKgUsd = dollarRate ? (rateKg / dollarRate) : 0;
        const rateKgBdt = rateKgUsd * bdtRate;
        const costingKg = rateKgBdt + expense;
        return {
            totalBill,
            rebateAmount,
            netBill,
            rateKg,
            rateKgUsd,
            rateKgBdt,
            costingKg
        };
    }
}

/**
 * Recalculates receivedQty, remainingQty, and status for a Purchase Deal from its Deal Receives.
 */
async function syncDealQuantitiesForDeal(dealId, purchaseId) {
    if (!dealId && !purchaseId) return false;
    const normDealId = dealId ? String(dealId).trim() : '';
    const cleanPId = cleanId(purchaseId);

    try {
        let dealDoc = normDealId ? await LCPurchase.findById(normDealId) : null;
        if (!dealDoc && cleanPId) {
            const allDeals = await LCPurchase.find({});
            for (const d of allDeals) {
                const dec = getDecrypted(d);
                if (dec && cleanId(dec.purchaseId) === cleanPId) {
                    dealDoc = d;
                    break;
                }
            }
        }
        if (!dealDoc) return false;

        const deal = getDecrypted(dealDoc);
        if (!deal) return false;

        const allDrs = await DealReceive.find({});
        const matchingReceives = [];
        for (const drDoc of allDrs) {
            const dr = getDecrypted(drDoc);
            if (!dr) continue;
            const drRef = String(dr.dealRefId || '').trim();
            const drPId = cleanId(dr.purchaseId);
            if ((normDealId && drRef === normDealId) || (cleanPId && drPId === cleanPId)) {
                matchingReceives.push(dr);
            }
        }

        const isTruck = (deal.uom || '').toLowerCase() === 'truck';
        const totalReceived = matchingReceives.reduce((sum, r) => {
            if (isTruck) {
                const count = parseFloat(r.trucks) || (Array.isArray(r.truckNumbers) && r.truckNumbers.length ? r.truckNumbers.length : 1);
                return sum + count;
            }
            return sum + (parseFloat(r.quantity || r.receiveQty) || 0);
        }, 0);

        const totalQty = parseFloat(deal.qty) || 0;
        const remaining = Math.max(0, totalQty - totalReceived);
        const newStatus = remaining <= 0.0001 ? 'Completed' : 'Active';

        if (deal.receivedQty !== totalReceived || deal.remainingQty !== remaining || deal.status !== newStatus) {
            deal.receivedQty = totalReceived;
            deal.remainingQty = remaining;
            deal.status = newStatus;
            await saveEncrypted(dealDoc, deal);
            return true;
        }
    } catch (err) {
        console.error('Error syncing deal quantities:', err);
    }
    return false;
}

/**
 * Cascades updates from Purchase Deal (LCPurchase) DOWNSTREAM to:
 * 1. Deal Receive (DealReceive)
 * 2. Cost of Goods (CostOfGoods)
 * 3. LC Receive (Stock)
 *
 * @param {string} dealId - The _id of the Purchase Deal
 * @param {Object} newDeal - The updated Purchase Deal data
 * @param {Object} oldDeal - The previous Purchase Deal data before update
 * @param {Object} context - Optional context to prevent circular cascading
 * @returns {Promise<Object>} Counts of updated documents in each collection
 */
async function cascadePurchaseDealUpdate(dealId, newDeal = {}, oldDeal = {}, context = {}) {
    const visited = context.visited || {
        deals: new Set(),
        drs: new Set(),
        cogs: new Set(),
        stocks: new Set()
    };

    if (dealId) visited.deals.add(String(dealId));

    const counts = {
        dealReceives: 0,
        costOfGoods: 0,
        stocks: 0
    };

    if (!dealId && !newDeal.purchaseId && !oldDeal.purchaseId) {
        return { status: 'skipped', counts };
    }

    const normDealId = dealId ? String(dealId).trim() : '';
    const cleanNewPId = cleanId(newDeal.purchaseId);
    const cleanOldPId = cleanId(oldDeal.purchaseId);

    const newSupplier = (newDeal.supplierName || newDeal.supplier || '').trim();
    const newProduct = (newDeal.productName || newDeal.product || '').trim();
    const newBrand = (newDeal.brand || '').trim();
    const newExporter = (newDeal.exporter || '').trim();
    const targetPurchaseId = (newDeal.purchaseId || oldDeal.purchaseId || '').replace(/-/g, '').trim();

    try {
        const drDocs = await DealReceive.find({});
        for (const doc of drDocs) {
            if (visited.drs.has(String(doc._id))) continue;

            const dr = getDecrypted(doc);
            if (!dr) continue;

            const drDealRefId = String(dr.dealRefId || '').trim();
            const drPIdClean = cleanId(dr.purchaseId);

            const isMatchingDeal =
                (normDealId && drDealRefId && drDealRefId === normDealId) ||
                (cleanNewPId && drPIdClean && drPIdClean === cleanNewPId) ||
                (cleanOldPId && drPIdClean && drPIdClean === cleanOldPId);

            if (!isMatchingDeal) continue;

            visited.drs.add(String(doc._id));
            let drModified = false;
            const oldDrData = { ...dr };

            if (newSupplier && (dr.supplier !== newSupplier || dr.supplierName !== newSupplier)) {
                dr.supplier = newSupplier;
                dr.supplierName = newSupplier;
                drModified = true;
            }

            if (newProduct && (dr.product !== newProduct || dr.productName !== newProduct)) {
                dr.product = newProduct;
                dr.productName = newProduct;
                drModified = true;
            }

            if (newBrand && dr.brand !== newBrand) {
                dr.brand = newBrand;
                drModified = true;
            }

            if (newExporter && dr.exporter !== newExporter) {
                dr.exporter = newExporter;
                drModified = true;
            }

            if (targetPurchaseId && dr.purchaseId !== targetPurchaseId) {
                dr.purchaseId = targetPurchaseId;
                drModified = true;
            }

            if (normDealId && dr.dealRefId !== normDealId) {
                dr.dealRefId = normDealId;
                drModified = true;
            }

            if (drModified) {
                await saveEncrypted(doc, dr);
                counts.dealReceives++;
            }

            // Cascade downstream to COG and LC Receive
            const subRes = await cascadeDealReceiveUpdate(doc._id, dr, oldDrData, { visited, skipDealUpstream: true });
            if (subRes && subRes.counts) {
                counts.costOfGoods += subRes.counts.costOfGoods || 0;
                counts.stocks += subRes.counts.stocks || 0;
            }
        }
    } catch (err) {
        console.error('Error cascading Purchase Deal update:', err);
    }

    return { status: 'success', counts };
}

/**
 * Cascades updates from Deal Receive (DealReceive):
 * 1. DOWNSTREAM to Cost of Goods (CostOfGoods) and LC Receive (Stock)
 * 2. UPSTREAM to Purchase Deal (LCPurchase)
 *
 * @param {string} dealReceiveId - The _id of the Deal Receive
 * @param {Object} newDr - The updated Deal Receive data
 * @param {Object} oldDr - The previous Deal Receive data before update
 * @param {Object} context - Optional context to prevent circular cascading
 * @returns {Promise<Object>} Counts of updated documents in each collection
 */
async function cascadeDealReceiveUpdate(dealReceiveId, newDr = {}, oldDr = {}, context = {}) {
    const visited = context.visited || {
        deals: new Set(),
        drs: new Set(),
        cogs: new Set(),
        stocks: new Set()
    };

    if (dealReceiveId) visited.drs.add(String(dealReceiveId));

    const counts = {
        costOfGoods: 0,
        stocks: 0,
        lcPurchases: 0
    };

    if (!dealReceiveId && !newDr.receiveId && !oldDr.receiveId && !newDr.invoiceNo && !oldDr.invoiceNo) {
        return { status: 'skipped', counts };
    }

    const normDrId = dealReceiveId ? String(dealReceiveId).trim() : '';
    const cleanNewRecId = cleanId(newDr.receiveId);
    const cleanOldRecId = cleanId(oldDr.receiveId);
    const cleanNewInv = cleanId(newDr.invoiceNo);
    const cleanOldInv = cleanId(oldDr.invoiceNo);

    const supplierVal = (newDr.supplier || newDr.supplierName || '').trim();
    const productVal = (newDr.product || newDr.productName || '').trim();
    const brandVal = (newDr.brand || '').trim();
    const invoiceNoVal = (newDr.invoiceNo || '').trim();
    const truckNoVal = (newDr.truckNo || (Array.isArray(newDr.truckNumbers) ? newDr.truckNumbers.filter(Boolean).join(', ') : '') || '').trim();
    const cleanNewTruck = cleanId(truckNoVal);
    const cleanOldTruck = cleanId(oldDr.truckNo);

    try {
        // ─── 1. DOWNSTREAM: Update matching Cost of Goods ───────────────────
        const cogDocs = await CostOfGoods.find({});
        for (const doc of cogDocs) {
            if (visited.cogs.has(String(doc._id))) continue;

            const cog = getDecrypted(doc);
            if (!cog) continue;

            const cogDrRefId = String(cog.dealReceiveRefId || '').trim();
            const cogDrIdClean = cleanId(cog.dealReceiveId);
            const cogInvClean = cleanId(cog.invoiceNo);
            const drLcClean = cleanId(newDr._lcNo || newDr.lcNo || newDr._lcInfo?.lcNo || oldDr._lcNo || oldDr.lcNo || '');
            const cogLcClean = cleanId(cog.lcNo);
            const belongsToOtherDr =
                (cogDrRefId && normDrId && cogDrRefId !== normDrId) ||
                (cogDrIdClean && cleanNewRecId && cogDrIdClean !== cleanNewRecId);
            const lcCompatible = !drLcClean || !cogLcClean || drLcClean === cogLcClean;

            const isMatchingCog =
                (normDrId && cogDrRefId && cogDrRefId === normDrId) ||
                (cleanNewRecId && cogDrIdClean && cogDrIdClean === cleanNewRecId) ||
                (cleanOldRecId && cogDrIdClean && cogDrIdClean === cleanOldRecId) ||
                (!belongsToOtherDr && lcCompatible && cleanOldInv && cogInvClean && cogInvClean === cleanOldInv && (!supplierVal || normalize(cog.supplier) === normalize(supplierVal)));

            if (!isMatchingCog) continue;

            visited.cogs.add(String(doc._id));
            const oldCogData = { ...cog };
            let cogModified = false;

            if (normDrId && cog.dealReceiveRefId !== normDrId) {
                cog.dealReceiveRefId = normDrId;
                cogModified = true;
            }

            const targetDrId = newDr.receiveId || oldDr.receiveId;
            if (targetDrId && cog.dealReceiveId !== targetDrId) {
                cog.dealReceiveId = targetDrId;
                cogModified = true;
            }

            if (supplierVal && cog.supplier !== supplierVal) {
                cog.supplier = supplierVal;
                cogModified = true;
            }

            if (productVal && cog.product !== productVal) {
                cog.product = productVal;
                cogModified = true;
            }

            if (brandVal !== undefined && cog.brand !== brandVal) {
                cog.brand = brandVal;
                cogModified = true;
            }

            if (invoiceNoVal && cog.invoiceNo !== invoiceNoVal) {
                cog.invoiceNo = invoiceNoVal;
                cogModified = true;
            }

            if (truckNoVal && cog.truckNo !== truckNoVal) {
                cog.truckNo = truckNoVal;
                cogModified = true;
            }

            if (newDr.quantity !== undefined && newDr.quantity !== '' && cog.quantity !== newDr.quantity) {
                cog.quantity = newDr.quantity;
                cogModified = true;
            }

            if (newDr.amount !== undefined && newDr.amount !== '' && cog.amount !== newDr.amount) {
                cog.amount = newDr.amount;
                cogModified = true;
            }

            if (newDr.indTruckFare !== undefined && cog.indTruckFare !== newDr.indTruckFare) {
                cog.indTruckFare = newDr.indTruckFare;
                cogModified = true;
            }

            if (newDr.truckChangeFare !== undefined && cog.truckChangeFare !== newDr.truckChangeFare) {
                cog.truckChangeFare = newDr.truckChangeFare;
                cogModified = true;
            }

            if (newDr.slofCf !== undefined && cog.slofCf !== newDr.slofCf) {
                cog.slofCf = newDr.slofCf;
                cogModified = true;
            }

            if (newDr.rebate !== undefined && cog.rebate !== newDr.rebate) {
                cog.rebate = newDr.rebate;
                cogModified = true;
            }

            if (newDr.rsToDollar !== undefined && newDr.rsToDollar !== '' && cog.rsToDollar !== newDr.rsToDollar) {
                cog.rsToDollar = newDr.rsToDollar;
                cogModified = true;
            }

            if (newDr.dollarRateBdt !== undefined && newDr.dollarRateBdt !== '' && cog.dollarRateBdt !== newDr.dollarRateBdt) {
                cog.dollarRateBdt = newDr.dollarRateBdt;
                cogModified = true;
            }

            if (newDr.cfOtherExpense !== undefined && cog.cfOtherExpense !== newDr.cfOtherExpense) {
                cog.cfOtherExpense = newDr.cfOtherExpense;
                cogModified = true;
            }

            if (newDr.country && cog.country !== newDr.country) {
                cog.country = newDr.country;
                cogModified = true;
            }

            if (newDr.date && cog.date !== newDr.date) {
                cog.date = newDr.date;
                cogModified = true;
            }

            if (newDr.exporter && !cog.exporter) {
                cog.exporter = newDr.exporter;
                cogModified = true;
            }

            const calc = calculateCostingValues(cog);
            const costingVal = newDr.costingKg !== undefined && newDr.costingKg !== '' ? newDr.costingKg : calc.costingKg;
            if (cog.costingKg !== costingVal) {
                cog.costingKg = costingVal;
                cogModified = true;
            }
            if (newDr.rateKg !== undefined && cog.rateKg !== newDr.rateKg) {
                cog.rateKg = newDr.rateKg;
                cogModified = true;
            }
            if (newDr.rateKgUsd !== undefined && cog.rateKgUsd !== newDr.rateKgUsd) {
                cog.rateKgUsd = newDr.rateKgUsd;
                cogModified = true;
            }
            if (newDr.rateKgBdt !== undefined && cog.rateKgBdt !== newDr.rateKgBdt) {
                cog.rateKgBdt = newDr.rateKgBdt;
                cogModified = true;
            }
            if (newDr.netBill !== undefined && cog.netBill !== newDr.netBill) {
                cog.netBill = newDr.netBill;
                cogModified = true;
            }
            if (newDr.totalBill !== undefined && cog.totalBill !== newDr.totalBill) {
                cog.totalBill = newDr.totalBill;
                cogModified = true;
            }
            if (newDr.rebateAmount !== undefined && cog.rebateAmount !== newDr.rebateAmount) {
                cog.rebateAmount = newDr.rebateAmount;
                cogModified = true;
            }

            if (cogModified) {
                await saveEncrypted(doc, cog);
                counts.costOfGoods++;
            }

            // Downstream to LC Receive (Stock)
            const subRes = await cascadeCostOfGoodsUpdate(doc._id, cog, oldCogData, { visited, skipDrUpstream: true });
            if (subRes && subRes.counts) {
                counts.stocks += subRes.counts.stocks || 0;
            }
        }

        // Direct fallback: Update Stock directly ONLY if BOTH lcNo and invoiceNo match
        // (NEVER match by invoiceNo alone across different LCs, since different LCs can share the same invoiceNo!)
        const cleanDrLc = cleanId(newDr._lcNo || newDr.lcNo || newDr._lcInfo?.lcNo || oldDr._lcNo || oldDr.lcNo || '');
        if (cleanDrLc && (cleanNewInv || cleanOldInv)) {
            const stockDocs = await Stock.find({});
            for (const doc of stockDocs) {
                if (visited.stocks.has(String(doc._id))) continue;

                const stock = getDecrypted(doc);
                if (!stock) continue;

                const stInvClean = cleanId(stock.invoiceNo);
                const stLcClean = cleanId(stock.lcNo);
                const lcCompatible = Boolean(cleanDrLc && stLcClean && stLcClean === cleanDrLc);
                const matchesInv = lcCompatible && (
                    (cleanNewInv && stInvClean && stInvClean === cleanNewInv) ||
                    (cleanOldInv && stInvClean && stInvClean === cleanOldInv)
                );
                let hasMatchingEntry = false;
                if (Array.isArray(stock.entries)) {
                    hasMatchingEntry = stock.entries.some(e => {
                        const eInv = cleanId(e.invoiceNo);
                        const eLc = cleanId(e.lcNo || stock.lcNo);
                        const eLcOk = Boolean(cleanDrLc && eLc && eLc === cleanDrLc);
                        return eLcOk && (
                            (cleanNewInv && eInv && eInv === cleanNewInv) ||
                            (cleanOldInv && eInv && eInv === cleanOldInv)
                        );
                    });
                }
                if (!matchesInv && !hasMatchingEntry) continue;

                visited.stocks.add(String(doc._id));
                let stockModified = false;
                if (matchesInv) {
                    if (invoiceNoVal && stock.invoiceNo !== invoiceNoVal) {
                        stock.invoiceNo = invoiceNoVal;
                        stockModified = true;
                    }
                    if (truckNoVal && stock.truckNo !== truckNoVal) {
                        stock.truckNo = truckNoVal;
                        stockModified = true;
                    }
                    if (productVal) {
                        if (stock.productName !== productVal) {
                            stock.productName = productVal;
                            stockModified = true;
                        }
                        if (stock.product && stock.product !== productVal) {
                            stock.product = productVal;
                            stockModified = true;
                        }
                    }
                    if (brandVal && stock.brand !== brandVal) {
                        stock.brand = brandVal;
                        stockModified = true;
                    }
                    if (newDr.quantity !== undefined && newDr.quantity !== '' && String(stock.invoiceQty) !== String(newDr.quantity)) {
                        stock.invoiceQty = String(newDr.quantity);
                        stockModified = true;
                    }
                    const costingVal = newDr.costingKg !== undefined && newDr.costingKg !== '' ? newDr.costingKg : calculateCostingValues(newDr).costingKg;
                    if (costingVal !== undefined && costingVal !== '' && String(stock.purchasedPrice) !== String(costingVal)) {
                        stock.purchasedPrice = String(costingVal);
                        stockModified = true;
                    }
                }

                if (Array.isArray(stock.entries)) {
                    const costingVal = newDr.costingKg !== undefined && newDr.costingKg !== '' ? newDr.costingKg : calculateCostingValues(newDr).costingKg;
                    stock.entries.forEach(entry => {
                        const eInv = cleanId(entry.invoiceNo);
                        const eLc = cleanId(entry.lcNo || stock.lcNo);
                        const eLcOk = Boolean(cleanDrLc && eLc && eLc === cleanDrLc);
                        if (eLcOk && ((cleanNewInv && eInv && eInv === cleanNewInv) || (cleanOldInv && eInv && eInv === cleanOldInv))) {
                            if (invoiceNoVal) entry.invoiceNo = invoiceNoVal;
                            if (truckNoVal) entry.truckNo = truckNoVal;
                            if (productVal) {
                                entry.productName = productVal;
                                if (entry.product) entry.product = productVal;
                            }
                            if (brandVal) entry.brand = brandVal;
                            if (newDr.quantity !== undefined && newDr.quantity !== '') entry.invoiceQty = String(newDr.quantity);
                            if (costingVal !== undefined && costingVal !== '') entry.purchasedPrice = String(costingVal);
                            stockModified = true;
                        }
                    });
                }

                if (stockModified) {
                    await saveEncrypted(doc, stock);
                    counts.stocks++;
                }
            }
        }

        // ─── 2. UPSTREAM: Update matching Purchase Deal (LCPurchase) ────────
        if (!context.skipDealUpstream) {
            const dealRefId = String(newDr.dealRefId || oldDr.dealRefId || '').trim();
            const pIdClean = cleanId(newDr.purchaseId || oldDr.purchaseId);

            if (dealRefId || pIdClean) {
                const dealDocs = await LCPurchase.find({});
                for (const dDoc of dealDocs) {
                    if (visited.deals.has(String(dDoc._id))) continue;

                    const deal = getDecrypted(dDoc);
                    if (!deal) continue;

                    const dIdStr = String(dDoc._id);
                    const dPIdClean = cleanId(deal.purchaseId);

                    const matchesDeal = (dealRefId && dIdStr === dealRefId) || (pIdClean && dPIdClean === pIdClean);
                    if (!matchesDeal) continue;

                    visited.deals.add(dIdStr);
                    let dealModified = false;

                    if (supplierVal && (deal.supplierName !== supplierVal || deal.supplier !== supplierVal)) {
                        deal.supplierName = supplierVal;
                        deal.supplier = supplierVal;
                        dealModified = true;
                    }

                    if (productVal && (deal.productName !== productVal || deal.product !== productVal)) {
                        deal.productName = productVal;
                        deal.product = productVal;
                        dealModified = true;
                    }

                    if (brandVal !== undefined && deal.brand !== brandVal) {
                        deal.brand = brandVal;
                        dealModified = true;
                    }

                    if (newDr.exporter && deal.exporter !== newDr.exporter) {
                        deal.exporter = newDr.exporter;
                        dealModified = true;
                    }

                    if (dealModified) {
                        await saveEncrypted(dDoc, deal);
                        counts.lcPurchases++;
                    }

                    await syncDealQuantitiesForDeal(dDoc._id, deal.purchaseId);
                }
            }

            // If this Deal Receive was reassigned from a different Purchase Deal, recalculate the OLD deal's quantities too
            const oldDealRefId = String(oldDr.dealRefId || '').trim();
            const oldPIdClean = cleanId(oldDr.purchaseId);
            if ((oldDealRefId && oldDealRefId !== dealRefId) || (oldPIdClean && oldPIdClean !== pIdClean)) {
                await syncDealQuantitiesForDeal(oldDealRefId, oldDr.purchaseId);
            }
        }
    } catch (err) {
        console.error('Error cascading Deal Receive update:', err);
    }

    return { status: 'success', counts };
}

/**
 * Cascades updates from Cost of Goods (CostOfGoods):
 * 1. DOWNSTREAM to LC Receive (Stock)
 * 2. UPSTREAM to Deal Receive (DealReceive) and Purchase Deal (LCPurchase) (VICE VERSA)
 *
 * @param {string} cogId - The _id of the Cost of Goods record
 * @param {Object} newCog - The updated Cost of Goods data
 * @param {Object} oldCog - The previous Cost of Goods data before update
 * @param {Object} context - Optional context to prevent circular cascading
 * @returns {Promise<Object>} Counts of updated documents in Stock, DealReceive, and LCPurchase
 */
async function cascadeCostOfGoodsUpdate(cogId, newCog = {}, oldCog = {}, context = {}) {
    const visited = context.visited || {
        deals: new Set(),
        drs: new Set(),
        cogs: new Set(),
        stocks: new Set()
    };

    if (cogId) visited.cogs.add(String(cogId));

    const counts = {
        stocks: 0,
        dealReceives: 0,
        lcPurchases: 0
    };

    if (!cogId && !newCog.invoiceNo && !oldCog.invoiceNo && !newCog.dealReceiveId && !newCog.dealReceiveRefId) {
        return { status: 'skipped', counts };
    }

    const normCogId = cogId ? String(cogId).trim() : '';
    const cleanNewInv = cleanId(newCog.invoiceNo);
    const cleanOldInv = cleanId(oldCog.invoiceNo);
    const cleanNewLc = cleanId(newCog.lcNo);
    const cleanOldLc = cleanId(oldCog.lcNo);

    const targetSupplier = (newCog.supplier || newCog.supplierName || '').trim();
    const targetProduct = (newCog.product || newCog.productName || '').trim();
    const targetBrand = (newCog.brand || '').trim();
    const targetInvoiceNo = (newCog.invoiceNo || '').trim();
    const targetTruckNo = (newCog.truckNo || '').trim();
    const targetPrice = newCog.costingKg !== undefined && newCog.costingKg !== null ? String(newCog.costingKg) : '';
    const targetQty = newCog.quantity !== undefined && newCog.quantity !== null ? String(newCog.quantity) : '';

    try {
        // ─── 1. DOWNSTREAM: Update matching Stock (LC Receive) ─────────────
        const stockDocs = await Stock.find({});
        for (const doc of stockDocs) {
            if (visited.stocks.has(String(doc._id))) continue;

            const stock = getDecrypted(doc);
            if (!stock) continue;

            const stMatchedCogId = String(stock.matchedCogId || '').trim();
            const stInvClean = cleanId(stock.invoiceNo);
            const stLcClean = cleanId(stock.lcNo);
            const lcMatchesNew = Boolean(cleanNewLc && stLcClean && stLcClean === cleanNewLc);
            const lcMatchesOld = Boolean(cleanOldLc && stLcClean && stLcClean === cleanOldLc);
            const stLcCompatible = (!cleanNewLc && !cleanOldLc) || !stLcClean || lcMatchesNew || lcMatchesOld;
            const stCogIdAvailable = !stMatchedCogId || !normCogId || stMatchedCogId === normCogId;

            const isMatchingStock =
                (normCogId && stMatchedCogId && stMatchedCogId === normCogId && stLcCompatible) ||
                (stCogIdAvailable && (
                    (cleanNewInv && stInvClean && stInvClean === cleanNewInv && lcMatchesNew) ||
                    (cleanOldInv && stInvClean && stInvClean === cleanOldInv && lcMatchesOld)
                ));

            let hasMatchingEntry = false;
            if (Array.isArray(stock.entries)) {
                hasMatchingEntry = stock.entries.some(e => {
                    const eCogId = String(e.matchedCogId || '').trim();
                    const eInv = cleanId(e.invoiceNo);
                    const eLc = cleanId(e.lcNo || stock.lcNo);
                    const eMatchesNewLc = Boolean(cleanNewLc && eLc && eLc === cleanNewLc);
                    const eMatchesOldLc = Boolean(cleanOldLc && eLc && eLc === cleanOldLc);
                    const eLcOk = (!cleanNewLc && !cleanOldLc) || !eLc || eMatchesNewLc || eMatchesOldLc;
                    const eCogAvailable = !eCogId || !normCogId || eCogId === normCogId;
                    return (normCogId && eCogId && eCogId === normCogId && eLcOk) ||
                           (eCogAvailable && (
                               (cleanNewInv && eInv && eInv === cleanNewInv && eMatchesNewLc) ||
                               (cleanOldInv && eInv && eInv === cleanOldInv && eMatchesOldLc)
                           ));
                });
            }

            if (!isMatchingStock && !hasMatchingEntry) continue;

            visited.stocks.add(String(doc._id));
            let stockModified = false;

            if (isMatchingStock) {
                if (normCogId && stock.matchedCogId !== normCogId) {
                    stock.matchedCogId = normCogId;
                    stockModified = true;
                }

                if (targetInvoiceNo && stock.invoiceNo !== targetInvoiceNo) {
                    stock.invoiceNo = targetInvoiceNo;
                    stockModified = true;
                }

                if (targetTruckNo && stock.truckNo !== targetTruckNo) {
                    stock.truckNo = targetTruckNo;
                    stockModified = true;
                }

                if (targetProduct) {
                    if (stock.productName !== targetProduct) {
                        stock.productName = targetProduct;
                        stockModified = true;
                    }
                    if (stock.product && stock.product !== targetProduct) {
                        stock.product = targetProduct;
                        stockModified = true;
                    }
                }

                if (targetBrand && stock.brand !== targetBrand) {
                    stock.brand = targetBrand;
                    stockModified = true;
                }

                if (targetPrice && String(stock.purchasedPrice) !== targetPrice) {
                    stock.purchasedPrice = targetPrice;
                    stockModified = true;
                }

                if (targetQty && String(stock.invoiceQty) !== targetQty) {
                    stock.invoiceQty = targetQty;
                    stockModified = true;
                }
            }

            if (Array.isArray(stock.entries)) {
                stock.entries.forEach(entry => {
                    const eCogId = String(entry.matchedCogId || '').trim();
                    const eInv = cleanId(entry.invoiceNo);
                    const eLc = cleanId(entry.lcNo || stock.lcNo);
                    const eMatchesNewLc = Boolean(cleanNewLc && eLc && eLc === cleanNewLc);
                    const eMatchesOldLc = Boolean(cleanOldLc && eLc && eLc === cleanOldLc);
                    const eLcOk = (!cleanNewLc && !cleanOldLc) || !eLc || eMatchesNewLc || eMatchesOldLc;
                    const eCogAvailable = !eCogId || !normCogId || eCogId === normCogId;
                    const eMatch = (normCogId && eCogId && eCogId === normCogId && eLcOk) ||
                                  (eCogAvailable && (
                                      (cleanNewInv && eInv && eInv === cleanNewInv && eMatchesNewLc) ||
                                      (cleanOldInv && eInv && eInv === cleanOldInv && eMatchesOldLc)
                                  ));
                    if (eMatch) {
                        if (normCogId) entry.matchedCogId = normCogId;
                        if (targetInvoiceNo) entry.invoiceNo = targetInvoiceNo;
                        if (targetTruckNo) entry.truckNo = targetTruckNo;
                        if (targetProduct) {
                            entry.productName = targetProduct;
                            if (entry.product) entry.product = targetProduct;
                        }
                        if (targetBrand) entry.brand = targetBrand;
                        if (targetPrice) entry.purchasedPrice = targetPrice;
                        if (targetQty) entry.invoiceQty = targetQty;
                        stockModified = true;
                    }
                });
            }

            if (stockModified) {
                await saveEncrypted(doc, stock);
                counts.stocks++;
            }
        }

        // ─── 2. UPSTREAM: Update matching Deal Receive (DealReceive) (VICE VERSA) ───
        if (!context.skipDrUpstream) {
            const targetDrRefId = String(newCog.dealReceiveRefId || oldCog.dealReceiveRefId || '').trim();
            const cleanTargetDrId = cleanId(newCog.dealReceiveId || oldCog.dealReceiveId);

            const drDocs = await DealReceive.find({});
            for (const doc of drDocs) {
                if (visited.drs.has(String(doc._id))) continue;

                const dr = getDecrypted(doc);
                if (!dr) continue;

                const drIdStr = String(doc._id);
                const drRecIdClean = cleanId(dr.receiveId);
                const drInvClean = cleanId(dr.invoiceNo);
                const drLcClean = cleanId(dr._lcNo || dr.lcNo || dr._lcInfo?.lcNo || '');
                const hasExplicitDrRef = Boolean(targetDrRefId || cleanTargetDrId);
                const drLcOk = !drLcClean || !cleanNewLc || drLcClean === cleanNewLc || (cleanOldLc && drLcClean === cleanOldLc);

                const isMatch =
                    (targetDrRefId && drIdStr === targetDrRefId) ||
                    (cleanTargetDrId && drRecIdClean === cleanTargetDrId) ||
                    (!hasExplicitDrRef && drLcOk && (
                        (cleanNewInv && drInvClean === cleanNewInv && (!targetSupplier || normalize(dr.supplier) === normalize(targetSupplier))) ||
                        (cleanOldInv && drInvClean === cleanOldInv && (!targetSupplier || normalize(dr.supplier) === normalize(targetSupplier)))
                    ));

                if (!isMatch) continue;

                visited.drs.add(drIdStr);
                let drModified = false;

                if (targetSupplier && (dr.supplier !== targetSupplier || dr.supplierName !== targetSupplier)) {
                    dr.supplier = targetSupplier;
                    dr.supplierName = targetSupplier;
                    drModified = true;
                }

                if (targetProduct && (dr.product !== targetProduct || dr.productName !== targetProduct)) {
                    dr.product = targetProduct;
                    dr.productName = targetProduct;
                    drModified = true;
                }

                if (targetBrand !== undefined && dr.brand !== targetBrand) {
                    dr.brand = targetBrand;
                    drModified = true;
                }

                if (targetInvoiceNo && dr.invoiceNo !== targetInvoiceNo) {
                    dr.invoiceNo = targetInvoiceNo;
                    drModified = true;
                }

                if (targetTruckNo && isVehiclePlate(targetTruckNo) && dr.truckNo !== targetTruckNo) {
                    dr.truckNo = targetTruckNo;
                    if (Array.isArray(dr.truckNumbers)) {
                        dr.truckNumbers = targetTruckNo.split(',').map(s => s.trim()).filter(Boolean);
                    }
                    drModified = true;
                }

                if (newCog.quantity !== undefined && newCog.quantity !== '' && dr.quantity !== newCog.quantity) {
                    dr.quantity = newCog.quantity;
                    drModified = true;
                }

                if (newCog.amount !== undefined && newCog.amount !== '' && dr.amount !== newCog.amount) {
                    dr.amount = newCog.amount;
                    drModified = true;
                }

                if (newCog.indTruckFare !== undefined && dr.indTruckFare !== newCog.indTruckFare) {
                    dr.indTruckFare = newCog.indTruckFare;
                    drModified = true;
                }

                if (newCog.truckChangeFare !== undefined && dr.truckChangeFare !== newCog.truckChangeFare) {
                    dr.truckChangeFare = newCog.truckChangeFare;
                    drModified = true;
                }

                if (newCog.slofCf !== undefined && dr.slofCf !== newCog.slofCf) {
                    dr.slofCf = newCog.slofCf;
                    drModified = true;
                }

                if (newCog.rebate !== undefined && dr.rebate !== newCog.rebate) {
                    dr.rebate = newCog.rebate;
                    drModified = true;
                }

                if (newCog.rsToDollar !== undefined && newCog.rsToDollar !== '' && dr.rsToDollar !== newCog.rsToDollar) {
                    dr.rsToDollar = newCog.rsToDollar;
                    drModified = true;
                }

                if (newCog.dollarRateBdt !== undefined && newCog.dollarRateBdt !== '' && dr.dollarRateBdt !== newCog.dollarRateBdt) {
                    dr.dollarRateBdt = newCog.dollarRateBdt;
                    drModified = true;
                }

                if (newCog.cfOtherExpense !== undefined && dr.cfOtherExpense !== newCog.cfOtherExpense) {
                    dr.cfOtherExpense = newCog.cfOtherExpense;
                    drModified = true;
                }

                if (newCog.country && dr.country !== newCog.country) {
                    dr.country = newCog.country;
                    drModified = true;
                }

                if (newCog.date && dr.date !== newCog.date) {
                    dr.date = newCog.date;
                    drModified = true;
                }

                if (newCog.exporter && dr.exporter !== newCog.exporter) {
                    dr.exporter = newCog.exporter;
                    drModified = true;
                }

                const calc = calculateCostingValues(dr);
                const costingVal = newCog.costingKg !== undefined && newCog.costingKg !== '' ? newCog.costingKg : calc.costingKg;
                if (dr.costingKg !== costingVal) {
                    dr.costingKg = costingVal;
                    drModified = true;
                }
                if (newCog.rateKg !== undefined && dr.rateKg !== newCog.rateKg) {
                    dr.rateKg = newCog.rateKg;
                    drModified = true;
                }
                if (newCog.rateKgUsd !== undefined && dr.rateKgUsd !== newCog.rateKgUsd) {
                    dr.rateKgUsd = newCog.rateKgUsd;
                    drModified = true;
                }
                if (newCog.rateKgBdt !== undefined && dr.rateKgBdt !== newCog.rateKgBdt) {
                    dr.rateKgBdt = newCog.rateKgBdt;
                    drModified = true;
                }
                if (newCog.netBill !== undefined && dr.netBill !== newCog.netBill) {
                    dr.netBill = newCog.netBill;
                    drModified = true;
                }
                if (newCog.totalBill !== undefined && dr.totalBill !== newCog.totalBill) {
                    dr.totalBill = newCog.totalBill;
                    drModified = true;
                }
                if (newCog.rebateAmount !== undefined && dr.rebateAmount !== newCog.rebateAmount) {
                    dr.rebateAmount = newCog.rebateAmount;
                    drModified = true;
                }

                if (drModified) {
                    await saveEncrypted(doc, dr);
                    counts.dealReceives++;
                }

                // ─── 3. UPSTREAM: From Deal Receive to Purchase Deal (LCPurchase) ───
                const dealRefId = String(dr.dealRefId || '').trim();
                const pIdClean = cleanId(dr.purchaseId);

                if (dealRefId || pIdClean) {
                    const dealDocs = await LCPurchase.find({});
                    for (const dDoc of dealDocs) {
                        if (visited.deals.has(String(dDoc._id))) continue;

                        const deal = getDecrypted(dDoc);
                        if (!deal) continue;

                        const dIdStr = String(dDoc._id);
                        const dPIdClean = cleanId(deal.purchaseId);

                        const matchesDeal = (dealRefId && dIdStr === dealRefId) || (pIdClean && dPIdClean === pIdClean);
                        if (!matchesDeal) continue;

                        visited.deals.add(dIdStr);
                        let dealModified = false;

                        if (targetSupplier && (deal.supplierName !== targetSupplier || deal.supplier !== targetSupplier)) {
                            deal.supplierName = targetSupplier;
                            deal.supplier = targetSupplier;
                            dealModified = true;
                        }

                        if (targetProduct && (deal.productName !== targetProduct || deal.product !== targetProduct)) {
                            deal.productName = targetProduct;
                            deal.product = targetProduct;
                            dealModified = true;
                        }

                        if (targetBrand !== undefined && deal.brand !== targetBrand) {
                            deal.brand = targetBrand;
                            dealModified = true;
                        }

                        if (newCog.exporter && deal.exporter !== newCog.exporter) {
                            deal.exporter = newCog.exporter;
                            dealModified = true;
                        }

                        if (dealModified) {
                            await saveEncrypted(dDoc, deal);
                            counts.lcPurchases++;
                        }

                        await syncDealQuantitiesForDeal(dDoc._id, deal.purchaseId);
                    }
                }
            }
        }
    } catch (err) {
        console.error('Error cascading Cost of Goods update:', err);
    }

    return { status: 'success', counts };
}

/**
 * Cascades changes from Stock (LC Receive) upstream to Cost of Goods, Deal Receive, and Purchase Deal (LCPurchase).
 *
 * @param {string} stockId - MongoDB _id of the Stock document being updated
 * @param {Object} newStock - Newly submitted or updated Stock data
 * @param {Object} oldStock - Previous Stock data before update
 * @param {Object} [context] - Context tracking visited IDs to prevent cycles
 * @returns {Promise<Object>} Counts of updated documents in CostOfGoods, DealReceive, and LCPurchase
 */
async function cascadeStockUpdate(stockId, newStock = {}, oldStock = {}, context = {}) {
    const visited = context.visited || {
        deals: new Set(),
        drs: new Set(),
        cogs: new Set(),
        stocks: new Set()
    };

    if (stockId) visited.stocks.add(String(stockId));

    const counts = {
        costOfGoods: 0,
        dealReceives: 0,
        lcPurchases: 0
    };

    if (!stockId && !newStock.invoiceNo && !oldStock.invoiceNo && !newStock.matchedCogId && !oldStock.matchedCogId) {
        return { status: 'skipped', counts };
    }

    try {
        const entries = [];
        if (Array.isArray(newStock.entries) && newStock.entries.length > 0) {
            newStock.entries.forEach(e => entries.push({ ...e, lcNo: e.lcNo || newStock.lcNo }));
        } else if (Array.isArray(newStock.productEntries) && newStock.productEntries.length > 0) {
            newStock.productEntries.forEach(pe => {
                if (Array.isArray(pe.brandEntries) && pe.brandEntries.length > 0) {
                    pe.brandEntries.forEach(be => {
                        entries.push({
                            ...be,
                            productName: pe.productName || newStock.productName,
                            truckNo: pe.truckNo || newStock.truckNo,
                            lcNo: be.lcNo || newStock.lcNo
                        });
                    });
                } else {
                    entries.push({
                        ...pe,
                        lcNo: newStock.lcNo
                    });
                }
            });
        } else {
            entries.push(newStock);
        }

        const oldInvoices = new Set();
        if (oldStock.invoiceNo) oldInvoices.add(cleanId(oldStock.invoiceNo));
        if (Array.isArray(oldStock.entries)) {
            oldStock.entries.forEach(e => { if (e.invoiceNo) oldInvoices.add(cleanId(e.invoiceNo)); });
        }
        if (Array.isArray(oldStock.productEntries)) {
            oldStock.productEntries.forEach(pe => {
                if (Array.isArray(pe.brandEntries)) {
                    pe.brandEntries.forEach(be => { if (be.invoiceNo) oldInvoices.add(cleanId(be.invoiceNo)); });
                }
            });
        }

        for (const entry of entries) {
            const entryCogId = String(entry.matchedCogId || newStock.matchedCogId || oldStock.matchedCogId || '').trim();
            const cleanEntryInv = cleanId(entry.invoiceNo);
            const cleanEntryLc = cleanId(entry.lcNo || newStock.lcNo);
            const cleanOldLc = cleanId(oldStock.lcNo);

            const targetInvoiceNo = (entry.invoiceNo || '').trim();
            const targetTruckNo = (entry.truckNo || newStock.truckNo || '').trim();
            const targetProduct = (entry.productName || entry.product || newStock.productName || newStock.product || '').trim();
            const targetBrand = (entry.brand || newStock.brand || '').trim();
            const targetPrice = entry.purchasedPrice !== undefined && entry.purchasedPrice !== '' 
                ? String(entry.purchasedPrice) 
                : (newStock.purchasedPrice !== undefined && newStock.purchasedPrice !== '' ? String(newStock.purchasedPrice) : '');
            const targetQty = entry.invoiceQty !== undefined && entry.invoiceQty !== '' 
                ? String(entry.invoiceQty) 
                : (entry.quantity !== undefined && entry.quantity !== '' ? String(entry.quantity) : (newStock.invoiceQty || newStock.quantity || ''));
            const targetLcNo = (entry.lcNo || newStock.lcNo || '').trim();
            const targetImporter = (newStock.importer || '').trim();
            const targetExporter = (newStock.exporter || '').trim();

            if (!entryCogId && !cleanEntryInv && oldInvoices.size === 0) continue;

            // ─── 1. UPSTREAM: Update Cost of Goods (CostOfGoods) ─────────────
            const cogDocs = await CostOfGoods.find({});
            const drIdsOwnedByOtherLcs = new Set();
            const drReceiveIdsOwnedByOtherLcs = new Set();
            let matchedAnyCogForEntry = false;

            for (const cDoc of cogDocs) {
                const cogPre = getDecrypted(cDoc);
                if (cogPre) {
                    const cLc = cleanId(cogPre.lcNo);
                    if (cleanEntryLc && cLc && cLc !== cleanEntryLc) {
                        if (cogPre.dealReceiveRefId) drIdsOwnedByOtherLcs.add(String(cogPre.dealReceiveRefId).trim());
                        if (cogPre.dealReceiveId) drReceiveIdsOwnedByOtherLcs.add(cleanId(cogPre.dealReceiveId));
                    }
                }
            }

            for (const cDoc of cogDocs) {
                if (visited.cogs.has(String(cDoc._id))) continue;

                const cog = getDecrypted(cDoc);
                if (!cog) continue;

                const cogIdStr = String(cDoc._id);
                const cogInvClean = cleanId(cog.invoiceNo);
                const cogLcClean = cleanId(cog.lcNo);
                const cogLcMatchesEntry = Boolean(cleanEntryLc && cogLcClean && cogLcClean === cleanEntryLc);
                const cogLcMatchesOld = Boolean(cleanOldLc && cogLcClean && cogLcClean === cleanOldLc);
                const cogLcCompatible = (!cleanEntryLc && !cleanOldLc) || !cogLcClean || cogLcMatchesEntry || cogLcMatchesOld;

                const matchesCog =
                    (entryCogId && cogIdStr === entryCogId && cogLcCompatible) ||
                    (cleanEntryInv && cogInvClean && cogInvClean === cleanEntryInv && cogLcMatchesEntry) ||
                    (cogInvClean && oldInvoices.has(cogInvClean) && (cogLcMatchesOld || cogLcMatchesEntry));

                if (!matchesCog) continue;

                matchedAnyCogForEntry = true;
                visited.cogs.add(cogIdStr);
                let cogModified = false;

                if (targetLcNo && cog.lcNo !== targetLcNo && (!cogLcClean || cogLcClean === cleanEntryLc || cogLcClean === cleanOldLc)) {
                    cog.lcNo = targetLcNo;
                    cogModified = true;
                }
                if (targetInvoiceNo && cog.invoiceNo !== targetInvoiceNo) {
                    cog.invoiceNo = targetInvoiceNo;
                    cogModified = true;
                }
                if (targetTruckNo && isVehiclePlate(targetTruckNo) && cog.truckNo !== targetTruckNo) {
                    cog.truckNo = targetTruckNo;
                    cogModified = true;
                }
                if (targetProduct && (cog.product !== targetProduct || cog.productName !== targetProduct)) {
                    cog.product = targetProduct;
                    cog.productName = targetProduct;
                    cogModified = true;
                }
                if (targetBrand && cog.brand !== targetBrand) {
                    cog.brand = targetBrand;
                    cogModified = true;
                }
                if (targetQty && String(cog.quantity) !== String(targetQty)) {
                    cog.quantity = String(targetQty);
                    cogModified = true;
                }
                if (targetPrice && String(cog.costingKg) !== targetPrice) {
                    cog.costingKg = parseFloat(targetPrice) || targetPrice;
                    cogModified = true;
                }
                if (targetImporter && cog.importer !== targetImporter) {
                    cog.importer = targetImporter;
                    cogModified = true;
                }
                if (targetExporter && cog.exporter !== targetExporter) {
                    cog.exporter = targetExporter;
                    cogModified = true;
                }

                if (cogModified) {
                    await saveEncrypted(cDoc, cog);
                    counts.costOfGoods++;
                }

                // ─── 2. UPSTREAM: Update Deal Receive from COG ─────────────
                const targetDrRefId = String(cog.dealReceiveRefId || '').trim();
                const cleanTargetDrId = cleanId(cog.dealReceiveId);

                const drDocs = await DealReceive.find({});
                for (const dDoc of drDocs) {
                    if (visited.drs.has(String(dDoc._id))) continue;

                    const dr = getDecrypted(dDoc);
                    if (!dr) continue;

                    const drIdStr = String(dDoc._id);
                    const drRecIdClean = cleanId(dr.receiveId);
                    const drInvClean = cleanId(dr.invoiceNo);
                    const hasExplicitDrRef = Boolean(targetDrRefId || cleanTargetDrId);
                    const drLcClean = cleanId(dr._lcNo || dr.lcNo || dr._lcInfo?.lcNo || '');
                    const drLcOk = !drLcClean || !cleanEntryLc || drLcClean === cleanEntryLc;

                    const matchesDr =
                        (targetDrRefId && drIdStr === targetDrRefId) ||
                        (cleanTargetDrId && drRecIdClean === cleanTargetDrId) ||
                        (!hasExplicitDrRef && drLcOk && !drIdsOwnedByOtherLcs.has(drIdStr) && !(drRecIdClean && drReceiveIdsOwnedByOtherLcs.has(drRecIdClean)) && (
                            (cleanEntryInv && drInvClean && drInvClean === cleanEntryInv && (!cog.supplier || !dr.supplier || normalize(cog.supplier) === normalize(dr.supplier))) ||
                            (drInvClean && oldInvoices.has(drInvClean) && (!cog.supplier || !dr.supplier || normalize(cog.supplier) === normalize(dr.supplier)))
                        ));

                    if (!matchesDr) continue;

                    visited.drs.add(drIdStr);
                    let drModified = false;

                    if (targetInvoiceNo && dr.invoiceNo !== targetInvoiceNo) {
                        dr.invoiceNo = targetInvoiceNo;
                        drModified = true;
                    }
                    if (targetTruckNo && isVehiclePlate(targetTruckNo) && dr.truckNo !== targetTruckNo) {
                        dr.truckNo = targetTruckNo;
                        if (Array.isArray(dr.truckNumbers)) {
                            dr.truckNumbers = targetTruckNo.split(',').map(s => s.trim()).filter(Boolean);
                        }
                        drModified = true;
                    }
                    if (targetProduct && (dr.product !== targetProduct || dr.productName !== targetProduct)) {
                        dr.product = targetProduct;
                        dr.productName = targetProduct;
                        drModified = true;
                    }
                    if (targetBrand && dr.brand !== targetBrand) {
                        dr.brand = targetBrand;
                        drModified = true;
                    }
                    if (targetQty && String(dr.quantity) !== String(targetQty)) {
                        dr.quantity = String(targetQty);
                        drModified = true;
                    }
                    if (targetPrice && String(dr.costingKg) !== targetPrice) {
                        dr.costingKg = parseFloat(targetPrice) || targetPrice;
                        drModified = true;
                    }
                    if (targetLcNo) {
                        if (dr._lcInfo && dr._lcInfo.lcNo !== targetLcNo) {
                            dr._lcInfo.lcNo = targetLcNo;
                            drModified = true;
                        }
                        if (dr._lcNo !== targetLcNo) {
                            dr._lcNo = targetLcNo;
                            drModified = true;
                        }
                    }
                    if (targetExporter && dr.exporter !== targetExporter) {
                        dr.exporter = targetExporter;
                        drModified = true;
                    }
                    if (targetImporter && dr.importer !== targetImporter) {
                        dr.importer = targetImporter;
                        drModified = true;
                    }

                    if (drModified) {
                        await saveEncrypted(dDoc, dr);
                        counts.dealReceives++;
                    }

                    // ─── 3. UPSTREAM: Update Purchase Deal (LCPurchase) ────────
                    const dealRefId = String(dr.dealRefId || '').trim();
                    const pIdClean = cleanId(dr.purchaseId);

                    if (dealRefId || pIdClean) {
                        const dealDocs = await LCPurchase.find({});
                        for (const dealDoc of dealDocs) {
                            if (visited.deals.has(String(dealDoc._id))) continue;

                            const deal = getDecrypted(dealDoc);
                            if (!deal) continue;

                            const dealIdStr = String(dealDoc._id);
                            const dPIdClean = cleanId(deal.purchaseId);

                            const matchesDeal =
                                (dealRefId && dealIdStr === dealRefId) ||
                                (pIdClean && dPIdClean === pIdClean);

                            if (!matchesDeal) continue;

                            visited.deals.add(dealIdStr);
                            let dealModified = false;

                            if (targetProduct && (deal.productName !== targetProduct || deal.product !== targetProduct)) {
                                deal.productName = targetProduct;
                                deal.product = targetProduct;
                                dealModified = true;
                            }
                            if (targetBrand && deal.brand !== targetBrand) {
                                deal.brand = targetBrand;
                                dealModified = true;
                            }
                            if (targetExporter && deal.exporter !== targetExporter) {
                                deal.exporter = targetExporter;
                                dealModified = true;
                            }

                            if (dealModified) {
                                await saveEncrypted(dealDoc, deal);
                                counts.lcPurchases++;
                            }

                            await syncDealQuantitiesForDeal(dealDoc._id, deal.purchaseId);
                        }
                    }
                }
            }

            // Fallback: ONLY if no COG was found/linked, check DealReceive directly (and never touch DealReceives owned by another LC)
            if (!matchedAnyCogForEntry) {
            const remainingDrDocs = await DealReceive.find({});
            for (const dDoc of remainingDrDocs) {
                if (visited.drs.has(String(dDoc._id))) continue;

                const dr = getDecrypted(dDoc);
                if (!dr) continue;

                const drIdStr = String(dDoc._id);
                const drRecIdClean = cleanId(dr.receiveId);
                if (drIdsOwnedByOtherLcs.has(drIdStr) || (drRecIdClean && drReceiveIdsOwnedByOtherLcs.has(drRecIdClean))) continue;

                const drLcClean = cleanId(dr._lcNo || dr.lcNo || dr._lcInfo?.lcNo || '');
                if (cleanEntryLc && drLcClean && drLcClean !== cleanEntryLc) continue;

                const drInvClean = cleanId(dr.invoiceNo);
                const matchesDr = (cleanEntryInv && drInvClean && drInvClean === cleanEntryInv) ||
                                  (drInvClean && oldInvoices.has(drInvClean));

                if (!matchesDr) continue;

                visited.drs.add(String(dDoc._id));
                let drModified = false;

                if (targetInvoiceNo && dr.invoiceNo !== targetInvoiceNo) {
                    dr.invoiceNo = targetInvoiceNo;
                    drModified = true;
                }
                if (targetTruckNo && isVehiclePlate(targetTruckNo) && dr.truckNo !== targetTruckNo) {
                    dr.truckNo = targetTruckNo;
                    if (Array.isArray(dr.truckNumbers)) dr.truckNumbers = targetTruckNo.split(',').map(s => s.trim()).filter(Boolean);
                    drModified = true;
                }
                if (targetProduct && (dr.product !== targetProduct || dr.productName !== targetProduct)) {
                    dr.product = targetProduct;
                    dr.productName = targetProduct;
                    drModified = true;
                }
                if (targetBrand && dr.brand !== targetBrand) {
                    dr.brand = targetBrand;
                    drModified = true;
                }
                if (targetQty && String(dr.quantity) !== String(targetQty)) {
                    dr.quantity = String(targetQty);
                    drModified = true;
                }
                if (targetPrice && String(dr.costingKg) !== targetPrice) {
                    dr.costingKg = parseFloat(targetPrice) || targetPrice;
                    drModified = true;
                }
                if (targetLcNo) {
                    if (dr._lcInfo && dr._lcInfo.lcNo !== targetLcNo) {
                        dr._lcInfo.lcNo = targetLcNo;
                        drModified = true;
                    }
                    if (dr._lcNo !== targetLcNo) {
                        dr._lcNo = targetLcNo;
                        drModified = true;
                    }
                }
                if (targetExporter && dr.exporter !== targetExporter) {
                    dr.exporter = targetExporter;
                    drModified = true;
                }
                if (targetImporter && dr.importer !== targetImporter) {
                    dr.importer = targetImporter;
                    drModified = true;
                }

                if (drModified) {
                    await saveEncrypted(dDoc, dr);
                    counts.dealReceives++;
                }

                const dealRefId = String(dr.dealRefId || '').trim();
                const pIdClean = cleanId(dr.purchaseId);
                if (dealRefId || pIdClean) {
                    const dealDocs = await LCPurchase.find({});
                    for (const dealDoc of dealDocs) {
                        if (visited.deals.has(String(dealDoc._id))) continue;
                        const deal = getDecrypted(dealDoc);
                        if (!deal) continue;
                        const matchesDeal = (dealRefId && String(dealDoc._id) === dealRefId) || (pIdClean && cleanId(deal.purchaseId) === pIdClean);
                        if (!matchesDeal) continue;

                        visited.deals.add(String(dealDoc._id));
                        let dealModified = false;
                        if (targetProduct && (deal.productName !== targetProduct || deal.product !== targetProduct)) {
                            deal.productName = targetProduct;
                            deal.product = targetProduct;
                            dealModified = true;
                        }
                        if (targetBrand && deal.brand !== targetBrand) {
                            deal.brand = targetBrand;
                            dealModified = true;
                        }
                        if (targetExporter && deal.exporter !== targetExporter) {
                            deal.exporter = targetExporter;
                            dealModified = true;
                        }
                        if (dealModified) {
                            await saveEncrypted(dealDoc, deal);
                            counts.lcPurchases++;
                        }
                        await syncDealQuantitiesForDeal(dealDoc._id, deal.purchaseId);
                    }
                }
            }
            }
        }
    } catch (err) {
        console.error('Error cascading Stock (LC Receive) update:', err);
    }

    return { status: 'success', counts };
}

/**
 * Safe no-op to prevent any bulk modification of historical data.
 */
async function syncAllPurchaseDealCascades() {
    return {
        dealReceives: 0,
        costOfGoods: 0,
        stocks: 0,
        lcPurchases: 0
    };
}

module.exports = {
    cascadePurchaseDealUpdate,
    cascadeDealReceiveUpdate,
    cascadeCostOfGoodsUpdate,
    cascadeStockUpdate,
    syncDealQuantitiesForDeal,
    syncAllPurchaseDealCascades
};
