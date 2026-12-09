# 04. Calculations, Formulas & Business Logic Reference

This is the **authoritative formula reference** for ANI Enterprise ERP. Every formula below is extracted directly from the production codebase with exact source file references and worked examples.

> **Architectural Note on Where Calculations Live**:
> Because most collections store AES-encrypted JSON blobs, **financial line-item math, stock ledger aggregation, LC valuation, and P&L calculations** are executed primarily in shared frontend utilities (`client/src/utils/stockHelpers.js`, `lcValueUtils.js`, `cnfBalanceHelper.js`, `helpers.jsx`) and module components, while **cascades, ID generation, attendance/overtime, bank rate deltas, and self-healing** run on the backend (`server/src/index.js`, `server/src/services/`).

---

## 1. Purchase Deal, Deal Receive & Cost of Goods (Landed Cost)

**Source files**:
- `client/src/components/modules/LCPurchase/LCPurchaseManagement.jsx`
- `client/src/components/modules/LCPurchase/DealReceiveManagement.jsx` (`calculateFormValues`, L388–437)
- `client/src/components/modules/CostOfGoods/CostOfGoods.jsx` (`calculateFormValues`, L896–945)
- `server/src/services/purchaseDealCascadeService.js` (`calculateCostingValues`, `syncDealQuantitiesForDeal`)
- `client/src/utils/lcValueUtils.js` (`getRecCostingKg`, `getCogNetBillBdt`)

### 1.1 Purchase Deal (`LCPurchase`)
$$\text{totalCalculatedAmount} = \text{rate} \times \text{qty}$$
$$\text{liveReceivedQty} = \begin{cases} \sum (\text{r.trucks} \;\|\; \text{r.truckNumbers.length} \;\|\; 1) & \text{if } \text{deal.uom} = \text{'Truck'} \\ \sum (\text{r.quantity} \;\|\; \text{r.receiveQty}) & \text{otherwise (QTY)} \end{cases}$$
$$\text{remainingQty} = \max(0,\; \text{qty} - \text{liveReceivedQty})$$

**Status Logic**:
- `remainingQty <= 0.0001` (client: `<= 0.001`) → `'Completed'`
- `liveReceivedQty > 0 && remainingQty > 0.001` → `'Not Completed'` (backend stores `'Active'`)
- Otherwise → `'Active'`

### 1.2 India vs. China Landed Cost (`DealReceive` & `CostOfGoods`)

