/**
 * One-time safe repair script for Stock records corrupted by truckNo-only cascading
 * from Deal Receive / COG invoice 1486.
 *
 * Usage (from `server/` directory):
 *   node scripts/repairInvoice1486Stocks.js --dry-run   # Preview only (no DB writes)
 *   node scripts/repairInvoice1486Stocks.js --apply     # Apply repairs to DB
 */

const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../.env') });
const mongoose = require('mongoose');
const Stock = require('../src/models/Stock');
const CostOfGoods = require('../src/models/CostOfGoods');
const { encryptData, decryptRecordWithUnwrap } = require('../src/utils/encryption');

const APPLY = process.argv.includes('--apply');
const clean = (s) => (s || '').toString().replace(/[^a-zA-Z0-9]/g, '').toLowerCase();

function daysBetween(d1, d2) {
    if (!d1 || !d2) return Infinity;
    const t1 = new Date(d1).getTime();
    const t2 = new Date(d2).getTime();
    if (Number.isNaN(t1) || Number.isNaN(t2)) return Infinity;
    return Math.abs(t1 - t2) / (1000 * 60 * 60 * 24);
}

async function run() {
    const uri = process.env.MONGO_URI || process.env.MONGODB_URI;
    if (!uri) {
        console.error('Error: MONGO_URI / MONGODB_URI not found in server/.env');
        process.exit(1);
    }

    await mongoose.connect(uri);
    console.log(`Connected to MongoDB. Mode: ${APPLY ? 'APPLY (writing changes)' : 'DRY-RUN (preview only)'}\n`);

    const cogDocs = await CostOfGoods.find({});
    const cogById = new Map();
    const allCogs = [];
    for (const doc of cogDocs) {
        const dec = decryptRecordWithUnwrap(doc.data);
        if (!dec) continue;
        const rec = { ...dec, _id: String(doc._id) };
        cogById.set(rec._id, rec);
        allCogs.push(rec);
    }

    const stockDocs = await Stock.find({});
    let foundCount = 0;
    let repairedCount = 0;

    for (const doc of stockDocs) {
        const st = decryptRecordWithUnwrap(doc.data);
        if (!st) continue;

        if (clean(st.invoiceNo) !== '1486') continue;

        // Skip the genuine 2026-11-29 invoice 1486 entry
        if (st.date === '2026-11-29' && clean(st.lcNo) === '087326010924' && String(st.truckNo).trim() === '2') {
            console.log(`[SKIP genuine 1486] ${doc._id} | ${st.date} | LC:${st.lcNo} | TRK:${st.truckNo}`);
            continue;
        }

        // Strategy 1: matchedCogId still points to the original non-1486 COG
        let sourceCog = null;
        if (st.matchedCogId && cogById.has(String(st.matchedCogId))) {
            const candidate = cogById.get(String(st.matchedCogId));
            if (clean(candidate.invoiceNo) !== '1486') {
                sourceCog = candidate;
            }
        }

        // Strategy 2: Find original COG by matching (lcNo + truckNo) with closest date (<= 5 days)
        if (!sourceCog) {
            const stLc = clean(st.lcNo);
            const stTrk = clean(st.truckNo);
            const candidates = allCogs
                .filter(c => clean(c.invoiceNo) !== '1486' && clean(c.lcNo) === stLc && clean(c.truckNo) === stTrk)
                .map(c => ({ cog: c, diffDays: daysBetween(st.date, c.date) }))
                .filter(x => x.diffDays <= 5)
                .sort((a, b) => a.diffDays - b.diffDays);

            if (candidates.length > 0) {
                sourceCog = candidates[0].cog;
            }
        }

        if (!sourceCog) {
            console.warn(`[UNMATCHED] ${doc._id} | ${st.date} | LC:${st.lcNo} | TRK:${st.truckNo} — manual review needed`);
            continue;
        }

        foundCount++;
        const newPrice = sourceCog.costingKg !== undefined && sourceCog.costingKg !== null
            ? String(sourceCog.costingKg)
            : st.purchasedPrice;

        console.log(
            `[${APPLY ? 'REPAIR' : 'WOULD REPAIR'}] ${doc._id} (${st.date}, LC:${st.lcNo}, TRK:${st.truckNo})\n` +
            `   INV:   ${st.invoiceNo}  ->  ${sourceCog.invoiceNo}\n` +
            `   BRAND: ${st.brand}  ->  ${sourceCog.brand}\n` +
            `   PRICE: ${st.purchasedPrice}  ->  ${newPrice}\n` +
            `   COG:   ${st.matchedCogId}  ->  ${sourceCog._id}`
        );

        if (APPLY) {
            st.invoiceNo = sourceCog.invoiceNo;
            st.brand = sourceCog.brand;
            st.purchasedPrice = newPrice;
            st.matchedCogId = sourceCog._id;
            doc.data = encryptData(st);
            await doc.save();
            repairedCount++;
        }
    }

    // Also fix any October LC 087326010860 TULSI HATA COG/Stock wrongly linked to DR0022
    for (const cogDoc of cogDocs) {
        const cog = decryptRecordWithUnwrap(cogDoc.data);
        if (!cog) continue;
        if (clean(cog.lcNo) === '087326010860' && clean(cog.dealReceiveId) === 'dr0022') {
            console.log(`[${APPLY ? 'UNLINK COG' : 'WOULD UNLINK COG'}] ${cogDoc._id} (LC 087326010860 wrongly linked to DR0022) -> TULSI HATA / TFMPL26270403`);
            if (APPLY) {
                cog.date = '2026-10-28';
                cog.invoiceNo = 'TFMPL26270403';
                cog.truckNo = 'WB59B2399';
                cog.brand = 'TULSI HATA';
                cog.costingKg = 44.500172047895006;
                cog.dealReceiveId = '';
                cog.dealReceiveRefId = '';
                cogDoc.data = encryptData(cog);
                await cogDoc.save();
            }
            for (const stDoc of stockDocs) {
                const st = decryptRecordWithUnwrap(stDoc.data);
                if (!st) continue;
                if (String(st.matchedCogId || '') === String(cogDoc._id) || (st.date === '2026-10-29' && clean(st.lcNo) === '087326010860' && Number(st.packet) === 647.5)) {
                    console.log(`   [${APPLY ? 'RESTORE STOCK' : 'WOULD RESTORE STOCK'}] ${stDoc._id} (2026-10-29, 647.5 pkts) -> TULSI HATA / TFMPL26270403 / WB59B2399`);
                    if (APPLY) {
                        st.invoiceNo = 'TFMPL26270403';
                        st.truckNo = 'WB59B2399';
                        st.brand = 'TULSI HATA';
                        st.purchasedPrice = '44.500172047895006';
                        st.matchedCogId = String(cogDoc._id);
                        stDoc.data = encryptData(st);
                        await stDoc.save();
                    }
                }
            }
        }
    }

    console.log(`\nSummary: ${foundCount} corrupted stock record(s) found. ${APPLY ? `${repairedCount} repaired.` : 'Run with --apply to save changes.'}`);
    await mongoose.disconnect();
}

run().catch((err) => {
    console.error('Repair script failed:', err);
    process.exit(1);
});
