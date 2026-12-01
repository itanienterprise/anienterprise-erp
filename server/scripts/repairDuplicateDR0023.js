/**
 * Repairs the duplicate DR0023 caused by countDocuments()+1 after a delete:
 * 1. Restores the LCP0003 DR0023 record back to its original A ONE / North Bengal Trade entry.
 * 2. Renames the newer LCP0002 (HARIS CHANDRA PUR) DR0023 to the next unique DR ID (e.g. DR0024)
 *    and updates its matching CostOfGoods dealReceiveId.
 * 3. Restores LCP0003 supplier/brand if overwritten and syncs quantities for LCP0002 & LCP0003.
 *
 * Usage (from `server/` directory):
 *   node scripts/repairDuplicateDR0023.js --dry-run
 *   node scripts/repairDuplicateDR0023.js --apply
 */

const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../.env') });
const mongoose = require('mongoose');
const DealReceive = require('../src/models/DealReceive');
const CostOfGoods = require('../src/models/CostOfGoods');
const LCPurchase = require('../src/models/LCPurchase');
const { encryptData, decryptRecordWithUnwrap } = require('../src/utils/encryption');
const { syncDealQuantitiesForDeal } = require('../src/services/purchaseDealCascadeService');

const APPLY = process.argv.includes('--apply');
const clean = (s) => (s || '').toString().replace(/[^a-zA-Z0-9]/g, '').toLowerCase();

const ORIGINAL_DR0023_LCP0003 = {
    date: '2026-11-30',
    country: 'INDIA',
    purchaseId: 'LCP0003',
    trucks: 1,
    truckNumbers: ['WB61B5711'],
    importer: 'ANI ENTERPRISE',
    exporter: 'GANDHESWARI INTERNATIONAL',
    supplier: 'North Bengal Trade & Rolling Industries pvt Ltd',
    supplierName: 'North Bengal Trade & Rolling Industries pvt Ltd',
    invoiceNo: 'GST/26-27/1057',
    truckNo: 'WB61B5711',
    product: 'BRAN',
    productName: 'BRAN',
    brand: 'A ONE',
    quantity: '21012',
    amount: '661878',
    indTruckFare: '',
    truckChangeFare: '',
    slofCf: '10000',
    rebate: '',
    rebateAmount: 0,
    netBill: 671878,
    rateKg: 31.975918522748906,
    rsToDollar: '93',
    rateKgUsd: 0.34382708088977315,
    dollarRateBdt: '125.75',
    rateKgBdt: 43.23625542188898,
    cfOtherExpense: '1.55',
    costingKg: 44.786255421888974,
    totalBill: 671878,
    receiveId: 'DR0023'
};

