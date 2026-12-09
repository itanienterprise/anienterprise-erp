# 03. End-to-End Business Workflows

This document maps every core operational workflow in **ANI Enterprise ERP** from initiation to financial settlement, showing how modules, approval gates, and background cascades connect.

---

## 1. International Import & LC Supply Chain Workflow

Import operations run along two parallel tracks that converge at **Cost of Goods** and **LC Receive (Stock)**:
- **Documentary Track (Trade Finance)**: `IP → PI → LC Management → Insurance / Packing List / LC Expense / Margin Return`
- **Commercial Procurement Track (Supplier Deals)**: `Purchase Deal (LCPurchase) → Deal Receive → Cost of Goods → LC Receive (Stock)`

```mermaid
flowchart LR
    subgraph Masters["Master Data"]
        Imp[Importer / Exporter / Supplier]
        Prod[Product Catalog<br/>name vs ipName + brands]
        Bank[Bank / Insurance / Port / C&F]
    end

    subgraph Trade["Documentary Track"]
        IP[IP Management<br/>Import Permit] --> PI[Proforma Invoice<br/>PI + Revisions]
        PI --> LC[LC Management<br/>Amendments + Bills + 10% Tolerance]
        LC --> PL[Packing List / CI / NOC / TR]
        LC --> INS[Insurance Payments]
        LC --> EXP[LC Expenses & Margin Returns]
    end

    subgraph Deal["Procurement & Costing Track"]
        LCP[Purchase Deal<br/>LCP####] --> DR[Deal Receive<br/>DR####]
        DR --> COG[Cost of Goods<br/>Landed Cost / KG]
        LC -.->|Links lcNo| COG
    end

    subgraph Inventory["Inventory Entry"]
        COG --> LCR[LC Receive<br/>Stock Collection]
        LC -.-> LCR
        LCR --> STK[Stock Management<br/>Multi-Warehouse Ledger]
    end

    Masters -.-> Trade
    Masters -.-> Deal
```

### Step-by-Step Lifecycle
1. **Product Setup (`ProductManagement.jsx`)**: Defines both the internal ERP `name` (e.g., `MOSUR DAL`, `BRAN`) and the official trade `ipName` (e.g., `RED WHOLE LENTILS`, `WHEAT BRAN`), HS Code, default `cnfOther` BDT/kg expense, and `brands[]` with `packetSize` (e.g., `30 kg` or `50 kg`).
2. **Import Permit (`IPManagement.jsx`)**: Records government IP quota (`ipNumber`, `openingDate`, `closeDate`, `quantity`). Automated notifications fire at 5 days before expiry (`Expire Soon`) and past `closeDate` (`Expired`).
3. **Proforma Invoice (`PI.jsx`)**: References one or more IPs (`ipNumbers[]`), exporter, bank, and line items (`qty`, `rate`, `freight`). Supports multi-revision tracking and generates Bank Application PDF/DOCX.
4. **LC Management (`LCManagement.jsx`)**: Opens the LC against a PI/IP, calculates bank margin & commission bills, insurance premiums (Original + Amendments), and tracks optional **+10% quantity/value tolerance**.
5. **Packing List (`PackingList.jsx`)**: Generates Commercial Invoice, Packing List, NOC, and TR documents from Original PI, Revised PI (diff-based), or 10% Tolerance.
6. **Purchase Deal & Deal Receive (`LCPurchaseManagement.jsx`, `DealReceiveManagement.jsx`)**:
   - Books a supplier purchase contract (`LCP####`) in `Truck` or `QTY` UOM.
   - Records each incoming truck/lot as a `DealReceive` (`DR####`), calculating India/China landed cost (`costingKg`) and automatically updating `LCPurchase.receivedQty`, `remainingQty`, and `status` (`Active` → `Completed`).
7. **Cost of Goods (`CostOfGoods.jsx`)**: Links a `DealReceive` to an `lcNo` (preventing double-linking), finalizes `costingKg`, and cascades updates bidirectionally with `DealReceive`, `LCPurchase`, and `Stock`.
8. **LC Receive (`LCReceive.jsx`)**: Records physical arrival at the border/warehouse into the `Stock` collection, matching `CostOfGoods` to pull `purchasedPrice` (`costingKg`) and `invoiceQty`, calculating `inHouseQuantity` (after `sweepedQuantity` shortage) and Indian/BD C&F agent commissions.
9. **LC Conclusion & P&L (`ProfitLoss.jsx`, `PLAssessmentWidget.jsx`)**: Once an LC reaches `>= 90%` received and `>= 90%` sold, it surfaces in the **P&L Assessment** dashboard widget until marked `plAssessmentDone: true`.

