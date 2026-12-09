# 06. Backend REST API Reference

All routes below are defined in `server/src/index.js` (mounted on `apiRouter`) and `server/src/services/mdmRoutes.js` (mounted at `/api/mdm`).

> **Transport Note**: From the browser/APK, nearly all `/api/*` requests are encrypted and tunneled through **`POST /v`** with `{ p: "<path>", m: "<METHOD>", d: <body> }`, signed with `X-Signature` and `X-Timestamp`, and authenticated via `erp_session` cookie + `X-Session-Token` header.

---

## 1. Public & System Endpoints

| Method | Path | Auth | Purpose & Side Effects |
|---|---|---|---|
| `GET` | `/`, `/health`, `/api/health` | Public | Health check & ZKTeco `zkLiveManager` status |
| `POST` | `/v` | Gateway | Decrypts `{ p, m, d }`, dispatches to `apiRouter`, auto-broadcasts `data_updated` on 2xx mutations |
| `POST` | `/api/pdf-preview/register` | Session | Registers ephemeral PDF buffer in memory (max 50 items, 5 min TTL) |
| `GET` | `/api/pdf-preview/:token/:filename` | Public | Serves ephemeral PDF preview |
| `ALL` | `/api/system/run-migrations` | Admin | Runs `runSystemSelfHealingMigrations()` |

---

## 2. Authentication, Profile, Dashboard & Todos

| Method | Path | Auth | Purpose & Side Effects |
|---|---|---|---|
| `POST` | `/api/auth/login` | Public (`loginLimiter`) | Verifies bcrypt/legacy SHA-256 password, checks `Employee.status !== 'Inactive'`, regenerates session, binds UA/IP/token |
| `GET` | `/api/auth/check` | Public | Returns current session user & resolved RBAC permissions (polled every 60s by client) |
| `POST` | `/api/auth/logout` | Public | Destroys session & clears `erp_session` cookie |
| `POST` | `/api/auth/change-password` | Session | Updates bcrypt password & destroys all other MongoDB sessions for that user |
| `GET`/`PUT` | `/api/profile` | Session | Reads/updates current user & linked `Employee` profile |
| `POST` | `/api/profile/photo` | Session | Updates `profilePhoto` / `avatarPhoto` on `User` & `Employee` |
| `GET` | `/api/pending-indicators` | Session | Pending approval/edit counts across 16 modules (45s memory cache) |
| `GET` | `/api/dashboard/stats` | Session | Weekly Sat–Fri activity & attendance hours, recent logs, MDM devices, 6 BD logistics hubs, `recentCollections` |
| `GET` | `/api/dashboard/active-users` | Session | Today's active & live online users (`<= 15 min` idle) |
| `GET`/`POST`/`PUT`/`DELETE` | `/api/todos[/:id]` | Session | Private per-user todo items |

---

## 3. Import, IP, PI, LC, Packing List, C&F, Insurance & Masters

| Method | Path | Auth / Guard | Key Side Effects |
|---|---|---|---|
| `GET`/`POST`/`PUT`/`DELETE` | `/api/ip-records[/:id]` | Session | Duplicate `ipNumber` guard; `PUT` runs `cascadeIpUpdate`; `?lightweight=true` strips `ipAttachment` |
| `GET` | `/api/ip-records/:id/attachment` | Session | Fetches base64 IP attachment |
| `GET`/`POST`/`PUT`/`DELETE` | `/api/pi[/:id]` | Session | Unique `piNumber` check; `PUT` updates `createdAt` to latest revision date |
| `GET`/`POST`/`PUT`/`DELETE` | `/api/packing-lists[/:id]` | Session | List strips `productsImage`; single `GET /:id` returns full image |
| `GET`/`POST`/`PUT`/`DELETE` | `/api/lc-management[/:id]` | Session | `POST`/`PUT` triggers `checkLcExpiryNotifications()` |
| `PATCH` | `/api/lc-management/:id/pl-assessment-done` | Session | Marks `plAssessmentDone: true` with timestamp & user |
| `GET`/`POST`/`PUT`/`DELETE` | `/api/lc-gp[/:id]` | Session | LC Gate Pass CRUD |
| `GET`/`POST`/`PUT`/`DELETE` | `/api/lc-expenses[/:id]` | Session | Auto-syncs linked `CnFPayment` when `expenseHead === 'C&F Commission' && type !== 'bill'`; `DELETE` checks `lcManagement.deleteBill` for bills |
| `GET`/`POST`/`PUT`/`DELETE` | `/api/margin-returns[/:id]` | Session | LC bank margin return CRUD |
| `GET`/`POST`/`PUT`/`DELETE` | `/api/tr-setups[/:id]` | Session | TR format image templates CRUD |
| `GET`/`POST`/`PUT`/`DELETE` | `/api/importers[/:id]`, `/api/exporters[/:id]`, `/api/suppliers[/:id]` | `verifyPermission('importerExporter')` | Trade partner master CRUD |
| `GET`/`POST`/`PUT`/`DELETE` | `/api/ports[/:id]` | Session | Bangladesh & India ports master CRUD |
| `GET`/`POST`/`PUT`/`DELETE` | `/api/cnfs[/:id]` | `PUT`/`DELETE`: Admin | Indian & BD C&F agents master CRUD |
| `GET`/`POST`/`PUT`/`DELETE` | `/api/cnf-payments[/:id]` | Session | `PUT`/`DELETE` syncs or deletes linked `LCExpense` (`lcExpenseId`) |
| `GET`/`POST`/`PUT`/`DELETE` | `/api/insurance[/:id]`, `/api/insurance-payments[/:id]` | Session | Insurance companies & milestone payments CRUD |
| `GET`/`POST`/`PUT`/`DELETE` | `/api/metadata[/:id]` | Session | Dropdown metadata & custom RBAC roles (`category: 'roles'`); blocks deleting `certification/safta` |