async function run() {
    const uri = process.env.MONGO_URI || process.env.MONGODB_URI;
    if (!uri) {
        console.error('Error: MONGO_URI / MONGODB_URI not found');
        process.exit(1);
    }

    await mongoose.connect(uri);
    console.log(`Connected to MongoDB. Mode: ${APPLY ? 'APPLY' : 'DRY-RUN'}\n`);

    const drDocs = await DealReceive.find({});
    let maxDrNum = 0;
    const dr0023Docs = [];

    for (const doc of drDocs) {
        const dec = decryptRecordWithUnwrap(doc.data);
        if (!dec) continue;
        const m = String(dec.receiveId || '').trim().match(/^DR-?(\d+)$/i);
        if (m) {
            const n = parseInt(m[1], 10);
            if (n > maxDrNum) maxDrNum = n;
        }
        if (clean(dec.receiveId) === 'dr0023') {
            dr0023Docs.push({ doc, dec });
        }
    }

    console.log(`Found ${dr0023Docs.length} record(s) with receiveId = DR0023 (max existing DR#: ${maxDrNum})`);
    if (dr0023Docs.length < 2) {
        console.log('No duplicate DR0023 found — nothing to repair.');
        await mongoose.disconnect();
        return;
    }

    const nextDrId = `DR${String(maxDrNum + 1).padStart(4, '0')}`;
    const lcp0003Entry = dr0023Docs.find(x => clean(x.dec.purchaseId) === 'lcp0003');
    const lcp0002Entry = dr0023Docs.find(x => clean(x.dec.purchaseId) !== 'lcp0003');

    if (lcp0003Entry) {
        console.log(`[${APPLY ? 'RESTORE' : 'WOULD RESTORE'}] DR0023 (${lcp0003Entry.doc._id}, LCP0003) -> A ONE / North Bengal Trade / GST/26-27/1057 / WB61B5711 / 21,012 kg`);
        if (APPLY) {
            const restored = {
                ...lcp0003Entry.dec,
                ...ORIGINAL_DR0023_LCP0003
            };
            lcp0003Entry.doc.data = encryptData(restored);
            await lcp0003Entry.doc.save();
        }
    }

    if (lcp0002Entry) {
        console.log(`[${APPLY ? 'RENAME' : 'WOULD RENAME'}] Duplicate DR0023 (${lcp0002Entry.doc._id}, ${lcp0002Entry.dec.purchaseId}) -> ${nextDrId}`);
        if (APPLY) {
            const updated = { ...lcp0002Entry.dec, receiveId: nextDrId };
            lcp0002Entry.doc.data = encryptData(updated);
            await lcp0002Entry.doc.save();

            // Update matching CostOfGoods record for this LCP0002 entry to point to nextDrId
            const cogDocs = await CostOfGoods.find({});
            for (const cDoc of cogDocs) {
                const cog = decryptRecordWithUnwrap(cDoc.data);
                if (!cog) continue;
                const matchesNewDr =
                    String(cog.dealReceiveRefId || '') === String(lcp0002Entry.doc._id) ||
                    (clean(cog.dealReceiveId) === 'dr0023' && clean(cog.brand) === clean(lcp0002Entry.dec.brand));
                if (matchesNewDr) {
                    cog.dealReceiveId = nextDrId;
                    cog.dealReceiveRefId = String(lcp0002Entry.doc._id);
                    cDoc.data = encryptData(cog);
                    await cDoc.save();
                    console.log(`   [UPDATED COG] ${cDoc._id} dealReceiveId -> ${nextDrId}`);
                }
            }
        }
    }

    // Also restore LCP0003 supplier/brand if it was overwritten during the collision
    const lcpDocs = await LCPurchase.find({});
    for (const dDoc of lcpDocs) {
        const deal = decryptRecordWithUnwrap(dDoc.data);
        if (!deal) continue;
        const pid = clean(deal.purchaseId);
        if (pid === 'lcp0003') {
            const needsRestore =
                deal.brand !== 'A ONE' ||
                (deal.supplierName || deal.supplier) !== 'North Bengal Trade & Rolling Industries pvt Ltd';
            if (needsRestore) {
                console.log(`[${APPLY ? 'RESTORE DEAL' : 'WOULD RESTORE DEAL'}] LCP0003 (${dDoc._id}) -> North Bengal Trade & Rolling Industries pvt Ltd / A ONE`);
                if (APPLY) {
                    deal.supplier = 'North Bengal Trade & Rolling Industries pvt Ltd';
                    deal.supplierName = 'North Bengal Trade & Rolling Industries pvt Ltd';
                    deal.brand = 'A ONE';
                    dDoc.data = encryptData(deal);
                    await dDoc.save();
                }
            }
            if (APPLY) await syncDealQuantitiesForDeal(dDoc._id, deal.purchaseId);
        } else if (pid === 'lcp0002') {
            if (APPLY) await syncDealQuantitiesForDeal(dDoc._id, deal.purchaseId);
        }
    }

    console.log(`\nDone. ${APPLY ? 'Duplicate DR0023 repaired and LCP0002/LCP0003 synced.' : 'Run with --apply to save changes.'}`);
    await mongoose.disconnect();
}

run().catch((err) => {
    console.error('Failed:', err);
    process.exit(1);
});