---

## 2. Local Purchase, Stock Baseline & Warehouse Transfer Workflow

```mermaid
flowchart LR
    PUR[Local Purchase<br/>PUR-####] --> PREC[Purchase Receive<br/>PR-REC-####]
    PREC -->|Accepted -> Upserts| STK[Stock Collection]
    BL[Stock Baseline<br/>Opening Cutoff Snapshot] -.->|Seeds Opening| LEDGER[Stock Ledger Engine<br/>stockHelpers.js]
    STK --> LEDGER
    TRF[Warehouse Transfer<br/>Warehouse.isTransferLog] -->|Approved| LEDGER
    DMG[Damage Entry] -->|Deducts| LEDGER
    RET[Sales Return<br/>Returned Stock] -->|Restores| LEDGER
    SALE[Accepted Sales] -->|Deducts| LEDGER
    ORD[Pending Orders] -.->|Deducts Saleable Only| LEDGER
```

- **Local Purchase (`PurchaseManagement.jsx` → `PurchaseReceiveManagement.jsx`)**: Creates a local purchase (`PUR-####`), receives goods into a warehouse (`PR-REC-####`), and upon acceptance upserts a deduplicated record in `Stock` (keyed by `purchaseReceiveId + productName + brand`).
- **Stock Baseline (`StockManagement.jsx`)**: Admin can snapshot current closing stock as an active `StockBaseline` cutoff. All pre-baseline arrivals/sales/transfers/damages are ignored; opening stock starts from the baseline snapshot. Opening adjustments (`POST /api/stock-baseline/adjust-opening`) modify baseline quantities without altering historical LC Receive documents.
- **Warehouse Transfer (`TransferManagement.jsx`)**: Creates a transfer request in the `Warehouse` collection (`isTransferLog: true`, `status: 'Requested'`). Once approved (`status: 'Approved'`), `stockHelpers.js` automatically deducts from `fromWh` and adds to `toWh`.

---

## 3. Order, Sale, Return & Customer Settlement Workflow

```mermaid
sequenceDiagram
    participant Sales as Sales Team
    participant API as Express API (/api/sales)
    participant Sync as customerSyncService
    participant Cust as Customer Ledger
    participant Acc as Accounts / Admin

    Sales->>API: POST /api/sales (saleType: 'Order', ORD####)
    Note over API: Stored in Sale collection.<br/>Deducts Saleable Stock (not In-House).<br/>Does NOT hit Customer salesHistory yet.
    Acc->>API: PUT /api/sales/:id (status: 'Accepted')
    Note over API: LC Guard blocks accept if any item lacks lcNo.
    Sales->>API: Convert Order -> General Sale (GS####) or Border Sale (BS####)
    API->>Sync: syncSaleOnSave()
    Sync->>Cust: Prepend entries to Customer.salesHistory (if Accepted)
    Note over API: If Order price/customer edited later,<br/>cascades to all linked Sales via orderNo!

    Sales->>API: POST /api/returns (Customer Return)
    Note over Sales: Client restores 'Returned Stock' in Warehouse<br/>and recalculates original Sale qty & dueAmount.

    Sales->>API: PUT /api/customers/:id (Add paymentHistory entry, status: 'Requested')
    Acc->>API: 2-Step Approval (Sales Manager -> Accounts/Admin: 'Accepted')
    Note over API: Race-condition guard prevents stale clients<br/>from reverting Accepted payments to Requested.
```

### Key Sales Rules
- **Three Sale Types in One Collection (`Sale`)**:
  - `Order` (`ORD####`): Pre-sale booking. Reduces `saleableQuantity`, not `inHouseQuantity`. Must have valid `lcNo` on all items before acceptance.
  - `General Sale` (`GS####`): Warehouse delivery sale (`UOM: 'KG'` or `'BAG'`).
  - `Border Sale` (`BS####`): Direct border delivery sale (`UOM: 'QTY'` or `'TRUCK'`), tracks Indian & BD C&F commissions.
