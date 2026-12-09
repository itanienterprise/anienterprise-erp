# 01. Architecture, Security & Environment Setup

This document explains the overall architecture of **ANI Enterprise ERP**, its security and encryption layer, role-based access control (RBAC), local/Docker development setup, and Android APK build pipeline.

---

## 1. System Architecture Overview

ANI Enterprise ERP is a full-stack JavaScript application designed for international import/export (LC-based trade), local procurement, multi-warehouse inventory management, sales & customer ledgers, treasury/banking, ZKTeco biometric attendance, and Android field-staff MDM tracking.

```mermaid
flowchart TB
    subgraph Clients["Client Applications"]
        Web["Web Browser (React 19 + Vite 7)"]
        APK["Android APK (Capacitor 8 + WorkManager)"]
        ZK["ZKTeco F8 Biometric Device (ADMS / TCP)"]
    end

    subgraph Edge["Reverse Proxy (Production)"]
        Nginx["Nginx (client/nginx.conf)<br/>SPA Static + /api, /v, /socket.io, /iclock"]
    end

    subgraph Backend["Node.js / Express 5 Server (server/src/index.js)"]
        GW["POST /v Encrypted Gateway<br/>(HMAC-SHA256 + AES Payload)"]
        Sec["securityMiddleware + sessionSecurity"]
        API["apiRouter (REST Endpoints + RBAC)"]
        MDM["mdmRoutes (/api/mdm)"]
        IO["Socket.IO Server (Real-Time Sync)"]
        Cache["In-Memory Decrypted Cache"]
        Services["Cascade, Sync, Heal & Scraper Services"]
    end

    subgraph DB["Persistence"]
        Mongo["MongoDB (erp_db)<br/>51 Collections + sessions"]
        Backups["server/backups/*.json"]
    end

    Web -->|HTTPS / WSS| Nginx
    APK -->|HTTPS / X-Session-Token| Nginx
    ZK -->|HTTP /iclock & /cdata| Nginx
    Nginx --> GW
    Nginx --> IO
    Nginx --> API
    GW --> Sec --> API
    API --> MDM
    API --> Cache
    API --> Services
    Services --> Mongo
    API --> Mongo
    API --> Backups
```

### Technology Stack

| Layer | Technology | Key Details |
|---|---|---|
| **Frontend** | React 19, Vite 7, Tailwind CSS 4 | View-based SPA (`App.jsx`), TanStack React Query v5, Socket.IO Client |
| **Client Export / Maps** | jsPDF + autoTable, SheetJS (`xlsx`), `docx`, Leaflet | 40+ PDF/Excel reports, bank application DOCX, live GPS maps |
| **Mobile App** | Capacitor 8 (`@capacitor/android`) | Dual APK targets (`dev` and `main`), background GPS telemetry |
| **Backend** | Node.js 20, Express 5, Socket.IO 4 | Monolithic API in `server/src/index.js` + modular services in `server/src/services/` |
| **Database** | MongoDB + Mongoose 9 | 51 collections; 39 use AES-encrypted JSON blobs; session store via `connect-mongo` |
| **Security** | `crypto-js`, `bcryptjs`, `helmet`, `express-session`, `express-rate-limit`, `express-mongo-sanitize` | Encrypted API gateway (`POST /v`), HMAC request signing, session anti-hijacking |
| **Hardware Integration** | `node-zklib` + ZKTeco ADMS HTTP push | Biometric attendance sync over LAN TCP (port 4370) or ADMS cloud push |

---

## 2. Repository Directory Structure

