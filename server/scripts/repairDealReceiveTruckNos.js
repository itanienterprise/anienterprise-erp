/**
 * Recovers original vehicle plate numbers for Deal Receive & Cost of Goods records
 * whose truckNo was overwritten with a numeric truck count (e.g. "1", "2") by LC Receive.
 *
 * Usage (from `server/` directory):
 *   node scripts/repairDealReceiveTruckNos.js --dry-run   # Preview only
 *   node scripts/repairDealReceiveTruckNos.js --apply     # Apply repairs
 */

const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../.env') });
const mongoose = require('mongoose');
const DealReceive = require('../src/models/DealReceive');
const CostOfGoods = require('../src/models/CostOfGoods');
const Stock = require('../src/models/Stock');
const { encryptData, decryptRecordWithUnwrap } = require('../src/utils/encryption');

const APPLY = process.argv.includes('--apply');
const isNumericCount = (val) => /^\d{1,3}$/.test((val || '').toString().trim());
const isVehiclePlate = (val) => {
    const s = (val || '').toString().trim();
    return s.length >= 4 && !/^\d{1,3}$/.test(s);
};
const clean = (s) => (s || '').toString().replace(/[^a-zA-Z0-9]/g, '').toLowerCase();

async function run() {
    const uri = process.env.MONGO_URI || process.env.MONGODB_URI;
    if (!uri) {
        console.error('Error: MONGO_URI / MONGODB_URI not found');
        process.exit(1);
    }

    await mongoose.connect(uri);
    const db = mongoose.connection.db;
    console.log(`Connected to MongoDB. Mode: ${APPLY ? 'APPLY' : 'DRY-RUN'}\n`);

    const drDocs = await DealReceive.find({});
    const cogDocs = await CostOfGoods.find({});
    const stockDocs = await Stock.find({});

    let fixedDr = 0;
    let fixedCog = 0;
    let fixedStock = 0;

    // Build invoice -> valid vehicle plate map from DealReceive (after recovery) + CostOfGoods
    const invToPlate = new Map();

    for (const drDoc of drDocs) {
        const dr = decryptRecordWithUnwrap(drDoc.data);
        if (!dr) continue;

        const curTruck = (dr.truckNo || '').toString().trim();
        const curArrFirst = Array.isArray(dr.truckNumbers) ? (dr.truckNumbers[0] || '').toString().trim() : '';
        const invClean = clean(dr.invoiceNo);
        if (invClean && isVehiclePlate(curTruck)) {
            invToPlate.set(invClean, curTruck);
        }
        const needsFix = isNumericCount(curTruck) || (isNumericCount(curArrFirst) && !isVehiclePlate(curTruck));
        if (!needsFix) continue;

        const recId = (dr.receiveId || '').trim();
        let recoveredPlate = '';

        // 1. Check if truckNumbers still has a valid plate
        if (isVehiclePlate(curArrFirst)) {
            recoveredPlate = curArrFirst;
        }

        // 2. Recover from activitylogs ("User clicked \"DR0009 WB65B4845 LCP0001 ...\"")
        if (!recoveredPlate && recId) {
            const re = new RegExp(`\\b${recId}\\b`, 'i');
            const logs = await db.collection('activitylogs').find({ description: re }).toArray();
            for (const l of logs) {
                const desc = l.description || '';
                const m = desc.match(new RegExp(`"${recId}\\s+([A-Za-z0-9\\-/]+)`, 'i'));
                if (m && isVehiclePlate(m[1])) {
                    recoveredPlate = m[1].trim();
                    break;
                }
            }
        }

        if (!recoveredPlate) {
            console.warn(`[UNMATCHED] ${recId} (inv: ${dr.invoiceNo}, truckNo: "${curTruck}") — no plate found in activity logs`);
            continue;
        }

        if (invClean) invToPlate.set(invClean, recoveredPlate);

        console.log(`[${APPLY ? 'REPAIR DR' : 'WOULD REPAIR DR'}] ${recId} (inv: ${dr.invoiceNo}): "${curTruck}" -> "${recoveredPlate}"`);

        if (APPLY) {
            dr.truckNo = recoveredPlate;
            dr.truckNumbers = [recoveredPlate];
            drDoc.data = encryptData(dr);
            await drDoc.save();
            fixedDr++;
        }

        // Also restore matching CostOfGoods record if its truckNo is a numeric count
        const drIdStr = String(drDoc._id);
        const recIdClean = clean(recId);

        for (const cogDoc of cogDocs) {
            const cog = decryptRecordWithUnwrap(cogDoc.data);
            if (!cog) continue;
            const matches =
                (cog.dealReceiveRefId && String(cog.dealReceiveRefId) === drIdStr) ||
                (recIdClean && clean(cog.dealReceiveId) === recIdClean) ||
                (invClean && clean(cog.invoiceNo) === invClean);
            if (!matches) continue;
            if (!isNumericCount(cog.truckNo)) continue;

            console.log(`   [${APPLY ? 'REPAIR COG' : 'WOULD REPAIR COG'}] ${cogDoc._id} (inv: ${cog.invoiceNo}): "${cog.truckNo}" -> "${recoveredPlate}"`);
            if (APPLY) {
                cog.truckNo = recoveredPlate;
                cogDoc.data = encryptData(cog);
                await cogDoc.save();
                fixedCog++;
            }
        }
    }

    // Also restore matching Stock (LC Receive) records whose truckNo is a numeric count ("1", "2")
    for (const stDoc of stockDocs) {
        const st = decryptRecordWithUnwrap(stDoc.data);
        if (!st) continue;
        if (!isNumericCount(st.truckNo)) continue;
        const stInvClean = clean(st.invoiceNo);
        const plate = stInvClean ? invToPlate.get(stInvClean) : '';
        if (!plate) continue;

        console.log(`[${APPLY ? 'REPAIR STOCK' : 'WOULD REPAIR STOCK'}] ${stDoc._id} (${st.date}, inv: ${st.invoiceNo}): "${st.truckNo}" -> "${plate}"`);
        if (APPLY) {
            st.truckNo = plate;
            stDoc.data = encryptData(st);
            await stDoc.save();
            fixedStock++;
        }
    }

    console.log(`\nDone. ${APPLY ? `Repaired ${fixedDr} DealReceive(s), ${fixedCog} CostOfGoods, and ${fixedStock} Stock record(s).` : 'Run with --apply to save changes.'}`);
    await mongoose.disconnect();
}

run().catch((err) => {
    console.error('Failed:', err);
    process.exit(1);
});