#### Case A: INDIA (Default)
Defaults: `rebate = 2.9%`, `cfOtherExpense = 9` BDT/kg (or product's `cnfOther`).

$$\text{totalBill (INR)} = \text{amount} + \text{indTruckFare} + \text{truckChangeFare} + \text{slofCf}$$
$$\text{rebateAmount (INR)} = \frac{\text{totalBill} \times \text{rebate}}{100}$$
$$\text{netBill (INR)} = \text{totalBill} - \text{rebateAmount}$$
$$\text{rateKg (INR/kg)} = \frac{\text{netBill}}{\text{qty}} \quad (\text{0 if qty} = 0)$$
$$\text{rateKgUsd (USD/kg)} = \frac{\text{rateKg}}{\text{rsToDollar}} \quad (\text{0 if rsToDollar} = 0)$$
$$\text{rateKgBdt (BDT/kg)} = \text{rateKgUsd} \times \text{dollarRateBdt}$$
$$\text{costingKg (BDT/kg)} = \text{rateKgBdt} + \text{cfOtherExpense}$$

#### Case B: CHINA (`country.toUpperCase() === 'CHINA'`)
No truck fares, no INR conversion, and `rebateAmount = 0`. `amount` is already in USD:

$$\text{totalBill} = \text{netBill} = \text{amount}, \qquad \text{rebateAmount} = 0$$
$$\text{rateKg} = \text{rateKgUsd} = \frac{\text{amount}}{\text{qty}}$$
$$\text{rateKgBdt} = \text{rateKgUsd} \times \text{dollarRateBdt}$$
$$\text{costingKg} = \text{rateKgBdt} + \text{cfOtherExpense}$$

#### Rounding & Total COG Value (`lcValueUtils.js`)
- `getRecCostingKg(rec)` = `Math.round(costingKg * 100) / 100` (2 decimal places).
- `getCogNetBillBdt(rec)` = `getRecCostingKg(rec) * quantity`.

> **Worked Example (India)**:
> `qty = 25,000 kg`, `amount = 1,500,000 INR`, `indTruckFare = 40,000`, `truckChangeFare = 5,000`, `slofCf = 10,000`, `rebate = 2.9%`, `rsToDollar = 84`, `dollarRateBdt = 122`, `cfOtherExpense = 9`.
> 1. `totalBill` = `1,500,000 + 40,000 + 5,000 + 10,000` = **1,555,000 INR**
> 2. `rebateAmount` = `1,555,000 × 2.9 / 100` = **45,095 INR**
> 3. `netBill` = `1,555,000 - 45,095` = **1,509,905 INR**
> 4. `rateKg` = `1,509,905 / 25,000` = **60.3962 INR/kg**
> 5. `rateKgUsd` = `60.3962 / 84` = **0.719002 USD/kg**
> 6. `rateKgBdt` = `0.719002 × 122` = **87.7183 BDT/kg**
> 7. `costingKg` = `87.7183 + 9` = **96.72 BDT/kg**

---

## 2. LC Management, Bank Bills, Insurance, Tolerance & Margin Return

**Source files**: `client/src/components/modules/LCManagement/LCManagement.jsx`, `LCGatePass.jsx`, `LCExpense.jsx`, `MarginReturn.jsx`, `client/src/utils/lcValueUtils.js`.

### 2.1 Rate & Freight Unit Normalization
- If `0 < rate < 10`, it is treated as USD/kg and scaled to USD/MT: `rateScaled = rate * 1000`.
- If `0 < freight < 0.1`, it is scaled to USD/MT: `freightScaled = freight * 1000`.
- Milestone USD value: $\sum (\text{qty}_{\text{MT}} \times (\text{rateScaled} + \text{freightScaled}))$.
- **LC Open Cost** (`getLcOpenCost`): `ratePerTon + freightPerTon` (USD/MT).

### 2.2 LC Bank Bills (`calculateBankBills`, L5587–5622)
Let `totalAmount` = LC value in BDT (`dollarValue × dollarRate`).

$$\text{marginBill} = \text{totalAmount}, \qquad \text{marginPaid} = \text{totalAmount} \times \frac{\text{bankMargin}}{100}$$

If `lcBillEnabled` is true:
$$\text{lcCommissionAmt} = \text{totalAmount} \times \frac{\text{bankLcCommission}}{100}$$
$$\text{vatOnCommissionAmt} = \text{lcCommissionAmt} \times \frac{\text{bankVatOnCommission}}{100}$$
$$\text{vatOnSwiftChargeAmt} = \text{bankSwiftCharge} \times \frac{\text{bankVatOnSwiftCharge}}{100}$$
$$\text{bankBill} = \text{lcCommissionAmt} + \text{vatOnCommissionAmt} + \text{bankSwiftCharge} + \text{vatOnSwiftChargeAmt} + \text{bankLcApplicationForm} + \text{bankMpCharge} + \text{bankStampCharge}$$
$$\text{totalBankBill} = (\text{marginBill} + \text{bankBill}) - \text{marginPaid}$$

### 2.3 Amendment Bills (`calculateAmendmentBillsValue`, L5684–5782)
$$\text{diffDollar} = \text{newDollarValue} - \text{prevDollarValue}, \qquad \text{baseAmount} = |\text{diffDollar} \times \text{dollarRate}|$$
$$\text{amendmentMarginBill} = \text{baseAmount}, \qquad \text{amendmentMarginPaid} = \text{baseAmount} \times \frac{\text{margin}}{100}$$
$$\text{amendmentBankBill} = \text{commissionAmt} + \text{vatOnCommissionAmt} + \text{swiftCharge} + \text{vatOnSwiftChargeAmt}$$
$$\text{totalAmendmentBankBill} = (\text{amendmentMarginBill} + \text{amendmentBankBill}) - \text{amendmentMarginPaid}$$

### 2.4 Insurance Premiums per Milestone (`lcValueUtils.js:getLCHistoryTimeline`, L133–150)
Default `premiumVat = 15%`; `stampCharge` applies only to the Original LC milestone:

$$\text{baseNetPrem} = \frac{\text{baseAmount} \times (\text{premium} / 100)}{100}$$
$$\text{netPremium} = \text{round}\!\left(\text{baseNetPrem} + \text{baseNetPrem} \times \frac{\text{extraPercent}}{100}\right)$$
$$\text{expectedReturnAmount} = \text{round}\!\left(\text{netPremium} \times \frac{\text{premiumReturn}}{100}\right)$$
$$\text{grossPremium} = \text{round}\!\left(\text{netPremium} + \text{netPremium} \times \frac{\text{premiumVat}}{100} + \text{stampCharge}\right)$$
$$\text{netPayable} = \max(0,\; \text{grossPremium} - \text{expectedReturnAmount})$$

**Insurance Milestone Completion Rule** (`InsurancePayment.jsx`):
- `paid = sum(amount + adjustedAmount)` (excluding `'Return Collection'`).
- `retCollected = sum(returnCollection.amount + (isAdjustReturn ? adjustedAmount : 0))`.
- Status is `'complete'` if `paid >= netPayable - 1` (or `grossPremium - 1`) **AND** `retCollected >= expectedReturnAmount - 1`.

### 2.5 Adjusted LC Values & 10% Tolerance (`lcValueUtils.js:getAdjustedLcValues`, L321–579)
- `openingQtyKg = totalQtyTons * 1000`
- `totalReceivedQtyKg = updatedLcReceive ?? (receivedQtyKg_from_stock + borderSaleQtyKg)`
- `rawBalanceKg = openingQtyKg - totalReceivedQtyKg`
- If `rawBalanceKg < 0` and `enableValueQtyAdjustment === true`:
  $$\text{adjustmentQtyKg} = \min(-\text{rawBalanceKg},\; \text{openingQtyKg} \times 0.10)$$
  $$\text{adjustedQtyKg} = \text{openingQtyKg} + \text{adjustmentQtyKg}$$
- `billValueUsd` = $\sum_{\text{product}} \frac{\text{pRecQtyKg}}{1000} \times (\text{pRate} + \text{pFreight})$
- `adjustedTotalAmount` = `(dollarRate > 0 && billValueUsd > 0) ? billValueUsd * dollarRate : openingValue + actualAdjustmentQtyKg * (openingValue / openingQtyKg)`.

### 2.6 LC Gate Pass & Margin Return
- **LC Gate Pass** (`LCGatePass.jsx:319`): `totalLcValue = lcQuantity * lcRate * dollarRate`; `gpValue = gpQuantity * gpRate * dollarRate`.
- **LC Expense Unpaid** (`LCExpense.jsx:107`): `unpaidVal = max(0, totalBill - totalPaid)` per expense head.
- **Margin Return** (`MarginReturn.jsx:676`):
  - `marginPaid = lc.marginPaid + sum(amnd.amendmentMarginPaid)`
  - `calcReturnAmount = marginPaid - adjustedTotalAmount`
  - `pendingMargin = marginPaid - returnedAmount`

---

## 3. IP Management (FIFO Allocation), PI & Packing List

**Source files**: `client/src/components/modules/IPManagement/IPManagement.jsx`, `PI/PI.jsx`, `PackingList/PackingList.jsx`, `server/src/index.js` (`checkIpExpiryNotifications`, L9893; `checkLcExpiryNotifications`, L9994).

### 3.1 IP FIFO Allocation & Balance (`IPManagement.jsx`, L950–1102)
When an LC references multiple IPs (`ipNumbers[]`), its quantity is deducted **FIFO** (in IP list order) from each IP's remaining quota (`lcRemMap[ipNumber]`), plus up to `10%` tolerance (`toleranceQtyKg`) on `toleranceIpNo` if `enableValueQtyAdjustment` is enabled:
- `remainingQuantity (LC REM)` = `round2(lcRemMap[ipNumber] ?? max(0, ipQty - totalLcQtyKg))`
- `ipBalance` = `round2(max(0, ipQty - totalLcReceiveOnIp))` (FIFO allocation of received stock + border sales).

### 3.2 IP & LC Expiry Status Rules
- **IP Status**:
  - `isExtended = (closeDate - openingDate) > 121 days`
  - `closeDate < today` → `'Expired'`
  - `ceil((closeDate - today) / 86400000) <= 5` → `'Expire Soon'`
  - Else `'Extended'` or `'Active'`.
- **LC Expiry Alerts**:
  - `expiryDate`: `0 <= diffDays <= 15` → `LC Expiring Soon`; `< 0` → `LC Expired`.
  - `latestShipmentDate || extendedShipmentDate`: `0 <= diffDays <= 7` → `LC Latest Shipment Date Expiring Soon`; `< 0` → `Expired`.

### 3.3 PI & Packing List Totals
- **PI (`PI.jsx`, L2691)**: `amount = qty * rate`, `totalFreight = qty * freight`, `grandTotal = sum(amount + totalFreight)`, `grandTotalQuantity = sum(qty)`.
- **Packing List (`PackingList.jsx`, L928)**:
  - For Revised PI: `diffQty = revQty - baseQty`; `displayQty = diffQty < 0 ? revQty : diffQty`.
  - `amount = displayQty * rate`, `totalFreight = displayQty * freight`, `netWeight = displayQty`, `totalAmount = sum(amount + totalFreight)`.

---

## 4. LC Receive, Local Purchase & Purchase Receive

**Source files**: `LCReceive/LCReceive.jsx`, `Purchase/PurchaseManagement.jsx`, `PurchaseReceive/PurchaseReceiveManagement.jsx`, `client/src/utils/helpers.jsx`.

### 4.1 Weight, Packet & Shortage (`LCReceive.jsx:recalculateEntry`, L1514–1547)
- Quantity-driven: `packet = (qty / packetSize).toFixed(2)`, `sweepedPacket = (sweepedQty / packetSize).toFixed(2)`.
- Packet-driven: `quantity = (packet * packetSize).toFixed(2)`, `sweepedQuantity = (sweepedPacket * packetSize).toFixed(2)`.
- **In-House Arrival**:
  $$\text{inHouseQuantity} = \text{quantity} - \text{sweepedQuantity}$$
  $$\text{inHousePacket} = \text{packet} - \text{sweepedPacket}$$
- **Truck Count & C&F Auto-Cost** (`calculateSummaries`, L1549):
  - `totalLcTruck = sum(parsedTruck || (truckNo || hasQty ? 1 : 0))`
  - `indCnFCost` / `bdCnFCost` = `agent.uom === 'QTY' ? totalLcQuantity * agent.commission : totalLcTruck * agent.commission`.

### 4.2 Local Purchase & Purchase Receive
- **Purchase**: `qty = bag * packetSize` (or `bag = qty / packetSize`), `brandTotal = qty * rate`, `dueAmount = max(0, totalAmount - paidAmount)`.
- **Remaining Purchase Qty** (`helpers.jsx:calculatePurchaseRemainingQty`):
  $$\text{remainingQty} = \max(0,\; \text{purchasedQty} - \sum \text{acceptedPurchaseReceives.inHouseQuantity})$$
- **Purchase Receive**: `inHouseQuantity = max(0, qty - sweepedQuantity)`, `inHousePacket = max(0, bag - sweepedPacket)`, `brandTotal = (inHouseQuantity || qty) * rate`.

---

## 5. Stock Management & Baseline Engine

**Source files**: `client/src/utils/stockHelpers.js`, `server/src/index.js` (`normalizeBaselineSnapshot` L642, `adjust-opening` L4826, `reassign-lc` L4727).

### 5.1 Core Inventory Formula (`calculateStockData`)
For every unique key `(warehouse, productName, brand, lcNo)`:

$$\text{inHouseQuantity (Closing)} = \text{opening} + \text{arrivals} + \text{transfersIn} + \text{returns} - \text{transfersOut} - \text{sales} - \text{damages}$$
$$\text{saleableQuantity} = \max(0,\; \text{inHouseQuantity}) - \text{pendingOrderQuantity}$$
*(For pre-sold/negative stock entries, `saleableQuantity = closingQuantity - pendingOrderQuantity`.)*

- **Stock Baseline Cutoff**: When an active `StockBaseline` exists (`status === 'active'`), `opening` is seeded from `activeBaseline.snapshotRecords[]`, and all historical records prior to `baselineDate` are skipped via `isPreBaselineRecord(recordDate, recordCreatedAt)`.
- **Multi-Warehouse (`warehouse === 'All'`)**: Recursively computes each warehouse separately, merges `brandList`, and runs `reconcilePriceReportBrandList` (Price/LC-Price/Group modes) or `getGroupedBrandList` (Short mode).

### 5.2 Packet & Remainder Rollover (`calculatePktRemainder(totalQty, pktSize)`)
- `whole = Math.floor(Math.abs(totalQty) / pktSize + 1e-9)`
- `remainder = Math.max(0, Math.round(Math.abs(totalQty) - whole * pktSize))`
- If `remainder >= pktSize`: `whole += 1`, `remainder = 0`.
- Preserves negative sign for pre-sold stock. Fractional packet = `whole + (remainder / pktSize)`.

### 5.3 Server-Side Baseline Adjustment (`POST /api/stock-baseline/adjust-opening`, L4826)
Matches active baseline record on normalized `(warehouse, productName, brand, lcNo)` (blank LC matches `''`, `'0000'`, `'-'`):
- `add`: `delta = +Math.abs(adjustQuantity)`
- `reduce`: `delta = -Math.abs(adjustQuantity)`
- `set`: `delta = target - currentClosingQuantity` (or `target - existingItem.quantity`)
- Updates `quantity = inHouseQuantity = oldQty + delta`; `packet = inHousePacket = newQty / pktSize` (default `pktSize = 30`). Never mutates historical LC Receive (`Stock`) records.

---

## 6. Orders, General Sales, Border Sales & Returns

**Source files**: `client/src/components/modules/Sale/SaleManagement.jsx`, `Order/OrderManagement.jsx`, `ReturnProduct/ReturnProduct.jsx`, `server/src/index.js` (L919, L4484–5149).

### 6.1 Bag / Quantity 2-Way Conversion
Default `packetSize = 30` kg:
- `bag = quantity / packetSize` (rounded to 2 decimals if non-integer)
- `quantity = bag * packetSize`

### 6.2 Line Totals, Commissions & Invoice Totals (`SaleManagement.jsx`, L2160–2287)
- **General Sale / Order**:
  $$\text{lineTotal} = \begin{cases} \text{bag} \times \text{unitPrice} & \text{if } \text{UOM} = \text{'BAG'} \\ \text{quantity} \times \text{unitPrice} & \text{otherwise (KG/QTY)} \end{cases}$$
- **Border Sale**:
  $$\text{lineTotal} = \begin{cases} \text{quantity} \times \text{unitPrice} & \text{if } \text{UOM} = \text{'QTY'} \\ \text{truck} \times \text{unitPrice} & \text{otherwise (TRUCK)} \end{cases}$$
- **Border C&F Commissions**:
  $$\text{indCommissionTotal} = (\text{indCommissionUom} = \text{'Truck'} \;?\; \text{totalTrucks} : \text{totalQty}) \times \text{indCommissionRate}$$
  $$\text{bdCommissionTotal} = (\text{bdCommissionUom} = \text{'Truck'} \;?\; \text{totalTrucks} : \text{totalQty}) \times \text{bdCommissionRate}$$
- **Invoice Totals**:
  $$\text{subtotal} = \sum \text{brandEntries.totalAmount}$$
  $$\text{grandTotal} = \max(0,\; \text{subtotal} - \text{discount})$$
  $$\text{dueAmount} = \text{grandTotal} - \text{paidAmount}$$
  *(In bulk rate updates and order cascades: `dueAmount = Math.max(0, totalAmount - discount - paidAmount)`.)*

### 6.3 Sales Return Retroactive Recalculation (`ReturnProduct.jsx`, L447–627)
When a return is created, edited, or deleted:
1. Updates `Warehouse` (`location: 'Returned Stock'`) by adding/removing `returnQty` and `bags = (quantity / packetSize).toFixed(2)`.
2. Sums **all** returns for that `(invoiceNo, product, brand)` and recalculates the original `Sale`:
   - `trueOriginalQty = originalQuantity || (be.quantity + be.returnQty)`
   - `be.quantity = Math.max(0, trueOriginalQty - totalRetQty)`
   - `be.packet = Math.max(0, originalPacket - totalRetPkt)` (fallback `packetSize = 50`)
   - `be.totalAmount = (be.quantity * unitPrice).toFixed(2)`
   - `sale.totalAmount = sum(itemTotals).toFixed(2)`
   - `sale.dueAmount = Math.max(0, totalAmount - discount - paidAmount)`

---

## 7. Profit & Loss & LC Conclusion Statement

**Source files**: `client/src/components/modules/Sale/ProfitLoss.jsx`, `client/src/utils/lcValueUtils.js` (`calculateLcConclusion`, L700–1099), `client/src/components/modules/Dashboard/PLAssessmentWidget.jsx`.

### 7.1 Net Sale Quantity (Anti-Double-Deduction Formula)
$$\text{totalRet} = \max(\text{entry.returnQty},\; \text{returnMap}[\text{inv\_prod\_brand}])$$
$$\text{baseQty} = (\text{orig} > 0 \land \text{orig} \ge \text{rawQty}) \;?\; \text{orig} : \text{rawQty}$$
$$\text{netQty} = \text{totalRet} > 0 \;?\; \max(0,\; \text{baseQty} - \text{totalRet}) : \text{rawQty}$$

### 7.2 Unsold Stock Valuation & Profit/Loss
- `inhouseQty = inHouseQuantity ?? max(0, qty - sweepedQuantity)`
- `currentStockQty = max(0, inhouseQty - saleQty - damageQty)`
- **Product Average Cost Priority Waterfall (`getProductAvgCost`)**:
  1. Actual COG weighted average (`sum(round(costingKg * q)) / totalQty`)
  2. In-house stock average
  3. Purchase average
  4. General stock average
  5. LC overall rate
- `currentStockValue = sum(Math.round(currentStockQty * getProductAvgCost(prod)))`
- `finalRevenue = salesRevenue + currentStockValue`
- `finalCost = (useActualCog && selectedLc) ? (totalLcCostOfGoodsAmount + selectedLcInsuranceAmount) : sum(netQty * purchasePrice)`
- **Profit & Margin**:
  $$\text{totalProfit} = \text{finalRevenue} - \text{finalCost}, \qquad \text{margin (\%)} = \begin{cases} \frac{\text{totalProfit}}{\text{finalRevenue}} \times 100 & \text{if } \text{finalRevenue} > 0 \\ 0 & \text{otherwise} \end{cases}$$

### 7.3 LC Conclusion Statement (`calculateLcConclusion`)
- `shortQtyKg = max(0, invQtyKg - rcvQtyKg)`
- `lcInvest = round(invQtyKg * totalRatePerKgBdt)`
- `totalInvest = lcInvest + insuranceAmount`
- `profitOrLoss = (salesValue + unsoldStockPriceAppx) - totalInvest`

### 7.4 P&L Assessment Dashboard Eligibility (`PLAssessmentWidget.jsx`, L231–260)
An LC appears in the P&L Assessment queue when:
1. It is a General-product LC with `plAssessmentDone !== true`
2. `receiveQty >= 0.90 * lcQty` (at least 90% received)
3. `netSaleQty >= 0.90 * receiveQty` (at least 90% sold)

---

## 8. Customer Ledger, Payments & C&F Agent Balances

**Source files**: `client/src/components/modules/Customer/Customer.jsx`, `PaymentCollection.jsx`, `PayToCustomer.jsx`, `client/src/utils/helpers.jsx`, `client/src/utils/cnfBalanceHelper.js`.

### 8.1 Customer Chronological Running Balance (`Customer.jsx`, L1707–1732)
Starting from `currentBalance = 0` (positive = customer owes ANI Enterprise; negative = ANI Enterprise owes customer):

| Event Type | Balance Delta |
|---|---|
| `sale` | `currentBalance += (amount - paid - discount)` |
| `payment` (`paymentHistory`) | `currentBalance -= (amount + discount)` |
| `payToCustomer` (`payToCustomerHistory`) | `currentBalance += amount` |
| `purchase` (local purchase from party) | `currentBalance -= (amount - paid - discount)` |
| `return` | `currentBalance -= (amount - returnExpense)` |

- **Payment Receipt Preview**: `balanceDue = max(0, finalBalance)`; `previousBalance = balanceDue + paidAmount + totalDiscount`.
- **Pay-To-Customer Credit Balance**: `payableBalance = max(0, -finalBalance)`; `prevBal = payableBalance + paidAmount`.
- **Note on Multi-Item Sales History** (`customerSyncService.js`): When syncing a multi-item sale to `Customer.salesHistory`, `paidAmount`, `discount`, and `dueAmount` are attached **only to the first line item** (`pIdx === 0 && eIdx === 0`); subsequent items record `paid: 0, discount: 0, due: amt` to prevent double-counting.

### 8.2 C&F Agent Balance & 3-Pass Payment Allocation (`cnfBalanceHelper.js`)
- **Net Balance**: `totalBalance = stockAndSalesEarned + expenseEarned(type==='bill') - paid(amount + discount)` (excluding requested/rejected payments).
- **Payment Allocation (`allocateAgentPayments`)**:
  - Pass 0: Match payments with explicit `billFrom..billTo` date range.
  - Pass 1: Match payments with direct `lcNo` reference.
  - Pass 2: Chronological FIFO spillover across remaining unpaid bills.
  - Bill status: `'Paid'` if `remainingDue <= 0.01`, `'Partial Paid'` if partially covered, else `'Due'`.

---

## 9. Banking, Petty Cash & Bank Dollar Rates

**Source files**: `Bank/Statement.jsx`, `PattyCash/PattyCash.jsx`, `server/src/index.js` (L5790–6356), `Dashboard/BankDollarRatesWidget.jsx`.

### 9.1 Unified Bank Statement (`Statement.jsx`, L1716–1779)
1. Start from account's configured `openingBalance`.
2. Fold all pre-period transactions (`txDate < startFilter`): `deposit` adds `amount`, `withdrawal` subtracts `amount` → period `openingBal`.
3. Walk in-period transactions chronologically: `deposit` adds, `withdrawal` subtracts → `closingBalance = openingBal + sumDeposits - sumWithdrawals`, `netMovement = sumDeposits - sumWithdrawals`.

### 9.2 Petty Cash Running Balance (`PattyCash.jsx`, L1161–1330)
- `opening` entry resets `runningBal = amt`; `inflow` adds `amt`; `expense` subtracts `amt`.
- Period report: `openingBalance = activeOpeningRecord.amount + net(obDate..startDate)`; `closingBalance = openingBalance + periodIn - periodOut`.

### 9.3 Bank Dollar Rate Priority & Delta (`server/src/index.js`, L5963–6022)
1. Today's `isManualOverride` record
2. Live scraped website/PDF circular rate
3. Today's saved DB record
4. Most recent past DB record (`buyRate` fallback: `todayRate - 1.10`)
5. Static `BANK_REGISTRY` baseline (`buyRate` fallback: `todayRate - 1.10`)

- `changeDiff = Number((todayRate - previousRate).toFixed(2))`
- `change = Math.abs(changeDiff)`, `changeType = changeDiff > 0 ? 'increase' : (changeDiff < 0 ? 'decrease' : 'same')`.
- Manual override defaults: `previousRate = latestPast || (todayRate - 0.10)`; `buyRate = todayRate - 1.00`.

---

## 10. Attendance, Overtime, Active Usage & MDM GPS

**Source files**: `server/src/index.js` (L577–608, L10232–10683, L12433), `client/src/components/modules/MDM/MdmManagement.jsx`.

### 10.1 Daily Attendance & Overtime (`processEmployeeDay`, L10238–10371)
- **Leave Days**: `Math.max(1, Math.round((toDate - fromDate) / 86400000) + 1)` (inclusive).
- **Worked Hours**: `totalHours = Math.round(((lastOut - firstIn) / 3600000) * 100) / 100`.
- **Lateness**: `lateMin = (firstIn - shiftStart) / 60000`, `lateMinutes = max(0, round(lateMin))`:
  - `lateMin > graceMinutes + 240` → `'HALF_DAY'`
  - `lateMin > graceMinutes` → `'LATE'`
  - Otherwise → `'PRESENT'`
- **Scheduled Shift Hours**: `max(0, (endH + endM/60) - (startH + startM/60) - breakMinutes/60)`.
- **Overtime (`overtimeHours`)**: Maximum of 3 methods:
  $$\text{overtimeHours} = \max(0,\; \text{otAfterShiftEnd},\; \text{otExcessHours},\; \text{otDedicated})$$
  - `otAfterShiftEnd`: `(lastOut - shiftEnd) / 3600000` if `lastOut > shiftEnd`
  - `otExcessHours`: `totalHours - scheduledShiftHours` if `totalHours > scheduledShiftHours`
  - `otDedicated`: `(last OT_OUT - first OT_IN) / 3600000`

### 10.2 Biometric Punch-Type Auto-Resolution (`resolvePunchesForUserDay`, L10638–10683)
For punches without an explicit non-`IN`/`UNKNOWN` type:
- Single punch → `IN`; first punch → `IN`; last punch → `OUT`
- Within `20 min` of first punch → `IN`; within `45 min` of last punch → `OUT`
- Local Dhaka hour `>= 17` → `OUT`; otherwise alternates (`odd index → OUT`, `even index → IN`).

### 10.3 User Active Time Clustering (`calculateActiveTimeFromTimestamps`, L577–608)
- Clusters sorted activity timestamps with `idleThreshold = 5 min` and `baseAction = 1 min`.
- Each cluster contributes `max(60s, sessionEnd - sessionStart)`; live sessions within 5 min of `now` add `now - sessionEnd`.
- Heartbeat (`POST /api/logs/heartbeat`) clamps `activeSeconds` to `[0, 120]` per pulse.

### 10.4 MDM Route Distance (`MdmManagement.jsx`, L93–103)
Uses the **Haversine formula** (`R = 6371 km`):
$$a = \sin^2\!\left(\frac{\Delta\phi}{2}\right) + \cos(\phi_1)\cos(\phi_2)\sin^2\!\left(\frac{\Delta\lambda}{2}\right), \qquad d = 2R \cdot \operatorname{atan2}\!\left(\sqrt{a},\; \sqrt{1-a}\right)$$
- `totalDistanceKm = sum(haversine(log[i-1], log[i])).toFixed(2)`
- `durationMin = Math.round((endTime - startTime) / 60000)`
- `batteryDrain = Math.max(0, startBattery - endBattery)`
