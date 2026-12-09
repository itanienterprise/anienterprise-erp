# 05. Cascade, Sync, Healing & Background Services

Because ANI Enterprise ERP stores most documents as denormalized, AES-encrypted JSON blobs across 51 collections, **referential integrity is maintained by dedicated Node.js services** in `server/src/services/` rather than SQL foreign keys. Any developer modifying entity names, brands, deals, sales, or LCs must understand how these services propagate changes.

---

## 1. Bidirectional Cascade Graph Overview

```mermaid
flowchart LR
    Prod[Product / Brand Edit] -->|brandCascadeService| All10[10 Collections:<br/>Stock, Warehouse, Sale, COG,<br/>Damage, Purchase, PurchaseReceive,<br/>Customer, StockBaseline, legacy stock]
    Prod -->|ipCascadeService| Trade[IpRecord -> PI -> LC -> PackingList<br/>+ Stock + Sale + Purchase]
    IP[IP Record Edit] -->|ipCascadeService| Trade2[PI -> LC -> PackingList -> Stock]

    LCP[LCPurchase Deal] <-->|purchaseDealCascadeService| DR[DealReceive]
    DR <-->|purchaseDealCascadeService| COG[CostOfGoods]
    COG <-->|purchaseDealCascadeService| STK[Stock / LC Receive]

    ORD[Order Sale] -->|customerSyncService| SALE[Linked General/Border Sales]
    SALE -->|customerSyncService| CUST[Customer.salesHistory]
    LCE[LCExpense<br/>C&F Commission] <-->|index.js sync| CNFP[CnFPayment]
```

---

## 2. `purchaseDealCascadeService.js` (Procurement ↔ Costing ↔ Stock)

**File**: `server/src/services/purchaseDealCascadeService.js`
**Triggers** (in `server/src/index.js`):
- `cascadePurchaseDealUpdate` → `POST`/`PUT /api/lc-purchases`
- `cascadeDealReceiveUpdate` → `POST`/`PUT /api/deal-receives`
- `syncDealQuantitiesForDeal` → `DELETE /api/deal-receives/:id` and upstream cascades
- `cascadeCostOfGoodsUpdate` → `POST`/`PUT /api/cost-of-goods`
- `cascadeStockUpdate` → `POST`/`PUT /api/stock`
- `syncAllPurchaseDealCascades` → `POST /api/purchase-deals/sync-cascades` *(intentionally a safe no-op returning all zeros so historical records are never bulk-overwritten)*.

### How It Works
1. **Cycle Prevention**: Uses a shared `context.visited = { deals: Set, drs: Set, cogs: Set, stocks: Set }` plus `skipDealUpstream` / `skipDrUpstream` flags so bidirectional updates (`LCPurchase ↔ DealReceive ↔ CostOfGoods ↔ Stock`) terminate cleanly.
2. **Recalculating Costing**: Whenever upstream price/qty/country/fare changes, invokes `calculateCostingValues()` (exact India/China landed cost formula from `04-calculations-and-logic.md`) and syncs `costingKg` ↔ `Stock.purchasedPrice`.
3. **Deal Quantity Sync (`syncDealQuantitiesForDeal`)**: Aggregates all `DealReceive` documents referencing `dealRefId` or `purchaseId`. Sums `trucks` (if `uom === 'truck'`) or `quantity`, updates `receivedQty`, `remainingQty = max(0, qty - totalReceived)`, and sets `status = remaining <= 0.0001 ? 'Completed' : 'Active'`. If a `DealReceive` is moved to a different `LCPurchase`, recalculates **both** old and new deals.
4. **Critical Safety Guards**:
   - **`isVehiclePlate(val)`**: `val.length >= 4 && !/^\d{1,3}$/.test(val)` prevents numeric truck counts (e.g., `"1"`, `"2"`) from overwriting real vehicle registration plates (e.g., `"WB23C4848"`) during upstream cascades.
   - **LC-Scoped Matching**: Never matches `Stock` or `DealReceive` by `invoiceNo` alone across different LCs; tracks `drIdsOwnedByOtherLcs` and `drReceiveIdsOwnedByOtherLcs` to prevent cross-LC contamination.
   - Supports all three `Stock` payload shapes: `entries[]`, `productEntries[].brandEntries[]`, and flat top-level fields.

