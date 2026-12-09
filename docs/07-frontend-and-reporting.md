# 07. Frontend Architecture, Modules & Reporting

This document explains how the React 19 + Vite 7 client (`client/src/`) is structured, how state, caching, permissions, and real-time sync work, and where every module and PDF/Excel generator lives.

---

## 1. Core Frontend Architecture

### 1.1 Bootstrap (`client/src/main.jsx`)
- Wraps `<App />` in TanStack `<QueryClientProvider client={queryClient}>`.
- Initializes `initApkDownloadInterceptor()` (`utils/apkDownloadBridge.js`) so file/PDF downloads work cleanly inside the Android WebView.
- Registers `/pdf-service-worker.js` for custom PDF filenames and preview tabs.
- Handles `vite:preloadError` by auto-reloading (throttled to once per 10s via `sessionStorage`) when a fresh deployment invalidates old lazy-loaded JS chunks.

### 1.2 View-Based SPA Navigation (`client/src/App.jsx`)
- **No `react-router`**: Navigation is driven by `currentView` state persisted in `localStorage.currentView` (default `'dashboard'`).
- `renderContent()` renders `React.lazy(...)` modules via a `switch (currentView)` statement.
- **Session & Permission Sync**:
  - Calls `GET /api/auth/check` on mount and polls every **60 seconds** (paused when `document.hidden`) so role/permission changes or account deactivation take effect without re-login.
  - Synchronizes login/logout across browser tabs via `BroadcastChannel('erp_auth_sync')`.
  - Global `erp:auth_unauthorized` event (fired on 401) clears `localStorage`, `sessionStorage`, and the encrypted IndexedDB query cache.

### 1.3 API Transport & Encrypted `/v` Gateway (`client/src/utils/api.js`, `encryption.js`)
- **Base URL Resolution (`getBaseServerUrl()`)**:
  - **Web browser**: Always returns `''` (relative `/api`, proxied by Vite in dev or Nginx in prod).
  - **Capacitor / Android APK**: Uses `localStorage.erp_server_url` → `VITE_API_URL` → `https://erp.anienterprises.com.bd`.
- **Automatic Interception**: Both `axios` and global `window.fetch` intercept `/api/*` calls, wrap them into `{ p, m, d }`, sign with `HMAC-SHA256`, AES-encrypt into `{ payload }`, send `POST /v`, attach `X-Session-Token`/`X-Session-Id`, and auto-decrypt responses (with a 6,000-entry bounded decryption cache).

### 1.4 Caching & Real-Time Updates (`queryClient.js`, `useQueries.js`, `socket.js`)
- **TanStack Query**: `staleTime: 5 min`, `gcTime: 24 hr`, `refetchOnWindowFocus: false`.
- **Encrypted IndexedDB Persistence (`utils/secureStorage.js`)**: Query cache snapshots are persisted encrypted to IndexedDB (250ms debounce) and hydrated on startup (`hydrateQueryCache()`).
- **Socket.IO (`utils/socket.js`)**: Singleton WebSocket connection with 15s liveness watchdog. Emits `window` events `erp_socket_status` and `erp_data_updated` on server mutations or after >10 min idle return.

### 1.5 Shared Calculation & Permission Utilities (`client/src/utils/`)
| File | Responsibility |
|---|---|
| `permissionHelper.js` | `MODULES_LIST`, `hasPermission(user, module, action)`, role defaults & special permission aliases |
| `stockHelpers.js` | `calculateStockData`, `calculatePktRemainder`, `getGroupedBrandList`, `reconcilePriceReportBrandList`, `isLcMatch` |
| `lcValueUtils.js` | `getAdjustedLcValues`, `getLCHistoryTimeline`, `getLcMilestoneFinances`, `calculateLcConclusion`, `getRecCostingKg`, `normalizeProductName` |
| `cnfBalanceHelper.js` | `computeStockCommission`, `computeBorderSaleCommission`, `computeAgentCnfBalance`, `allocateAgentPayments` |
| `helpers.jsx` | `formatDate`, `getIsoDateString`, `computeCustomerBalance`, `calculatePurchaseRemainingQty` |

---

## 2. Frontend Module Directory (`client/src/components/modules/`)