- **Rate-Missing Edit-Once Lock**: If a sale is saved with any `unitPrice === 0` (or `NaN`), the server flags `rateMissing: true`. Non-admin users are permitted **one** edit on an accepted `rateMissing` sale (which sets `isEdited: true`) to fill in the rate.
- **Customer Settlement**:
  - **Payment Collection (`PaymentCollection.jsx`)**: Customer pays ANI Enterprise → stored in `Customer.paymentHistory[]` → reduces customer due balance.
  - **Pay To Customer (`PayToCustomer.jsx`)**: ANI Enterprise refunds or pays a customer with credit/local-purchase payable → stored in `Customer.payToCustomerHistory[]` → increases customer balance toward zero.

---

## 4. Treasury, Banking, Petty Cash & C&F Sync Workflow

- **Unified Bank Statement (`Bank/Statement.jsx`)**: Dynamically aggregates transactions from **11 collections**: `Deposit`, `Withdrawal`, `FundTransfer`, `Customer` (payments & payouts), `LCManagement`, `LCExpense`, `MarginReturn`, `CnFPayment`, `InsurancePayment`, and `PattyCash`, starting from each account's configured `openingBalance`.
- **Petty Cash (`PattyCash.jsx`)**: Aggregates manual `PattyCash` entries (`OB####` opening, `PCI####` inflow, `PC####` expense) plus all cash-mode transactions from across the ERP.
- **LC Expense ↔ C&F Payment Bidirectional Sync**:
  - Creating/updating an `LCExpense` with `expenseHead === 'C&F Commission'` and `type !== 'bill'` automatically creates/updates a linked `CnFPayment` (`lcExpenseId`).
  - Updating or deleting that `CnFPayment` automatically updates or deletes the linked `LCExpense`.
- **Bank Dollar Rates (`bankExchangeRateScraper.js`)**: Scrapes 17 Bangladesh banks (HTML, JSON API, and PDF circulars) with fallback to 25-bank `BANK_REGISTRY` and manual admin overrides.

---

## 5. Approval Workflows & Pending Indicators

Most transactional modules follow a `Requested → Accepted / Rejected` (or 2-step `Requested → SM Approved → Accepted`) approval lifecycle.

`GET /api/pending-indicators` (cached for 45 seconds) scans **16 modules** for records with `status` containing `'requested'` or `isEdited === true` (and `Token` with `status === 'pending'`):
- Customer Payment Collection & Pay To Customer
- Orders, General Sales, Border Sales
- Local Purchases & Purchase Receives
- Insurance Payments & C&F Payments
- Bank Deposits, Withdrawals & Fund Transfers
- LC Receives, Stock Management & Warehouse Transfers
- Support Tokens

These counts power the sidebar badges and the Dashboard `PendingRequestsWidget`.

---

## 6. Biometric Attendance & MDM Field Tracking Workflows

### ZKTeco F8 Attendance Flow
1. **Punch Ingestion**: Punches arrive via three channels — ZKTeco ADMS HTTP push (`/iclock/cdata`, `/cdata`), LAN TCP polling (`node-zklib` via `zkLiveManager`), or manual USB log upload (`/api/attendance/device/upload-usb`).
2. **Deduplication & Healing**: `ingestPunchRecords()` deduplicates punches for the same `enrollId` within `±60 seconds`, auto-heals `+6h` UTC-shifted timestamps, and resolves `IN`/`OUT` punch types.
3. **Daily Processing**: `processAttendanceForDate()` maps `enrollId → Employee` via `DeviceMapping`, looks up `ShiftConfig`, computes `firstPunchIn`, `lastPunchOut`, `totalHours`, `lateMinutes`, `overtimeHours`, and upserts `AttendanceLog` (`PRESENT`, `LATE`, `HALF_DAY`, `ABSENT`, `WEEKEND`, `LEAVE`).
4. **Leave Approval**: Approving a `LeaveRequest` writes `status: 'LEAVE', manualOverride: true` into `AttendanceLog` for every date in `[fromDate..toDate]`.

### Android MDM Telemetry Flow
1. **Enrollment**: Android APK registers via `POST /api/mdm/register` (deduplicated by `deviceId`, `imei`, or `macAddress`) and auto-links to the logged-in `Employee`.
2. **Shift-Aware Telemetry**: APK posts GPS/battery/network pings to `POST /api/mdm/ping`. If `trackingMode === 'shift'` and the device is currently off-shift (unless `isForcedRefresh`), the server updates online/battery status without writing a `DeviceLocationLog` breadcrumb.
3. **Remote Ping Queue**: Admin can trigger an on-demand ping (`POST /api/mdm/devices/:id/ping`), queued in memory for 5 minutes so Android WorkManager responds even if the app UI is closed.
