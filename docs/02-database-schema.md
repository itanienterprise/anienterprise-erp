# 02. Database Schema & Data Relationships

ANI Enterprise ERP uses **MongoDB** via **Mongoose 9** (`server/src/models/`) with **51 models** across 8 business domains.

---

## 1. Storage Pattern: Encrypted-Blob vs. Plain Schemas

| Pattern | Count | Description |
|---|---|---|
| **Encrypted-Blob Models** | 39 | Store the entire business document as an AES-encrypted JSON string inside `data: { type: String, required: true }`. |
| **Hybrid Encrypted + Indexed** | 4 *(subset of the 39)* | Store encrypted `data` **plus** unencrypted top-level lookup keys: `Sale` (`invoiceNo`, `orderNo`, `saleType`), `PI` (`piNumber`), `PackingList` (`packingListNumber`), `MetaData` (`category`). |
| **Plain Structured Models** | 12 | Standard unencrypted Mongoose schemas used for Auth (`User`), Audit (`ActivityLog`, `UserDailyActivity`), Attendance (`ShiftConfig`, `DeviceMapping`, `AttendancePunch`, `AttendanceLog`, `LeaveRequest`), MDM (`DeviceRegistry`, `DeviceLocationLog`), Tasks (`Todo`), and `BackupSetting`. |

> **Important Note**: None of the 51 models define Mongoose `pre`/`post` hooks or `virtuals`. All cross-collection updates are executed explicitly in route handlers and `server/src/services/`. Only `DeviceRegistry` defines a custom instance method (`checkOnline()`).

---

## 2. High-Level Entity Relationship Diagram

```mermaid
erDiagram
    Importer ||--o{ IpRecord : "opens"
    Product ||--o{ IpRecord : "specified in"
    IpRecord }o--o{ PI : "referenced by"
    Exporter ||--o{ PI : "issues"
    PI ||--o{ LCManagement : "opens LC"
    Bank ||--o{ LCManagement : "finances"
    Insurance ||--o{ LCManagement : "insures"
    LCManagement ||--o{ PackingList : "shipped via"
    LCManagement ||--o{ LCExpense : "incurs"
    LCManagement ||--o{ LCGatePass : "issues"
    LCManagement ||--o{ MarginReturn : "returns margin"

    Supplier ||--o{ LCPurchase : "sells deal"
    LCPurchase ||--o{ DealReceive : "fulfilled by"
    DealReceive ||--o| CostOfGoods : "costed in"
    LCManagement ||--o{ CostOfGoods : "linked to"
    CostOfGoods ||--o| Stock : "landed into"
    LCManagement ||--o{ Stock : "received as LC Receive"

    Purchase ||--o{ PurchaseReceive : "received by"
    PurchaseReceive ||--o{ Stock : "adds local stock"
    Warehouse ||--o{ Stock : "stores"
    StockBaseline ||--o{ Stock : "sets opening cutoff"

    Customer ||--o{ Sale : "orders / buys"
    Sale ||--o{ Return : "returned via"
    Customer ||--o{ CustomerPayment : "paymentHistory / payToCustomerHistory"

    Employee ||--o| User : "logs in as"
    Employee ||--o| DeviceMapping : "mapped to ZKTeco"
    DeviceMapping ||--o{ AttendancePunch : "records"
    Employee ||--o{ AttendanceLog : "daily summary"
    Employee ||--o{ LeaveRequest : "requests"
    Employee ||--o{ DeviceRegistry : "assigned MDM device"
    DeviceRegistry ||--o{ DeviceLocationLog : "GPS breadcrumbs"
```

---

## 3. Complete Inventory of All 51 Mongoose Models

### A. Import, LC & Trade Documentation (15 Models)
All 15 models use encrypted `data: String (required)`.

