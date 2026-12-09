# ANI Enterprise ERP — Technical Documentation

Welcome to the complete technical documentation for **ANI Enterprise ERP** — a full-stack enterprise resource planning platform for international import/LC trade, local procurement, multi-warehouse stock management, sales & customer ledgers, banking & petty cash, ZKTeco biometric attendance, and Android field-staff MDM tracking.

---

## Documentation Chapters

| # | Document | What You Will Learn |
|---|---|---|
| **01** | **[Architecture, Security & Setup](./01-architecture-and-setup.md)** | System architecture diagram, tech stack, encrypted `/v` gateway, AES DB storage, session anti-hijacking, RBAC (33 modules), Docker/Nginx/Vite setup, env vars, Android APK build pipeline |
| **02** | **[Database Schema & Relationships](./02-database-schema.md)** | Encrypted-blob vs. plain-schema architecture, ER diagram, complete reference for all **51 Mongoose models** and their decrypted JSON shapes |
| **03** | **[End-to-End Business Workflows](./03-business-workflows.md)** | Complete operational flows with diagrams: Import/LC & Deal Receive, Local Purchase & Stock Baseline, Order/Sale/Return/Settlement, Banking & Petty Cash, Approvals, Attendance, MDM |
| **04** | **[Calculations, Formulas & Business Logic](./04-calculations-and-logic.md)** | **Master formula reference** with worked examples and exact source code links: India/China landed cost (Deal Receive & COGS), LC bank/insurance bills & 10% tolerance, IP FIFO allocation, Stock & Baseline math, Sales/Returns/P&L, Customer & C&F balances, Bank/Petty Cash, Attendance/Overtime & Haversine GPS |
| **05** | **[Cascade, Sync & Background Services](./05-cascade-sync-and-services.md)** | Deep dive into all 8 backend services (`purchaseDealCascadeService`, `ipCascadeService`, `brandCascadeService`, `customerSyncService`, `productHealService`, `bankExchangeRateScraper`, `activityLogger`, `mdmRoutes`) + startup self-healing migrations |
| **06** | **[Backend REST API Reference](./06-api-reference.md)** | Complete endpoint inventory across `server/src/index.js` and `mdmRoutes.js`, grouped by domain with auth guards and side effects |
| **07** | **[Frontend Architecture & Reporting](./07-frontend-and-reporting.md)** | View-based SPA (`App.jsx`), React Query + encrypted IndexedDB caching, Socket.IO sync, Axios/`fetch` `/v` gateway, all 35+ modules, and PDF/Excel/DOCX generators |

---

## Quick Start for New Developers

```bash
# 1. Install dependencies (root, server, client)
npm install
cd server && npm install
cd ../client && npm install

# 2. Run hybrid dev (MongoDB in Docker + local Node server :5000 + Vite client :3000)
cd ..
npm run dev

# Or run the entire stack in Docker (Nginx :3000, Express :5000, Mongo :27017)
npm run run:full
```

---

## "Where Do I Look If I Need To...?"

| Task | Start Here |
|---|---|
| Understand why API calls all show up as `POST /v` in DevTools | [01-architecture-and-setup.md](./01-architecture-and-setup.md#32-encrypted-transport-gateway-post-v) |
| Debug a Deal Receive or Cost of Goods landed-cost number | [04-calculations-and-logic.md](./04-calculations-and-logic.md#1-purchase-deal-deal-receive--cost-of-goods-landed-cost) |
| Trace how Stock closing / saleable quantity or Stock Baseline works | [04-calculations-and-logic.md](./04-calculations-and-logic.md#5-stock-management--baseline-engine) |
| Understand how LC Bank Bills, Insurance, 10% Tolerance, or P&L work | [04-calculations-and-logic.md](./04-calculations-and-logic.md#2-lc-management-bank-bills-insurance-tolerance--margin-return) & [Section 7](./04-calculations-and-logic.md#7-profit--loss--lc-conclusion-statement) |
| Trace how Customer Due Balance or Payment Collection is computed | [04-calculations-and-logic.md](./04-calculations-and-logic.md#8-customer-ledger-payments--cf-agent-balances) |
| Modify a Product, Brand, IP, Deal, or Order and see what else updates | [05-cascade-sync-and-services.md](./05-cascade-sync-and-services.md) |
| Add a new permission or debug a 403 error | [01-architecture-and-setup.md](./01-architecture-and-setup.md#4-role-based-access-control-rbac) & [07-frontend-and-reporting.md](./07-frontend-and-reporting.md#15-shared-calculation--permission-utilities-clientsrcutils) |
| Add or modify a PDF / Excel report | [07-frontend-and-reporting.md](./07-frontend-and-reporting.md#3-pdf-excel--docx-reporting-engine) |
| Build the Android Dev or Production APK | [01-architecture-and-setup.md](./01-architecture-and-setup.md#63-building-android-apks-build-apksjs) |