```text
anienterprise-erp/
├── docker-compose.yml          # 3 services: server (5000), client (3000->80), mongo (27017)
├── package.json                # Root orchestration scripts (dev, run:full, build:apk:*)
├── build-apks.js               # Automated Capacitor Android APK build script (dev/main)
├── capacitor.config.json       # Root Capacitor config
├── .env.example                # Root environment template
├── docs/                       # Technical documentation (this suite)
├── client/
│   ├── Dockerfile              # Multi-stage Node 20 build -> Nginx Alpine
│   ├── nginx.conf              # Reverse proxy for /api, /v, /socket.io, /iclock, /cdata
│   ├── vite.config.js          # Dev server (port 3000), proxy, manual vendor chunking
│   └── src/
│       ├── main.jsx            # Bootstrap, QueryClientProvider, PDF SW, APK interceptor
│       ├── App.jsx             # View-based SPA router, auth/session sync, navigation
│       ├── hooks/useQueries.js # TanStack Query hooks & query keys
│       ├── utils/              # api.js, encryption.js, socket.js, stockHelpers.js,
│       │                       # lcValueUtils.js, cnfBalanceHelper.js, helpers.jsx,
│       │                       # permissionHelper.js, pdfGenerator.js, excelGenerator.js
│       └── components/modules/ # 35+ domain feature modules
└── server/
    ├── Dockerfile              # Node 20 Alpine
    ├── backups/                # Manual & scheduled JSON database backups
    └── src/
        ├── index.js            # Express app, middleware, startup migrations, REST APIs, timers
        ├── middleware/         # securityMiddleware.js, sessionSecurity.js
        ├── models/             # 51 Mongoose models
        ├── services/           # Cascade, sync, healing, scraper, audit log, MDM routes
        ├── utils/              # encryption.js
        └── scripts/            # One-off data repair scripts
```

---

## 3. Security, Encryption & Session Architecture

Understanding this layer is critical before debugging any API request or inspecting MongoDB directly.

### 3.1 Database-Level AES Encryption (`server/src/utils/encryption.js`)
- **39 of 51 MongoDB collections** store their entire business document as a single AES-encrypted string in `{ data: "<ciphertext>" }` using `CryptoJS.AES.encrypt(JSON.stringify(payload), SECRET_KEY)`.
- `SECRET_KEY` defaults to `'ani1820'` if unset in `.env`.
- `decryptRecordWithUnwrap()` defensively unwraps up to 5 layers of nested `{ data: "<ciphertext>" }` wrappers to guard against double-encryption.
- **Implication for developers**: You cannot run standard MongoDB field queries (e.g., `Sale.find({ customerName: 'ABC' })`) on encrypted collections unless an unencrypted index field was explicitly exposed on the schema (`Sale.invoiceNo`, `Sale.orderNo`, `Sale.saleType`, `PI.piNumber`, `PackingList.packingListNumber`, `MetaData.category`). Most queries fetch all documents in a collection (often served from `memoryCache`), decrypt them in memory, and filter in JavaScript.

### 3.2 Encrypted Transport Gateway (`POST /v`)
- In the browser and APK, `client/src/utils/api.js` intercepts both `axios` and global `window.fetch` calls targeting `/api/*` (excluding `/health`, `FormData`, and backup/restore endpoints).
- Instead of sending `GET /api/sales` or `POST /api/stock` in plain text, the client wraps the request into:
  ```json
  { "p": "/api/sales?lightweight=true", "m": "GET", "d": null }
  ```
- The client signs the payload with `HMAC-SHA256(JSON.stringify(payload) + "|" + timestamp, SECRET_KEY)` (sent in `X-Signature` and `X-Timestamp`), AES-encrypts it into `{ payload: "<ciphertext>" }`, and sends **`POST /v`**.
- On the server (`server/src/middleware/securityMiddleware.js` and `server/src/index.js:1072`):
  1. Validates `x-signature` and `x-timestamp` (5-minute replay protection window).
  2. Decrypts `req.body.payload` and verifies the HMAC signature.
  3. `POST /v` restores `req.url`, `req.query`, `req.method`, and `req.body`, then dispatches internally to `apiRouter`.
  4. On any 2xx mutation (`POST`/`PUT`/`PATCH`/`DELETE`), `POST /v` automatically triggers `broadcastUpdate()` to invalidate caches and emit a Socket.IO `data_updated` event.
- **Response encryption** is opt-in (`x-encrypt-response: true` header or `ENCRYPT_API_RESPONSES=true` env var) so standard gzip compression remains effective.