| File & Model | Top-Level Fields & Indexes | Timestamps | Key Decrypted `data` Fields |
|---|---|---|---|
| `IpRecord.js` (`IpRecord`) | `data` | Manual `createdAt` | `ipNumber`, `openingDate`, `closeDate`, `productName`, `hsCode`, `quantity`, `importerName`, `portName`, `ipAttachment` (base64), `isExtended`, `notificationSent` |
| `PI.js` (`PI`) | `piNumber` (**unique, sparse**), `data` | Manual `createdAt` | `piNumber`, `piDate`, `ipNumber`, `ipNumbers[]`, `importer`, `exporter`, `bank`, `port`, `productsList[]` (`productName`, `hsCode`, `quantity`, `rate`, `freight`, `_fromIp`), `revisions[]` |
| `LCManagement.js` (`LCManagement`) | `data` | `timestamps: true` | `lcNumber`, `lcDate`, `expiryDate`, `latestShipmentDate`, `extendedShipmentDate`, `ipNo`, `ipNumbers[]`, `piNo`, `importer`, `exporter`, `bank`, `insurance`, `dollarRate`, `bankMargin`, `bankLcCommission`, `bankVatOnCommission`, `bankSwiftCharge`, `productsList[]`, `amendments[]`, `enableValueQtyAdjustment`, `toleranceIpNo`, `plAssessmentDone` |
| `PackingList.js` (`PackingList`) | `packingListNumber` (sparse), `data` | Manual `createdAt` | `packingListNumber`, `invoiceNo`, `piNumber`, `lcNumber`, `ipNumbers[]`, `productsList[]` (`bagCount`, `netWeight`, `grossWeight`, `rate`, `freight`), `productsImage` |
| `LCGatePass.js` (`LCGatePass`) | `data` | `timestamps: true` | `lcNo`, `customerId`, `customerName`, `lcQuantity`, `lcRate`, `gpQuantity`, `gpRate`, `dollarRate`, `date` |
| `LCExpense.js` (`LCExpense`) | `data` | Manual `createdAt` | `lcNo`, `expenseHead`, `type` (`'bill'` \| `'payment'`), `amount`, `date`, `paymentMode`, `bankId`, `cnfAgentId`, `remarks` |
| `TRSetup.js` (`TRSetup`) | `data` | Manual `createdAt` | `name`, `templateImage` (base64 JPG/PNG for TR document printouts) |
| `MarginReturn.js` (`MarginReturn`) | `data` | Manual `createdAt` | `lcNo`, `bankId`, `amount`, `date`, `remarks` |
| `Importer.js` (`Importer`) | `data` | Manual `createdAt` | `name`, `address`, `ircNo`, `binNo`, `phone`, `email` |
| `Exporter.js` (`Exporter`) | `data` | Manual `createdAt` | `name`, `country`, `address`, `bankDetails`, `phone`, `email` |
| `Port.js` (`Port`) | `data` | Manual `createdAt` | `name`, `country` (`'Bangladesh'` \| `'India'`), `code` |
| `CnF.js` (`CnF`) | `data` | Manual `createdAt` | `name`, `type` (`'Indian'` \| `'BD'`), `commission`, `uom` (`'QTY'` \| `'BAG'` \| `'TRUCK'`), `phone`, `address` |
| `CnFPayment.js` (`CnFPayment`) | `data` | Manual `createdAt` | `cnfId`, `lcNo`, `lcExpenseId` (bidirectional link), `amount`, `discount`, `date`, `method`, `bankId`, `billFrom`, `billTo`, `status` |
| `Insurance.js` (`Insurance`) | `data` | `timestamps: true` | `companyName`, `premium`, `extraPercent`, `premiumVat`, `premiumReturn`, `stampCharge` |
| `InsurancePayment.js` (`InsurancePayment`) | `data` | Manual `createdAt` | `insuranceId`, `lcNo`, `milestone`, `type` (`'Premium Payment'` \| `'Return Collection'`), `amount`, `adjustedAmount`, `isAdjustReturn`, `bankId`, `date`, `status` |

---

### B. Procurement, Costing & Suppliers (6 Models)
All 6 models use encrypted `data: String (required)`.