---

## 3. `ipCascadeService.js` (IP & Product Trade-Name Propagation)

**File**: `server/src/services/ipCascadeService.js`
**Triggers**: `PUT /api/ip-records/:id` (`cascadeIpUpdate`), `PUT /api/products/:id` (`cascadeProductUpdate`).

### Key Concept: Trade Name (`ipName`) vs. Internal ERP Name (`name`)
Import documents (`IpRecord`, `PI`, `LCManagement`, `PackingList`) use official customs trade names (e.g., `WHEAT BRAN`, `RED WHOLE LENTILS`), whereas inventory and sales (`Stock`, `Sale`, `Purchase`) use internal ERP catalog names (e.g., `BRAN`, `MOSUR DAL`).
- **`cascadeIpUpdate`**: Propagates IP number and/or product name changes sequentially through `PI` (including `revisions[]`) → `LCManagement` (including `amendments[]`) → `PackingList` → `Stock` (for affected LCs).
- **`cascadeProductUpdate`**: Updates `IpRecord`, `PI`, `LCManagement`, and `PackingList` with `targetIpName = newIpName || newName` (and `hsCode`), while updating `Stock`, `Sale`, `Purchase`, and `PurchaseReceive` with the internal `newName`.

---

## 4. `brandCascadeService.js` (Global Brand Renaming)

**File**: `server/src/services/brandCascadeService.js`
**Trigger**: `PUT /api/products/:id` when a brand inside `product.brands[]` is renamed (guarded by 4 strict validation checks at `server/src/index.js:3838-3844`).

Decrypts and updates matching `(productName, oldBrand)` → `newBrand` across **10 collections**:
1. `Stock`
2. Raw legacy MongoDB `stock` collection (handles both encrypted and unencrypted docs)
3. `Warehouse`
4. `Sale` (`items[].brand`, `brandName`, `brandEntries[].brand`, `brandName`)
5. `CostOfGoods`
6. `Damage`
7. `Purchase`
8. `PurchaseReceive`
9. `Customer` (`salesHistory[].brand`)
10. `StockBaseline` (`snapshotRecords[].brand`)

---

## 5. `customerSyncService.js` (Sales ↔ Customer Ledger Sync)

**File**: `server/src/services/customerSyncService.js`
**Triggers**: `POST`/`PUT`/`DELETE /api/sales`, startup self-healing, and `POST /api/customers/repair-sales-history`.