### 3.3 Session Authentication & Anti-Hijacking (`server/src/middleware/sessionSecurity.js`)
ANI Enterprise ERP uses **Express Sessions backed by MongoDB (`connect-mongo`, cookie `erp_session`)** — **not JWTs**.
- **Password hashing**: `bcryptjs` (10 rounds). Legacy SHA-256 hashes are automatically upgraded to bcrypt on successful login (`verifyPassword` in `server/src/index.js:299`).
- **Mobile APK Bridge** (`server/src/index.js:412`): Because Capacitor WebViews can have cross-origin cookie restrictions, the server accepts `X-Session-Id` or `X-Session-Token` headers and synthesizes the signed `erp_session` cookie before `express-session` runs.
- **4 Continuous Integrity Checks** on every authenticated request:
  1. **User-Agent Binding**: Mismatch destroys the session and returns `401 SESSION_HIJACK_DETECTED`.
  2. **IP Subnet Roaming Guard**: If the client's `/24` (IPv4) or `/48` (IPv6) subnet changes (excluding loopback), the request must present a valid `x-session-token` (256-bit hex compared with `crypto.timingSafeEqual`). If valid, the session smoothly roams to the new IP; otherwise it is destroyed (`401`).
  3. **CSRF / Mutation Token Guard**: All state-mutating requests (`POST`/`PUT`/`DELETE`/`PATCH`, after unwrapping `/v`) require a valid `x-session-token` header (`403 INVALID_SESSION_TOKEN`).
  4. **Session Lifetime**: `rememberMe = true` allows a 30-day absolute lifetime; otherwise an 8-hour inactivity timeout applies.

### 3.4 Rate Limiting
- **`loginLimiter`**: 30 attempts per 15 minutes, keyed by `${clientIp}_${username}` (applied to both `/api/auth/login` and `/v` requests targeting login).
- **`generalLimiter`**: 50,000 requests per 15 minutes on `/api`, skipping private LAN IPs and authenticated sessions.

---

## 4. Role-Based Access Control (RBAC)

Permissions are enforced both **server-side** (`verifyPermission`, `adminOnly`, `isUserAdmin` in `server/src/index.js:1950-2251`) and **client-side** (`hasPermission` in `client/src/utils/permissionHelper.js`).

### Permission Resolution Order
1. **Admin Bypass**: `username` in `['admin', 'superadmin']` or role in `['admin', 'superadmin', 'administrator']` has full access.
2. **Role Defaults**: Built-in defaults for `admin`, `incharge`, `lc manager`, `head of sales`, `sales manager`, `accounts manager`, `border manager`, `data entry`, and `staff`.
3. **Custom Role Overrides**: Stored in `MetaData` (`category: 'roles'`), managed via the **Role Creation** UI.
4. **Per-Employee Custom Permissions**: `employee.customPermissions`, deep-merged over the role defaults.

### 33 Permission Modules
`employees`, `attendance`, `port`, `importerExporter`, `cnf`, `cnfPayment`, `ipManagement`, `pi`, `packingList`, `trSetup`, `product`, `customer`, `lcReceive`, `warehouse`, `stock`, `sales`, `borderSale`, `purchase`, `purchaseReceive`, `profitLoss`, `costOfGoods`, `paymentCollection`, `payToCustomer`, `bank`, `insurance`, `insurancePayment`, `lcManagement`, `lcGp`, `lcExpense`, `returnProduct`, `backupRestore`, `log`, `dashboard`.

Standard actions are `view`, `add`, `edit`, `delete`, plus module-specific special flags such as `firstApprove`, `secondApprove`, `approve`, `special`, `showPrice`/`showRate`, `lcPriceReport`, `editLcReceive`, `editDollarRate`, `deleteBill`, `deleteAmendment`, `deleteRevision`, `approveLeave`, and `openingBalance`.

---

## 5. Caching & Real-Time Synchronization

- **Server In-Memory Cache (`memoryCache`, `server/src/index.js:152`)**: Caches decrypted arrays for 25+ high-read collections (e.g., `stock`, `sales`, `customers`, `products`, `lcPurchases`, `dealReceives`, `warehouses`, `pendingIndicators` with 45s TTL).
- **Invalidation & Broadcast**: `broadcastUpdate(moduleName, action, payload)` clears dependent cache keys and emits Socket.IO `data_updated`.
- **Client Cache**: TanStack Query (`staleTime: 5 min`, `gcTime: 24 hr`) persists query data encrypted in IndexedDB (`client/src/utils/secureStorage.js`) for instant reloads, while `client/src/utils/socket.js` listens for `data_updated` events to trigger live refreshes.

---

## 6. Environment Setup & Running the Project

### 6.1 Environment Variables