| File & Model | Timestamps | Key Decrypted `data` Fields |
|---|---|---|
| `Supplier.js` (`Supplier`) | Manual `createdAt` | `name`, `country`, `phone`, `address`, `openingBalance` |
| `Purchase.js` (`Purchase`) | `timestamps: true` | `purchaseNo` (`PUR-####`), `date`, `customerId`, `supplierName`, `items[]` (`productName`, `brandEntries[]` with `brand`, `quantity`, `bag`, `rate`, `total`), `totalAmount`, `paidAmount`, `dueAmount`, `status` |
| `PurchaseReceive.js` (`PurchaseReceive`) | `timestamps: true` | `receiveNo` (`PR-REC-####`), `purchaseNo`, `customerId`, `warehouse`, `items[]` (`brandEntries[]` with `quantity`, `sweepedQuantity`, `inHouseQuantity`, `bag`, `sweepedPacket`, `inHousePacket`, `rate`, `total`), `status` |
| `LCPurchase.js` (`LCPurchase`) | `timestamps: true` | `purchaseId` (`LCP####`), `date`, `supplierName`, `exporterName`, `country` (`'INDIA'` \| `'CHINA'`), `productName`, `brand`, `uom` (`'Truck'` \| `'QTY'`), `qty`, `rate`, `totalAmount`, `receivedQty`, `remainingQty`, `status` (`'Active'` \| `'Completed'`) |
| `DealReceive.js` (`DealReceive`) | `timestamps: true` | `receiveId` (`DR####`), `dealRefId`, `purchaseId`, `date`, `invoiceNo`, `truckNo`, `trucks`, `truckNumbers[]`, `supplierName`, `country`, `productName`, `brand`, `quantity`, `amount`, `indTruckFare`, `truckChangeFare`, `slofCf`, `totalBill`, `rebate`, `rebateAmount`, `netBill`, `rateKg`, `rsToDollar`, `rateKgUsd`, `dollarRateBdt`, `rateKgBdt`, `cfOtherExpense`, `costingKg` |
| `CostOfGoods.js` (`CostOfGoods`) | Manual `createdAt` | `lcNo`, `dealReceiveId`, `dealRefId`, `purchaseId`, `invoiceNo`, `truckNo`, `date`, `supplierName`, `country`, `productName`, `brand`, `quantity`, `amount`, `indTruckFare`, `truckChangeFare`, `slofCf`, `rebate`, `netBill`, `rsToDollar`, `dollarRateBdt`, `cfOtherExpense`, `costingKg` |

---

### C. Inventory, Products & Warehousing (6 Models)
All 6 models use encrypted `data: String (required)` and `{ timestamps: true }`.

| File & Model | Key Decrypted `data` Fields |
|---|---|
| `Product.js` (`Product`) | `name` (canonical ERP name), `ipName` (trade name on IP/PI/LC), `hsCode`, `category`, `cnfOther` (default BDT/kg expense), `brands[]` (`brand`, `quality`, `packetSize`, `purchasedPrice`) |
| `Warehouse.js` (`Warehouse`) | Dual-purpose: (1) Warehouse master (`name`, `location`); (2) Stock transfer logs (`isTransferLog: true`, `fromWh`, `toWh`, `product`, `brand`, `lcNo`, `transferQty`, `transferPkt`, `status`) & Returned Stock logs (`location: 'Returned Stock'`) |
| `Stock.js` (`Stock`) | LC Receive & Local Purchase Receive stock entries: `date`, `lcNo`, `invoiceNo`, `truckNo`, `purchaseReceiveId`, `matchedCogId`, `warehouse`, `productName`, `brand`, `packetSize`, `quantity`, `packet`, `sweepedQuantity`, `sweepedPacket`, `inHouseQuantity`, `inHousePacket`, `invoiceQty`, `purchasedPrice`, `indCnFAgent`, `indCnFCost`, `bdCnFAgent`, `bdCnFCost`, `status`, `entries[]` / `productEntries[]` |
| `StockBaseline.js` (`StockBaseline`) | Opening stock cutoff snapshots: `baselineDate`, `note`, `setBy`, `status` (`'active'` \| `'reverted'`), `summary` (`totalInHouseQuantity`, `totalInHousePacket`, `totalValuation`, `totalBrands`), `snapshotRecords[]` (`warehouse`, `productName`, `brand`, `lcNo`, `packetSize`, `quantity`, `inHouseQuantity`, `packet`, `inHousePacket`, `purchasedPrice`) |
| `Damage.js` (`Damage`) | `date`, `warehouse`, `lcNo`, `productName`, `brand`, `quantity`, `packet`, `reason` |
| `Return.js` (`Return`) | `date`, `invoiceNo`, `customerId`, `customerName`, `warehouse`, `lcNo`, `productName`, `brand`, `quantity`, `bags`, `unitPrice`, `totalAmount`, `returnExpense`, `reason` |

---

### D. Sales & Customers (2 Models)