| Module Folder | Primary Components | Core Responsibility |
|---|---|---|
| `Dashboard/` | `Dashboard`, `ActiveUsersWidget`, `BankDollarRatesWidget`, `PLAssessmentWidget`, `PendingRequestsWidget` | Role-aware KPIs, weekly hours/todos, pie/donut charts, live users, USD rates, P&L queue, pending approvals |
| `IPManagement/` | `IPManagement`, `IPDetailsModal` | Import Permits, FIFO LC allocation, IP balance & expiry status |
| `PI/` | `PI`, `PIDetailsModal` | Proforma Invoices, multi-revision tracking, Bank Application PDF/DOCX |
| `LCManagement/` | `LCManagement`, `LCExpense`, `LCGatePass`, `MarginReturn` | LC lifecycle, amendments, bank/insurance bills, 10% tolerance, expenses, gate passes, margin returns |
| `PackingList/` | `PackingList` | Commercial Invoice, Packing List, NOC & TR generation (Original/Revised/Tolerance) |
| `LCPurchase/` | `LCPurchaseManagement`, `DealReceiveManagement`, `PurchaseDealReport`, `DealReceiveReport` | Supplier purchase deals (`LCP####`), Deal Receives (`DR####`), India/China landed cost |
| `CostOfGoods/` | `CostOfGoods` | Links Deal Receives to LCs, computes & syncs `costingKg` |
| `LCReceive/` | `LCReceive`, `LCReport` | Border/warehouse LC arrivals into `Stock`, shortage/in-house calc, C&F auto-cost |
| `Purchase/` & `PurchaseReceive/` | `PurchaseManagement`, `PurchaseReceiveManagement`, reports | Local purchases (`PUR-####`), warehouse receives (`PR-REC-####`) syncing to `Stock` |
| `StockManagement/` | `StockManagement`, `StockReport`, `ProductHistoryReport` | Multi-warehouse stock ledger, Stock Baseline snapshot/revert, Short/Price/LC-Price/Group reports |
| `Transfer/` & `Warehouse/` | `TransferManagement`, `WarehouseManagement`, `DamageManagement`, `WarehouseReport` | Warehouse master, inter-warehouse transfer requests, stock damages |
| `Product/` | `ProductManagement` | Canonical product catalog (`name`, `ipName`, `hsCode`, `cnfOther`, `brands[]`) |
| `Order/` & `Sale/` | `OrderManagement`, `SaleManagement`, `SalesReport`, `ProfitLoss` | Orders (`ORD`), General (`GS`) & Border (`BS`) Sales, LC-wise Sales Report, Profit & Loss |
| `ReturnProduct/` | `ReturnProduct` | Customer returns, `Returned Stock` warehouse restoration, retroactive Sale recalculation |
| `Customer/` | `Customer`, `CustomerReport` | Customer master, unified chronological running-balance ledger, As-Of-Date Due Report |
| `PaymentCollection/` & `PayToCustomer/` | `PaymentCollection`, `PayToCustomer`, reports | Customer receipts (`paymentHistory`) & payouts (`payToCustomerHistory`) with 2-step approval |
| `Supplier/`, `Importer/`, `Exporter/`, `Port/` | Master & history components | Trade partners & Bangladesh/India ports with cross-referenced LC/Stock/COG histories |
| `CnF/` & `Insurance/` | `CnF`, `CnFPayment`, `CnFReport`, `Insurance`, `InsurancePayment` | Indian/BD C&F agent ledgers & 3-pass payment allocation; Insurance milestone premiums & returns |
| `Bank/` & `PattyCash/` | `Bank`, `Deposit`, `Withdrawal`, `FundTransfer`, `Statement`, `PattyCash` | Bank accounts, deposits/withdrawals/transfers, 11-module Unified Statement, Petty Cash ledger |
| `TRSetup/` | `TRSetup` | Base64 TR document template image management |
| `Employee/` & `Attendance/` | `EmployeeManagement`, `RoleCreation`, `SystemAccess`, `Attendance` | Staff directory, custom RBAC role matrix, ZKTeco F8 biometric sync, shifts, leaves, monthly reports |
| `MDM/` | `MdmManagement` | Android field-staff Leaflet live map, shift filters, Haversine route playback, remote ping |
| `BackupRestore/` & `Log/` | `BackupRestore`, `BackupProgressModal`, `LogManagement` | Selective/full JSON backup & restore with Socket.IO progress, auto-backup config, audit log viewer |
| `Token/`, `Notification/`, `Profile/` | `Token`, `NotificationMenu`, `Profile` | Internal tickets (`TK-YYMM-NNN`), deep-linking header notifications, avatar crop & password change |

---

## 3. PDF, Excel & DOCX Reporting Engine

| Utility File (`client/src/utils/`) | Library | Purpose |
|---|---|---|
| `pdfGenerator.js` (~17k lines) | `jspdf` + `jspdf-autotable` | 40+ ERP reports: Stock (Short/Price/LC Price/Group), Product History, Sales, Purchase Deal, Deal Receive, Cost of Goods, LC Management/Bills/Expenses/Margin Return, LC Receive, Local Purchase/Receive, C&F (7 variants), Insurance, Customer Ledger/Due, Payment Receipts, Bank Statements, Petty Cash, Attendance |
| `excelGenerator.js` (~6.5k lines) | SheetJS (`xlsx`) | Matching Excel (`.xlsx`) exports for LC, Stock, COGS, C&F, Insurance, Purchase, IP, and Sales reports |
| `pipdfgenerator.js` / `pi2pdfgenerator.js` | `jspdf` | Proforma Invoice print layouts (2 formats) |
| `plpdfgenerator.js` / `pl2pdfgenerator.js` | `jspdf` | Commercial Invoice & Packing List layouts |
| `plNocApplicationPage.js` / `plTrTemplatePage.js` | `jspdf` | Customs NOC application & TR template overlay pages |
| `islbankApplicationGenerator.js` / `nonIslamiBankApplicationGenerator.js` | `jspdf` | Islamic & Conventional bank LC opening application PDFs |
| `docxApplicationGenerator.js` | `docx` | Editable Word (`.docx`) bank LC opening application generator |

---

## 4. Theming & Styling

- **Tailwind CSS v4** (`@tailwindcss/vite`) combined with custom stylesheets:
  - `client/src/App.css` — core layout and component utilities
  - `client/src/light-neumorphism.css` — light mode neumorphic card/button styling
  - `client/src/dark-mode.css` — comprehensive dark theme overrides
- **Vite Build Optimization (`client/vite.config.js`)**: Splits heavy libraries into dedicated manual chunks (`vendor-xlsx`, `vendor-pdf`, `vendor-capacitor`, `vendor-socket`, `vendor-query`, `vendor-crypto`, `vendor-core`) and includes `@vitejs/plugin-legacy` for older browser compatibility.