Copy `.env.example` (root), `server/.env.example`, and `client/.env.example` as needed:

| Variable | Scope | Default | Description |
|---|---|---|---|
| `PORT` | Server | `5000` | Express HTTP + Socket.IO port |
| `TZ` | Server / Docker | `Asia/Dhaka` | Critical for attendance shifts, daily reports, and auto-backups |
| `MONGODB_URI` | Server | `mongodb://mongo:27017/erp_db` | MongoDB connection string |
| `SECRET_KEY` | Server & Client (`VITE_SECRET_KEY`) | `ani1820` | Shared AES + HMAC secret (must match between client and server!) |
| `SESSION_SECRET` | Server | `ani_enterprise_erp_secret_key` | Express session signing secret |
| `COOKIE_SECURE` | Server | `false` | Set `true` in production behind HTTPS |
| `ALLOWED_ORIGINS` | Server | *(all)* | Comma-separated allowed CORS origins |
| `DEFAULT_ADMIN_USERNAME` / `PASSWORD` | Server | `admin` / `admin123` | Seeded only when `User` collection is empty |
| `ZK_DEVICE_IP` / `ZK_DEVICE_PORT` | Server | `192.168.0.74` / `4370` | ZKTeco F8 biometric device LAN TCP address |
| `ZK_LIVE_POLL_INTERVAL_MS` | Server | `25000` | ZKTeco live polling interval |
| `VITE_API_URL` | Client | `http://localhost:5000` | Target backend URL (primarily used for Capacitor APK builds) |

### 6.2 Running Locally vs. Docker

```bash
# 1. Recommended hybrid dev (MongoDB in Docker, Node server + Vite client locally)
npm run dev

# 2. Fully local (requires local MongoDB running on port 27017)
npm run dev:local

# 3. Full Docker stack (Nginx on :3000, Express on :5000, Mongo on 127.0.0.1:27017)
npm run run:full
```

- **Dev Vite proxy** (`client/vite.config.js`): Listens on port `3000` and proxies `/api`, `/v`, and `/socket.io` to `http://127.0.0.1:5000`.
- **Prod Nginx** (`client/nginx.conf`): Serves built assets from `/usr/share/nginx/html`, allows `100M` uploads (for backup restores), and proxies `/api/`, `/v`, `/socket.io`, `/iclock/`, and `/cdata` to `http://server:5000`.

### 6.3 Building Android APKs (`build-apks.js`)

```bash
npm run build:apk:dev   # Builds ANI-ERP-Dev.apk  (appId: com.anienterprise.erp.dev -> LAN dev URL)
npm run build:apk:main  # Builds ANI-ERP-Main.apk (appId: com.anienterprise.erp -> prod HTTPS URL)
npm run build:apk:all   # Builds both targets and copies ANI-ERP.apk & ANI-Enterprise-ERP-MDM.apk
```

The script automatically updates `strings.xml`, `android/app/build.gradle`, and `capacitor.config.json`, builds Vite with the target `VITE_API_URL`, runs `npx cap sync android`, invokes `./gradlew assembleDebug`, and outputs the APK + SHA-256 checksum to the repository root.

---

## 7. Background Timers, Auto-Backup & Startup Migrations

On startup, `server/src/index.js` runs:
1. `seedAdminUser()` — creates default admin if no users exist.
2. `ensureHistoricalBankRates()` — seeds yesterday's bank USD rate baselines.
3. `runSystemSelfHealingMigrations()` — cleans zero-stock baseline items, normalizes active baseline snapshots, backfills `PurchaseReceive.customerId`, trims/deduplicates product brands, repairs mismatched sale item rates, and repairs `Customer.salesHistory`.
4. **Recurring intervals** (no external cron daemon required):
   - **Every 60s**: Evicts expired in-memory PDF previews (5 min TTL).
   - **Every 60s**: Runs `checkAndRunBackup()` (auto-backup scheduler in user timezone, retains latest 10 `auto_backup_*.json` files in `server/backups/`) and IP/LC expiry notification checks.
   - **Every 24h**: Prunes `UI_CLICK` logs > 7 days, `ActivityLog` > 90 days, and `Notification` > 60 days.
   - **At +3.5s / +4.5s**: Runs attendance timezone shift repair and 14-day punch-type auto-healer.