---

## 4. Procurement, Cost of Goods, Products, Stock & Warehouses

| Method | Path | Auth / Guard | Key Side Effects |
|---|---|---|---|
| `GET`/`POST`/`PUT`/`DELETE` | `/api/products[/:id]` | Session | `PUT` runs `updateBrandAcrossAllCollections` (brand rename) & `cascadeProductUpdate` |
| `GET`/`POST`/`PUT`/`DELETE` | `/api/lc-purchases[/:id]` | Session | Auto-ID `LCP####`; `POST`/`PUT` runs `cascadePurchaseDealUpdate` |
| `GET`/`POST`/`PUT`/`DELETE` | `/api/deal-receives[/:id]` | Session | Auto-ID `DR####`; `POST`/`PUT` runs `cascadeDealReceiveUpdate`; `DELETE` runs `syncDealQuantitiesForDeal` |
| `POST` | `/api/purchase-deals/sync-cascades` | Session | Safe no-op endpoint (`syncAllPurchaseDealCascades`) |
| `GET`/`POST`/`PUT`/`DELETE` | `/api/cost-of-goods[/:id]` | Session | `POST`/`PUT` runs `cascadeCostOfGoodsUpdate` |
| `GET`/`POST`/`PUT`/`DELETE` | `/api/purchases[/:id]` | Session | Auto-ID `PUR-####` |
| `GET`/`POST`/`PUT`/`DELETE` | `/api/purchase-receives[/:id]` | Session | Auto-ID `PR-REC-####` (or copies `purchaseNo`) |
| `GET`/`POST`/`PUT`/`DELETE` | `/api/stock[/:id]` | Session | Deduplicates `(purchaseReceiveId, productName, brand)`; runs `cascadeStockUpdate` |
| `GET`/`POST` | `/api/stock-baseline`, `/api/stock-baseline/active`, `/api/stock-baseline/history` | Session | Creates safety snapshot (`backup-stock-baseline-*.json`), manages active cutoff |
| `POST` | `/api/stock-baseline/:id/revert`, `/api/stock-baseline/:id/activate` | Session | Reverts/activates stock baseline snapshots |
| `POST` | `/api/stock-baseline/adjust-opening`, `/api/stock/adjust-quantity` | Session | Adjusts active baseline opening stock (`add`/`reduce`/`set`) without touching LC Receive docs |
| `GET`/`POST`/`PUT`/`DELETE` | `/api/warehouses[/:id]` | Session | Warehouse master + Transfer logs + Returned Stock; broadcasts `'transfer'` for transfer logs |
| `GET`/`POST`/`PUT`/`DELETE` | `/api/damages[/:id]` | Session | Stock damage entries CRUD |

---

## 5. Sales, Orders, Customers, Returns & Tokens