| File & Model | Top-Level Fields & Indexes | Timestamps | Key Decrypted `data` Fields |
|---|---|---|---|
| `Sale.js` (`Sale`) | `invoiceNo` (**unique, sparse**), `orderNo` (**index**), `saleType`, `data` | `timestamps: true` | `invoiceNo` (`GS####`, `BS####`, `ORD####`), `orderNo`, `saleType` (`'General'` \| `'Border'` \| `'Order'`), `isOrderEntry`, `date`, `customerId`, `companyName`, `customerName`, `warehouse`, `items[]` (`productName`, `brandEntries[]` with `brand`, `lcNo`, `uom`, `packetSize`, `quantity`, `bag`, `truck`, `unitPrice`, `rate`, `totalAmount`, `originalQuantity`, `returnQty`, `returnPkt`), `subtotal`, `discount`, `totalAmount`, `paidAmount`, `dueAmount`, `indCommissionTotal`, `bdCommissionTotal`, `rateMissing`, `isEdited`, `status` |
| `Customer.js` (`Customer`) | `data` | Manual `createdAt` | `companyName`, `customerName`, `customerType` (`'General'` \| `'Party'`), `phone`, `address`, `salesHistory[]`, `paymentHistory[]` (`id`, `receiptNo`, `date`, `items[]`, `amount`, `discount`, `bankId`, `status`, `smApproved`), `payToCustomerHistory[]` (`id`, `receiptNo`, `date`, `amount`, `bankId`, `status`, `smApproved`) |

---

### E. Banking, Treasury & Cash Flow (6 Models)
All 6 models use encrypted `data: String (required)` and manual `createdAt`.

| File & Model | Key Decrypted `data` Fields |
|---|---|
| `Bank.js` (`Bank`) | `bankName`, `branches[]` (`branchName`, `accounts[]` with `accountNo`, `openingBalance`, `openingDate`, `lcCommission`, `vatOnCommission`, `swiftCharge`, etc.) |
| `BankDollarRate.js` (`BankDollarRate`) | `bankName`, `date` (`YYYY-MM-DD`), `buyRate`, `sellRate`, `todayRate`, `previousRate`, `isManualOverride`, `rateType` |
| `Deposit.js` (`Deposit`) | `date`, `bankId`, `accountNo`, `amount`, `mode`, `remarks`, `status` |
| `Withdrawal.js` (`Withdrawal`) | `date`, `bankId`, `accountNo`, `amount`, `mode`, `remarks`, `status` |
| `FundTransfer.js` (`FundTransfer`) | `date`, `fromBankId`, `fromAccountNo`, `toBankId`, `toAccountNo`, `amount`, `remarks`, `status` |
| `PattyCash.js` (`PattyCash`) | `voucherNo` (`OB####`, `PCI####`, `PC####`), `date`, `type` (`'opening'` \| `'inflow'` \| `'expense'`), `amount`, `category`, `remarks`, `createdBy` |

---

### F. HRMS, Attendance & Leave Management (6 Models)

1. **`Employee.js`** *(encrypted blob, `timestamps: true`)*: `employeeId` (`A-1001+` / `E-1001+`), `name`, `username`, `role`, `designation`, `department`, `phone`, `email`, `status` (`'Active'` \| `'Inactive'`), `profilePhoto`, `customPermissions`.
2. **`ShiftConfig.js`** *(plain, `timestamps: true`)*: `shiftName`, `startTime` (`"09:00"`), `endTime` (`"18:00"`), `graceMinutes` (15), `breakMinutes` (60), `isDefault`, `applicableTo: [ObjectId]`, `holidays: [String]` (default `['Friday']`).
3. **`DeviceMapping.js`** *(plain, `timestamps: true`)*: `enrollId` (**unique**), `employeeId` (`ref: 'Employee'`), `employeeName`, `employeeEmpId`, `deviceId` (`'F8-DEFAULT'`), `shiftId` (`ref: 'ShiftConfig'`), `shiftName`, `notes`.
4. **`AttendancePunch.js`** *(plain, `timestamps: true`)*: `deviceId`, `enrollId`, `employeeId`, `punchTime: Date`, `punchType` (`IN`, `OUT`, `BREAK_IN`, `BREAK_OUT`, `OT_IN`, `OT_OUT`, `UNKNOWN`), `verifyMode`, `rawPayload`, `processed`, `unmatched`. Indexes: `{ enrollId: 1, punchTime: -1 }`, `{ punchTime: -1 }`.
5. **`AttendanceLog.js`** *(plain, `timestamps: true`)*: `employeeId`, `employeeName`, `employeeEmpId`, `date` (`YYYY-MM-DD`), `shiftId`, `shiftName`, `firstPunchIn`, `lastPunchOut`, `totalHours`, `overtimeHours`, `lateMinutes`, `status` (`PRESENT`, `ABSENT`, `LATE`, `HALF_DAY`, `HOLIDAY`, `LEAVE`, `WEEKEND`), `leaveType`, `remarks`, `manualOverride`, `overriddenBy`. **Unique index**: `{ employeeId: 1, date: 1 }`.
6. **`LeaveRequest.js`** *(plain, `timestamps: true`)*: `employeeId`, `employeeName`, `employeeEmpId`, `leaveType` (`SICK`, `ANNUAL`, `CASUAL`, `UNPAID`, `OTHER`), `fromDate`, `toDate`, `totalDays`, `reason`, `status` (`PENDING`, `APPROVED`, `REJECTED`), `approvedBy`, `approvedAt`, `approveNote`, `createdBy`.