### Key Rules
1. **Order vs. Sale Separation**: Orders (`saleType === 'order'`, `ORD*`, `isOrderEntry === true`) never write directly to `Customer.salesHistory`.
2. **Order Edit Cascade**: Editing an Order's customer or item prices automatically queries all linked `Sale` documents by indexed `orderNo`, recalculates `rate`/`unitPrice`, `amount`/`totalAmount` (`bag * rate` if `uom === 'bag'`, else `qty * rate`), `subtotal`, `totalAmount = max(0, subtotal - discount)`, `dueAmount = max(0, total - paid)`, and rebuilds `Customer.salesHistory`.
3. **General / Border Sale Sync**: Removes old entries for that `invoiceNo` (and from the previous customer if reassigned), then prepends new entries **only if** `status` is not `'rejected'`, `'requested'`, or `'edit_requested'`.
4. **First-Item Payment Allocation**: In multi-item sales, `paidAmount`, `discount`, and `dueAmount` are attached only to index `[0][0]`; subsequent lines carry `paid: 0, discount: 0, due: amt`.
5. **Strict Customer Matching (`findCustomerForSale`)**:
   - Priority 1: Direct `_id` / `customerId` (verifying `companyName` doesn't contradict).
   - Priority 2: Exact match on both `companyName` AND `customerName`.
   - Priority 3: Exact match on `companyName` alone.
   - **Never** matches on contact `customerName` alone to prevent cross-company ledger corruption.

---

## 6. `productHealService.js` & Startup Self-Healing Migrations

### `productHealService.js`
- Uses static JSON restore maps (`garlicRestoreMap.json`, `packingListRestoreMap.json`, `stockRestoreMap.json`) plus 39 trade-name aliases to repair historical records where products were corrupted to `'GARLIC'` (preserving authentic garlic LC `087326010572`) and normalize `Stock` trade names back to internal ERP catalog names.

### `runSystemSelfHealingMigrations()` (`server/src/index.js:1030–1069`)
Runs automatically on server startup, after any database restore, and manually via `ALL /api/system/run-migrations` (Admin only):
1. `cleanupZeroStockBaselineItems()` & `normalizeBaselineSnapshot()` — strips ghost baseline rows and recalculates baseline summary totals.
2. `migratePurchaseReceiveCustomerIds()` — backfills missing `customerId` on `PurchaseReceive` via `Purchase.purchaseNo` or `Customer.companyName`.
3. `normalizeAllProductsAndBrands()` — trims product names and deduplicates `brands[]` case-insensitively.
4. `repairSaleItemRates()` — heals `brandEntry.rate` when `unitPrice * quantity === totalAmount` but `rate` diverged.
5. `repairAllCustomerSalesHistory()` — reconciles every non-order `Sale` against `Customer.salesHistory`.
6. `invalidateMemoryCache()` — flushes in-memory server cache.

---

## 7. `bankExchangeRateScraper.js`

**File**: `server/src/services/bankExchangeRateScraper.js`
- Maintains `BANK_REGISTRY` with **25 Bangladesh banks** (24 commercial banks + Bangladesh Bank).
- Live-scrapes **17 banks** (9 HTML/JSON endpoints + 8 PDF circular scrapers via `pdf-parse`, 9s timeout per bank, WAF/F5 challenge detection for Southeast Bank).
- `matchBankToRate(bankName, scrapedRates)` normalizes bank names and resolves acronyms (`ebl`, `dbbl`, `ibbl`, `ncc`, `mtb`, `sbac`, `ucb`, `sjibl`).

---

## 8. `activityLogger.js` (Audit Trail)

**File**: `server/src/services/activityLogger.js`
- Automatically unwraps AES-encrypted request payloads so audit logs remain human-readable.
- Classifies 40+ URL patterns into business modules and sub-classifies `/api/sales` (`Border Sale`, `General Sale`, `Order Sale`) and `/api/stock` (`LC Receive`, `Purchase Receive`).
- Diffs previous vs. updated documents (`computeUpdatedFields`) to log human-readable changes (including `items`, `productsList`, `branches`, and `৳` currency formatting).
- Strips passwords (`******`), base64 attachments, and heavy arrays (`salesHistory`), caps field diffs, skips `Notification` events, and stores compact records in `ActivityLog`.

---

## 9. `mdmRoutes.js` (Mobile Device Management)

**File**: `server/src/services/mdmRoutes.js` (mounted at `/api/mdm`)
- **`evaluateDeviceShift(device, targetDate)`**: Evaluates on-shift status in `Asia/Dhaka` across `trackingMode: 'always'`, `customShift`, explicit `device.shiftId`, employee-assigned `ShiftConfig`, or default `ShiftConfig` (supporting overnight shifts and `graceMinutes`).
- **`deduplicateDeviceList(list)`**: Collapses duplicate registrations sharing `imei`, `macAddress`, or `(deviceModel + empty identifiers)`.
- **`pendingPingRequests`**: In-memory 5-minute TTL queue so native Android WorkManager background tasks fulfill admin-requested GPS pings even when the app UI is closed.
- Broadcasts Socket.IO events: `mdm_device_registered`, `mdm_telemetry`, `mdm_device_status_changed`, `mdm_device_updated`, `mdm_ping_request`, `mdm_device_unbound`.