| Method | Path | Auth / Guard | Key Side Effects |
|---|---|---|---|
| `GET`/`POST`/`PUT`/`DELETE` | `/api/sales[/:id]` | Session | Auto-ID (`GS`/`BS`/`ORD`); LC validation on Order accept; `rateMissing` edit-once lock; `syncSaleOnSave`/`syncSaleOnDelete` |
| `POST` | `/api/sales/reassign-lc` | Session | Bulk reassigns `lcNo` on non-order sales matching `(product, brand, warehouse, fromLc)` |
| `GET`/`POST`/`PUT`/`DELETE` | `/api/customers[/:id]` | Session | Guards `paymentHistory`/`payToCustomerHistory` against stale `Requested` overwrites; cascades profile changes to `Sale`, `Return`, `LCGatePass` |
| `POST` | `/api/customers/repair-sales-history` | Session | Runs `repairAllCustomerSalesHistory()` |
| `GET`/`POST`/`PUT`/`DELETE` | `/api/returns[/:id]` | Session | Customer sales returns CRUD |
| `GET`/`POST`/`PUT`/`DELETE` | `/api/tokens[/:id]` | Session | Auto-ID `TK-YYMM-NNN` support/approval tickets |

---

## 6. Banking, Dollar Rates & Petty Cash

| Method | Path | Auth / Guard | Key Side Effects |
|---|---|---|---|
| `GET`/`POST`/`PUT`/`DELETE` | `/api/banks[/:id]`, `/api/deposits[/:id]`, `/api/withdrawals[/:id]`, `/api/fund-transfers[/:id]` | `DELETE` restricted from `incharge`/`lc manager`/`sales manager` | Bank accounts & transactions CRUD |
| `GET` | `/api/bank-dollar-rates` | Session | Returns merged live-scraped, manual-override, DB, and baseline USD rates for 25 BD banks |
| `POST` | `/api/bank-dollar-rates/update`, `/reset`, `/sync` | Session | Manual rate override, reset override, or force live scrape |
| `GET`/`POST`/`PUT`/`DELETE` | `/api/patty-cash[/:id]` | Opening balance restricted | Auto-voucher `OB####`/`PCI####`/`PC####` |

---

## 7. Employees, Attendance (ZKTeco F8) & MDM

| Method | Path | Auth / Guard | Key Side Effects |
|---|---|---|---|
| `GET`/`POST`/`PUT`/`DELETE` | `/api/employees[/:id]` | Session | Auto-ID `A-1001+`/`E-1001+`; syncs linked `User` account |
| `POST` | `/api/employees/:id/reset-password`, `change-password`, `photo` | Session | Password reset/change & employee photo upload |
| `GET`/`POST`/`ALL` | `/iclock/*`, `/cdata`, `/api/attendance/device/push*` | Public (Device) | ZKTeco ADMS cloud push & bulk punch ingestion (`±60s` dedup) |
| `GET`/`POST` | `/api/attendance/device/{live-status,connect,disconnect,sync-ip,test-ip,agent-script,upload-usb}` | Session | ZKTeco LAN TCP manager & USB log upload |
| `GET`/`POST`/`PUT`/`DELETE` | `/api/attendance/{mappings,unmapped-enrolls,punches,process,process-today,logs,summary/today,report/monthly,shifts,leaves,live}` | `verifyPermission('attendance')` | Attendance processing, monthly reports, shift config, and leave approval (cascades `LEAVE` logs) |
| `POST` | `/api/mdm/register`, `/api/mdm/ping` | Public (APK) | Device enrollment & shift-aware GPS telemetry ingestion |
| `GET`/`POST`/`PUT`/`PATCH`/`DELETE` | `/api/mdm/{shifts,devices,live-locations,history,devices/enroll,devices/:id,devices/:id/status,devices/:id/ping,devices/:id/emit-ping}` | Session | MDM fleet management, route history, and remote ping queue |

---

## 8. Notifications, Audit Logs & Backup / Restore

| Method | Path | Auth / Guard | Key Side Effects |
|---|---|---|---|
| `GET`/`POST`/`PUT`/`DELETE` | `/api/notifications[/:id]`, `/api/notifications/clear` | Session | User notifications CRUD |
| `GET`/`DELETE` | `/api/logs`, `/api/logs/stats`, `/api/logs/clear` | Admin | Audit log viewer, stats, and purge |
| `GET` | `/api/logs/user-history`, `/api/dashboard/user-history` | Session | Per-user session & action history |
| `POST` | `/api/logs/client-action`, `/api/logs/heartbeat` | Public | UI interaction audit & active-seconds heartbeat (`[0..120]`) |
| `GET`/`POST`/`DELETE` | `/api/backup-modules`, `/api/backup-database`, `/api/restore-database-upload`, `/api/restore-database`, `/api/backup-settings`, `/api/run-auto-backup-now`, `/api/backup-files[/:filename]`, `/api/backup-files/:filename/restore`, `/api/backup-files/optimize` | Admin | Full/selective JSON backup, batch-200 restore + Socket.IO progress + auto-migrations, auto-backup scheduler |