---

### G. Mobile Device Management (MDM) & GPS Telemetry (2 Models)

1. **`DeviceRegistry.js`** *(plain, `timestamps: true`)*:
   - `employeeId` (ref `Employee`, index), `employeeName`, `employeeEmpId`, `deviceId` (**unique**, index), `deviceModel`, `imei` (index), `macAddress`, `manufacturer`, `osVersion`, `platform` (`'android'`), `appVersion`.
   - Telemetry: `batteryLevel` (0–100), `isCharging`, `networkType` (`wifi`|`cellular`|`none`|`unknown`), `isGpsEnabled`, `trackingPermission`, `lastLocation: { lat, lng, accuracy, speed, heading, address, updatedAt }`, `isOnline`, `lastSeen` (index), `status` (`approved`|`pending`|`suspended`|`revoked`).
   - Shift tracking: `trackingMode` (`'shift'`|`'always'`), `shiftId` (ref `ShiftConfig`), `customShift: { enabled, startTime, endTime, workDays[], graceMinutes }`.
   - **Instance Method**: `checkOnline()` returns `true` if `Date.now() - lastSeen <= 5 minutes`.
2. **`DeviceLocationLog.js`** *(plain, `timestamps: true`)*:
   - `employeeId` (index), `employeeName`, `deviceId` (index), `coordinates: { lat, lng }`, `accuracy`, `speed`, `heading`, `altitude`, `batteryLevel`, `isCharging`, `networkType`, `address`, `timestamp` (index).
   - Compound indexes: `{ employeeId: 1, timestamp: -1 }`, `{ deviceId: 1, timestamp: -1 }`.

---

### H. Auth, Audit, Tasks, Notifications & System Config (8 Models)

| File & Model | Storage | Key Fields & Indexes |
|---|---|---|
| `User.js` (`User`) | Plain (`timestamps: true`) | `username` (**unique**), `password` (bcrypt), `role`, `profilePhoto`, `avatarPhoto`, `phone`, `email`, `name`, `designation`, `department` |
| `ActivityLog.js` (`ActivityLog`) | Plain (`timestamps: false`) | `timestamp`, `userId`, `username`, `userRole`, `displayName`, `module`, `action`, `actionCategory` (`MUTATION`/`APPROVAL`/`AUTH`/`UI_CLICK`/`UI_INTERACTION`/`SYSTEM`), `description`, `details`, `ip`, `userAgent`, `method`, `path`, `status`. Indexes on `timestamp`, `(timestamp, username)`, `(timestamp, module)`, `(timestamp, actionCategory)`. |
| `UserDailyActivity.js` (`UserDailyActivity`) | Plain (`timestamps: true`) | `username`, `date` (`YYYY-MM-DD`), `activeSeconds`, `firstActive`, `lastActive`, `lastHeartbeat`, `actionCount`. **Unique index**: `{ username: 1, date: 1 }`. |
| `Todo.js` (`Todo`) | Plain (`timestamps: true`) | `title`, `description`, `completed`, `priority` (`low`/`normal`/`medium`/`high`), `dueDate`, `category`, `assignedTo`, `createdBy`, `createdByName` |
| `Notification.js` (`Notification`) | Encrypted (`timestamps: true`) | `title`, `message`, `type`, `module`, `targetId`, `read`, `createdAt` |
| `Token.js` (`Token`) | Encrypted (`timestamps: true`) | `tokenNo` (`TK-YYMM-NNN`), `subject`, `description`, `status` (`Pending`/`In Progress`/`Resolved`/`Rejected`), `createdBy`, `assignedTo` |
| `MetaData.js` (`MetaData`) | Hybrid (`category` + encrypted `data`) | Stores dropdown lists (`preCarriage`, `receiptPlace`, `vessel`, `country`, `certification`) and custom RBAC roles (`category: 'roles'`). |
| `BackupSetting.js` (`BackupSetting`) | Plain (`timestamps: true`) | `enabled`, `schedule` (`daily`/`weekly`/`monthly`), `time` (`"02:00"`), `dayOfWeek`, `dayOfMonth`, `lastRun`, `backupDirectory`, `timezoneOffset`, `excludeEmployeeImages`, `excludeAttachments` |
