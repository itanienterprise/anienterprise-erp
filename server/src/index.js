process.env.TZ = process.env.TZ || 'Asia/Dhaka';
const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const dotenv = require('dotenv');
const cookieParser = require('cookie-parser');
const session = require('express-session');
const { MongoStore } = require('connect-mongo');
const fs = require('fs');
const path = require('path');
let multer;
try {
  multer = require('multer');
} catch (e) {
  console.warn('[Server] multer not found in node_modules, falling back to direct JSON/stream parser');
}
const BackupSetting = require('./models/BackupSetting');
const crypto = require('crypto');

const uploadDir = path.resolve(__dirname, '../backups/uploads');
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}
const backupUpload = multer ? multer({
  dest: uploadDir,
  limits: { fileSize: 500 * 1024 * 1024 } // 500 MB limit
}) : {
  single: () => (req, res, next) => next()
};

const attUpload = multer ? multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 } // 25 MB limit for USB attendance logs
}) : {
  single: () => (req, res, next) => next()
};

// Filter out noisy raw internal logs from 3rd-party node-zklib library ('ok tcp', 'ok udp')
const _origConsoleLog = console.log;
console.log = function (...args) {
  if (args.length === 1 && typeof args[0] === 'string') {
    const trimmed = args[0].trim();
    if (trimmed === 'ok tcp' || trimmed === 'ok udp') {
      return;
    }
  }
  return _origConsoleLog.apply(console, args);
};

// Safe error formatter for ZKTeco library errors (handles ZKError, Error, string, etc.)
function formatZkError(err) {
  if (!err) return 'Unknown error';
  if (typeof err === 'string') return err;
  if (err.message) return err.message;
  if (err.err && err.err.message) return err.err.message;
  if (typeof err.toast === 'function') {
    try {
      const msg = err.toast();
      if (msg) return msg;
    } catch (_) { }
  }
  if (err.err && typeof err.err === 'string') return err.err;
  if (err.code) return `Connection error (${err.code})`;
  if (err.err && err.err.code) return `Connection error (${err.err.code})`;
  try {
    return JSON.stringify(err);
  } catch (_) {
    return String(err);
  }
}

let ZKLib, ZKConstants, ZKUtils;
try {
  ZKLib = require('node-zklib');
  ZKConstants = require('node-zklib/constants');
  ZKUtils = require('node-zklib/utils');
} catch (e) {
  console.warn('[Attendance] node-zklib not loaded:', e.message);
}

dotenv.config();

const {
  sessionSecurityMiddleware,
  generateSessionToken,
  generateSessionFingerprint,
  getClientIp,
  getIpSubnet
} = require('./middleware/sessionSecurity');

const http = require('http');
const { Server } = require('socket.io');

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

// Restricted CORS Whitelisting (configurable via ALLOWED_ORIGINS; always allows Capacitor/APK & LAN)
const configuredOrigins = (process.env.ALLOWED_ORIGINS || '')
  .split(',')
  .map((o) => o.trim().replace(/\/+$/, ''))
  .filter(Boolean);

const isAllowedOrigin = (origin) => {
  if (!origin) return true;
  if (configuredOrigins.length === 0) return true;

  const normalized = origin.trim().replace(/\/+$/, '');
  if (configuredOrigins.includes(normalized)) return true;

  // Allow Capacitor / Cordova / Android WebView & local LAN origins for ERP mobile apps
  if (
    /^(capacitor|ionic):\/\/localhost$/i.test(normalized) ||
    /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(normalized) ||
    /^https?:\/\/(192\.168\.\d{1,3}\.\d{1,3}|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})(:\d+)?$/i.test(normalized)
  ) {
    return true;
  }
  return false;
};

const httpServer = http.createServer(app);
const io = new Server(httpServer, {
  cors: {
    origin: (origin, callback) => {
      if (isAllowedOrigin(origin)) {
        callback(null, true);
      } else {
        callback(new Error('Socket CORS blocked: Unauthorized origin'));
      }
    },
    credentials: true,
    methods: ['GET', 'POST']
  },
  pingInterval: 10000,
  pingTimeout: 5000,
  transports: ['websocket', 'polling']
});
app.set('io', io);

io.on('connection', (socket) => {
  const count = io.engine ? io.engine.clientsCount : (io.sockets?.sockets ? io.sockets.sockets.size : 1);
  console.log(`[Socket] Client connected: id=${socket.id}, total clients=${count}`);

  socket.on('disconnect', (reason) => {
    const remaining = io.engine ? io.engine.clientsCount : 0;
    console.log(`[Socket] Client disconnected: id=${socket.id} (${reason}), remaining clients=${remaining}`);
  });
});

// In-Memory Fast Cache for frequent heavy read endpoints
const memoryCache = {
  stock: null,
  sales: null,
  purchases: null,
  purchaseReceives: null,
  customers: null,
  customersLightweight: null,
  employeesLightweight: null,
  warehouses: null,
  insurancePayments: null,
  cnfPayments: null,
  returns: null,
  costOfGoods: null,
  tokens: null,
  products: null,
  ipRecords: null,
  ipRecordsLightweight: null,
  pendingIndicators: null,
  pendingTimestamp: 0
};

// In-Flight Request Coalescing Map: prevents thundering herd DB queries when multiple users refresh simultaneously
const inFlightCacheFetches = new Map();

const coalesceCachedFetch = (cacheKey, fetcher) => {
  if (memoryCache[cacheKey]) {
    return Promise.resolve(memoryCache[cacheKey]);
  }
  if (inFlightCacheFetches.has(cacheKey)) {
    return inFlightCacheFetches.get(cacheKey);
  }
  const currentPromise = (async () => {
    const result = await fetcher();
    // Only populate cache if this in-flight fetch was not invalidated mid-flight
    if (inFlightCacheFetches.get(cacheKey) === currentPromise) {
      memoryCache[cacheKey] = result;
    }
    return result;
  })().finally(() => {
    if (inFlightCacheFetches.get(cacheKey) === currentPromise) {
      inFlightCacheFetches.delete(cacheKey);
    }
  });
  inFlightCacheFetches.set(cacheKey, currentPromise);
  return currentPromise;
};

const clearCacheKey = (k) => {
  memoryCache[k] = null;
  inFlightCacheFetches.delete(k);
};

const invalidateMemoryCache = (modName, options = {}) => {
  const mod = (modName || '').toLowerCase().trim();
  clearCacheKey('pendingIndicators');
  if (!mod || mod === 'all') {
    Object.keys(memoryCache).forEach(k => { if (k !== 'pendingTimestamp') clearCacheKey(k); });
    inFlightCacheFetches.clear();
    return;
  }
  if (['ip', 'ips', 'ip-record', 'ip-records', 'iprecord', 'iprecords'].includes(mod)) {
    clearCacheKey('ipRecords');
    clearCacheKey('ipRecordsLightweight');
  }
  if (['stock', 'stock-baseline'].includes(mod)) {
    clearCacheKey('stock');
    clearCacheKey('warehouses');
  }
  if (['sale', 'sales'].includes(mod)) {
    if (!options?.preserveSalesCache) {
      clearCacheKey('sales');
    }
    clearCacheKey('customers');
    clearCacheKey('customersLightweight');
  }
  if (['purchase', 'purchases'].includes(mod)) clearCacheKey('purchases');
  if (['purchase-receive', 'purchase-receives', 'purchasereceive', 'purchasereceives'].includes(mod)) {
    clearCacheKey('purchaseReceives');
    clearCacheKey('stock');
    clearCacheKey('warehouses');
  }
  if (['lc-purchase', 'lc-purchases', 'lcpurchase', 'lcpurchases'].includes(mod)) {
    clearCacheKey('lcPurchases');
  }
  if (['deal-receive', 'deal-receives', 'dealreceive', 'dealreceives'].includes(mod)) {
    clearCacheKey('dealReceives');
    clearCacheKey('lcPurchases');
  }
  if (['customer', 'customers', 'payment-collection', 'paymentcollection', 'payments', 'pay-to-customer', 'paytocustomer'].includes(mod)) {
    clearCacheKey('customers');
    clearCacheKey('customersLightweight');
    if (!options?.preserveSalesCache) {
      clearCacheKey('sales');
    }
  }
  if (['employee', 'employees'].includes(mod)) {
    clearCacheKey('employeesLightweight');
  }
  if (['warehouse', 'warehouses', 'transfer', 'transfers'].includes(mod)) {
    clearCacheKey('warehouses');
    clearCacheKey('stock');
  }
  if (['insurance-payment', 'insurance-payments'].includes(mod)) clearCacheKey('insurancePayments');
  if (['cnf-payment', 'cnf-payments'].includes(mod)) clearCacheKey('cnfPayments');
  if (['return', 'returns', 'return-product', 'return-products', 'returnproduct', 'returnproducts'].includes(mod)) {
    clearCacheKey('returns');
    clearCacheKey('stock');
    clearCacheKey('warehouses');
    clearCacheKey('customers');
    if (!options?.preserveSalesCache) {
      clearCacheKey('sales');
    }
  }
  if (['cost-of-goods', 'costofgoods', 'cog'].includes(mod)) {
    clearCacheKey('costOfGoods');
  }
  if (['token', 'tokens'].includes(mod)) {
    clearCacheKey('tokens');
  }
  if (['product', 'products'].includes(mod)) {
    clearCacheKey('products');
  }
  if (['pi', 'pis', 'proforma-invoice'].includes(mod)) {
    clearCacheKey('pi');
  }
  if (['packing-list', 'packing-lists', 'packinglist', 'packinglists'].includes(mod)) {
    clearCacheKey('packingLists');
    clearCacheKey('packingListsLightweight');
  }
  if (['deposit', 'deposits'].includes(mod)) clearCacheKey('deposits');
  if (['withdrawal', 'withdrawals'].includes(mod)) clearCacheKey('withdrawals');
  if (['fund-transfer', 'fund-transfers', 'fundtransfer'].includes(mod)) clearCacheKey('fund-transfers');
  if (['bank-dollar-rates', 'bankdollarrates'].includes(mod)) clearCacheKey('bankDollarRates');
  clearCacheKey('pendingIndicators');
};

const broadcastUpdate = (moduleName, action = 'update', payload = {}) => {
  try {
    invalidateMemoryCache(moduleName, payload);
    const clientsCount = io.engine ? io.engine.clientsCount : (io.sockets?.sockets ? io.sockets.sockets.size : 0);
    console.log(`[Socket] Broadcasting real-time update: module=${moduleName}, action=${action}, clientsCount=${clientsCount}`);
    io.emit('data_updated', {
      module: moduleName,
      action,
      payload,
      timestamp: Date.now()
    });
  } catch (err) {
    console.error('[Socket] Broadcast error:', err);
  }
};
app.set('broadcastUpdate', broadcastUpdate);

const apiRouter = express.Router();
const PORT = process.env.PORT || 5000;

// Security Packages
const helmet = require('helmet');
const mongoSanitize = require('express-mongo-sanitize');
const rateLimit = require('express-rate-limit');
const bcrypt = require('bcryptjs');

// Private & Local IP Helper
const isPrivateIP = (ip) => {
  if (!ip) return true;
  const clean = ip.replace(/^::ffff:/, '').trim();
  return (
    clean === '127.0.0.1' ||
    clean === '::1' ||
    clean === 'localhost' ||
    clean.startsWith('192.168.') ||
    clean.startsWith('10.') ||
    /^172\.(1[6-9]|2[0-9]|3[0-1])\./.test(clean) ||
    clean.startsWith('169.254.')
  );
};

// Password Hashing & Verification Utilities
const hashPassword = async (plainPassword) => {
  return await bcrypt.hash(plainPassword, 10);
};

const verifyPassword = async (plainPassword, storedPasswordHash, userDoc = null) => {
  if (!storedPasswordHash || !plainPassword) return false;

  // 1. Bcrypt hash check ($2a$ or $2b$)
  if (storedPasswordHash.startsWith('$2a$') || storedPasswordHash.startsWith('$2b$')) {
    return await bcrypt.compare(plainPassword, storedPasswordHash);
  }

  // 2. Legacy SHA-256 fallback (auto-upgrades to bcrypt on match)
  const sha256Hash = CryptoJS.SHA256(plainPassword).toString(CryptoJS.enc.Hex);
  if (sha256Hash === storedPasswordHash) {
    if (userDoc) {
      try {
        userDoc.password = await hashPassword(plainPassword);
        await userDoc.save();
        console.log(`[Security] Upgraded password for '${userDoc.username}' to bcrypt.`);
      } catch (e) {
        console.error('Failed to auto-upgrade password hash:', e);
      }
    }
    return true;
  }

  return false;
};

// Rate Limiters
const authIpBurstLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 80, // IP-wide auth burst ceiling regardless of username or mfaToken (supports office NAT while blocking single-IP DDoS)
  standardHeaders: true,
  legacyHeaders: false,
  validate: false,
  keyGenerator: (req) => getClientIp(req) || 'unknown',
  message: { message: 'Too many authentication requests from this network. Please wait a few minutes and try again.' }
});

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 30, // max 30 attempts per username/IP
  standardHeaders: true,
  legacyHeaders: false,
  validate: false,
  keyGenerator: (req) => {
    const rawUser = req.body?.username ?? req.body?.d?.username;
    const user = typeof rawUser === 'string' ? rawUser.toLowerCase().trim() : '';
    const cleanIp = getClientIp(req) || 'unknown';
    return `${cleanIp}_${user}`;
  },
  message: { message: 'Too many login attempts from this account. Please try again after 15 minutes.' }
});

const mfaLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 30, // max 30 MFA challenge/verify requests per IP + challenge
  standardHeaders: true,
  legacyHeaders: false,
  validate: false,
  keyGenerator: (req) => {
    const cleanIp = getClientIp(req) || 'unknown';
    const tokenPrefix = String(req.body?.mfaToken || req.body?.d?.mfaToken || '').slice(0, 12);
    return `${cleanIp}_mfa_${tokenPrefix}`;
  },
  message: { message: 'Too many verification attempts. Please wait a few minutes and try again.' }
});

const generalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 50000, // High ceiling for active ERP office sessions
  standardHeaders: true,
  legacyHeaders: false,
  validate: false,
  skip: (req) => {
    const ip = req.ip || req.connection?.remoteAddress || '';
    if (isPrivateIP(ip)) return true;
    if (req.session && req.session.user) return true;
    const path = req.originalUrl || req.url || '';
    if (path.includes('/api/auth/login') || path.includes('/api/auth/mfa/')) return true;
    return false;
  },
  message: { message: 'Too many requests from this IP. Please try again later.' }
});

// Middleware
// 0. HTTP Compression (Gzip / Deflate for minimal bandwidth usage across all routes)
const compression = require('compression');
app.use(compression({
  threshold: 1024,
  level: 6
}));

// 1. HTTP Security Headers
app.use(helmet({
  crossOriginEmbedderPolicy: false,
  crossOriginResourcePolicy: { policy: 'cross-origin' },
  contentSecurityPolicy: false // Keep disabled for dev HMR / inline styles
}));

// 2. Restricted CORS Whitelisting (already declared above)
app.use(cors({
  origin: (origin, callback) => {
    if (isAllowedOrigin(origin)) {
      callback(null, true);
    } else {
      callback(new Error('CORS blocked: Unauthorized origin'));
    }
  },
  credentials: true
}));

// 3. Payload limits (Safe 15mb default to prevent memory-exhaustion DoS)
app.use(express.json({ limit: '15mb' }));
app.use(express.urlencoded({ limit: '15mb', extended: true }));

// 4. NoSQL injection sanitizer (Express 5 compatible)
app.use((req, res, next) => {
  if (req.body && typeof req.body === 'object') {
    mongoSanitize.sanitize(req.body, { replaceWith: '_' });
  }
  if (req.params && typeof req.params === 'object') {
    mongoSanitize.sanitize(req.params, { replaceWith: '_' });
  }
  next();
});

// 5. Cookie parser
app.use(cookieParser());

// 6. General rate limit for direct API requests
app.use('/api', generalLimiter);

// Security Middleware (Decryption and Signature Verification)
const securityMiddleware = require('./middleware/securityMiddleware');
app.use(securityMiddleware);

// Mobile APK & Cross-Origin Session Header Bridge
// Allows Android WebView / Capacitor requests where third-party cookies are blocked
// to seamlessly authenticate via X-Session-Id or X-Session-Token
const cookieSignature = require('cookie-signature');
const tokenToSessionIdCache = new Map();

const resolveSessionIdFromToken = async (token) => {
  if (typeof token !== 'string' || !/^[a-f0-9]{64}$/i.test(token)) return null;
  if (tokenToSessionIdCache.has(token)) {
    return tokenToSessionIdCache.get(token);
  }
  try {
    const sessionCol = mongoose.connection.collection('sessions');
    const doc = await sessionCol.findOne({
      session: { $regex: token }
    });
    if (doc && doc._id) {
      if (tokenToSessionIdCache.size >= 1000) {
        const oldestKey = tokenToSessionIdCache.keys().next().value;
        if (oldestKey !== undefined) tokenToSessionIdCache.delete(oldestKey);
      }
      tokenToSessionIdCache.set(token, doc._id);
      return doc._id;
    }
  } catch (err) {
    console.error('[Session Bridge] Error looking up token in sessions:', err);
  }
  return null;
};

app.use(async (req, res, next) => {
  try {
    let sessionId = req.headers['x-session-id'];
    const sessionToken = req.headers['x-session-token'];

    if (!sessionId && sessionToken) {
      sessionId = await resolveSessionIdFromToken(sessionToken);
    }

    if (sessionId && (!req.headers.cookie || !req.headers.cookie.includes('erp_session='))) {
      const sessionSecret = process.env.SESSION_SECRET || 'ani_enterprise_erp_secret_key';
      const signed = 's:' + cookieSignature.sign(sessionId, sessionSecret);
      const existing = req.headers.cookie ? `${req.headers.cookie}; ` : '';
      req.headers.cookie = `${existing}erp_session=${encodeURIComponent(signed)}`;
      if (req.cookies) {
        req.cookies['erp_session'] = signed;
      }
    }
  } catch (e) {
    console.error('[Session Bridge] Error synthesizing session cookie:', e);
  }
  next();
});

// Session Configuration
app.use(session({
  name: 'erp_session',
  secret: process.env.SESSION_SECRET || 'ani_enterprise_erp_secret_key',
  resave: false,
  saveUninitialized: false,
  store: MongoStore.create({
    mongoUrl: process.env.MONGODB_URI || 'mongodb://mongo:27017/erp_db',
    collectionName: 'sessions',
    touchAfter: 24 * 3600 // touch session once every 24h
  }),
  rolling: false,
  cookie: {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production' && process.env.COOKIE_SECURE === 'true',
    sameSite: 'lax'
  }
}));

// Session Cookie Expiration Middleware based on Remember Me
app.use((req, res, next) => {
  if (req.session && req.session.user) {
    if (req.session.rememberMe) {
      req.session.cookie.maxAge = 30 * 24 * 60 * 60 * 1000;
    } else {
      req.session.cookie.expires = false;
      req.session.cookie.maxAge = null;
    }
  }
  next();
});

// Session Hijacking Protection Middleware
app.use(sessionSecurityMiddleware);

// Database Connection
mongoose.connect(process.env.MONGODB_URI || 'mongodb://mongo:27017/erp_db')
  .then(() => {
    console.log('MongoDB connected successfully');
    seedAdminUser();
    if (typeof ensureHistoricalBankRates === 'function') {
      ensureHistoricalBankRates().catch(e => console.warn('Historical bank rates auto-seed error:', e.message));
    }
  })
  .catch(err => console.log('MongoDB connection error:', err));

const IpRecord = require('./models/IpRecord');
const Importer = require('./models/Importer');
const Port = require('./models/Port');
const Stock = require('./models/Stock');
const Product = require('./models/Product');
const Customer = require('./models/Customer');
const Warehouse = require('./models/Warehouse');
const Damage = require('./models/Damage');
const Sale = require('./models/Sale');
const Purchase = require('./models/Purchase');
const PurchaseReceive = require('./models/PurchaseReceive');
const LCPurchase = require('./models/LCPurchase');
const DealReceive = require('./models/DealReceive');
const Return = require('./models/Return');
const Token = require('./models/Token');
const User = require('./models/User');
const MfaChallenge = require('./models/MfaChallenge');
const Employee = require('./models/Employee');
const { validatePasswordPolicy, generateStrongPassword } = require('./utils/passwordPolicy');
const { isSmtpConfigured, sendMfaOtpEmail } = require('./services/emailService');
const { acquireOtpSendSlot, checkMfaVerifyLockout } = require('./services/otpGuardService');
const {
  EMAIL_OTP_TTL_MS,
  EMAIL_RESEND_COOLDOWN_MS,
  CHALLENGE_VERIFY_TTL_MS,
  CHALLENGE_ENROLL_TTL_MS,
  MAX_CHALLENGE_ATTEMPTS,
  hashSecretValue,
  generateMfaToken,
  generateNumericOtp,
  normalizeEmail,
  isValidEmail,
  maskEmail,
  getSafeMfaStatus
} = require('./services/mfaService');
const { PRE_AUTH_MFA_PATHS, registerMfaRoutes } = require('./routes/mfaRoutes');
const Notification = require('./models/Notification');
const Bank = require('./models/Bank');
const Deposit = require('./models/Deposit');
const Withdrawal = require('./models/Withdrawal');
const FundTransfer = require('./models/FundTransfer');
const PattyCash = require('./models/PattyCash');
const Exporter = require('./models/Exporter');
const Supplier = require('./models/Supplier');
const CostOfGoods = require('./models/CostOfGoods');
const CnF = require('./models/CnF');
const Insurance = require('./models/Insurance');
const LCManagement = require('./models/LCManagement');
const LCGatePass = require('./models/LCGatePass');
const LCExpense = require('./models/LCExpense');
const MarginReturn = require('./models/MarginReturn');
const PI = require('./models/PI');
const PackingList = require('./models/PackingList');
// Ensure packingListNumber uniqueness index is dropped to allow intentional duplicates
PackingList.collection.dropIndex('packingListNumber_1').catch(() => { });
const TRSetup = require('./models/TRSetup');
const MetaData = require('./models/MetaData');
const CnFPayment = require('./models/CnFPayment');
const InsurancePayment = require('./models/InsurancePayment');
const StockBaseline = require('./models/StockBaseline');
const Todo = require('./models/Todo');
const BankDollarRate = require('./models/BankDollarRate');
const { encryptData, decryptData, decryptRecordWithUnwrap } = require('./utils/encryption');
const { updateBrandAcrossAllCollections } = require('./services/brandCascadeService');
const { cascadeIpUpdate, cascadeProductUpdate, cascadeProductIpNameUpdate } = require('./services/ipCascadeService');
const { cascadePurchaseDealUpdate, cascadeDealReceiveUpdate, cascadeCostOfGoodsUpdate, cascadeStockUpdate, syncDealQuantitiesForDeal, syncAllPurchaseDealCascades } = require('./services/purchaseDealCascadeService');
const { syncSaleOnSave, syncSaleOnDelete, repairAllCustomerSalesHistory } = require('./services/customerSyncService');
const { repairCorruptedGarlicProducts } = require('./services/productHealService');
const { scrapeBankWebsites, matchBankToRate, BANK_REGISTRY, extractCircularDate } = require('./services/bankExchangeRateScraper');
const CryptoJS = require('crypto-js');
const ActivityLog = require('./models/ActivityLog');
const UserDailyActivity = require('./models/UserDailyActivity');

// ─── Attendance Module Models ────────────────────────────────────────────────
const AttendancePunch = require('./models/AttendancePunch');
const AttendanceLog = require('./models/AttendanceLog');
const ShiftConfig = require('./models/ShiftConfig');
const LeaveRequest = require('./models/LeaveRequest');
const DeviceMapping = require('./models/DeviceMapping');

// ─── MDM (Mobile Device Management) Module ───────────────────
const DeviceRegistry = require('./models/DeviceRegistry');
const DeviceLocationLog = require('./models/DeviceLocationLog');
const createMdmRouter = require('./services/mdmRoutes');
// ────────────────────────────────────────────────────────────────────────────

// Intelligent Cluster-based Calculation of Actual ERP Active Usage Time
const calculateActiveTimeFromTimestamps = (timestamps, isLive = false, idleThresholdMs = 5 * 60 * 1000, baseActionMs = 60 * 1000) => {
  if (!timestamps || timestamps.length === 0) return 0;
  const times = timestamps.map(t => new Date(t).getTime()).filter(n => !isNaN(n)).sort((a, b) => a - b);
  if (times.length === 0) return 0;

  let totalActiveMs = 0;
  let sessionStart = times[0];
  let sessionEnd = times[0];

  for (let i = 1; i < times.length; i++) {
    const diff = times[i] - times[i - 1];
    if (diff <= idleThresholdMs) {
      sessionEnd = times[i];
    } else {
      const sessionDuration = Math.max(baseActionMs, sessionEnd - sessionStart);
      totalActiveMs += sessionDuration;
      sessionStart = times[i];
      sessionEnd = times[i];
    }
  }

  let lastSessionDuration = Math.max(baseActionMs, sessionEnd - sessionStart);
  if (isLive) {
    const now = Date.now();
    const timeSinceLastAction = Math.max(0, now - sessionEnd);
    if (timeSinceLastAction <= idleThresholdMs) {
      lastSessionDuration += timeSinceLastAction;
    }
  }
  totalActiveMs += lastSessionDuration;
  return totalActiveMs;
};
const {
  logActivity,
  resolveModuleFromPath,
  sanitizePayload,
  generateOperationDescription,
  resolveActionDetails,
  extractFilledFields,
  computeUpdatedFields,
  resolvePayloadObject
} = require('./services/activityLogger');

// Auto-seed admin user if no users exist, and ensure default admin contact details are populated
const seedAdminUser = async () => {
  try {
    const defaultUsername = process.env.DEFAULT_ADMIN_USERNAME || 'admin';
    const defaultPassword = process.env.DEFAULT_ADMIN_PASSWORD || 'Admin@1234';
    const defaultAdminEmail = process.env.DEFAULT_ADMIN_EMAIL || 'it@anienterprises.com.bd';
    const defaultAdminPhone = process.env.DEFAULT_ADMIN_PHONE || '+8801334768688';

    const userCount = await User.countDocuments();
    if (userCount === 0) {
      const hashedPassword = await hashPassword(defaultPassword);
      const adminUser = new User({
        username: defaultUsername,
        password: hashedPassword,
        role: 'admin',
        email: defaultAdminEmail,
        phone: defaultAdminPhone
      });
      await adminUser.save();
      console.log(`Default admin user (${defaultUsername}) created successfully.`);
    } else {
      const adminUser = await User.findOne({ username: defaultUsername });
      if (adminUser) {
        let updated = false;
        if (!adminUser.email || adminUser.email === 'admin@ani-enterprise.com') {
          adminUser.email = defaultAdminEmail;
          updated = true;
        }
        if (!adminUser.phone || adminUser.phone.includes('X')) {
          adminUser.phone = defaultAdminPhone;
          updated = true;
        }
        if (updated) {
          await adminUser.save();
          console.log(`Default admin contact info populated (${adminUser.email}, ${adminUser.phone}).`);
        }
      }
    }
  } catch (error) {
    console.error('Error seeding admin user:', error);
  }
};

// Normalize stock baseline records (PUSKAR NANO, V D, RANI MIX, RAPID MEDIUM, SHIDDHART MEDIUM, and cleanup KHESHARI DAL ghost entries)
const normalizeBaselineSnapshot = (decrypted) => {
  if (!decrypted || !Array.isArray(decrypted.snapshotRecords)) return { changed: false, decrypted };

  let changed = false;

  // 1. Filter out zeroed historical ghost entries:
  // - DIPOK 1, KOILAS, ROYEL KING under KHESHARI DAL
  // - rangoli < 100 kg remainder
  const filtered = decrypted.snapshotRecords.filter(r => {
    const p = (r.productName || '').trim().toUpperCase();
    const b = (r.brand || '').trim().toLowerCase();
    const qty = parseFloat(r.inHouseQuantity ?? r.quantity) || 0;

    if (p === 'KHESHARI DAL' && ['dipok 1', 'koilas', 'royel king'].includes(b)) {
      changed = true;
      return false;
    }
    if (b === 'rangoli' && qty < 100) {
      changed = true;
      return false;
    }
    return true;
  });

  // 2. Renaming mappings in HILI & BOGURA:
  // - VD (59,830 kg in HILI, 600 kg in BOGURA) -> PUSKAR NANO
  // - SONPURI (42,680 kg in HILI) -> V D
  // - RANGOLI (41,990 kg in HILI) -> RANI MIX
  // - SEVEN STAR (41,566 kg + 17,475 kg in HILI) -> SHIDDHART MEDIUM
  // - 5,880 kg & 21,051 kg in HILI -> RAPID MEDIUM
  const normalized = filtered.map(r => {
    const b = (r.brand || '').trim().toLowerCase();
    const wh = (r.warehouse || '').trim().toUpperCase();
    const qty = parseFloat(r.inHouseQuantity ?? r.quantity) || 0;

    if (b === 'v d' && (r.lcNo === '087326010686' || r.lcNo === '087326010693')) {
      changed = true;
      return { ...r, brand: 'PUSKAR NANO' };
    }
    if (wh === 'HILI' && b === 'sonpuri' && r.lcNo === '0385') {
      changed = true;
      return { ...r, brand: 'V D' };
    }
    if (wh === 'HILI' && b === 'rangoli' && r.lcNo === '087326010693') {
      changed = true;
      return { ...r, brand: 'RANI MIX' };
    }
    if (wh === 'HILI' && b === 'seven star') {
      changed = true;
      return { ...r, brand: 'SHIDDHART MEDIUM' };
    }
    if (wh === 'HILI' && b === 'rani mix' && (Math.abs(qty - 5880) < 1 || Math.abs(qty - 21051) < 1)) {
      changed = true;
      return { ...r, brand: 'RAPID MEDIUM' };
    }
    if ((r.productName || '').trim().toUpperCase() === 'WHEAT' && (r.lcNo || '').trim() === '087326010665') {
      if ((r.brand || '').trim().toUpperCase() !== 'F C I') {
        changed = true;
        return { ...r, brand: 'F C I' };
      }
    }
    return r;
  });

  // 3. Explicitly ensure RAPID MEDIUM and SHIDDHART MEDIUM exist in HILI if missing
  const hasRapid1 = normalized.some(r => r.warehouse === 'HILI' && (r.brand || '').trim().toUpperCase() === 'RAPID MEDIUM' && r.lcNo === '0000');
  if (!hasRapid1) {
    normalized.push({
      warehouse: 'HILI',
      productName: 'MOSUR DAL',
      brand: 'RAPID MEDIUM',
      quality: 'MEDIUM',
      packetSize: 30,
      inHouseQuantity: 5880,
      inHousePacket: 196,
      quantity: 5880,
      packet: 196,
      purchasedPrice: 0,
      rate: 0,
      lcNo: '0000',
      unit: 'kg'
    });
    changed = true;
  }
  const hasRapid2 = normalized.some(r => r.warehouse === 'HILI' && (r.brand || '').trim().toUpperCase() === 'RAPID MEDIUM' && r.lcNo === '073926010073');
  if (!hasRapid2) {
    normalized.push({
      warehouse: 'HILI',
      productName: 'MOSUR DAL',
      brand: 'RAPID MEDIUM',
      quality: 'MEDIUM',
      packetSize: 30,
      inHouseQuantity: 21051,
      inHousePacket: 701.7,
      quantity: 21051,
      packet: 701.7,
      purchasedPrice: 0,
      rate: 0,
      lcNo: '073926010073',
      unit: 'kg'
    });
    changed = true;
  }

  const hasShiddhart1 = normalized.some(r => r.warehouse === 'HILI' && (r.brand || '').trim().toUpperCase() === 'SHIDDHART MEDIUM' && r.lcNo === '0000');
  if (!hasShiddhart1) {
    normalized.push({
      warehouse: 'HILI',
      productName: 'MOSUR DAL',
      brand: 'SHIDDHART MEDIUM',
      quality: 'MEDIUM',
      packetSize: 30,
      inHouseQuantity: 41566,
      inHousePacket: 1385.5333333333333,
      quantity: 41566,
      packet: 1385.5333333333333,
      purchasedPrice: 0,
      rate: 0,
      lcNo: '0000',
      unit: 'kg'
    });
    changed = true;
  }
  const hasShiddhart2 = normalized.some(r => r.warehouse === 'HILI' && (r.brand || '').trim().toUpperCase() === 'SHIDDHART MEDIUM' && r.lcNo === '073926010073');
  if (!hasShiddhart2) {
    normalized.push({
      warehouse: 'HILI',
      productName: 'MOSUR DAL',
      brand: 'SHIDDHART MEDIUM',
      quality: 'MEDIUM',
      packetSize: 30,
      inHouseQuantity: 17475,
      inHousePacket: 582.5,
      quantity: 17475,
      packet: 582.5,
      purchasedPrice: 0,
      rate: 0,
      lcNo: '073926010073',
      unit: 'kg'
    });
    changed = true;
  }

  if (changed || normalized.length !== decrypted.snapshotRecords.length) {
    let totalInHouseBags = 0;
    let totalInHouseKg = 0;
    let totalStockValuation = 0;

    normalized.forEach(r => {
      const qty = parseFloat(r.inHouseQuantity ?? r.quantity) || 0;
      const pkt = parseFloat(r.inHousePacket ?? r.packet) || 0;
      const rate = parseFloat(r.purchasedPrice ?? r.rate) || 0;
      totalInHouseKg += qty;
      totalInHouseBags += pkt;
      totalStockValuation += (qty * rate);
    });

    decrypted.snapshotRecords = normalized;
    if (decrypted.summary) {
      decrypted.summary.totalInHouseQuantity = totalInHouseKg;
      decrypted.summary.totalInHousePacket = totalInHouseBags;
      decrypted.summary.totalValuation = totalStockValuation;
      decrypted.summary.totalBrands = new Set(normalized.map(s => `${s.productName}|${s.brand}`)).size;
    }
  }

  return { changed, decrypted };
};

const cleanupZeroStockBaselineItems = async () => {
  try {
    const baselines = await StockBaseline.find({});
    for (const doc of baselines) {
      if (!doc.data) continue;
      let decrypted;
      try {
        decrypted = decryptData(doc.data);
      } catch (e) {
        continue;
      }
      if (!decrypted || !Array.isArray(decrypted.snapshotRecords)) continue;

      const { changed, decrypted: normalizedDecrypted } = normalizeBaselineSnapshot(decrypted);

      if (changed) {
        const encrypted = encryptData(normalizedDecrypted);
        await StockBaseline.updateOne({ _id: doc._id }, { $set: { data: encrypted } });
        console.log(`[Startup Migration] Normalized records in StockBaseline ${doc._id}`);
      }
    }
  } catch (error) {
    console.error('Error cleaning up baseline items on startup:', error);
  }
};

// Migration: Re-populate customerId on all PurchaseReceive documents.
// Runs automatically after every backup restore to prevent customer purchase history
// mismatches caused by old backups that didn't store the customerId on Purchase Receives.
const migratePurchaseReceiveCustomerIds = async () => {
  try {
    const PRModel = mongoose.models['PurchaseReceive'];
    const PModel = mongoose.models['Purchase'];
    const CModel = mongoose.models['Customer'];
    if (!PRModel || !PModel || !CModel) return;

    const prDocs = await PRModel.find({});
    const purchaseDocs = await PModel.find({});
    const customerDocs = await CModel.find({});

    const customers = customerDocs.map(c => {
      let data = {};
      try { data = c.data ? decryptData(c.data) : {}; } catch (e) { }
      return { _id: c._id.toString(), ...data };
    }).filter(c => c.companyName || c.customerName);

    const purchaseByNo = {};
    purchaseDocs.forEach(p => {
      let data = {};
      try { data = p.data ? decryptData(p.data) : {}; } catch (e) { }
      const pNo = (data.purchaseNo || data.invoiceNo || '').trim().toUpperCase();
      if (pNo && !purchaseByNo[pNo]) purchaseByNo[pNo] = data;
    });

    const isPRMatchForCustomer = (prData, cust) => {
      const cComp = (cust.companyName || '').trim().toLowerCase();
      const cCust = (cust.customerName || '').trim().toLowerCase();
      const prComp = (prData.companyName || '').trim().toLowerCase();
      const prSupp = (prData.supplierName || '').trim().toLowerCase();

      if (cComp && prComp && (prComp === cComp || prComp.includes(cComp) || cComp.includes(prComp))) return true;
      if (cComp && prSupp && (prSupp === cComp || prSupp.includes(cComp) || cComp.includes(prSupp))) return true;
      if (cCust && prSupp && (prSupp === cCust || prSupp.includes(cCust) || cCust.includes(prSupp))) {
        if (!prComp || !cComp || prComp === cComp || prComp.includes(cComp) || cComp.includes(prComp)) return true;
      }
      return false;
    };

    let updated = 0;
    for (const prDoc of prDocs) {
      let prData = {};
      try { prData = prDoc.data ? decryptData(prDoc.data) : {}; } catch (e) { continue; }

      if (prData.customerId) continue;

      const pNo = (prData.purchaseNo || prData.purchaseReceiveNo || '').trim().toUpperCase();
      let targetCustomerId = null;

      if (pNo && purchaseByNo[pNo] && purchaseByNo[pNo].customerId) {
        targetCustomerId = purchaseByNo[pNo].customerId;
      }

      if (!targetCustomerId) {
        const matchedCust = customers.find(c => isPRMatchForCustomer(prData, c));
        if (matchedCust) targetCustomerId = matchedCust._id;
      }

      if (targetCustomerId) {
        prData.customerId = targetCustomerId;
        try {
          await PRModel.findByIdAndUpdate(prDoc._id, { data: encryptData(prData) });
          updated++;
        } catch (e) {
          console.error(`[PR Migration] Error updating PR ${prDoc._id}:`, e.message);
        }
      }
    }

    if (updated > 0) {
      console.log(`[Post-Restore Migration] Populated customerId on ${updated} PurchaseReceive document(s).`);
      if (memoryCache) memoryCache.purchaseReceives = null;
    }
  } catch (err) {
    console.error('[Post-Restore Migration] migratePurchaseReceiveCustomerIds error:', err);
  }
};

// Aligns sale item rates when unitPrice is the true price matching totalAmount
const repairSaleItemRates = async () => {
  try {
    const sales = await Sale.find();
    let fixedCount = 0;
    for (const doc of sales) {
      let saleData = doc.data ? decryptData(doc.data) : doc;
      if (saleData && saleData.data && typeof saleData.data === 'string') {
        try { saleData = decryptData(saleData.data); } catch (e) { }
      }
      if (!saleData || !Array.isArray(saleData.items)) continue;
      let modified = false;

      saleData.items.forEach(item => {
        (item.brandEntries || []).forEach(be => {
          const up = parseFloat(be.unitPrice);
          const r = parseFloat(be.rate);
          const tot = parseFloat(be.totalAmount);
          const qty = parseFloat(be.quantity);
          if (up > 0 && r > 0 && Math.abs(up - r) > 0.001) {
            if (tot > 0 && qty > 0 && Math.abs(qty * up - tot) < 1) {
              be.rate = up;
              be.amount = tot;
              modified = true;
            }
          }
        });
      });

      if (modified) {
        doc.data = encryptData(saleData);
        await doc.save();
        fixedCount++;
      }
    }
    if (fixedCount > 0) {
      console.log(`[Self-Healing] Repaired item rates on ${fixedCount} sale document(s).`);
    }
  } catch (e) {
    console.error('[Self-Healing] Error repairing sale item rates:', e);
  }
};

// Universal Product & Brand Normalization:
// Audits every product in the database, removes duplicate brand entries,
// trims names, and ensures catalog data integrity across all products.
const normalizeAllProductsAndBrands = async () => {
  try {
    const products = await Product.find({});
    let fixed = 0;
    for (const doc of products) {
      if (!doc.data) continue;
      let pData = decryptData(doc.data);
      if (!pData) continue;
      let changed = false;

      // Normalize product name
      if (pData.name && typeof pData.name === 'string') {
        const cleanName = pData.name.trim();
        if (cleanName !== pData.name) {
          pData.name = cleanName;
          changed = true;
        }
      }

      // Normalize and deduplicate brands across every product
      if (Array.isArray(pData.brands)) {
        const seen = new Set();
        const cleanBrands = [];
        for (const b of pData.brands) {
          const bName = typeof b === 'string' ? b.trim() : (b.brand || b.brandName || '').trim();
          if (!bName) continue;
          const key = bName.toLowerCase();
          if (!seen.has(key)) {
            seen.add(key);
            if (typeof b === 'object' && b !== null) {
              cleanBrands.push({ ...b, brand: bName });
            } else {
              cleanBrands.push({ brand: bName });
            }
          } else {
            changed = true;
          }
        }
        if (cleanBrands.length !== pData.brands.length) {
          pData.brands = cleanBrands;
          changed = true;
        }
      }

      if (changed) {
        doc.data = encryptData(pData);
        await doc.save();
        fixed++;
      }
    }
    if (fixed > 0) {
      console.log(`[Self-Healing] Universally normalized ${fixed} product(s) in catalog.`);
    }
  } catch (err) {
    console.error('[Self-Healing] Error in normalizeAllProductsAndBrands:', err);
  }
};

// Universal System Self-Healing Migrations:
// Runs automatically after every backup restore, on server startup, or via universal trigger.
// 1. Cleans up obsolete zero-stock baseline records across all inventory.
// 2. Re-populates customerId on PurchaseReceive documents.
// 3. Universally audits and normalizes all products and brands in the catalog.
// 4. Synchronizes sale item rates where unitPrice is the agreed price across all sales.
// 5. Scans and repairs all customer sales history and ledger balances across the database.
// 6. Clears all memory caches so frontend receives clean, exact live figures.
const runSystemSelfHealingMigrations = async () => {
  try {
    console.log('[Self-Healing] Running universal database normalization & self-healing...');
    if (typeof cleanupZeroStockBaselineItems === 'function') {
      await cleanupZeroStockBaselineItems();
    }
    if (typeof migratePurchaseReceiveCustomerIds === 'function') {
      await migratePurchaseReceiveCustomerIds();
    }
    if (typeof normalizeAllProductsAndBrands === 'function') {
      await normalizeAllProductsAndBrands();
    }
    if (typeof repairSaleItemRates === 'function') {
      await repairSaleItemRates();
    }
    if (typeof repairAllCustomerSalesHistory === 'function') {
      await repairAllCustomerSalesHistory();
    }
    if (typeof invalidateMemoryCache === 'function') {
      invalidateMemoryCache();
    }
    console.log('[Self-Healing] Universal self-healing completed successfully.');
    return {
      success: true,
      message: 'Universal self-healing completed successfully! All product catalogs, stock balances, and customer ledgers have been audited and synchronized.'
    };
  } catch (err) {
    console.error('[Self-Healing] Error during universal self-healing:', err);
    throw err;
  }
};

// Run self-healing migrations on server startup once DB is connected
if (mongoose.connection.readyState === 1) {
  runSystemSelfHealingMigrations();
} else {
  mongoose.connection.once('open', () => {
    runSystemSelfHealingMigrations();
  });
}

// Secure Gateway
app.post('/v', (req, res, next) => {
  const { p, m, d } = req.body;
  if (!p || !m) return res.status(400).json({ message: 'Invalid gateway request' });

  const executeDispatch = () => {
    // Internal dispatching (strip any protocol/host so p is always a relative path)
    let cleanP = p;
    if (typeof cleanP === 'string' && (cleanP.startsWith('http://') || cleanP.startsWith('https://'))) {
      try {
        const u = new URL(cleanP);
        cleanP = u.pathname + u.search;
      } catch (_) { }
    }
    req.targetApiPath = cleanP;
    req.url = cleanP;
    req.originalUrl = cleanP;
    req.method = m;
    req.body = d;

    const methodUpper = String(m || '').toUpperCase();
    if (['POST', 'PUT', 'DELETE', 'PATCH'].includes(methodUpper)) {
      const origSend = res.send;
      let broadcastSent = false;
      res.send = function (data) {
        if (!broadcastSent && !req._broadcastDone && res.statusCode >= 200 && res.statusCode < 300) {
          broadcastSent = true;
          req._broadcastDone = true;
          const match = String(p || '').match(/\/api\/([a-zA-Z0-9_-]+)/);
          if (match && match[1]) {
            const mod = match[1].toLowerCase();
            if (!['logs', 'auth', 'health'].includes(mod)) {
              console.log(`[Gateway Mutation] ${methodUpper} ${p} succeeded -> broadcasting module '${mod}'`);
              broadcastUpdate(mod, methodUpper.toLowerCase(), {
                path: p.split('?')[0]
              });
            }
          }
        }
        return origSend.apply(this, arguments);
      };
    }

    // Extract and populate req.query from p so router handlers receive query parameters
    try {
      const qIndex = p.indexOf('?');
      if (qIndex !== -1) {
        const qs = p.slice(qIndex + 1);
        const searchParams = new URLSearchParams(qs);
        req.query = Object.fromEntries(searchParams.entries());
      } else {
        req.query = {};
      }
    } catch (e) {
      req.query = {};
    }

    // Pass to internal router
    apiRouter(req, res, next);
  };

  // If this gateway call is attempting to login or verify MFA, apply strict rate limiters
  const cleanGatewayPath = typeof p === 'string' ? p.split('?')[0].replace(/\/+$/, '') : '';
  if (cleanGatewayPath === '/api/auth/login') {
    return authIpBurstLimiter(req, res, () => loginLimiter(req, res, executeDispatch));
  }
  if (PRE_AUTH_MFA_PATHS.includes(cleanGatewayPath) || cleanGatewayPath === '/api/auth/mfa/email/send-setup-code') {
    return authIpBurstLimiter(req, res, () => mfaLimiter(req, res, executeDispatch));
  }

  executeDispatch();
});

// Universal Authentication Middleware for ERP API
const requireAuth = (req, res, next) => {
  if (req.method === 'OPTIONS') return next();

  // Extract path without query parameters or trailing slashes, stripping any protocol/host
  let rawPath = (req.originalUrl || req.url || '').split('?')[0].replace(/\/+$/, '') || '/';
  if (rawPath.startsWith('http://') || rawPath.startsWith('https://')) {
    try {
      rawPath = new URL(rawPath).pathname.replace(/\/+$/, '') || '/';
    } catch (_) { }
  }

  // Whitelisted public routes that do not require an active session
  const publicPaths = [
    '/',
    '/api/auth/login',
    '/api/auth/check',
    '/api/auth/logout',
    ...PRE_AUTH_MFA_PATHS,
    '/api/health',
    '/api/logs/client-action',
    '/api/logs/heartbeat',
    '/api/mdm/ping',
    '/api/mdm/register',
    '/api/attendance/device/push-bulk',
    '/api/attendance/device/push'
  ];

  if (
    publicPaths.includes(rawPath) ||
    (req.method === 'GET' && rawPath.startsWith('/api/pdf-preview/')) ||
    rawPath.startsWith('/api/attendance/device/push') ||
    rawPath.startsWith('/iclock') ||
    rawPath.startsWith('/cdata')
  ) {
    return next();
  }

  // Reject unauthenticated or legacy pre-MFA sessions
  if (!req.session || !req.session.user || !req.session.mfaVerifiedAt) {
    if (req.session && req.session.user && !req.session.mfaVerifiedAt) {
      req.session.destroy(() => { });
      res.clearCookie('erp_session', { path: '/' });
    }
    return res.status(401).json({
      message: 'Unauthorized: Two-factor login required. Please log in to continue.',
      code: 'MFA_REQUIRED'
    });
  }

  next();
};

// Protect all internal API routes with authentication
apiRouter.use(requireAuth);

// Real-time synchronization middleware for database mutations
apiRouter.use((req, res, next) => {
  if (['POST', 'PUT', 'DELETE', 'PATCH'].includes(req.method)) {
    res.on('finish', () => {
      if (!req._broadcastDone && res.statusCode >= 200 && res.statusCode < 300) {
        const fullUrl = req.targetApiPath || req.originalUrl || req.url || '';
        const match = fullUrl.match(/\/api\/([a-zA-Z0-9_-]+)/);
        if (match && match[1]) {
          const mod = match[1].toLowerCase();
          if (!['logs', 'auth', 'health'].includes(mod)) {
            console.log(`[Router Socket] Mutation completed: ${req.method} ${fullUrl} -> broadcasting module '${mod}'`);
            broadcastUpdate(mod, req.method.toLowerCase(), {
              path: fullUrl.split('?')[0]
            });
          }
        }
      }
    });
  }
  next();
});

// Mount apiRouter for direct API requests (e.g. backup & restore uploads/downloads)
app.use(apiRouter);
app.use('/api/mdm', createMdmRouter(io));

// Routes
app.get('/', (req, res) => {
  res.send('API is running...');
});

apiRouter.get('/api/health', (req, res) => {
  res.json({
    status: 'ok',
    uptime: Math.floor(process.uptime()),
    timestamp: Date.now(),
    zk: zkLiveManager ? zkLiveManager.getStatus() : null
  });
});

// Ephemeral PDF preview store (30-minute TTL) to enable named PDF viewing & downloading in Chrome
const pdfPreviewStore = new Map();
setInterval(() => {
  const now = Date.now();
  for (const [id, item] of pdfPreviewStore.entries()) {
    if (now - item.createdAt > 30 * 60 * 1000) {
      pdfPreviewStore.delete(id);
    }
  }
}, 60 * 1000);

const sanitizePdfFilename = (name) => {
  const base = path.basename(String(name || 'Document.pdf')).replace(/["\r\n\\/;]/g, '_').trim();
  return base || 'Document.pdf';
};

apiRouter.post('/api/pdf-preview/register', express.json({ limit: '30mb' }), (req, res) => {
  try {
    const { fileName, pdfBase64, token: clientToken } = req.body;
    if (!pdfBase64 || typeof pdfBase64 !== 'string') {
      return res.status(400).json({ error: 'Missing PDF data' });
    }
    const safeToken = (typeof clientToken === 'string' && /^[a-zA-Z0-9_-]{6,64}$/.test(clientToken))
      ? clientToken
      : crypto.randomBytes(16).toString('hex');
    const safeName = sanitizePdfFilename(fileName);
    const buffer = Buffer.from(pdfBase64, 'base64');

    if (pdfPreviewStore.size >= 50) {
      const oldestKey = pdfPreviewStore.keys().next().value;
      if (oldestKey !== undefined) pdfPreviewStore.delete(oldestKey);
    }

    pdfPreviewStore.set(safeToken, {
      fileName: safeName,
      buffer,
      createdAt: Date.now()
    });
    res.json({ token: safeToken });
  } catch (err) {
    res.status(500).json({ error: 'Failed to register PDF preview' });
  }
});

apiRouter.get('/api/pdf-preview/:token/:filename', (req, res) => {
  const item = pdfPreviewStore.get(req.params.token);
  if (!item) {
    return res.status(404).send('PDF preview expired or not found. Please re-generate from the ERP.');
  }
  const fileName = sanitizePdfFilename(req.params.filename || item.fileName);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Disposition', `inline; filename="${fileName}"`);
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.send(item.buffer);
});

// Lightweight Pending Indicators Endpoint
apiRouter.get('/api/pending-indicators', async (req, res) => {
  try {
    const now = Date.now();
    if (!req.query.force && memoryCache.pendingIndicators && (now - memoryCache.pendingTimestamp < 45000)) {
      return res.json(memoryCache.pendingIndicators);
    }

    if (req.query.force) {
      clearCacheKey('pendingIndicators');
    }

    const result = await coalesceCachedFetch('pendingIndicators', async () => {
      const getCachedOrFetch = (cacheKey, Model, decryptFn) => {
        return coalesceCachedFetch(cacheKey, async () => {
          const records = await Model.find().sort({ createdAt: -1 }).lean();
          return records.map(r => {
            let d = decryptRecordWithUnwrap(r.data);
            return { ...d, _id: r._id, createdAt: d?.createdAt || r.createdAt, ...(decryptFn ? decryptFn(r, d) : {}) };
          });
        });
      };

      const [stockData, salesData, purchasesData, purchaseReceivesData, customersData, whData, insPaymentsData, cnfPaymentsData, depositsData, withdrawalsData, fundTransfersData] = await Promise.all([
        getCachedOrFetch('stock', Stock),
        getCachedOrFetch('sales', Sale, (r, d) => ({ saleType: d.saleType || r.saleType, invoiceNo: d.invoiceNo || r.invoiceNo })),
        getCachedOrFetch('purchases', Purchase),
        getCachedOrFetch('purchaseReceives', PurchaseReceive),
        getCachedOrFetch('customers', Customer),
        getCachedOrFetch('warehouses', Warehouse),
        getCachedOrFetch('insurancePayments', InsurancePayment),
        getCachedOrFetch('cnfPayments', CnFPayment),
        getCachedOrFetch('deposits', Deposit),
        getCachedOrFetch('withdrawals', Withdrawal),
        getCachedOrFetch('fund-transfers', FundTransfer)
      ]);

    // Calculate detailed pending approval counts (only true 'requested' or 'edit_requested' entries)
    let countPaymentCollection = 0;
    let countPayToCustomer = 0;
    customersData.forEach(item => {
      const history = Array.isArray(item.paymentHistory) ? item.paymentHistory : [];
      history.forEach(p => {
        const status = (p.status || '').toLowerCase();
        const isReq = status.includes('requested');
        const isEditReq = (p.isEdited === true || p.isEdited === 'true') && !isReq;
        if (isReq || isEditReq) countPaymentCollection++;
      });
      const p2cHistory = Array.isArray(item.payToCustomerHistory) ? item.payToCustomerHistory : [];
      p2cHistory.forEach(p => {
        const status = (p.status || '').toLowerCase();
        const isReq = status.includes('requested');
        const isEditReq = (p.isEdited === true || p.isEdited === 'true') && !isReq;
        if (isReq || isEditReq) countPayToCustomer++;
      });
    });

    let countOrder = 0;
    let countGeneralSale = 0;
    let countBorderSale = 0;
    salesData.forEach(item => {
      const status = (item.status || '').toLowerCase();
      const type = (item.saleType || '').toLowerCase();
      const isReq = status.includes('requested');
      const isEditReq = item.isEdited === true && !isReq;
      if (isReq || isEditReq) {
        if (type === 'order' || (item.invoiceNo || item.orderNo || '').startsWith('ORD')) {
          countOrder++;
        } else if (type === 'border' || (item.invoiceNo || '').startsWith('BS')) {
          countBorderSale++;
        } else {
          countGeneralSale++;
        }
      }
    });

    let countPurchase = 0;
    purchasesData.forEach(item => {
      const status = (item.status || '').toLowerCase();
      const isReq = status.includes('requested');
      const isEditReq = item.isEdited === true && !isReq;
      if (isReq || isEditReq) countPurchase++;
    });

    let countPurchaseReceive = 0;
    purchaseReceivesData.forEach(item => {
      const status = (item.status || '').toLowerCase();
      const isReq = status.includes('requested');
      const isEditReq = item.isEdited === true && !isReq;
      if (isReq || isEditReq) countPurchaseReceive++;
    });

    let countInsurancePayment = 0;
    insPaymentsData.forEach(p => {
      const s = (p.status || '').toLowerCase();
      if (s.includes('requested')) countInsurancePayment++;
    });

    let countCnfPayment = 0;
    cnfPaymentsData.forEach(p => {
      const s = (p.status || '').toLowerCase();
      if (s.includes('requested')) countCnfPayment++;
    });

    let countDeposit = 0;
    depositsData.forEach(item => {
      let dec = item.data ? decryptData(item.data) : item;
      if (typeof dec === 'string') { try { dec = decryptData(dec); } catch (e) { } }
      const s = (dec?.status || '').toLowerCase();
      if (s.includes('requested')) countDeposit++;
    });

    let countWithdrawal = 0;
    withdrawalsData.forEach(item => {
      let dec = item.data ? decryptData(item.data) : item;
      if (typeof dec === 'string') { try { dec = decryptData(dec); } catch (e) { } }
      const s = (dec?.status || '').toLowerCase();
      if (s.includes('requested')) countWithdrawal++;
    });

    let countFundTransfer = 0;
    fundTransfersData.forEach(item => {
      let dec = item.data ? decryptData(item.data) : item;
      if (typeof dec === 'string') { try { dec = decryptData(dec); } catch (e) { } }
      const s = (dec?.status || '').toLowerCase();
      if (s.includes('requested')) countFundTransfer++;
    });

    let countLC = 0;
    let countStockMgmt = 0;
    stockData.forEach(item => {
      const s = (item.status || '').toLowerCase();
      if (s.includes('requested')) {
        if (item.lcNo) countLC++;
        else countStockMgmt++;
      }
    });

    let countTransfer = 0;
    whData.forEach(item => {
      let dec = item.data ? decryptData(item.data) : item;
      if (typeof dec === 'string') { try { dec = decryptData(dec); } catch (e) { } }
      const s = (dec?.status || '').toLowerCase();
      if (s.includes('requested')) countTransfer++;
    });

    let countToken = 0;
    try {
      const tokensData = await getCachedOrFetch('tokens', Token);
      tokensData.forEach(t => {
        const s = (t.status || '').toLowerCase();
        if (s === 'pending') countToken++;
      });
    } catch (e) { }

    const counts = {
      paymentCollection: countPaymentCollection,
      payToCustomer: countPayToCustomer,
      order: countOrder,
      generalSale: countGeneralSale,
      borderSale: countBorderSale,
      purchase: countPurchase,
      purchaseReceive: countPurchaseReceive,
      deposit: countDeposit,
      withdrawal: countWithdrawal,
      fundTransfer: countFundTransfer,
      insurancePayment: countInsurancePayment,
      cnfPayment: countCnfPayment,
      stockTransfer: countTransfer,
      stockManagement: countStockMgmt,
      lcReceive: countLC,
      token: countToken,
      total: countPaymentCollection + countPayToCustomer + countOrder + countGeneralSale + countBorderSale + countPurchase + countPurchaseReceive + countDeposit + countWithdrawal + countFundTransfer + countInsurancePayment + countCnfPayment + countTransfer + countStockMgmt + countLC + countToken
    };

    const hasRequestedLC = countLC > 0;
    const hasRequestedStockMgmt = countStockMgmt > 0;
    const hasRequestedTransfer = countTransfer > 0;
    const hasRequestedPurchase = countPurchase > 0;
    const hasRequestedPurchaseReceive = countPurchaseReceive > 0;
    const hasRequestedOrder = countOrder > 0;
    const hasRequestedGeneralSale = countGeneralSale > 0;
    const hasRequestedBorderSale = countBorderSale > 0;
    const hasRequestedPaymentCollection = countPaymentCollection > 0;
    const hasRequestedPayToCustomer = countPayToCustomer > 0;
    const hasRequestedInsurancePayment = countInsurancePayment > 0;
    const hasRequestedCnfPayment = countCnfPayment > 0;
    const hasRequestedDeposit = countDeposit > 0;
    const hasRequestedWithdrawal = countWithdrawal > 0;
    const hasRequestedFundTransfer = countFundTransfer > 0;

    const result = {
      lc: hasRequestedLC,
      stock: hasRequestedStockMgmt || hasRequestedTransfer,
      transfer: hasRequestedTransfer,
      sale: hasRequestedGeneralSale || hasRequestedBorderSale || hasRequestedOrder || hasRequestedPurchase || hasRequestedPurchaseReceive,
      crm: false,
      paymentCollection: hasRequestedPaymentCollection,
      payToCustomer: hasRequestedPayToCustomer,
      lcReceive: hasRequestedLC,
      stockManagement: hasRequestedStockMgmt,
      order: hasRequestedOrder,
      generalSale: hasRequestedGeneralSale,
      borderSale: hasRequestedBorderSale,
      purchase: hasRequestedPurchase,
      purchaseReceive: hasRequestedPurchaseReceive,
      insurancePayment: hasRequestedInsurancePayment,
      insurance: hasRequestedInsurancePayment,
      cnfPayment: hasRequestedCnfPayment,
      cnf: hasRequestedCnfPayment,
      deposit: hasRequestedDeposit,
      withdrawal: hasRequestedWithdrawal,
      fundTransfer: hasRequestedFundTransfer,
      bank: hasRequestedDeposit || hasRequestedWithdrawal || hasRequestedFundTransfer,
      token: countToken > 0,
      counts
    };

    return result;
    });

    memoryCache.pendingTimestamp = Date.now();
    res.json(result);
  } catch (err) {
    console.error('Error computing pending indicators:', err);
    res.status(500).json({ error: err.message });
  }
});

// ==========================================
// Dashboard Statistics & Widgets API
// ==========================================
apiRouter.get('/api/dashboard/stats', async (req, res) => {
  try {
    const user = req.session?.user;
    const username = user?.username || 'user';
    const mode = (req.query.mode || 'personal').toLowerCase(); // 'personal' | 'all'
    const weekOffset = parseInt(req.query.weekOffset || '0', 10) || 0;

    // Compute Asia/Dhaka (+06:00) current date string
    const formatDhakaYMD = (date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(date);
    const todayDhaka = formatDhakaYMD(new Date());

    // Compute Saturday-Friday week dates in Asia/Dhaka
    const d = new Date();
    const dhakaDayStr = new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone: 'Asia/Dhaka' }).format(d);
    const dayMap = { 'Sun': 0, 'Mon': 1, 'Tue': 2, 'Wed': 3, 'Thu': 4, 'Fri': 5, 'Sat': 6 };
    const dayOfWeek = dayMap[dhakaDayStr] !== undefined ? dayMap[dhakaDayStr] : d.getDay();
    const diffToSaturday = (dayOfWeek + 1) % 7;

    const satDate = new Date(d);
    satDate.setDate(d.getDate() - diffToSaturday + (weekOffset * 7));
    satDate.setHours(12, 0, 0, 0);

    const weekDays = [];
    const dayNames = ['Saturday', 'Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];
    const dateStrings = [];

    for (let i = 0; i < 7; i++) {
      const cur = new Date(satDate);
      cur.setDate(satDate.getDate() + i);
      const dateStr = formatDhakaYMD(cur);
      const [y, m, dayNum] = dateStr.split('-');
      const formattedDate = `${dayNum}/${m}/${y}`;
      dateStrings.push(dateStr);
      weekDays.push({
        dayName: dayNames[i],
        date: dateStr,
        formattedDate, // dd/mm/yyyy
        isToday: dateStr === todayDhaka,
        activeMinutes: 0,
        activeHours: 0,
        actionCount: 0,
        status: dateStr === todayDhaka ? 'Active' : 'Offline'
      });
    }

    // Auto-process today's biometric punches (and current week's days) on every dashboard reload
    try {
      await triggerDashboardAutoProcess(todayDhaka, weekOffset === 0 ? dateStrings : []);
    } catch (autoErr) {
      console.warn('[Dashboard] Attendance auto-process warning:', autoErr.message);
    }

    // Fetch user activity / attendance for the week
    if (mode === 'all') {
      try {
        const agg = await UserDailyActivity.aggregate([
          { $match: { date: { $in: dateStrings } } },
          {
            $group: {
              _id: "$date",
              totalSeconds: { $sum: "$activeSeconds" },
              totalActions: { $sum: "$actionCount" },
              userCount: { $addToSet: "$username" }
            }
          }
        ]);
        const aggMap = {};
        agg.forEach(a => { aggMap[a._id] = a; });

        weekDays.forEach(wd => {
          if (aggMap[wd.date]) {
            const sec = aggMap[wd.date].totalSeconds || 0;
            wd.activeMinutes = Math.round(sec / 60);
            wd.activeHours = Number((sec / 3600).toFixed(1));
            wd.actionCount = aggMap[wd.date].totalActions || 0;
            wd.usersActive = (aggMap[wd.date].userCount || []).length;
            wd.status = wd.usersActive > 0 ? `${wd.usersActive} Active` : (wd.dayName === 'Friday' ? 'Weekend' : 'Off');
          } else {
            wd.status = wd.dayName === 'Friday' ? 'Weekend' : 'No Data';
          }
        });
      } catch (e) {
        console.warn('Dashboard all-activity agg error:', e.message);
      }
    } else {
      try {
        const userLogs = await UserDailyActivity.find({
          username: username,
          date: { $in: dateStrings }
        }).lean();

        const logMap = {};
        userLogs.forEach(l => { logMap[l.date] = l; });

        weekDays.forEach(wd => {
          if (logMap[wd.date]) {
            const sec = logMap[wd.date].activeSeconds || 0;
            wd.activeMinutes = Math.round(sec / 60);
            wd.activeHours = Number((sec / 3600).toFixed(1));
            wd.actionCount = logMap[wd.date].actionCount || 0;
            wd.status = sec > 0 ? (sec > 14400 ? 'Present' : 'Active') : (wd.dayName === 'Friday' ? 'Weekend' : 'Absent');
          } else {
            wd.status = wd.dayName === 'Friday' ? 'Weekend' : (wd.isToday ? 'Online' : 'Absent');
          }
        });
      } catch (e) {
        console.warn('Dashboard personal-activity error:', e.message);
      }
    }

    // Fetch Attendance Module Logs for the 7 days (Saturday to Friday)
    let staffList = [];
    let activeEmployeeName = '';
    let activeEmployeeEmpId = '';

    try {
      const distinctStaff = await AttendanceLog.aggregate([
        { $match: { date: { $in: dateStrings } } },
        { $group: { _id: "$employeeEmpId", name: { $first: "$employeeName" } } },
        { $sort: { _id: 1 } }
      ]);
      staffList = distinctStaff.filter(s => s._id).map(s => ({ empId: s._id, name: s.name || s._id }));

      let empLogQuery = { date: { $in: dateStrings } };
      if (req.query.employeeId) {
        empLogQuery.$or = [
          { employeeEmpId: req.query.employeeId },
          { employeeId: req.query.employeeId }
        ];
      } else if (user) {
        const ownFilter = await buildOwnEmployeeFilter(user);
        if (ownFilter && ownFilter.length > 0) {
          empLogQuery.$or = ownFilter;
        }
      }

      let attLogs = await AttendanceLog.find(empLogQuery).lean();

      // If no logs found for admin user or requested emp, fallback to A-1002 (Admin MD RIYAD AHMED) or A-1001 or first active staff
      if ((!attLogs || attLogs.length === 0) && (username === 'admin' || user?.role === 'admin')) {
        attLogs = await AttendanceLog.find({
          employeeEmpId: 'A-1002',
          date: { $in: dateStrings }
        }).lean();
        if (!attLogs || attLogs.length === 0) {
          attLogs = await AttendanceLog.find({
            employeeEmpId: 'A-1001',
            date: { $in: dateStrings }
          }).lean();
        }
      }

      if (attLogs && attLogs.length > 0) {
        activeEmployeeName = attLogs[0].employeeName || '';
        activeEmployeeEmpId = attLogs[0].employeeEmpId || '';
      }

      const attMap = {};
      (attLogs || []).forEach(l => { attMap[l.date] = l; });

      // Fallback: check raw biometric punches if AttendanceLog has no punches for any day
      const targetEmpId = activeEmployeeEmpId || 'A-1002';
      const missingDates = weekDays.filter(wd => !attMap[wd.date] || !attMap[wd.date].firstPunchIn).map(wd => wd.date);
      if (missingDates.length > 0 && targetEmpId) {
        try {
          const empDoc = await Employee.findOne({
            $or: [
              { employeeId: targetEmpId },
              { _id: attLogs && attLogs[0]?.employeeId ? attLogs[0].employeeId : undefined }
            ].filter(Boolean)
          });
          if (empDoc) {
            for (const dStr of missingDates) {
              const dayStart = new Date(`${dStr}T00:00:00.000+06:00`);
              const dayEnd = new Date(`${dStr}T23:59:59.999+06:00`);
              const rawPunches = await AttendancePunch.find({
                employeeId: empDoc._id,
                punchTime: { $gte: dayStart, $lte: dayEnd }
              }).sort({ punchTime: 1 });
              if (rawPunches && rawPunches.length > 0) {
                const firstIn = rawPunches[0].punchTime;
                const lastOut = rawPunches.length > 1 ? rawPunches[rawPunches.length - 1].punchTime : null;
                let totalHours = 0;
                if (firstIn && lastOut) {
                  const diffMs = new Date(lastOut).getTime() - new Date(firstIn).getTime();
                  totalHours = Math.round((diffMs / (1000 * 60 * 60)) * 100) / 100;
                }
                attMap[dStr] = {
                  date: dStr,
                  employeeEmpId: targetEmpId,
                  employeeName: activeEmployeeName || empDoc.name || '',
                  firstPunchIn: firstIn,
                  lastPunchOut: lastOut,
                  totalHours,
                  status: totalHours > 4 ? 'PRESENT' : (totalHours > 0 ? 'HALF_DAY' : 'LATE')
                };
              }
            }
          }
        } catch (punchFallbackErr) {
          console.warn('Dashboard attendance punch fallback warning:', punchFallbackErr.message);
        }
      }

      weekDays.forEach(wd => {
        const al = attMap[wd.date];
        if (al) {
          wd.inTime = al.firstPunchIn ? new Date(al.firstPunchIn).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Dhaka' }) : '--:--';
          wd.outTime = al.lastPunchOut ? new Date(al.lastPunchOut).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Dhaka' }) : '--:--';
          wd.attendanceStatus = al.status || (al.firstPunchIn ? 'PRESENT' : 'ABSENT');
          wd.lateMinutes = al.lateMinutes || 0;
          wd.shiftName = al.shiftName || 'General';

          // Accurate working hours from Attendance Module punches
          if (al.totalHours && al.totalHours > 0) {
            wd.attendanceHours = Number((al.totalHours).toFixed(1));
          } else if (al.firstPunchIn) {
            if (wd.isToday) {
              // Clocked in today: calculate elapsed working hours from firstPunchIn to current time
              const elapsedHours = (Date.now() - new Date(al.firstPunchIn).getTime()) / (1000 * 60 * 60);
              wd.attendanceHours = Number(Math.max(0.5, Math.min(10.0, elapsedHours)).toFixed(1));
            } else if (wd.attendanceStatus === 'HALF_DAY') {
              wd.attendanceHours = 4.0;
            } else if (wd.attendanceStatus === 'PRESENT' || wd.attendanceStatus === 'LATE') {
              wd.attendanceHours = 8.0;
            } else {
              wd.attendanceHours = 0;
            }
          } else {
            wd.attendanceHours = 0;
          }

          // Working time tracker reflects Attendance Module hours
          wd.activeHours = wd.attendanceHours;
        } else {
          wd.inTime = '--:--';
          wd.outTime = '--:--';
          wd.attendanceStatus = wd.dayName === 'Friday' ? 'WEEKEND' : (wd.isToday ? 'ACTIVE' : 'ABSENT');
          wd.attendanceHours = 0;
          wd.activeHours = 0;
          wd.lateMinutes = 0;
        }
      });
    } catch (attErr) {
      console.warn('Dashboard attendance fetch error:', attErr.message);
    }

    // Fetch Recent Activity Logs (last 15)
    let recentLogs = [];
    try {
      recentLogs = await ActivityLog.find({
        module: { $ne: 'Notification' },
        action: { $nin: ['CLICK', 'UI_CLICK'] }
      })
        .sort({ timestamp: -1 })
        .limit(15)
        .lean();
    } catch (e) {
      console.warn('Dashboard recent logs error:', e.message);
    }

    // Fetch MDM Devices with location coordinates
    let trackedDevices = [];
    try {
      trackedDevices = await DeviceRegistry.find({
        "lastLocation.lat": { $ne: null },
        status: { $ne: 'revoked' }
      })
        .select('employeeName employeeEmpId deviceModel status isOnline lastLocation lastSeen batteryLevel trackingMode')
        .lean();
    } catch (e) {
      console.warn('Dashboard devices error:', e.message);
    }

    // Standard Logistics / Port Hubs for Bangladesh
    const logisticsHubs = [
      { name: 'Chattogram Sea Port', type: 'Port', lat: 22.3167, lng: 91.8000, description: 'Main Maritime Gateway' },
      { name: 'Mongla Port', type: 'Port', lat: 22.4833, lng: 89.6000, description: 'Second Sea Port' },
      { name: 'Benapole Land Port', type: 'Land Port', lat: 23.0333, lng: 88.8833, description: 'Primary Border Clearance' },
      { name: 'Bhomra Land Port', type: 'Land Port', lat: 22.6833, lng: 88.9333, description: 'Satkhira Border Checkpost' },
      { name: 'Central Warehouse (Khatungonj)', type: 'Warehouse', lat: 22.3364, lng: 91.8385, description: 'Main Storage & Dispatch' },
      { name: 'Dhaka Regional Hub', type: 'Warehouse', lat: 23.8103, lng: 90.4125, description: 'Central Distribution Center' }
    ];

    // Compute recent collections for Dashboard Card 5 (Collection vs Sales)
    // Avoids requiring the client to download the entire 2.3 MB customer database
    let recentCollections = [];
    try {
      let custDocs = memoryCache.customers;
      if (!custDocs || !Array.isArray(custDocs)) {
        const records = await Customer.find().lean();
        custDocs = records.map(r => {
          const d = decryptRecordWithUnwrap(r.data);
          return d || {};
        });
        memoryCache.customers = custDocs;
      }

      custDocs.forEach(cust => {
        if (Array.isArray(cust.paymentHistory)) {
          cust.paymentHistory.forEach(p => {
            if (p && p.date && p.amount) {
              recentCollections.push({
                date: String(p.date).slice(0, 10),
                amount: parseFloat(p.amount) || 0
              });
            }
          });
        }
      });
    } catch (collErr) {
      console.warn('[Dashboard] Collections aggregation warning:', collErr.message);
    }

    res.json({
      success: true,
      currentUser: {
        username: user?.username,
        displayName: user?.name || user?.displayName || user?.username,
        role: user?.role || 'Staff'
      },
      weekDays,
      todayStr: todayDhaka,
      weekOffset,
      staffList,
      activeEmployeeName,
      activeEmployeeEmpId,
      recentLogs,
      trackedDevices,
      logisticsHubs,
      recentCollections
    });
  } catch (err) {
    console.error('Dashboard stats API error:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// ==========================================
// To-Do List APIs (Private per user)
// ==========================================
apiRouter.get('/api/todos', async (req, res) => {
  try {
    const username = req.session?.user?.username;
    if (!username) {
      return res.status(401).json({ success: false, message: 'Unauthorized' });
    }

    const todos = await Todo.find({ createdBy: username }).sort({ completed: 1, createdAt: -1 }).lean();
    res.json({ success: true, todos });
  } catch (err) {
    console.error('Error fetching todos:', err);
    res.status(500).json({ success: false, message: 'Failed to fetch todos: ' + err.message });
  }
});

apiRouter.post('/api/todos', async (req, res) => {
  try {
    const user = req.session?.user;
    const username = user?.username;
    if (!username) {
      return res.status(401).json({ success: false, message: 'Unauthorized' });
    }

    const { title, description, priority, dueDate, category } = req.body;

    if (!title || !title.trim()) {
      return res.status(400).json({ success: false, message: 'Title is required' });
    }

    const newTodo = new Todo({
      title: title.trim(),
      description: (description || '').trim(),
      priority: priority || 'normal',
      dueDate: dueDate || null,
      category: category || 'General',
      assignedTo: username,
      createdBy: username,
      createdByName: user?.name || user?.displayName || username
    });

    await newTodo.save();
    res.json({ success: true, todo: newTodo });
  } catch (err) {
    console.error('Error creating todo:', err);
    res.status(500).json({ success: false, message: 'Failed to create todo: ' + err.message });
  }
});

apiRouter.put('/api/todos/:id', async (req, res) => {
  try {
    const username = req.session?.user?.username;
    if (!username) {
      return res.status(401).json({ success: false, message: 'Unauthorized' });
    }

    const { id } = req.params;
    const updateData = { ...req.body };
    delete updateData._id;
    delete updateData.createdAt;
    delete updateData.createdBy;
    delete updateData.createdByName;
    delete updateData.assignedTo;

    const updated = await Todo.findOneAndUpdate(
      { _id: id, createdBy: username },
      { $set: updateData },
      { new: true }
    );
    if (!updated) {
      return res.status(404).json({ success: false, message: 'Todo not found' });
    }
    res.json({ success: true, todo: updated });
  } catch (err) {
    console.error('Error updating todo:', err);
    res.status(500).json({ success: false, message: 'Failed to update todo: ' + err.message });
  }
});

apiRouter.delete('/api/todos/:id', async (req, res) => {
  try {
    const username = req.session?.user?.username;
    if (!username) {
      return res.status(401).json({ success: false, message: 'Unauthorized' });
    }

    const { id } = req.params;
    const deleted = await Todo.findOneAndDelete({ _id: id, createdBy: username });
    if (!deleted) {
      return res.status(404).json({ success: false, message: 'Todo not found' });
    }
    res.json({ success: true, message: 'Todo deleted successfully' });
  } catch (err) {
    console.error('Error deleting todo:', err);
    res.status(500).json({ success: false, message: 'Failed to delete todo: ' + err.message });
  }
});

// Admin Authorization Helper & Middleware
const isUserAdmin = async (user) => {
  if (!user) return false;
  const usernameLower = (user.username || '').toLowerCase().trim();
  if (usernameLower === 'admin' || usernameLower === 'superadmin') return true;
  const roleLower = (user.role || '').toLowerCase().trim();
  if (roleLower === 'admin' || roleLower === 'superadmin' || roleLower === 'incharge' || roleLower === 'administrator') return true;

  // Check if role is an ID that resolves to Admin in MetaData
  if (/^[0-9a-fA-F]{24}$/.test(user.role)) {
    try {
      const MetaData = require('./models/MetaData');
      const rec = await MetaData.findById(user.role);
      if (rec) {
        const d = decryptData(rec.data);
        const name = (d?.name || '').toLowerCase().trim();
        if (['admin', 'superadmin', 'incharge', 'administrator'].includes(name)) return true;
      }
    } catch (e) { }
  }

  // Check custom permissions for backupRestore module
  if (user.permissions && user.permissions.backupRestore && (user.permissions.backupRestore.view || user.permissions.backupRestore.edit || user.permissions.backupRestore.add || user.permissions.backupRestore.special)) {
    return true;
  }

  // Check custom permissions for log module
  if (user.permissions && user.permissions.log && user.permissions.log.view) {
    return true;
  }

  return false;
};

const adminOnly = async (req, res, next) => {
  const user = req.session?.user;
  const isAdmin = await isUserAdmin(user);
  if (!isAdmin) {
    return res.status(403).json({ message: 'Forbidden: Admin access required' });
  }
  next();
};

const adminOrLcManager = (req, res, next) => {
  return verifyPermission('importerExporter', 'edit')(req, res, next);
};

const adminOrSalesManager = async (req, res, next) => {
  const user = req.session?.user;
  const isAdmin = await isUserAdmin(user);
  const isAuthorized = isAdmin || ((user?.role || '').toLowerCase().trim() === 'sales manager');
  if (!isAuthorized) {
    return res.status(403).json({ message: 'Forbidden: Admin or Sales Manager access required' });
  }
  next();
};

const getDefaultPermissionsForRole = (role) => {
  const roleLower = (role || '').toLowerCase().trim();
  const defaults = {};

  const modules = [
    'employees', 'attendance', 'port', 'importerExporter', 'cnf', 'cnfPayment', 'ipManagement', 'pi', 'packingList', 'trSetup',
    'product', 'customer', 'lcReceive', 'warehouse', 'stock', 'sales', 'borderSale', 'purchase', 'purchaseReceive', 'profitLoss', 'costOfGoods', 'paymentCollection', 'payToCustomer', 'bank',
    'insurance', 'insurancePayment', 'lcManagement', 'lcGp', 'lcExpense', 'returnProduct', 'backupRestore', 'log', 'dashboard'
  ];

  modules.forEach(m => {
    defaults[m] = {
      view: false, add: false, edit: false, delete: false, special: false, showRate: false, lcPriceReport: false,
      approveLeave: false, editLeave: false, deleteLeave: false,
      editLog: false,
      addShift: false, editShift: false, deleteShift: false,
      deviceMapping: false,
      addMapping: false, editMapping: false, deleteMapping: false,
      openingBalance: false,
      deleteBill: false,
      profile: false, bankDollarRates: false, lcGraph: false, pieChart: false, orderSales: false, collectionSales: false, todoList: false, locationMap: false, recentActivity: false
    };
  });

  if (roleLower === 'admin' || roleLower === 'superadmin' || roleLower === 'administrator') {
    modules.forEach(m => {
      defaults[m] = {
        view: true, add: true, edit: true, delete: true, special: true, showRate: true, lcPriceReport: true,
        approveLeave: true, editLeave: true, deleteLeave: true,
        editLog: true,
        addShift: true, editShift: true, deleteShift: true,
        deviceMapping: true,
        addMapping: true, editMapping: true, deleteMapping: true,
        openingBalance: true,
        deleteBill: true,
        profile: true, bankDollarRates: true, lcGraph: true, pieChart: true, orderSales: true, collectionSales: true, todoList: true, locationMap: true, recentActivity: true
      };
    });
  } else if (roleLower === 'incharge') {
    modules.forEach(m => {
      if (m !== 'backupRestore' && m !== 'log') {
        defaults[m] = {
          view: true, add: true, edit: true, delete: m !== 'employees', special: true, showRate: true, lcPriceReport: true,
          approveLeave: false, editLeave: false, deleteLeave: false,
          editLog: true,
          addShift: true, editShift: true, deleteShift: true,
          deviceMapping: true,
          addMapping: true, editMapping: true, deleteMapping: true,
          openingBalance: false
        };
      }
    });
  } else if (roleLower === 'lc manager') {
    const lcModules = ['port', 'importerExporter', 'cnf', 'cnfPayment', 'ipManagement', 'pi', 'packingList', 'trSetup', 'lcReceive', 'warehouse', 'lcManagement', 'lcGp', 'lcExpense', 'costOfGoods', 'purchase', 'purchaseReceive'];
    lcModules.forEach(m => {
      defaults[m] = { view: true, add: true, edit: true, delete: true, special: true, showRate: false, lcPriceReport: false };
    });
  } else if (roleLower === 'head of sales') {
    modules.forEach(m => {
      if (m !== 'backupRestore' && m !== 'log') {
        defaults[m] = { view: true, add: true, edit: true, delete: false, special: true, showRate: false, lcPriceReport: false };
      }
    });
  } else if (roleLower === 'sales manager') {
    const salesModules = ['product', 'customer', 'sales', 'borderSale', 'purchase', 'purchaseReceive', 'profitLoss', 'costOfGoods', 'paymentCollection', 'payToCustomer', 'bank', 'insurance', 'insurancePayment', 'returnProduct'];
    salesModules.forEach(m => {
      defaults[m] = { view: true, add: true, edit: true, delete: true, special: true, showRate: false, lcPriceReport: false };
    });
  } else if (roleLower === 'accounts manager') {
    const accModules = ['paymentCollection', 'payToCustomer', 'bank', 'insurance', 'insurancePayment', 'returnProduct', 'costOfGoods', 'purchase', 'purchaseReceive'];
    accModules.forEach(m => {
      defaults[m] = { view: true, add: true, edit: true, delete: true, special: true, showRate: false, lcPriceReport: false };
    });
    defaults['employees'] = { view: true, add: false, edit: true, delete: false, special: false, showRate: false, lcPriceReport: false };
  } else if (roleLower === 'border manager') {
    const borderModules = ['port', 'importerExporter', 'cnf', 'cnfPayment', 'ipManagement', 'lcReceive', 'warehouse', 'lcManagement', 'lcGp', 'lcExpense', 'purchase', 'purchaseReceive', 'borderSale'];
    borderModules.forEach(m => {
      defaults[m] = { view: true, add: true, edit: true, delete: true, special: true, showRate: false, lcPriceReport: false };
    });
  } else if (roleLower === 'data entry') {
    modules.forEach(m => {
      if (m !== 'backupRestore' && m !== 'log') {
        defaults[m] = { view: true, add: true, edit: true, delete: false, special: false, showRate: false, lcPriceReport: false };
      }
    });
  } else {
    const staffModules = ['product', 'customer', 'stock', 'sales'];
    staffModules.forEach(m => {
      defaults[m] = { view: true, add: false, edit: false, delete: false, special: false, showRate: false, lcPriceReport: false };
    });
  }

  // Ensure dashboard is visible by default with core widgets unless explicitly overridden
  if (!defaults['dashboard'] || defaults['dashboard'].view === undefined) {
    defaults['dashboard'] = {
      view: true, profile: true, bankDollarRates: true, lcGraph: true, pieChart: true,
      orderSales: true, collectionSales: true, todoList: true,
      locationMap: true, recentActivity: true, pendingRequests: true, activeUsers: true,
      plAssessmentLcs: true
    };
  }

  return defaults;
};

const resolveRoleToStore = async (roleName) => {
  if (!roleName) return 'staff';
  try {
    const MetaData = require('./models/MetaData');
    const records = await MetaData.find({ category: 'roles' });
    const match = records.find(r => {
      try {
        const d = decryptData(r.data);
        return d && d.name && d.name.toLowerCase() === roleName.toLowerCase();
      } catch (e) {
        return false;
      }
    });
    return match ? match._id.toString() : roleName;
  } catch (e) {
    console.error('Error resolving role to store:', e);
    return roleName;
  }
};

const resolveRoleToDisplay = async (roleVal) => {
  if (!roleVal) return 'General Staff';
  if (/^[0-9a-fA-F]{24}$/.test(roleVal)) {
    try {
      const MetaData = require('./models/MetaData');
      const record = await MetaData.findById(roleVal);
      if (record) {
        const d = decryptData(record.data);
        if (d && d.name) {
          return d.name;
        }
      }
    } catch (e) {
      console.error('Error translating role ID to name:', e);
    }
  }
  return roleVal;
};

const resolveUserPermissions = async (role, customPermissions) => {
  let effectiveRole = role;
  if (role && /^[0-9a-fA-F]{24}$/.test(role)) {
    effectiveRole = await resolveRoleToDisplay(role);
  }
  // Build full role defaults (includes all known modules)
  const roleDefaults = getDefaultPermissionsForRole(effectiveRole || role);

  // Check for a role-level override stored in MetaData (from RoleCreation)
  let roleOverridePermissions = null;
  try {
    const MetaData = require('./models/MetaData');
    const records = await MetaData.find({ category: 'roles' });
    const match = records.find(r => {
      try {
        const d = decryptData(r.data);
        const roleStr = (role || '').toString().toLowerCase().trim();
        const effRoleStr = (effectiveRole || '').toString().toLowerCase().trim();
        return d && (
          (r._id.toString().toLowerCase() === roleStr) ||
          (d.name && (d.name.toLowerCase().trim() === roleStr || d.name.toLowerCase().trim() === effRoleStr))
        );
      } catch (e) {
        return false;
      }
    });
    if (match) {
      const dec = decryptData(match.data);
      if (dec && dec.permissions) {
        roleOverridePermissions = dec.permissions;
      }
    }
  } catch (e) {
    console.error('Error resolving role override:', e);
  }

  // Deep merge role override onto role defaults per module so missing sub-actions inherit defaults
  const base = { ...roleDefaults };
  if (roleOverridePermissions && typeof roleOverridePermissions === 'object') {
    for (const modKey of Object.keys(roleOverridePermissions)) {
      if (roleOverridePermissions[modKey] && typeof roleOverridePermissions[modKey] === 'object' && !Array.isArray(roleOverridePermissions[modKey])) {
        base[modKey] = { ...(roleDefaults[modKey] || {}), ...roleOverridePermissions[modKey] };
      } else {
        base[modKey] = roleOverridePermissions[modKey];
      }
    }
  }

  if (customPermissions && Object.keys(customPermissions).length > 0) {
    // Deep merge each module: ensure defaults and role overrides supply missing actions
    const merged = { ...base };
    for (const modKey of Object.keys(customPermissions)) {
      if (customPermissions[modKey] && typeof customPermissions[modKey] === 'object' && !Array.isArray(customPermissions[modKey])) {
        merged[modKey] = { ...(base[modKey] || {}), ...customPermissions[modKey] };
      } else {
        merged[modKey] = customPermissions[modKey];
      }
    }
    return merged;
  }

  // No custom permissions — use role override deep-merged with role defaults, else role defaults
  return base;
};

const findEmployeeRecordForSessionUser = async (user) => {
  if (!user) return null;
  const targetIds = new Set(
    [user.username, user.employeeId]
      .filter(Boolean)
      .map(v => String(v).trim().toLowerCase())
  );
  if (targetIds.size === 0) return null;

  try {
    const employees = await Employee.find();
    for (const emp of employees) {
      try {
        const decrypted = decryptRecordWithUnwrap(emp.data);
        const empId = (decrypted?.employeeId || '').toString().trim().toLowerCase();
        if (empId && targetIds.has(empId)) {
          return { matchedEmployee: emp, decryptedEmp: decrypted };
        }
      } catch (e) {
        // Skip unreadable employee record
      }
    }
  } catch (e) {
    console.error('Error loading employee record for session user:', e);
  }
  return null;
};

const verifyPermission = (moduleName, action = 'view') => {
  return async (req, res, next) => {
    const user = req.session.user;
    if (!user) return res.status(401).json({ message: 'Unauthorized' });

    // Fast-path built-in admin accounts
    const usernameLower = (user.username || '').toLowerCase().trim();
    if (usernameLower === 'admin' || usernameLower === 'superadmin') {
      return next();
    }

    // Load live role & raw custom permissions from Employee DB so grants/revocations
    // made in System Access or Role Creation take effect immediately (avoiding stale
    // session caches or concurrent session-save overwrites).
    let effectiveRole = user.role;
    let effectiveCustomPerms = user.permissions;

    const empMatch = await findEmployeeRecordForSessionUser(user);
    if (empMatch && empMatch.decryptedEmp) {
      effectiveRole = empMatch.decryptedEmp.role || user.role;
      effectiveCustomPerms = empMatch.decryptedEmp.permissions || null;
    }

    const resolvedPerms = await resolveUserPermissions(effectiveRole, effectiveCustomPerms);

    // Keep session user synchronized with live DB role & permissions
    if (empMatch && empMatch.decryptedEmp) {
      req.session.user.role = await resolveRoleToDisplay(effectiveRole);
      req.session.user.permissions = resolvedPerms;
    }

    // 1. Comprehensive Admin check (handles admin, superadmin, incharge, administrator, admin role IDs, and backup/log privileges)
    const isAdmin = await isUserAdmin({ ...user, role: effectiveRole, permissions: resolvedPerms });
    if (isAdmin) {
      return next();
    }

    if (resolvedPerms && resolvedPerms[moduleName] && resolvedPerms[moduleName][action]) {
      return next();
    }

    // Granular fallbacks for attendance sub-actions
    if (moduleName === 'attendance' && resolvedPerms && resolvedPerms['attendance']) {
      const att = resolvedPerms['attendance'];
      if (action === 'deleteLeave' && att.delete) return next();
      if (action === 'addShift' && (att.add || att.edit)) return next();
      if (action === 'editShift' && att.edit) return next();
      if (action === 'deleteShift' && (att.delete || att.edit)) return next();
      if (action === 'addMapping' && (att.add || att.edit)) return next();
      if (action === 'editMapping' && att.edit) return next();
      if (action === 'deleteMapping' && (att.delete || att.edit)) return next();
      if (action === 'editLeave' && att.edit) return next();
      if (action === 'editLog' && att.edit) return next();
      if (action === 'deviceMapping' && (att.deviceMapping !== undefined ? att.deviceMapping : att.view)) return next();
    }

    // Fallback: If checking attendance, allow if user has employees permission for backwards compatibility
    if (moduleName === 'attendance' && resolvedPerms && resolvedPerms['employees'] && resolvedPerms['employees'][action]) {
      return next();
    }

    // Granular fallbacks for importerExporter
    if (moduleName === 'importerExporter' && resolvedPerms) {
      if (resolvedPerms['lcManagement'] && resolvedPerms['lcManagement'][action]) return next();
      if (resolvedPerms['borderSale'] && resolvedPerms['borderSale'][action]) return next();
      if (resolvedPerms['port'] && resolvedPerms['port'][action]) return next();
    }

    return res.status(403).json({ message: `Forbidden: You do not have permission to ${action} in ${moduleName}` });
  };
};

const ROUTE_MODEL_MAP = {
  'sales': Sale,
  'customers': Customer,
  'products': Product,
  'purchases': Purchase,
  'purchase-receives': PurchaseReceive,
  'lc-purchases': LCPurchase,
  'deal-receives': DealReceive,
  'employees': Employee,
  'importers': Importer,
  'exporters': Exporter,
  'suppliers': Supplier,
  'ports': Port,
  'warehouses': Warehouse,
  'stock': Stock,
  'damages': Damage,
  'returns': Return,
  'banks': Bank,
  'deposits': Deposit,
  'withdrawals': Withdrawal,
  'fund-transfers': FundTransfer,
  'insurance': Insurance,
  'insurance-payments': InsurancePayment,
  'lc-management': LCManagement,
  'lc-gp': LCGatePass,
  'lc-expenses': LCExpense,
  'margin-returns': MarginReturn,
  'pi': PI,
  'packing-lists': PackingList,
  'tr-setups': TRSetup,
  'cost-of-goods': CostOfGoods,
  'cnfs': CnF,
  'cnf-payments': CnFPayment,
  'metadata': MetaData,
  'users': User,
  'ip-records': IpRecord,
  'stock-baseline': StockBaseline
};

// Global Activity / Audit Logging Middleware
apiRouter.use(async (req, res, next) => {
  const method = req.method;
  const url = req.originalUrl || req.url;

  // Only log state mutations, auth actions, or specific system operations
  const isMutating = ['POST', 'PUT', 'DELETE', 'PATCH'].includes(method);
  const isAuthOrBackup = url.includes('/login') || url.includes('/logout') || url.includes('/backup') || url.includes('/restore');
  const isExcluded = url.includes('/logs') || url.includes('/notifications');

  if (isExcluded || (!isMutating && !isAuthOrBackup)) {
    return next();
  }

  const reqBodySnapshot = sanitizePayload(req.body);
  const clientIp = req.headers['x-forwarded-for'] || req.socket?.remoteAddress || req.ip || '';
  const userAgent = req.headers['user-agent'] || '';

  let resBodyData = null;
  const originalJson = res.json;
  res.json = function (data) {
    resBodyData = data;
    return originalJson.apply(this, arguments);
  };
  const originalSend = res.send;
  res.send = function (data) {
    if (!resBodyData && data) {
      try {
        resBodyData = typeof data === 'string' ? JSON.parse(data) : data;
      } catch (e) { }
    }
    return originalSend.apply(this, arguments);
  };

  let previousDocSnapshot = null;
  if (method === 'PUT' || method === 'PATCH' || method === 'DELETE') {
    const match = url.match(/(?:\/api)?\/([a-zA-Z0-9_-]+)\/([a-f0-9]{24})/i);
    if (match) {
      const routeKey = match[1].toLowerCase();
      const docId = match[2];
      const model = ROUTE_MODEL_MAP[routeKey];
      if (model) {
        try {
          const doc = await model.findById(docId).lean();
          if (doc) {
            previousDocSnapshot = resolvePayloadObject(doc);
            if (doc.category && !previousDocSnapshot.category) {
              previousDocSnapshot.category = doc.category;
            }
          }
        } catch (e) { }
      }
    }
  }

  res.on('finish', () => {
    try {
      const user = req.session?.user;
      const username = user?.username || reqBodySnapshot?.username || reqBodySnapshot?.entryBy || reqBodySnapshot?.updatedBy || reqBodySnapshot?.userId || reqBodySnapshot?.user?.username || 'anonymous';
      const userRole = user?.role || reqBodySnapshot?.userRole || reqBodySnapshot?.createdRole || '';
      const displayName = user?.name || reqBodySnapshot?.entryByName || reqBodySnapshot?.updatedByName || username;
      const userId = user?.id || reqBodySnapshot?.userId || '';
      const status = res.statusCode < 400 ? 'SUCCESS' : 'FAILED';

      if (username === 'anonymous' && !url.includes('/login')) {
        return;
      }

      // Do not log notification operations
      if (url.includes('/notifications')) {
        return;
      }

      // Do not log operations explicitly marked to skip activity logging (e.g. automated background ledger syncs)
      const targetObj = resolvePayloadObject(reqBodySnapshot);
      if (targetObj && (targetObj._skipActivityLog === true || targetObj.isSaleSync === true || targetObj.isAutomatedSync === true)) {
        return;
      }

      // Skip read-only metadata/status/file listing queries for backup & restore so audit logs aren't spammed with fake backups
      if (
        method === 'GET' &&
        (url.includes('/backup-modules') || url.includes('/backup-settings') || url.includes('/backup-files'))
      ) {
        return;
      }

      // Explicitly log actual backup, restore, and optimize operations
      if (url.includes('/backup-database') || url.includes('/restore') || url.includes('/backup-files/optimize')) {
        const isRestore = url.includes('/restore');
        const isOptimize = url.includes('/optimize');
        logActivity({
          userId,
          username,
          userRole,
          displayName,
          module: 'Backup & Restore',
          action: isRestore ? 'RESTORE' : isOptimize ? 'OPTIMIZE' : 'BACKUP',
          actionCategory: 'SYSTEM',
          description: isRestore ? 'System database restore' : isOptimize ? 'Optimized backup storage archives' : 'System database backup exported',
          details: { message: isRestore ? 'Database restored from archive' : isOptimize ? 'Removed large base64 image bloat from backups' : 'Database backup generated and exported' },
          ip: clientIp,
          userAgent,
          method,
          path: url,
          status
        });
        return;
      }

      // Delete backup file
      if (method === 'DELETE' && url.includes('/backup-files/')) {
        const filename = decodeURIComponent(url.split('/backup-files/')[1] || '').split('?')[0];
        logActivity({
          userId,
          username,
          userRole,
          displayName,
          module: 'Backup & Restore',
          action: 'DELETE',
          actionCategory: 'SYSTEM',
          description: `Deleted backup file ${filename || ''}`.trim(),
          details: { filename },
          ip: clientIp,
          userAgent,
          method,
          path: url,
          status
        });
        return;
      }

      // Update backup settings
      if (method === 'POST' && url.includes('/backup-settings')) {
        logActivity({
          userId,
          username,
          userRole,
          displayName,
          module: 'Backup & Restore',
          action: 'UPDATE',
          actionCategory: 'SYSTEM',
          description: 'Updated auto-backup settings',
          details: req.body || {},
          ip: clientIp,
          userAgent,
          method,
          path: url,
          status
        });
        return;
      }

      const module = resolveModuleFromPath(url, reqBodySnapshot);
      const { action, category } = resolveActionDetails(method, url, reqBodySnapshot, previousDocSnapshot);

      let cleanSnapshot = resolvePayloadObject(reqBodySnapshot);
      if (method === 'DELETE' && previousDocSnapshot) {
        cleanSnapshot = { ...previousDocSnapshot };
      } else {
        const freshReq = sanitizePayload(req.body);
        const resolvedFresh = resolvePayloadObject(freshReq);
        const resolvedRes = resBodyData ? resolvePayloadObject(resBodyData) : {};
        cleanSnapshot = {
          ...cleanSnapshot,
          ...resolvedFresh,
          ...(resolvedRes.invoiceNo ? { invoiceNo: resolvedRes.invoiceNo } : {}),
          ...(resolvedRes.orderNo ? { orderNo: resolvedRes.orderNo } : {}),
          ...(resolvedRes.challanNo ? { challanNo: resolvedRes.challanNo } : {}),
          ...(resolvedRes._id ? { _id: resolvedRes._id } : {})
        };
      }

      let filledFields = [];
      if (action === 'UPDATE' || action === 'UPDATE_ORIGINAL' || action === 'REVISE' || method === 'PUT' || method === 'PATCH') {
        if (Array.isArray(cleanSnapshot._updatedFields) && cleanSnapshot._updatedFields.length > 0) {
          filledFields = cleanSnapshot._updatedFields;
        } else if (previousDocSnapshot) {
          filledFields = computeUpdatedFields(previousDocSnapshot, cleanSnapshot);
        } else {
          filledFields = [];
        }
      } else {
        filledFields = extractFilledFields(cleanSnapshot, action);
      }

      // Skip logging customer updates if no customer profile fields changed (e.g. background salesHistory/paymentHistory updates)
      if (/^\/api\/customers\//i.test(url) && (method === 'PUT' || method === 'PATCH') && (action === 'UPDATE' || action === 'EDIT')) {
        if (!filledFields || filledFields.length === 0) {
          return;
        }
      }

      const description = generateOperationDescription(method, url, module, cleanSnapshot, res.statusCode, filledFields, action, previousDocSnapshot);

      logActivity({
        userId,
        username,
        userRole,
        displayName,
        module,
        action,
        actionCategory: category,
        description,
        details: {
          ...cleanSnapshot,
          _filledFields: filledFields,
          _updatedFields: (action === 'UPDATE' || action === 'UPDATE_ORIGINAL' || action === 'REVISE') ? filledFields : undefined
        },
        ip: clientIp,
        userAgent,
        method,
        path: url,
        status
      });
    } catch (err) {
      console.error('[OperationLogger] Error logging request:', err.message);
    }
  });

  next();
});

// IP Records APIs
apiRouter.post('/api/ip-records', async (req, res) => {
  try {
    // Check for duplicate IP Number
    if (req.body.ipNumber) {
      const cleanIpNumber = req.body.ipNumber.trim().toLowerCase();
      const existingRecords = await IpRecord.find({});
      const isDuplicate = existingRecords.some(record => {
        try {
          const data = decryptData(record.data);
          return data.ipNumber && data.ipNumber.trim().toLowerCase() === cleanIpNumber;
        } catch (e) {
          return false;
        }
      });
      if (isDuplicate) {
        return res.status(400).json({ message: 'Duplicate IP Number detected! This IP Number already exists in the system.' });
      }
    }

    const encryptedData = encryptData(req.body);
    const newRecord = new IpRecord({ data: encryptedData });
    const savedRecord = await newRecord.save();
    const result = { ...req.body, _id: savedRecord._id, createdAt: savedRecord.createdAt };

    const lightResult = { ...result };
    if (lightResult.ipAttachment) {
      lightResult.hasAttachment = true;
      delete lightResult.ipAttachment;
    } else {
      lightResult.hasAttachment = false;
    }

    if (memoryCache.ipRecordsLightweight) {
      memoryCache.ipRecordsLightweight = [lightResult, ...memoryCache.ipRecordsLightweight];
    }
    memoryCache.ipRecords = null;

    broadcastUpdate('ip-records', 'create', { id: savedRecord._id, ipRecord: lightResult });
    req._broadcastDone = true;
    res.status(201).json(result);
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

// Delete IP Record
apiRouter.delete('/api/ip-records/:id', async (req, res) => {
  try {
    const deletedRecord = await IpRecord.findByIdAndDelete(req.params.id);
    if (!deletedRecord) return res.status(404).json({ message: 'Record not found' });

    if (memoryCache.ipRecordsLightweight) {
      memoryCache.ipRecordsLightweight = memoryCache.ipRecordsLightweight.filter(r => r._id.toString() !== req.params.id);
    }
    memoryCache.ipRecords = null;

    broadcastUpdate('ip-records', 'delete', { id: req.params.id });
    req._broadcastDone = true;
    res.json({ message: 'Record deleted' });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// Update IP Record (for Edit functionality)
apiRouter.put('/api/ip-records/:id', async (req, res) => {
  try {
    // Fetch existing document to detect changes in IP product name or number
    const existingDoc = await IpRecord.findById(req.params.id);
    if (!existingDoc) return res.status(404).json({ message: 'Record not found' });

    let oldData = null;
    if (existingDoc.data) {
      try { oldData = decryptData(existingDoc.data); } catch (e) { }
    }

    // Check for duplicate IP Number
    if (req.body.ipNumber) {
      const cleanIpNumber = req.body.ipNumber.trim().toLowerCase();
      const existingRecords = memoryCache.ipRecordsLightweight || await IpRecord.find({});
      const isDuplicate = existingRecords.some(record => {
        const recId = record._id?.toString?.() || record._id;
        if (recId === req.params.id) return false;
        try {
          const data = record.ipNumber !== undefined ? record : decryptData(record.data);
          return data?.ipNumber && data.ipNumber.trim().toLowerCase() === cleanIpNumber;
        } catch (e) {
          return false;
        }
      });
      if (isDuplicate) {
        return res.status(400).json({ message: 'Duplicate IP Number detected! This IP Number already exists in the system.' });
      }
    }

    const encryptedData = encryptData(req.body);
    const updatedRecord = await IpRecord.findByIdAndUpdate(req.params.id, { data: encryptedData }, { returnDocument: 'after' });
    if (!updatedRecord) return res.status(404).json({ message: 'Record not found' });
    const result = { ...req.body, _id: updatedRecord._id, createdAt: updatedRecord.createdAt };

    const lightResult = { ...result };
    if (lightResult.ipAttachment) {
      lightResult.hasAttachment = true;
      delete lightResult.ipAttachment;
    } else {
      lightResult.hasAttachment = false;
    }

    if (memoryCache.ipRecordsLightweight) {
      memoryCache.ipRecordsLightweight = memoryCache.ipRecordsLightweight.map(r => String(r._id) === String(req.params.id) ? { ...r, ...lightResult } : r);
    }
    memoryCache.ipRecords = null;

    broadcastUpdate('ip-records', 'update', { id: req.params.id, ipRecord: lightResult });
    req._broadcastDone = true;

    // Background Cascade: Update all dependent PIs, LCs, Packing Lists, and Stock
    const oldProductName = oldData?.productName;
    const oldIpNumber = oldData?.ipNumber;
    const newProductName = req.body.productName;
    const newIpNumber = req.body.ipNumber;

    if (
      (newProductName && oldProductName && newProductName.trim().toLowerCase() !== oldProductName.trim().toLowerCase()) ||
      (newIpNumber && oldIpNumber && newIpNumber.trim().toLowerCase() !== oldIpNumber.trim().toLowerCase())
    ) {
      cascadeIpUpdate({
        oldIpNumber,
        newIpNumber,
        oldProductName,
        newProductName
      }).then(cascadeRes => {
        if (cascadeRes.counts) {
          const { pis, lcs, packingLists, stocks } = cascadeRes.counts;
          if (pis > 0) {
            invalidateMemoryCache('pi');
            broadcastUpdate('pi', 'update', { reason: 'ip_cascade' });
          }
          if (lcs > 0) {
            invalidateMemoryCache('lc-management');
            broadcastUpdate('lc-management', 'update', { reason: 'ip_cascade' });
          }
          if (packingLists > 0) {
            invalidateMemoryCache('packing-lists');
            broadcastUpdate('packing-lists', 'update', { reason: 'ip_cascade' });
          }
          if (stocks > 0) {
            invalidateMemoryCache('stock');
            broadcastUpdate('stock', 'update', { reason: 'ip_cascade' });
          }
        }
      }).catch(err => {
        console.error('Error cascading IP update to dependent collections:', err);
      });
    }

    res.json(result);
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

let inFlightIpFetch = null;

apiRouter.get('/api/ip-records', async (req, res) => {
  try {
    // Default to lightweight (exclude 15MB base64 attachments) unless explicit includeAttachments=true
    const isLightweight = req.query.includeAttachments !== 'true';
    const noCache = req.query._nocache === 'true';

    const sendFormattedResponse = (data) => {
      let result = data;
      if (req.query.search) {
        const q = String(req.query.search).trim().toLowerCase();
        result = result.filter(r => (
          (r.ipNumber && r.ipNumber.toLowerCase().includes(q)) ||
          (r.ipParty && r.ipParty.toLowerCase().includes(q)) ||
          (r.productName && r.productName.toLowerCase().includes(q)) ||
          (r.referenceNo && r.referenceNo.toLowerCase().includes(q)) ||
          (r.port && r.port.toLowerCase().includes(q))
        ));
      }
      if (req.query.page) {
        const page = Math.max(1, parseInt(req.query.page) || 1);
        const limit = Math.max(1, parseInt(req.query.limit) || 15);
        const total = result.length;
        const startIndex = (page - 1) * limit;
        return res.json({
          records: result.slice(startIndex, startIndex + limit),
          totalRecords: total,
          totalPages: Math.ceil(total / limit),
          currentPage: page,
          limit
        });
      }
      return res.json(result);
    };

    if (!noCache) {
      if (isLightweight && memoryCache.ipRecordsLightweight) {
        return sendFormattedResponse(memoryCache.ipRecordsLightweight);
      }
      if (!isLightweight && memoryCache.ipRecords) {
        return sendFormattedResponse(memoryCache.ipRecords);
      }
    }

    if (!inFlightIpFetch) {
      inFlightIpFetch = (async () => {
        const records = await IpRecord.find().sort({ createdAt: -1 }).lean();
        const fullDecrypted = [];
        const lightDecrypted = [];

        records.forEach(r => {
          const d = decryptData(r.data);
          if (d) {
            const item = { ...d, _id: r._id, createdAt: r.createdAt };
            fullDecrypted.push(item);

            const lightItem = { ...d, _id: r._id, createdAt: r.createdAt };
            if (lightItem.ipAttachment) {
              lightItem.hasAttachment = true;
              delete lightItem.ipAttachment;
            } else {
              lightItem.hasAttachment = false;
            }
            lightDecrypted.push(lightItem);
          }
        });

        memoryCache.ipRecords = fullDecrypted;
        memoryCache.ipRecordsLightweight = lightDecrypted;
        return { fullDecrypted, lightDecrypted };
      })().finally(() => {
        inFlightIpFetch = null;
      });
    }

    const { fullDecrypted, lightDecrypted } = await inFlightIpFetch;
    sendFormattedResponse(isLightweight ? lightDecrypted : fullDecrypted);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// Single IP attachment retrieval on demand
apiRouter.get('/api/ip-records/:id/attachment', async (req, res) => {
  try {
    const record = await IpRecord.findById(req.params.id);
    if (!record) return res.status(404).json({ message: 'Record not found' });
    const decrypted = decryptData(record.data);
    res.json({
      ipAttachment: decrypted?.ipAttachment || '',
      ipAttachmentName: decrypted?.ipAttachmentName || ''
    });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// Importer APIs
apiRouter.post('/api/importers', verifyPermission('importerExporter', 'add'), async (req, res) => {
  try {
    const encryptedData = encryptData(req.body);
    const newImporter = new Importer({ data: encryptedData });
    const savedImporter = await newImporter.save();
    const result = { ...req.body, _id: savedImporter._id, createdAt: savedImporter.createdAt };
    broadcastUpdate('importers', 'create', { id: savedImporter._id, importer: result });
    req._broadcastDone = true;
    res.status(201).json(result);
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

// Delete Importer
apiRouter.delete('/api/importers/:id', verifyPermission('importerExporter', 'delete'), async (req, res) => {
  try {
    const deletedImporter = await Importer.findByIdAndDelete(req.params.id);
    if (!deletedImporter) return res.status(404).json({ message: 'Importer not found' });
    broadcastUpdate('importers', 'delete', { id: req.params.id });
    req._broadcastDone = true;
    res.json({ message: 'Importer deleted' });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// Update Importer
apiRouter.put('/api/importers/:id', verifyPermission('importerExporter', 'edit'), async (req, res) => {
  try {
    const encryptedData = encryptData(req.body);
    const updatedImporter = await Importer.findByIdAndUpdate(req.params.id, { data: encryptedData }, { returnDocument: 'after' });
    if (!updatedImporter) return res.status(404).json({ message: 'Importer not found' });
    const result = { ...req.body, _id: updatedImporter._id, createdAt: updatedImporter.createdAt };
    broadcastUpdate('importers', 'update', { id: req.params.id, importer: result });
    req._broadcastDone = true;
    res.json(result);
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

apiRouter.get('/api/importers', async (req, res) => {
  try {
    const records = await Importer.find().sort({ createdAt: -1 });
    const decrypted = records.map(r => {
      const d = decryptData(r.data);
      return { ...d, _id: r._id, createdAt: r.createdAt };
    });
    res.json(decrypted);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// Exporter APIs
apiRouter.post('/api/exporters', verifyPermission('importerExporter', 'add'), async (req, res) => {
  try {
    const encryptedData = encryptData(req.body);
    const newExporter = new Exporter({ data: encryptedData });
    const savedExporter = await newExporter.save();
    const result = { ...req.body, _id: savedExporter._id, createdAt: savedExporter.createdAt };
    broadcastUpdate('exporters', 'create', { id: savedExporter._id, exporter: result });
    req._broadcastDone = true;
    res.status(201).json(result);
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

// Delete Exporter
apiRouter.delete('/api/exporters/:id', verifyPermission('importerExporter', 'delete'), async (req, res) => {
  try {
    const deletedExporter = await Exporter.findByIdAndDelete(req.params.id);
    if (!deletedExporter) return res.status(404).json({ message: 'Exporter not found' });
    broadcastUpdate('exporters', 'delete', { id: req.params.id });
    req._broadcastDone = true;
    res.json({ message: 'Exporter deleted' });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// Update Exporter
apiRouter.put('/api/exporters/:id', verifyPermission('importerExporter', 'edit'), async (req, res) => {
  try {
    const encryptedData = encryptData(req.body);
    const updatedExporter = await Exporter.findByIdAndUpdate(req.params.id, { data: encryptedData }, { returnDocument: 'after' });
    if (!updatedExporter) return res.status(404).json({ message: 'Exporter not found' });
    const result = { ...req.body, _id: updatedExporter._id, createdAt: updatedExporter.createdAt };
    broadcastUpdate('exporters', 'update', { id: req.params.id, exporter: result });
    req._broadcastDone = true;
    res.json(result);
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

apiRouter.get('/api/exporters', async (req, res) => {
  try {
    const records = await Exporter.find().sort({ createdAt: -1 });
    const decrypted = records.map(r => {
      const d = decryptData(r.data);
      return { ...d, _id: r._id, createdAt: r.createdAt };
    });
    res.json(decrypted);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// Supplier APIs
apiRouter.post('/api/suppliers', verifyPermission('importerExporter', 'add'), async (req, res) => {
  try {
    const encryptedData = encryptData(req.body);
    const newSupplier = new Supplier({ data: encryptedData });
    const savedSupplier = await newSupplier.save();
    const result = { ...req.body, _id: savedSupplier._id, createdAt: savedSupplier.createdAt };
    broadcastUpdate('suppliers', 'create', { id: savedSupplier._id, supplier: result });
    req._broadcastDone = true;
    res.status(201).json(result);
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

// Delete Supplier
apiRouter.delete('/api/suppliers/:id', verifyPermission('importerExporter', 'delete'), async (req, res) => {
  try {
    const deletedSupplier = await Supplier.findByIdAndDelete(req.params.id);
    if (!deletedSupplier) return res.status(404).json({ message: 'Supplier not found' });
    broadcastUpdate('suppliers', 'delete', { id: req.params.id });
    req._broadcastDone = true;
    res.json({ message: 'Supplier deleted' });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// Update Supplier
apiRouter.put('/api/suppliers/:id', verifyPermission('importerExporter', 'edit'), async (req, res) => {
  try {
    const encryptedData = encryptData(req.body);
    const updatedSupplier = await Supplier.findByIdAndUpdate(req.params.id, { data: encryptedData }, { returnDocument: 'after' });
    if (!updatedSupplier) return res.status(404).json({ message: 'Supplier not found' });
    const result = { ...req.body, _id: updatedSupplier._id, createdAt: updatedSupplier.createdAt };
    broadcastUpdate('suppliers', 'update', { id: req.params.id, supplier: result });
    req._broadcastDone = true;
    res.json(result);
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

apiRouter.get('/api/suppliers', async (req, res) => {
  try {
    const records = await Supplier.find().sort({ createdAt: -1 });
    const decrypted = records.map(r => {
      const d = decryptData(r.data);
      return { ...d, _id: r._id, createdAt: r.createdAt };
    });
    res.json(decrypted);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// Cost of Goods APIs
apiRouter.post('/api/cost-of-goods', async (req, res) => {
  try {
    const encryptedData = encryptData(req.body);
    const newRecord = new CostOfGoods({ data: encryptedData });
    const savedRecord = await newRecord.save();
    invalidateMemoryCache('cost-of-goods');
    broadcastUpdate('cost-of-goods', 'create', { _id: savedRecord._id });
    req._broadcastDone = true;

    // Cascade update to LC Receive (Stock), Deal Receive, and Purchase Deal
    if (typeof cascadeCostOfGoodsUpdate === 'function') {
      cascadeCostOfGoodsUpdate(savedRecord._id, req.body, {}).then(cascadeRes => {
        if (cascadeRes?.counts) {
          if (cascadeRes.counts.dealReceives > 0) {
            invalidateMemoryCache('deal-receives');
            broadcastUpdate('deal-receives', 'update', { reason: 'cog_cascade' });
          }
          if (cascadeRes.counts.lcPurchases > 0) {
            invalidateMemoryCache('lc-purchases');
            broadcastUpdate('lc-purchases', 'update', { reason: 'cog_cascade' });
          }
          if (cascadeRes.counts.stocks > 0) {
            invalidateMemoryCache('stock');
            broadcastUpdate('stock', 'update', { reason: 'cog_cascade' });
          }
        }
      }).catch(err => {
        console.error('Error cascading Cost of Goods create to Stock/Deal/Purchase:', err);
      });
    }
    res.status(201).json({ ...req.body, _id: savedRecord._id, createdAt: savedRecord.createdAt });
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

apiRouter.delete('/api/cost-of-goods/:id', async (req, res) => {
  try {
    const deletedRecord = await CostOfGoods.findByIdAndDelete(req.params.id);
    if (!deletedRecord) return res.status(404).json({ message: 'Record not found' });
    invalidateMemoryCache('cost-of-goods');
    broadcastUpdate('cost-of-goods', 'delete', { _id: req.params.id });
    req._broadcastDone = true;
    res.json({ message: 'Record deleted' });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

apiRouter.put('/api/cost-of-goods/:id', async (req, res) => {
  try {
    let oldData = null;
    try {
      const existingDoc = await CostOfGoods.findById(req.params.id);
      if (existingDoc && existingDoc.data) {
        oldData = decryptRecordWithUnwrap(existingDoc.data);
      }
    } catch (e) {
      console.warn('Error reading old CostOfGoods:', e.message);
    }

    const encryptedData = encryptData(req.body);
    const updatedRecord = await CostOfGoods.findByIdAndUpdate(req.params.id, { data: encryptedData }, { returnDocument: 'after' });
    if (!updatedRecord) return res.status(404).json({ message: 'Record not found' });
    invalidateMemoryCache('cost-of-goods');
    broadcastUpdate('cost-of-goods', 'update', { _id: updatedRecord._id });
    req._broadcastDone = true;

    // Cascade update to LC Receive (Stock), Deal Receive, and Purchase Deal (vice versa)
    if (typeof cascadeCostOfGoodsUpdate === 'function') {
      cascadeCostOfGoodsUpdate(updatedRecord._id, req.body, oldData).then(cascadeRes => {
        if (cascadeRes?.counts) {
          if (cascadeRes.counts.dealReceives > 0) {
            invalidateMemoryCache('deal-receives');
            broadcastUpdate('deal-receives', 'update', { reason: 'cog_cascade' });
          }
          if (cascadeRes.counts.lcPurchases > 0) {
            invalidateMemoryCache('lc-purchases');
            broadcastUpdate('lc-purchases', 'update', { reason: 'cog_cascade' });
          }
          if (cascadeRes.counts.stocks > 0) {
            invalidateMemoryCache('stock');
            broadcastUpdate('stock', 'update', { reason: 'cog_cascade' });
          }
        }
      }).catch(err => {
        console.error('Error cascading Cost of Goods update to Stock/Deal/Purchase:', err);
      });
    }

    res.json({ ...req.body, _id: updatedRecord._id, createdAt: updatedRecord.createdAt });
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

apiRouter.get('/api/cost-of-goods', async (req, res) => {
  try {
    if (memoryCache.costOfGoods && !req.query._t && !req.query._nocache) {
      return res.json(memoryCache.costOfGoods);
    }
    const records = await CostOfGoods.find().sort({ createdAt: -1 });
    const decrypted = records.map(r => {
      const d = decryptData(r.data);
      return { ...d, _id: r._id, createdAt: r.createdAt };
    });
    memoryCache.costOfGoods = decrypted;
    res.json(decrypted);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// Bulk update Rs to Dollar Rate and/or Dollar Rate BDT for all COG entries of an LC
// (and sync Dollar Rate BDT to the corresponding LC Management record when updated)
apiRouter.post('/api/cost-of-goods/bulk-update-rates', async (req, res) => {
  try {
    const { lcNo, recordIds, rsToDollar, dollarRateBdt } = req.body || {};

    const hasRsToDollar = rsToDollar !== undefined && rsToDollar !== null && String(rsToDollar).trim() !== '';
    const hasDollarRateBdt = dollarRateBdt !== undefined && dollarRateBdt !== null && String(dollarRateBdt).trim() !== '';

    const parsedRsToDollar = hasRsToDollar ? parseFloat(rsToDollar) : NaN;
    const parsedDollarRateBdt = hasDollarRateBdt ? parseFloat(dollarRateBdt) : NaN;

    if (!hasRsToDollar && !hasDollarRateBdt) {
      return res.status(400).json({ message: 'Please provide Rs to Dollar Rate or Dollar Rate BDT to update.' });
    }
    if (hasRsToDollar && (isNaN(parsedRsToDollar) || parsedRsToDollar <= 0)) {
      return res.status(400).json({ message: 'Invalid Rs to Dollar Rate.' });
    }
    if (hasDollarRateBdt && (isNaN(parsedDollarRateBdt) || parsedDollarRateBdt <= 0)) {
      return res.status(400).json({ message: 'Invalid Dollar Rate BDT.' });
    }

    const isRealLc = Boolean(lcNo && String(lcNo).trim() !== '' && String(lcNo).trim().toLowerCase() !== 'no lc');
    const targetLcNorm = isRealLc ? String(lcNo).trim().toLowerCase() : '';
    const targetLcClean = isRealLc ? String(lcNo).replace(/[^a-zA-Z0-9]/g, '').toLowerCase() : '';
    const idSet = Array.isArray(recordIds) ? new Set(recordIds.map(id => String(id))) : null;

    const allCogDocs = await CostOfGoods.find();
    let updatedCogCount = 0;

    for (const cogDoc of allCogDocs) {
      if (!cogDoc.data) continue;
      const cog = decryptRecordWithUnwrap(cogDoc.data);
      if (!cog) continue;

      let isMatch = false;
      if (isRealLc) {
        if (cog.lcNo) {
          const cogLcNorm = String(cog.lcNo).trim().toLowerCase();
          const cogLcClean = String(cog.lcNo).replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
          isMatch = cogLcNorm === targetLcNorm || (cogLcClean && targetLcClean && cogLcClean === targetLcClean);
        }
      } else if (idSet && idSet.has(String(cogDoc._id))) {
        isMatch = true;
      }

      if (!isMatch) continue;

      const isChina = String(cog.country || '').toUpperCase() === 'CHINA';
      const nextRsToDollar = (hasRsToDollar && !isChina) ? String(rsToDollar).trim() : cog.rsToDollar;
      const nextDollarRateBdt = hasDollarRateBdt ? String(dollarRateBdt).trim() : cog.dollarRateBdt;

      const amountVal = parseFloat(cog.amount) || 0;
      const billSum = isChina
        ? amountVal
        : (cog.totalBill !== undefined && cog.totalBill !== '' ? (parseFloat(cog.totalBill) || 0) : (amountVal + (parseFloat(cog.indTruckFare) || 0) + (parseFloat(cog.truckChangeFare) || 0) + (parseFloat(cog.slofCf) || 0)));
      const rebatePct = isChina
        ? 0
        : (cog.rebate !== undefined && cog.rebate !== '' ? cog.rebate : (cog.redate !== undefined && cog.redate !== '' ? cog.redate : '2.9'));
      const rebateVal = isChina
        ? 0
        : (cog.rebateAmount !== undefined && cog.rebateAmount !== '' ? (parseFloat(cog.rebateAmount) || 0) : (cog.redateAmount !== undefined && cog.redateAmount !== '' ? (parseFloat(cog.redateAmount) || 0) : ((billSum * (parseFloat(rebatePct) || 0)) / 100)));
      const netBillVal = isChina
        ? amountVal
        : (cog.netBill !== undefined && cog.netBill !== '' ? (parseFloat(cog.netBill) || 0) : (billSum - rebateVal));
      const qtyVal = parseFloat(cog.quantity) || 0;
      const rateKgVal = qtyVal ? (netBillVal / qtyVal) : 0;
      const rsVal = parseFloat(nextRsToDollar) || 0;
      const bdtVal = parseFloat(nextDollarRateBdt) || 0;
      const rateKgUsdVal = isChina
        ? (qtyVal ? (amountVal / qtyVal) : 0)
        : (rsVal ? (rateKgVal / rsVal) : 0);
      const rateKgBdtVal = rateKgUsdVal * bdtVal;
      const cfExpVal = cog.cfOtherExpense !== undefined && cog.cfOtherExpense !== '' ? cog.cfOtherExpense : '9';
      const costingKgVal = rateKgBdtVal + (parseFloat(cfExpVal) || 0);

      const updatedCog = {
        ...cog,
        ...(hasRsToDollar && !isChina ? { rsToDollar: nextRsToDollar } : {}),
        ...(hasDollarRateBdt ? { dollarRateBdt: nextDollarRateBdt } : {}),
        rateKgUsd: rateKgUsdVal,
        rateKgBdt: rateKgBdtVal,
        costingKg: costingKgVal
      };

      cogDoc.data = encryptData(updatedCog);
      await cogDoc.save();
      updatedCogCount++;
    }

    if (updatedCogCount > 0) {
      invalidateMemoryCache('cost-of-goods');
      broadcastUpdate('cost-of-goods', 'update', { reason: 'cog_bulk_rate_update', lcNo, updatedCount: updatedCogCount });
    }

    // Sync Dollar Rate BDT to LC Management when Dollar Rate BDT was updated for a real LC
    let updatedLcCount = 0;
    if (hasDollarRateBdt && isRealLc) {
      const allLcDocs = await LCManagement.find();
      for (const lcDoc of allLcDocs) {
        if (!lcDoc.data) continue;
        const lc = decryptRecordWithUnwrap(lcDoc.data);
        if (!lc || !lc.lcNo) continue;

        const lcNorm = String(lc.lcNo).trim().toLowerCase();
        const lcClean = String(lc.lcNo).replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
        const isLcMatch = lcNorm === targetLcNorm || (lcClean && targetLcClean && lcClean === targetLcClean);
        if (!isLcMatch) continue;

        const openingDollarRate = lc.openingDollarRate || lc.dollarRate;
        const openingTotalAmount = lc.openingTotalAmount || lc.totalAmount;
        const origMarginPaid = (lc.openingMarginPaid !== undefined && lc.openingMarginPaid !== null && lc.openingMarginPaid !== '')
          ? parseFloat(lc.openingMarginPaid)
          : (() => {
            const margin = parseFloat(lc.bankMargin) || 0;
            const origTotAmt = parseFloat(lc.openingTotalAmount) || ((parseFloat(lc.totalDollar) || 0) * (parseFloat(openingDollarRate) || 0)) || parseFloat(lc.totalAmount) || 0;
            return origTotAmt * (margin / 100);
          })();

        const oldRate = parseFloat(lc.updatedDollarRate || lc.dollarRate) || 0;
        const oldTotalAmount = parseFloat(lc.totalAmount) || 0;
        const explicitBillUsd = parseFloat(lc.billValueUsd) || 0;
        let newTotalBdt = oldTotalAmount;
        if (explicitBillUsd > 0) {
          newTotalBdt = explicitBillUsd * parsedDollarRateBdt;
        } else if (oldRate > 0 && oldTotalAmount > 0) {
          newTotalBdt = oldTotalAmount * (parsedDollarRateBdt / oldRate);
        } else if ((parseFloat(lc.totalDollar) || 0) > 0) {
          newTotalBdt = (parseFloat(lc.totalDollar) || 0) * parsedDollarRateBdt;
        }

        const effectiveMarginPaid = origMarginPaid > 0 ? origMarginPaid : (parseFloat(lc.marginPaid) || 0);
        const existingBankBill = parseFloat(lc.bankBill) || 0;
        const newTotalBankBill = (newTotalBdt + existingBankBill) - effectiveMarginPaid;

        const updatedLc = {
          ...lc,
          openingDollarRate,
          openingTotalAmount,
          openingMarginPaid: origMarginPaid > 0 ? origMarginPaid.toFixed(2) : (lc.openingMarginPaid || ''),
          updatedDollarRate: String(dollarRateBdt).trim(),
          dollarRate: String(dollarRateBdt).trim(),
          totalAmount: newTotalBdt > 0 ? newTotalBdt.toFixed(2) : lc.totalAmount,
          marginBill: newTotalBdt > 0 ? newTotalBdt.toFixed(2) : (lc.marginBill || ''),
          marginPaid: effectiveMarginPaid > 0 ? effectiveMarginPaid.toFixed(2) : (lc.marginPaid || ''),
          totalBankBill: newTotalBankBill > 0 ? newTotalBankBill.toFixed(2) : '0.00'
        };

        lcDoc.data = encryptData(updatedLc);
        await lcDoc.save();
        updatedLcCount++;
        broadcastUpdate('lc-management', 'update', { id: lcDoc._id, lc: { ...updatedLc, _id: lcDoc._id, createdAt: lcDoc.createdAt } });
      }
      if (updatedLcCount > 0) {
        invalidateMemoryCache('lc-management');
      }
    }

    req._broadcastDone = true;
    res.json({
      success: true,
      updatedCogCount,
      updatedLcCount
    });
  } catch (err) {
    console.error('[CostOfGoods] Error in bulk-update-rates:', err);
    res.status(500).json({ message: err.message });
  }
});

// C&F APIs
apiRouter.post('/api/cnfs', async (req, res) => {
  try {
    const encryptedData = encryptData(req.body);
    const newCnF = new CnF({ data: encryptedData });
    const savedCnF = await newCnF.save();
    const result = { ...req.body, _id: savedCnF._id, createdAt: savedCnF.createdAt };
    broadcastUpdate('cnfs', 'create', { id: savedCnF._id, cnf: result });
    req._broadcastDone = true;
    res.status(201).json(result);
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

apiRouter.delete('/api/cnfs/:id', adminOnly, async (req, res) => {
  try {
    const deletedCnF = await CnF.findByIdAndDelete(req.params.id);
    if (!deletedCnF) return res.status(404).json({ message: 'C&F not found' });
    broadcastUpdate('cnfs', 'delete', { id: req.params.id });
    req._broadcastDone = true;
    res.json({ message: 'C&F deleted' });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

apiRouter.put('/api/cnfs/:id', adminOnly, async (req, res) => {
  try {
    const encryptedData = encryptData(req.body);
    const updatedCnF = await CnF.findByIdAndUpdate(req.params.id, { data: encryptedData }, { returnDocument: 'after' });
    if (!updatedCnF) return res.status(404).json({ message: 'C&F not found' });
    const result = { ...req.body, _id: updatedCnF._id, createdAt: updatedCnF.createdAt };
    broadcastUpdate('cnfs', 'update', { id: req.params.id, cnf: result });
    req._broadcastDone = true;
    res.json(result);
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

apiRouter.get('/api/cnfs', async (req, res) => {
  try {
    const records = await CnF.find().sort({ createdAt: -1 });
    const decrypted = records.map(r => {
      const d = decryptData(r.data);
      return { ...d, _id: r._id, createdAt: r.createdAt };
    });
    res.json(decrypted);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// C&F Payment APIs
apiRouter.post('/api/cnf-payments', async (req, res) => {
  try {
    const encryptedData = encryptData(req.body);
    const newRecord = new CnFPayment({ data: encryptedData });
    const savedRecord = await newRecord.save();
    const result = { ...req.body, _id: savedRecord._id, createdAt: savedRecord.createdAt };
    broadcastUpdate('cnf-payments', 'create', { id: savedRecord._id, payment: result });
    req._broadcastDone = true;
    res.status(201).json(result);
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

apiRouter.delete('/api/cnf-payments/:id', async (req, res) => {
  try {
    const record = await CnFPayment.findById(req.params.id);
    if (!record) return res.status(404).json({ message: 'Payment record not found' });

    const decData = decryptData(record.data);
    if (decData && decData.lcExpenseId) {
      await LCExpense.findByIdAndDelete(decData.lcExpenseId);
    }

    await CnFPayment.findByIdAndDelete(req.params.id);
    broadcastUpdate('cnf-payments', 'delete', { id: req.params.id });
    req._broadcastDone = true;
    res.json({ message: 'Payment record deleted' });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

apiRouter.put('/api/cnf-payments/:id', async (req, res) => {
  try {
    const record = await CnFPayment.findById(req.params.id);
    if (!record) return res.status(404).json({ message: 'Payment record not found' });

    const decData = decryptData(record.data);
    if (decData && decData.lcExpenseId) {
      const expense = await LCExpense.findById(decData.lcExpenseId);
      if (expense) {
        const decExpense = decryptData(expense.data);
        const updatedExpenseBody = {
          ...decExpense,
          amount: parseFloat(req.body.amount) || 0,
          date: req.body.date || decExpense.date,
          remarks: req.body.remarks || decExpense.remarks
        };
        const encExpenseData = encryptData(updatedExpenseBody);
        await LCExpense.findByIdAndUpdate(decData.lcExpenseId, { data: encExpenseData });
      }
    }

    const encryptedData = encryptData(req.body);
    const updatedRecord = await CnFPayment.findByIdAndUpdate(req.params.id, { data: encryptedData }, { returnDocument: 'after' });
    const result = { ...req.body, _id: updatedRecord._id, createdAt: updatedRecord.createdAt };
    broadcastUpdate('cnf-payments', 'update', { id: req.params.id, payment: result });
    req._broadcastDone = true;
    res.json(result);
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

apiRouter.get('/api/cnf-payments', async (req, res) => {
  try {
    if (memoryCache.cnfPayments) {
      return res.json(memoryCache.cnfPayments);
    }
    const records = await CnFPayment.find().sort({ createdAt: -1 });
    const decrypted = records.map(r => {
      const d = decryptData(r.data);
      return { ...d, _id: r._id, createdAt: r.createdAt };
    });
    memoryCache.cnfPayments = decrypted;
    res.json(decrypted);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// Port APIs
apiRouter.post('/api/ports', async (req, res) => {
  try {
    const encryptedData = encryptData(req.body);
    const newPort = new Port({ data: encryptedData });
    const savedPort = await newPort.save();
    const result = { ...req.body, _id: savedPort._id, createdAt: savedPort.createdAt };
    broadcastUpdate('ports', 'create', { id: savedPort._id, port: result });
    req._broadcastDone = true;
    res.status(201).json(result);
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

apiRouter.delete('/api/ports/:id', async (req, res) => {
  try {
    const deletedPort = await Port.findByIdAndDelete(req.params.id);
    if (!deletedPort) return res.status(404).json({ message: 'Port not found' });
    broadcastUpdate('ports', 'delete', { id: req.params.id });
    req._broadcastDone = true;
    res.json({ message: 'Port deleted' });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

apiRouter.put('/api/ports/:id', async (req, res) => {
  try {
    const encryptedData = encryptData(req.body);
    const updatedPort = await Port.findByIdAndUpdate(req.params.id, { data: encryptedData }, { returnDocument: 'after' });
    if (!updatedPort) return res.status(404).json({ message: 'Port not found' });
    const result = { ...req.body, _id: updatedPort._id, createdAt: updatedPort.createdAt };
    broadcastUpdate('ports', 'update', { id: req.params.id, port: result });
    req._broadcastDone = true;
    res.json(result);
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

apiRouter.get('/api/ports', async (req, res) => {
  try {
    const records = await Port.find().sort({ createdAt: -1 });
    const decrypted = records.map(r => {
      const d = decryptData(r.data);
      return { ...d, _id: r._id, createdAt: r.createdAt };
    });
    res.json(decrypted);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// Stock APIs
apiRouter.post('/api/stock', async (req, res) => {
  try {
    const userSession = req.session.user;
    const hasAddPermission = userSession && (
      userSession.username === 'admin' ||
      (userSession.role || '').toLowerCase() === 'admin' ||
      (userSession.permissions && (
        (userSession.permissions.lcReceive && userSession.permissions.lcReceive.add === true) ||
        (userSession.permissions.stock && userSession.permissions.stock.add === true) ||
        (userSession.permissions.purchaseReceive && userSession.permissions.purchaseReceive.add === true) ||
        (userSession.permissions.purchase && userSession.permissions.purchase.add === true)
      ))
    );

    if (!hasAddPermission) {
      return res.status(403).json({ message: 'Forbidden: You do not have permission to add stock/LC Receive records.' });
    }

    let finalData;
    let resolvedBody = req.body;
    if (req.body && typeof req.body.data === 'string' && req.body.data.startsWith('U2FsdGVk')) {
      finalData = req.body.data;
      try { resolvedBody = decryptData(req.body.data) || req.body; } catch (e) { }
    } else {
      finalData = encryptData(req.body);
    }

    // Deduplication check for Purchase Receive stock entries
    if (resolvedBody && resolvedBody.purchaseReceiveId) {
      const allStockDocs = await Stock.find();
      const existingDoc = allStockDocs.find(s => {
        let dec = decryptRecordWithUnwrap(s.data);
        return dec &&
          String(dec.purchaseReceiveId) === String(resolvedBody.purchaseReceiveId) &&
          (dec.productName || '').trim().toLowerCase() === (resolvedBody.productName || '').trim().toLowerCase() &&
          (dec.brand || '').trim().toLowerCase() === (resolvedBody.brand || '').trim().toLowerCase();
      });
      if (existingDoc) {
        existingDoc.data = finalData;
        if (resolvedBody.createdAt || req.body.createdAt) {
          existingDoc.createdAt = new Date(resolvedBody.createdAt || req.body.createdAt);
        }
        const updatedStock = await existingDoc.save();
        invalidateMemoryCache('stock');
        const result = { ...resolvedBody, _id: updatedStock._id, createdAt: resolvedBody.createdAt || updatedStock.createdAt };
        broadcastUpdate('stock', 'update', { id: updatedStock._id, stock: result });
        req._broadcastDone = true;

        if (typeof cascadeStockUpdate === 'function') {
          cascadeStockUpdate(updatedStock._id, resolvedBody, {}).then(cascadeRes => {
            if (cascadeRes?.counts) {
              if (cascadeRes.counts.costOfGoods > 0) {
                invalidateMemoryCache('cost-of-goods');
                broadcastUpdate('cost-of-goods', 'update', { reason: 'stock_cascade' });
              }
              if (cascadeRes.counts.dealReceives > 0) {
                invalidateMemoryCache('deal-receives');
                broadcastUpdate('deal-receives', 'update', { reason: 'stock_cascade' });
              }
              if (cascadeRes.counts.lcPurchases > 0) {
                invalidateMemoryCache('lc-purchases');
                broadcastUpdate('lc-purchases', 'update', { reason: 'stock_cascade' });
              }
            }
          }).catch(err => console.error('Error in cascadeStockUpdate:', err));
        }

        return res.status(200).json(result);
      }
    }

    const stockDoc = { data: finalData };
    if (resolvedBody.createdAt || req.body.createdAt) {
      stockDoc.createdAt = new Date(resolvedBody.createdAt || req.body.createdAt);
    }
    const newStock = new Stock(stockDoc);
    const savedStock = await newStock.save();
    invalidateMemoryCache('stock');
    const result = { ...resolvedBody, _id: savedStock._id, createdAt: resolvedBody.createdAt || savedStock.createdAt };
    broadcastUpdate('stock', 'create', { id: savedStock._id, stock: result });
    req._broadcastDone = true;

    if (typeof cascadeStockUpdate === 'function') {
      cascadeStockUpdate(savedStock._id, resolvedBody, {}).then(cascadeRes => {
        if (cascadeRes?.counts) {
          if (cascadeRes.counts.costOfGoods > 0) {
            invalidateMemoryCache('cost-of-goods');
            broadcastUpdate('cost-of-goods', 'update', { reason: 'stock_cascade' });
          }
          if (cascadeRes.counts.dealReceives > 0) {
            invalidateMemoryCache('deal-receives');
            broadcastUpdate('deal-receives', 'update', { reason: 'stock_cascade' });
          }
          if (cascadeRes.counts.lcPurchases > 0) {
            invalidateMemoryCache('lc-purchases');
            broadcastUpdate('lc-purchases', 'update', { reason: 'stock_cascade' });
          }
        }
      }).catch(err => console.error('Error in cascadeStockUpdate:', err));
    }

    res.status(201).json(result);
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

apiRouter.delete('/api/stock/:id', async (req, res) => {
  try {
    const userSession = req.session.user;
    const hasDeletePermission = userSession && (
      userSession.username === 'admin' ||
      (userSession.role || '').toLowerCase() === 'admin' ||
      (userSession.permissions && (
        (userSession.permissions.lcReceive && userSession.permissions.lcReceive.delete === true) ||
        (userSession.permissions.stock && userSession.permissions.stock.delete === true) ||
        (userSession.permissions.purchaseReceive && userSession.permissions.purchaseReceive.delete === true) ||
        (userSession.permissions.purchase && userSession.permissions.purchase.delete === true)
      ))
    );

    const existingStock = await Stock.findById(req.params.id);
    if (!existingStock) return res.status(404).json({ message: 'Item not found' });

    let existingData = decryptRecordWithUnwrap(existingStock.data);

    if (existingData && existingData.status === 'Requested') {
      const ownerUser = (existingData.requestedByUsername || '').trim().toLowerCase();
      const ownerName = (existingData.requestedBy || '').trim().toLowerCase();
      const curUser = (userSession?.username || '').trim().toLowerCase();
      const curName = (userSession?.name || '').trim().toLowerCase();
      const isOwner = (ownerUser && (ownerUser === curUser || (curName && ownerUser === curName))) ||
        (ownerName && (ownerName === curUser || (curName && ownerName === curName)));

      if (!hasDeletePermission && !isOwner) {
        return res.status(403).json({ message: 'Forbidden: Only the owner of the requested stock entry or an authorized user can delete it.' });
      }
    } else {
      if (!hasDeletePermission) {
        return res.status(403).json({ message: 'Forbidden: You do not have permission to delete accepted stock entries.' });
      }
    }

    const deletedStock = await Stock.findByIdAndDelete(req.params.id);
    invalidateMemoryCache('stock');
    broadcastUpdate('stock', 'delete', { id: req.params.id });
    req._broadcastDone = true;
    res.json({ message: 'Item deleted' });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

apiRouter.put('/api/stock/:id', async (req, res) => {
  try {
    const userSession = req.session.user;
    const hasEditPermission = userSession && (
      userSession.username === 'admin' ||
      (userSession.role || '').toLowerCase() === 'admin' ||
      (userSession.permissions && (
        (userSession.permissions.lcReceive && userSession.permissions.lcReceive.edit === true) ||
        (userSession.permissions.stock && userSession.permissions.stock.edit === true) ||
        (userSession.permissions.purchaseReceive && userSession.permissions.purchaseReceive.edit === true) ||
        (userSession.permissions.purchase && userSession.permissions.purchase.edit === true)
      ))
    );

    const existingStock = await Stock.findById(req.params.id);
    if (!existingStock) return res.status(404).json({ message: 'Item not found' });

    let existingData = decryptRecordWithUnwrap(existingStock.data);

    if (existingData && existingData.status === 'Requested') {
      const isStatusChange = req.body.status !== existingData.status;
      if (isStatusChange) {
        const canApprove = userSession && (
          ['admin', 'incharge', 'sales manager', 'purchase manager'].includes((userSession.role || '').toLowerCase()) ||
          userSession.username === 'admin' ||
          (userSession.permissions && (
            (userSession.permissions.lcReceive && userSession.permissions.lcReceive.special === true) ||
            (userSession.permissions.stock && userSession.permissions.stock.special === true) ||
            (userSession.permissions.purchaseReceive && userSession.permissions.purchaseReceive.special === true) ||
            (userSession.permissions.purchase && userSession.permissions.purchase.special === true)
          ))
        );
        if (!canApprove) {
          return res.status(403).json({ message: 'Forbidden: You do not have permission to approve/reject requested entries.' });
        }
      } else {
        const ownerUser = (existingData.requestedByUsername || '').trim().toLowerCase();
        const ownerName = (existingData.requestedBy || '').trim().toLowerCase();
        const curUser = (userSession?.username || '').trim().toLowerCase();
        const curName = (userSession?.name || '').trim().toLowerCase();
        const isOwner = (ownerUser && (ownerUser === curUser || (curName && ownerUser === curName))) ||
          (ownerName && (ownerName === curUser || (curName && ownerName === curName)));

        if (!hasEditPermission && !isOwner) {
          return res.status(403).json({ message: 'Forbidden: Only the owner of the requested stock entry can edit it.' });
        }
      }
    } else {
      if (!hasEditPermission) {
        return res.status(403).json({ message: 'Forbidden: You do not have permission to edit accepted stock entries.' });
      }
    }

    let finalData;
    let resolvedBody = req.body;
    if (req.body && typeof req.body.data === 'string' && req.body.data.startsWith('U2FsdGVk')) {
      finalData = req.body.data;
      try { resolvedBody = decryptData(req.body.data) || req.body; } catch (e) { }
    } else {
      finalData = encryptData(req.body);
    }
    const updateDoc = { data: finalData };
    if (resolvedBody.createdAt || req.body.createdAt) {
      updateDoc.createdAt = new Date(resolvedBody.createdAt || req.body.createdAt);
    }
    const updatedStock = await Stock.findByIdAndUpdate(req.params.id, updateDoc, { returnDocument: 'after' });
    invalidateMemoryCache('stock');
    const result = { ...resolvedBody, _id: req.params.id, createdAt: resolvedBody.createdAt || updatedStock?.createdAt };
    broadcastUpdate('stock', 'update', { id: req.params.id, stock: result });
    req._broadcastDone = true;

    // Upstream cascade: LC Receive (Stock) -> Cost of Goods -> Deal Receive -> Purchase Deal
    if (typeof cascadeStockUpdate === 'function') {
      cascadeStockUpdate(req.params.id, resolvedBody, existingData).then(cascadeRes => {
        if (cascadeRes?.counts) {
          if (cascadeRes.counts.costOfGoods > 0) {
            invalidateMemoryCache('cost-of-goods');
            broadcastUpdate('cost-of-goods', 'update', { reason: 'stock_cascade' });
          }
          if (cascadeRes.counts.dealReceives > 0) {
            invalidateMemoryCache('deal-receives');
            broadcastUpdate('deal-receives', 'update', { reason: 'stock_cascade' });
          }
          if (cascadeRes.counts.lcPurchases > 0) {
            invalidateMemoryCache('lc-purchases');
            broadcastUpdate('lc-purchases', 'update', { reason: 'stock_cascade' });
          }
        }
      }).catch(cascadeErr => {
        console.error('Error cascading Stock (LC Receive) update:', cascadeErr);
      });
    }

    res.json(result);
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

apiRouter.get('/api/stock', async (req, res) => {
  try {
    if (req.query._nocache) {
      clearCacheKey('stock');
    }
    const decrypted = await coalesceCachedFetch('stock', async () => {
      const stock = await Stock.find().sort({ createdAt: -1 }).lean();
      return stock.map(r => {
        let d = decryptRecordWithUnwrap(r.data);
        return { ...d, _id: r._id, createdAt: d?.createdAt || r.createdAt };
      });
    });
    res.json(decrypted);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// Helper for automated snapshot backup (backups directory is ignored by nodemon)
const createStockBackupSnapshot = async (prefix = 'stock_baseline') => {
  try {
    const BACKUP_DIR = path.resolve(__dirname, '../backups');
    if (!fs.existsSync(BACKUP_DIR)) {
      fs.mkdirSync(BACKUP_DIR, { recursive: true });
    }
    const models = mongoose.connection.models;
    const backupData = {};
    for (const modelName in models) {
      const Model = models[modelName];
      const documents = await Model.find({}).lean();
      backupData[modelName] = documents;
    }
    const now = new Date();
    const dateStr = now.toISOString().replace(/[:.]/g, '-');
    const filename = `backup-${prefix}-${dateStr}.json`;
    const fullPath = path.join(BACKUP_DIR, filename);
    fs.writeFileSync(fullPath, JSON.stringify({
      version: '1.0',
      timestamp: now.toISOString(),
      reason: prefix,
      data: backupData
    }, null, 2));
    console.log(`[Backup] Automatic safety backup created at ${fullPath}`);
    return filename;
  } catch (err) {
    console.error('Failed to create automatic safety backup:', err);
    return null;
  }
};

// Stock Baseline APIs (Set Initial Stage & Rollover)
apiRouter.post('/api/stock-baseline', async (req, res) => {
  try {
    const userSession = req.session.user;
    const hasPermission = userSession && (
      userSession.username === 'admin' ||
      (userSession.role || '').toLowerCase() === 'admin' ||
      (userSession.permissions && userSession.permissions.stock && (
        userSession.permissions.stock.special === true ||
        userSession.permissions.stock.edit === true
      ))
    );

    if (!hasPermission) {
      return res.status(403).json({ message: 'Forbidden: Admin or authorized Stock Manager permission required.' });
    }

    const { baselineDate, note, snapshotRecords, summary, setBy } = req.body;

    if (!Array.isArray(snapshotRecords) || snapshotRecords.length === 0) {
      return res.status(400).json({ message: 'Cannot set initial stock: No stock records found in preview.' });
    }

    // 1. Create an automated safety backup
    const backupFilename = await createStockBackupSnapshot('pre_stock_baseline');

    // 2. Archive any currently active baselines
    const existingBaselines = await StockBaseline.find();
    for (const eb of existingBaselines) {
      let ebData = decryptData(eb.data);
      if (ebData && ebData.status === 'active') {
        ebData.status = 'archived';
        ebData.archivedAt = new Date().toISOString();
        await StockBaseline.findByIdAndUpdate(eb._id, { data: encryptData(ebData) });
      }
    }

    // 3. Save new active baseline
    const payload = {
      baselineDate: baselineDate || new Date().toISOString(),
      note: note || 'Initial Stock Baseline',
      setBy: setBy || userSession.name || userSession.username || 'Admin',
      setByUsername: userSession.username || 'admin',
      summary: summary || {},
      snapshotRecords,
      status: 'active',
      backupFile: backupFilename,
      createdAt: new Date().toISOString()
    };

    const newBaseline = new StockBaseline({ data: encryptData(payload) });
    const saved = await newBaseline.save();

    res.status(201).json({
      ...payload,
      _id: saved._id,
      createdAt: saved.createdAt
    });
  } catch (err) {
    console.error('Error creating stock baseline:', err);
    res.status(500).json({ message: err.message });
  }
});

apiRouter.get('/api/stock-baseline/active', async (req, res) => {
  try {
    const baselines = await StockBaseline.find().sort({ createdAt: -1 });
    let activeBaseline = null;

    for (const b of baselines) {
      let d = decryptData(b.data);
      if (d && d.status === 'active') {
        activeBaseline = { ...d, _id: b._id, createdAt: b.createdAt };
        break;
      }
    }

    // Auto-heal on deployment / server start: if no baseline is marked 'active',
    // find the most recent valid un-reverted baseline and automatically activate it.
    if (!activeBaseline) {
      for (const b of baselines) {
        let d = decryptData(b.data);
        if (d && d.status !== 'reverted') {
          d.status = 'active';
          delete d.archivedAt;
          await StockBaseline.findByIdAndUpdate(b._id, { data: encryptData(d) });
          activeBaseline = { ...d, _id: b._id, createdAt: b.createdAt };
          console.log(`[Baseline] Automatically activated most recent valid baseline on deployment: ${b._id}`);
          break;
        }
      }
    }

    if (activeBaseline) {
      const { changed, decrypted: normalizedActive } = normalizeBaselineSnapshot(activeBaseline);
      if (changed) {
        StockBaseline.findByIdAndUpdate(activeBaseline._id, { data: encryptData(normalizedActive) }).catch(e => console.error('Error auto-saving normalized active baseline:', e));
        activeBaseline = { ...normalizedActive, _id: activeBaseline._id, createdAt: activeBaseline.createdAt };
      }
    }

    res.json(activeBaseline);
  } catch (err) {
    console.error('Error fetching active stock baseline:', err);
    res.status(500).json({ message: err.message });
  }
});

apiRouter.get('/api/stock-baseline/history', async (req, res) => {
  try {
    const baselines = await StockBaseline.find().sort({ createdAt: -1 });
    const history = baselines.map(b => {
      let d = decryptData(b.data);
      return { ...d, _id: b._id, createdAt: b.createdAt };
    });
    res.json(history);
  } catch (err) {
    console.error('Error fetching stock baseline history:', err);
    res.status(500).json({ message: err.message });
  }
});

apiRouter.post('/api/stock-baseline/:id/revert', async (req, res) => {
  try {
    const userSession = req.session.user;
    const hasPermission = userSession && (
      userSession.username === 'admin' ||
      (userSession.role || '').toLowerCase() === 'admin' ||
      (userSession.permissions && userSession.permissions.stock && userSession.permissions.stock.special === true)
    );

    if (!hasPermission) {
      return res.status(403).json({ message: 'Forbidden: Admin access required to revert baseline.' });
    }

    const baseline = await StockBaseline.findById(req.params.id);
    if (!baseline) return res.status(404).json({ message: 'Stock baseline not found.' });

    // Safety backup before reverting
    await createStockBackupSnapshot('pre_stock_baseline_revert');

    let d = decryptData(baseline.data);
    if (d) {
      d.status = 'reverted';
      d.revertedAt = new Date().toISOString();
      d.revertedBy = userSession.name || userSession.username || 'Admin';
      await StockBaseline.findByIdAndUpdate(baseline._id, { data: encryptData(d) });
    }

    // Automatically reactivate the most recent non-reverted baseline if one exists
    const remainingBaselines = await StockBaseline.find().sort({ createdAt: -1 });
    let reactivated = null;
    for (const rb of remainingBaselines) {
      if (rb._id.toString() === baseline._id.toString()) continue;
      let rbData = decryptData(rb.data);
      if (rbData && rbData.status !== 'reverted') {
        rbData.status = 'active';
        delete rbData.archivedAt;
        await StockBaseline.findByIdAndUpdate(rb._id, { data: encryptData(rbData) });
        reactivated = rbData;
        break;
      }
    }

    res.json({
      message: reactivated
        ? 'Stock baseline reverted. Previous baseline has been reactivated.'
        : 'Stock baseline reverted successfully. Stock calculations returned to standard historical mode.'
    });
  } catch (err) {
    console.error('Error reverting stock baseline:', err);
    res.status(500).json({ message: err.message });
  }
});

apiRouter.post('/api/stock-baseline/:id/activate', async (req, res) => {
  try {
    const userSession = req.session.user;
    const hasPermission = userSession && (
      userSession.username === 'admin' ||
      (userSession.role || '').toLowerCase() === 'admin' ||
      (userSession.permissions && userSession.permissions.stock && (
        userSession.permissions.stock.special === true ||
        userSession.permissions.stock.edit === true
      ))
    );

    if (!hasPermission) {
      return res.status(403).json({ message: 'Forbidden: Admin or authorized Stock Manager permission required.' });
    }

    const targetBaseline = await StockBaseline.findById(req.params.id);
    if (!targetBaseline) return res.status(404).json({ message: 'Stock baseline not found.' });

    // 1. Archive any other active baselines
    const allBaselines = await StockBaseline.find();
    for (const b of allBaselines) {
      if (b._id.toString() !== req.params.id) {
        let bData = decryptData(b.data);
        if (bData && bData.status === 'active') {
          bData.status = 'archived';
          bData.archivedAt = new Date().toISOString();
          await StockBaseline.findByIdAndUpdate(b._id, { data: encryptData(bData) });
        }
      }
    }

    // 2. Activate target baseline
    let targetData = decryptData(targetBaseline.data);
    if (targetData) {
      targetData.status = 'active';
      delete targetData.archivedAt;
      delete targetData.revertedAt;
      await StockBaseline.findByIdAndUpdate(targetBaseline._id, { data: encryptData(targetData) });
    }

    res.json({ message: 'Baseline activated successfully.', baseline: { ...targetData, _id: targetBaseline._id } });
  } catch (err) {
    console.error('Error activating stock baseline:', err);
    res.status(500).json({ message: err.message });
  }
});

// Product APIs
apiRouter.post('/api/products', async (req, res) => {
  try {
    const encryptedData = encryptData(req.body);
    const newProduct = new Product({ data: encryptedData });
    const savedProduct = await newProduct.save();
    invalidateMemoryCache('products');
    const decrypted = { ...req.body, _id: savedProduct._id, createdAt: savedProduct.createdAt };
    broadcastUpdate('products', 'create', { product: decrypted, _id: savedProduct._id });
    req._broadcastDone = true;
    res.status(201).json(decrypted);
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

apiRouter.delete('/api/products/:id', async (req, res) => {
  try {
    const deletedProduct = await Product.findByIdAndDelete(req.params.id);
    if (!deletedProduct) return res.status(404).json({ message: 'Product not found' });
    invalidateMemoryCache('products');
    broadcastUpdate('products', 'delete', { _id: req.params.id });
    req._broadcastDone = true;
    res.json({ message: 'Product deleted' });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

apiRouter.put('/api/products/:id', async (req, res) => {
  try {
    const existingProductDoc = await Product.findById(req.params.id);
    if (!existingProductDoc) return res.status(404).json({ message: 'Product not found' });

    let existingData = {};
    if (existingProductDoc.data) {
      existingData = decryptData(existingProductDoc.data) || {};
    }

    const { brandRenames = [], ...cleanBody } = req.body;

    // Detect brand renames if not explicitly provided or to supplement
    const renamesToProcess = Array.isArray(brandRenames) ? [...brandRenames] : [];
    const prodName = (cleanBody.name || existingData.name || '').trim();

    const encryptedData = encryptData(cleanBody);
    const updatedProduct = await Product.findByIdAndUpdate(req.params.id, { data: encryptedData }, { returnDocument: 'after' });
    if (!updatedProduct) return res.status(404).json({ message: 'Product not found' });

    // Execute cascading updates across all collections for validated brand renames only
    const cascadeResults = [];
    const oldBrandNames = (existingData.brands || []).map(b => (b.brand || '').trim().toLowerCase()).filter(Boolean);
    const newBrandNames = (cleanBody.brands || []).map(b => (b.brand || '').trim().toLowerCase()).filter(Boolean);

    for (const rename of renamesToProcess) {
      const oldB = (rename.oldBrand || '').trim();
      const newB = (rename.newBrand || '').trim();
      if (!oldB || !newB || oldB.toLowerCase() === newB.toLowerCase()) continue;

      // STRICT SAFETY VALIDATIONS:
      // 1. oldBrand must have existed in the product before
      if (!oldBrandNames.includes(oldB.toLowerCase())) continue;
      // 2. oldBrand must NO LONGER exist in the product (if it still exists, it is NOT renamed!)
      if (newBrandNames.includes(oldB.toLowerCase())) continue;
      // 3. newBrand must NOT have already existed in the product before (prevent accidental merges)
      if (oldBrandNames.includes(newB.toLowerCase())) continue;
      // 4. newBrand must be present in the new brands list
      if (!newBrandNames.includes(newB.toLowerCase())) continue;

      const targetProduct = rename.productName || prodName;
      const result = await updateBrandAcrossAllCollections(targetProduct, oldB, newB);
      cascadeResults.push(result);
    }

    // Comprehensive cascade for product IP name, HS code, and product name
    const hasProductChanges = Boolean(
      (cleanBody.name && cleanBody.name !== existingData.name) ||
      (cleanBody.ipName !== undefined && cleanBody.ipName !== existingData.ipName) ||
      (cleanBody.hsCode !== undefined && cleanBody.hsCode !== existingData.hsCode) ||
      (cleanBody.hsCodeInd !== undefined && cleanBody.hsCodeInd !== existingData.hsCodeInd)
    );

    if (hasProductChanges) {
      cascadeProductUpdate({
        productId: req.params.id,
        oldProduct: existingData,
        newProduct: cleanBody
      }).then(cascadeRes => {
        if (cascadeRes.counts) {
          const { ips, pis, lcs, packingLists, stocks, sales, orders, purchases, purchaseReceives } = cascadeRes.counts;
          if (ips > 0) {
            invalidateMemoryCache('ip-records');
            broadcastUpdate('ip-records', 'update', { reason: 'product_cascade' });
          }
          if (pis > 0) {
            invalidateMemoryCache('pi');
            broadcastUpdate('pi', 'update', { reason: 'product_cascade' });
          }
          if (lcs > 0) {
            invalidateMemoryCache('lc-management');
            broadcastUpdate('lc-management', 'update', { reason: 'product_cascade' });
          }
          if (packingLists > 0) {
            invalidateMemoryCache('packing-lists');
            broadcastUpdate('packing-lists', 'update', { reason: 'product_cascade' });
          }
          if (stocks > 0) {
            invalidateMemoryCache('stock');
            broadcastUpdate('stock', 'update', { reason: 'product_cascade' });
          }
          if (sales > 0 || orders > 0) {
            invalidateMemoryCache('sales');
            broadcastUpdate('sales', 'update', { reason: 'product_cascade' });
          }
          if (purchases > 0) {
            invalidateMemoryCache('purchases');
            broadcastUpdate('purchases', 'update', { reason: 'product_cascade' });
          }
          if (purchaseReceives > 0) {
            invalidateMemoryCache('purchase-receives');
            broadcastUpdate('purchase-receives', 'update', { reason: 'product_cascade' });
          }
        }
      }).catch(err => {
        console.error('Error cascading product update:', err);
      });
    }

    const decryptedProduct = { ...cleanBody, _id: updatedProduct._id, createdAt: updatedProduct.createdAt };
    invalidateMemoryCache('products');
    broadcastUpdate('products', 'update', { product: decryptedProduct, _id: updatedProduct._id });
    req._broadcastDone = true;

    res.json({
      ...cleanBody,
      _id: updatedProduct._id,
      createdAt: updatedProduct.createdAt,
      cascadeResults
    });
  } catch (err) {
    console.error('Error updating product with brand cascade:', err);
    res.status(400).json({ message: err.message });
  }
});

apiRouter.get('/api/products', async (req, res) => {
  try {
    if (req.query._nocache) {
      clearCacheKey('products');
    }
    const decrypted = await coalesceCachedFetch('products', async () => {
      const records = await Product.find().sort({ createdAt: -1 }).lean();
      return records.map(r => {
        const d = decryptData(r.data);
        return { ...d, _id: r._id, createdAt: r.createdAt };
      });
    });
    res.json(decrypted);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// Customer APIs
apiRouter.post('/api/customers', async (req, res) => {
  try {
    // req.body is already decrypted by the security middleware
    const encryptedData = encryptData(req.body);
    const newCustomer = new Customer({ data: encryptedData });
    const savedCustomer = await newCustomer.save();

    // Return decrypted record so middleware can re-encrypt it for transport
    const decrypted = { ...req.body, _id: savedCustomer._id, createdAt: savedCustomer.createdAt };
    broadcastUpdate('customers', 'create', { id: savedCustomer._id, customer: decrypted });
    req._broadcastDone = true;
    res.status(201).json(decrypted);
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

apiRouter.delete('/api/customers/:id', async (req, res) => {
  try {
    const deletedCustomer = await Customer.findByIdAndDelete(req.params.id);
    if (!deletedCustomer) return res.status(404).json({ message: 'Customer not found' });
    broadcastUpdate('customers', 'delete', { id: req.params.id });
    req._broadcastDone = true;
    res.json({ message: 'Customer deleted' });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

apiRouter.put('/api/customers/:id', async (req, res) => {
  try {
    // req.body is already decrypted by the security middleware
    const oldRecord = await Customer.findById(req.params.id);
    if (!oldRecord) return res.status(404).json({ message: 'Customer not found' });
    let oldData = {};
    try {
      oldData = decryptData(oldRecord.data) || {};
    } catch (e) { }

    const newCompanyName = (req.body.companyName || '').trim();
    const newCustomerName = (req.body.customerName || '').trim();
    const newPhone = (req.body.phone || '').trim();
    const newAddress = (req.body.address || req.body.location || '').trim();
    const newCustomerType = (req.body.customerType || '').trim();
    const newCustomerId = (req.body.customerId || '').trim();

    // Ensure customer's internal history records stay synchronized with new customer details
    if (req.body.salesHistory && Array.isArray(req.body.salesHistory)) {
      req.body.salesHistory = req.body.salesHistory.map(h => ({
        ...h,
        companyName: newCompanyName || h.companyName,
        customerName: newCustomerName || h.customerName,
        phone: newPhone || h.phone,
        customerPhone: newPhone || h.customerPhone,
        address: newAddress || h.address,
        location: newAddress || h.location,
        customerType: newCustomerType || h.customerType
      }));
    }

    // Guard against concurrent client-side race conditions reverting Accepted payments to Requested
    if (req.body.paymentHistory && Array.isArray(req.body.paymentHistory) && oldData.paymentHistory && Array.isArray(oldData.paymentHistory)) {
      const oldAcceptedMap = new Map();
      oldData.paymentHistory.forEach(oldP => {
        const pStatus = (oldP.status || '').toLowerCase();
        if (pStatus === 'accepted' || pStatus === 'completed' || oldP.smApproved === true) {
          const id = String(oldP.id || '').trim();
          const rcpt = String(oldP.receiptNo || '').trim().toUpperCase();
          if (id) oldAcceptedMap.set(id, oldP);
          if (rcpt) oldAcceptedMap.set(rcpt, oldP);
        }
      });

      req.body.paymentHistory = req.body.paymentHistory.map(p => {
        const pStatus = (p.status || '').toLowerCase();
        const id = String(p.id || '').trim();
        const rcpt = String(p.receiptNo || '').trim().toUpperCase();
        const oldAccepted = (id && oldAcceptedMap.get(id)) || (rcpt && oldAcceptedMap.get(rcpt));
        if (oldAccepted && pStatus === 'requested') {
          return {
            ...p,
            status: oldAccepted.status || 'Accepted',
            smApproved: oldAccepted.smApproved !== undefined ? oldAccepted.smApproved : true,
            smApprovedBy: oldAccepted.smApprovedBy || p.smApprovedBy,
            smApprovedByName: oldAccepted.smApprovedByName || p.smApprovedByName,
            approvedBy: oldAccepted.approvedBy || p.approvedBy,
            approvedByName: oldAccepted.approvedByName || p.approvedByName,
            isEdited: false
          };
        }
        return p;
      });
    }

    // Guard against concurrent client-side race conditions reverting Accepted payouts to Requested
    if (req.body.payToCustomerHistory && Array.isArray(req.body.payToCustomerHistory) && oldData.payToCustomerHistory && Array.isArray(oldData.payToCustomerHistory)) {
      const oldAcceptedMap = new Map();
      oldData.payToCustomerHistory.forEach(oldP => {
        const pStatus = (oldP.status || '').toLowerCase();
        if (pStatus === 'accepted' || pStatus === 'completed' || oldP.smApproved === true) {
          const id = String(oldP.id || '').trim();
          const rcpt = String(oldP.receiptNo || '').trim().toUpperCase();
          if (id) oldAcceptedMap.set(id, oldP);
          if (rcpt) oldAcceptedMap.set(rcpt, oldP);
        }
      });

      req.body.payToCustomerHistory = req.body.payToCustomerHistory.map(p => {
        const pStatus = (p.status || '').toLowerCase();
        const id = String(p.id || '').trim();
        const rcpt = String(p.receiptNo || '').trim().toUpperCase();
        const oldAccepted = (id && oldAcceptedMap.get(id)) || (rcpt && oldAcceptedMap.get(rcpt));
        if (oldAccepted && pStatus === 'requested') {
          return {
            ...p,
            status: oldAccepted.status || 'Accepted',
            smApproved: oldAccepted.smApproved !== undefined ? oldAccepted.smApproved : true,
            smApprovedBy: oldAccepted.smApprovedBy || p.smApprovedBy,
            smApprovedByName: oldAccepted.smApprovedByName || p.smApprovedByName,
            approvedBy: oldAccepted.approvedBy || p.approvedBy,
            approvedByName: oldAccepted.approvedByName || p.approvedByName,
            isEdited: false
          };
        }
        return p;
      });
    }

    const encryptedData = encryptData(req.body);
    const updatedRecord = await Customer.findByIdAndUpdate(req.params.id, { data: encryptedData }, { returnDocument: 'after' });
    if (!updatedRecord) return res.status(404).json({ message: 'Customer not found' });

    const profileInfoChanged = Boolean(
      (newCompanyName && newCompanyName !== (oldData.companyName || '').trim()) ||
      (newCustomerName && newCustomerName !== (oldData.customerName || '').trim()) ||
      (newPhone && newPhone !== (oldData.phone || '').trim()) ||
      (newAddress && newAddress !== (oldData.address || oldData.location || '').trim()) ||
      (newCustomerType && newCustomerType !== (oldData.customerType || '').trim())
    );

    if (profileInfoChanged) {
      // Propagate companyName, customerName, phone, address, and customerType to related sales
      const sales = await Sale.find();
      for (const s of sales) {
        let d = decryptData(s.data);
        if (d && d.data && typeof d.data === 'string' && !d.invoiceNo) {
          try { d = decryptData(d.data); } catch (e) { }
        }
        if (!d) continue;

        const saleCustId = (d.customerId || (d.customer && d.customer._id) || '').toString().trim();
        const isIdMatch =
          saleCustId === req.params.id ||
          (oldData && oldData.customerId && saleCustId === oldData.customerId) ||
          (newCustomerId && saleCustId === newCustomerId) ||
          (d.customer && (
            d.customer._id === req.params.id ||
            (oldData && oldData.customerId && d.customer.customerId === oldData.customerId) ||
            (newCustomerId && d.customer.customerId === newCustomerId)
          ));

        // Only match by company name if the sale has no explicit customerId or if its customerId already matches this customer.
        // NEVER match by customerName (contact person name) alone, as different companies often share contact names!
        const isCompanyMatch =
          (!saleCustId || saleCustId === req.params.id) &&
          Boolean(oldData && oldData.companyName && d.companyName && d.companyName.trim().toLowerCase() === oldData.companyName.trim().toLowerCase());

        const isMatch = isIdMatch || isCompanyMatch;

        if (isMatch) {
          let changed = false;
          if (newCompanyName && d.companyName !== newCompanyName) {
            d.companyName = newCompanyName;
            changed = true;
          }
          if (newCustomerName && d.customerName !== newCustomerName) {
            d.customerName = newCustomerName;
            changed = true;
          }
          if (newPhone && (d.phone !== newPhone || d.customerPhone !== newPhone)) {
            d.phone = newPhone;
            d.customerPhone = newPhone;
            changed = true;
          }
          if (newAddress && (d.address !== newAddress || d.customerAddress !== newAddress || d.location !== newAddress)) {
            d.address = newAddress;
            d.customerAddress = newAddress;
            d.location = newAddress;
            changed = true;
          }
          if (newCustomerType && d.customerType !== newCustomerType) {
            d.customerType = newCustomerType;
            changed = true;
          }
          if (req.body.uom && d.uom !== req.body.uom) {
            d.uom = req.body.uom;
            changed = true;
          }
          if (d.customer) {
            d.customer = {
              ...d.customer,
              _id: req.params.id,
              customerId: newCustomerId || d.customer.customerId,
              companyName: newCompanyName || d.customer.companyName,
              customerName: newCustomerName || d.customer.customerName,
              phone: newPhone || d.customer.phone,
              address: newAddress || d.customer.address,
              location: newAddress || d.customer.location,
              customerType: newCustomerType || d.customer.customerType
            };
            changed = true;
          }
          if (d.customerId !== req.params.id) {
            d.customerId = req.params.id;
            changed = true;
          }

          if (changed) {
            s.data = encryptData(d);
            await s.save();
          }
        }
      }

      // Propagate changes to related returns
      const returns = await Return.find();
      for (const r of returns) {
        let d = decryptData(r.data);
        if (d && d.data && typeof d.data === 'string') {
          try { d = decryptData(d.data); } catch (e) { }
        }
        if (!d) continue;

        const returnCustId = (d.customerId || '').toString().trim();
        const isIdMatch =
          returnCustId === req.params.id ||
          (oldData && oldData.customerId && returnCustId === oldData.customerId) ||
          (newCustomerId && returnCustId === newCustomerId);

        const isCompanyMatch =
          (!returnCustId || returnCustId === req.params.id) &&
          Boolean(oldData && oldData.companyName && d.companyName && d.companyName.trim().toLowerCase() === oldData.companyName.trim().toLowerCase());

        const isMatch = isIdMatch || isCompanyMatch;

        if (isMatch) {
          let changed = false;
          if (newCompanyName && d.companyName !== newCompanyName) {
            d.companyName = newCompanyName;
            changed = true;
          }
          if (newCustomerName && d.customerName !== newCustomerName) {
            d.customerName = newCustomerName;
            changed = true;
          }
          if (newPhone && (d.phone !== newPhone || d.customerPhone !== newPhone)) {
            d.phone = newPhone;
            d.customerPhone = newPhone;
            changed = true;
          }
          if (newAddress && (d.address !== newAddress || d.customerAddress !== newAddress)) {
            d.address = newAddress;
            d.customerAddress = newAddress;
            changed = true;
          }
          if (d.customerId !== req.params.id) {
            d.customerId = req.params.id;
            changed = true;
          }
          if (changed) {
            r.data = encryptData(d);
            await r.save();
          }
        }
      }

      // Propagate to LCGatePass
      const gatePasses = await LCGatePass.find();
      for (const gp of gatePasses) {
        let d = decryptData(gp.data);
        if (!d) continue;
        const isMatch =
          d.customerId === req.params.id ||
          (oldData && oldData.companyName && d.party && d.party.trim().toLowerCase() === oldData.companyName.trim().toLowerCase());

        if (isMatch && newCompanyName && d.party !== newCompanyName) {
          d.party = newCompanyName;
          gp.data = encryptData(d);
          await gp.save();
        }
      }
    }

    // Update memoryCache.customers in-place
    if (Array.isArray(memoryCache.customers)) {
      const cIdx = memoryCache.customers.findIndex(c => c._id?.toString() === req.params.id);
      if (cIdx !== -1) {
        memoryCache.customers[cIdx] = {
          ...memoryCache.customers[cIdx],
          ...req.body,
          _id: updatedRecord._id,
          createdAt: updatedRecord.createdAt
        };
      }
    }

    // Return decrypted record so middleware can re-encrypt it for transport
    const decrypted = { ...req.body, _id: updatedRecord._id, createdAt: updatedRecord.createdAt };
    broadcastUpdate('customers', 'update', { id: req.params.id, customer: decrypted });
    req._broadcastDone = true;
    res.json(decrypted);
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

let inFlightCustomersFetch = null;

apiRouter.get('/api/customers', async (req, res) => {
  try {
    const isLightweight = req.query.lightweight === 'true' || req.query.dropdown === 'true' || req.query.summary === 'true';
    if (req.query._t || req.query._nocache) {
      memoryCache.customers = null;
      memoryCache.customersLightweight = null;
      inFlightCustomersFetch = null;
    }
    if (isLightweight && memoryCache.customersLightweight) {
      return res.json(memoryCache.customersLightweight);
    }
    if (!isLightweight && memoryCache.customers) {
      return res.json(memoryCache.customers);
    }

    if (!inFlightCustomersFetch) {
      const currentFetch = (async () => {
        const records = await Customer.find().sort({ createdAt: -1 }).lean();
        const fullDecrypted = [];
        const lightDecrypted = [];

        records.forEach(record => {
          const decrypted = decryptData(record.data);
          if (decrypted) {
            const item = { ...decrypted, _id: record._id, createdAt: record.createdAt };
            fullDecrypted.push(item);

            lightDecrypted.push({
              _id: record._id,
              customerId: decrypted.customerId || '',
              companyName: decrypted.companyName || '',
              customerName: decrypted.customerName || '',
              phone: decrypted.phone || '',
              address: decrypted.address || '',
              location: decrypted.location || '',
              customerType: decrypted.customerType || '',
              status: decrypted.status || 'Active',
              createdAt: record.createdAt
            });
          }
        });

        if (inFlightCustomersFetch === currentFetch) {
          memoryCache.customers = fullDecrypted;
          memoryCache.customersLightweight = lightDecrypted;
        }
        return { fullDecrypted, lightDecrypted };
      })().finally(() => {
        if (inFlightCustomersFetch === currentFetch) {
          inFlightCustomersFetch = null;
        }
      });
      inFlightCustomersFetch = currentFetch;
    }

    const { fullDecrypted, lightDecrypted } = await inFlightCustomersFetch;
    res.json(isLightweight ? lightDecrypted : fullDecrypted);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

apiRouter.post('/api/customers/repair-sales-history', async (req, res) => {
  try {
    const result = await repairAllCustomerSalesHistory();
    res.json({ message: 'Customer sales history repaired successfully', ...result });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

apiRouter.all('/api/system/run-migrations', adminOnly, async (req, res) => {
  try {
    const result = await runSystemSelfHealingMigrations();
    res.json(result || {
      success: true,
      message: 'Universal self-healing completed successfully! All product catalogs, stock balances, and customer ledgers across the database have been audited and synchronized.'
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

apiRouter.get('/api/customers/:id', async (req, res) => {
  try {
    let record = null;
    if (mongoose.Types.ObjectId.isValid(req.params.id)) {
      record = await Customer.findById(req.params.id);
    }
    if (!record) {
      const records = await Customer.find();
      record = records.find(r => {
        try {
          const d = decryptData(r.data);
          return d.customerId === req.params.id || d._id === req.params.id;
        } catch (e) {
          return false;
        }
      });
    }
    if (!record) return res.status(404).json({ message: 'Customer not found' });

    const decrypted = decryptData(record.data);
    res.json({ ...decrypted, _id: record._id, createdAt: record.createdAt });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// Damage APIs
apiRouter.post('/api/damages', async (req, res) => {
  try {
    const encryptedData = encryptData(req.body);
    const newDamage = new Damage({ data: encryptedData });
    const savedDamage = await newDamage.save();
    res.status(201).json({ ...req.body, _id: savedDamage._id, createdAt: savedDamage.createdAt });
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

apiRouter.delete('/api/damages/:id', async (req, res) => {
  try {
    const deletedDamage = await Damage.findByIdAndDelete(req.params.id);
    if (!deletedDamage) return res.status(404).json({ message: 'Damage record not found' });
    res.json({ message: 'Damage record deleted' });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

apiRouter.put('/api/damages/:id', async (req, res) => {
  try {
    const encryptedData = encryptData(req.body);
    const updatedDamage = await Damage.findByIdAndUpdate(req.params.id, { data: encryptedData }, { returnDocument: 'after' });
    if (!updatedDamage) return res.status(404).json({ message: 'Damage record not found' });
    res.json({ ...req.body, _id: updatedDamage._id, createdAt: updatedDamage.createdAt });
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

apiRouter.get('/api/damages', async (req, res) => {
  try {
    const records = await Damage.find().sort({ createdAt: -1 }).lean();
    const decrypted = records.map(r => {
      let d = decryptData(r.data);
      return { ...d, _id: r._id, createdAt: r.createdAt };
    });
    res.json(decrypted);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// Warehouse APIs
apiRouter.post('/api/warehouses', async (req, res) => {
  try {
    const encryptedData = encryptData(req.body);
    const newWarehouse = new Warehouse({ data: encryptedData });
    const savedWarehouse = await newWarehouse.save();
    const result = { ...req.body, _id: savedWarehouse._id, createdAt: savedWarehouse.createdAt };
    broadcastUpdate('warehouses', 'create', { id: savedWarehouse._id, warehouse: result });
    if (req.body?.isTransferLog || parseFloat(req.body?.transferQty) > 0 || parseFloat(req.body?.transferPkt) > 0) {
      broadcastUpdate('transfer', 'create', { id: savedWarehouse._id, warehouse: result });
    }
    req._broadcastDone = true;
    res.status(201).json(result);
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

apiRouter.delete('/api/warehouses/:id', async (req, res) => {
  try {
    const deletedWarehouse = await Warehouse.findByIdAndDelete(req.params.id);
    if (!deletedWarehouse) return res.status(404).json({ message: 'Warehouse not found' });
    broadcastUpdate('warehouses', 'delete', { id: req.params.id });
    broadcastUpdate('transfer', 'delete', { id: req.params.id });
    req._broadcastDone = true;
    res.json({ message: 'Warehouse deleted' });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

apiRouter.put('/api/warehouses/:id', async (req, res) => {
  try {
    const encryptedData = encryptData(req.body);
    const updatedWarehouse = await Warehouse.findByIdAndUpdate(req.params.id, { data: encryptedData }, { returnDocument: 'after' });
    if (!updatedWarehouse) return res.status(404).json({ message: 'Warehouse not found' });
    const result = { ...req.body, _id: updatedWarehouse._id, createdAt: updatedWarehouse.createdAt };
    broadcastUpdate('warehouses', 'update', { id: req.params.id, warehouse: result });
    if (req.body?.isTransferLog || parseFloat(req.body?.transferQty) > 0 || parseFloat(req.body?.transferPkt) > 0) {
      broadcastUpdate('transfer', 'update', { id: req.params.id, warehouse: result });
    }
    req._broadcastDone = true;
    res.json(result);
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

apiRouter.get('/api/warehouses', async (req, res) => {
  try {
    if (req.query._nocache) {
      clearCacheKey('warehouses');
    }
    const decrypted = await coalesceCachedFetch('warehouses', async () => {
      const records = await Warehouse.find().sort({ createdAt: -1 }).lean();
      return records.map(r => {
        let d = decryptData(r.data);
        let attempts = 0;
        while (attempts < 5) {
          if (typeof d === 'string') {
            try {
              const sub = decryptData(d);
              if (sub) d = sub; else break;
            } catch (e) { break; }
          } else if (d && typeof d === 'object' && d.data && typeof d.data === 'string') {
            try {
              const sub = decryptData(d.data);
              if (sub) d = sub; else break;
            } catch (e) { break; }
          } else {
            break;
          }
          attempts++;
        }
        return { ...(typeof d === 'object' ? d : {}), _id: r._id, createdAt: r.createdAt };
      });
    });
    res.json(decrypted);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// Sale APIs
/** Returns true when any item/brand entry in an order lacks a valid LC No (allowing stock LC '0000'). */
function hasOrderMissingLc(orderData) {
  const items = Array.isArray(orderData?.items) ? orderData.items : [];
  if (items.length === 0) return true;
  for (const item of items) {
    const entries = (Array.isArray(item.brandEntries) && item.brandEntries.length > 0)
      ? item.brandEntries
      : [{ lcNo: item.lcNo || orderData.lcNo }];
    for (const be of entries) {
      const lc = (be.lcNo || item.lcNo || orderData.lcNo || '').toString().trim();
      if (!lc || lc === '-' || lc === '—' || lc === '--' || lc.toLowerCase() === 'n/a' || lc.toLowerCase() === 'none' || lc.toLowerCase() === 'null') {
        return true;
      }
    }
  }
  return false;
}

apiRouter.post('/api/sales', async (req, res) => {
  try {
    const saleData = req.body;
    let rateMissing = false;

    // Generate unique invoice number based on saleType
    const sType = saleData.saleType || 'General';
    const isOrderEntry = sType === 'Order' || sType === 'order' || saleData.isOrderEntry === true;

    if ((saleData.status || '').toLowerCase() === 'accepted' && isOrderEntry && hasOrderMissingLc(saleData)) {
      return res.status(400).json({ message: 'Cannot accept order: LC No is missing. Please select an LC No before accepting.' });
    }

    let newInvoiceNo = isOrderEntry ? (saleData.orderNo || saleData.invoiceNo) : saleData.invoiceNo;

    if (!isOrderEntry) {
      const prefix = (sType === 'Border' || sType === 'Border Sale') ? 'BS' : 'GS';

      if (!newInvoiceNo || !newInvoiceNo.startsWith(prefix)) {
        const numbers = [];
        let maxDigits = 4;

        if (Array.isArray(memoryCache.sales) && memoryCache.sales.length > 0) {
          for (const s of memoryCache.sales) {
            const invNo = s.invoiceNo || s.orderNo || '';
            if (invNo && invNo.toUpperCase().startsWith(prefix)) {
              const match = invNo.match(/\d+/);
              if (match) {
                numbers.push(parseInt(match[0], 10));
                if (match[0].length > maxDigits) maxDigits = match[0].length;
              }
            }
          }
        } else {
          const matchingSales = await Sale.find(
            { invoiceNo: new RegExp('^' + prefix, 'i') },
            { invoiceNo: 1 }
          ).lean();
          for (const s of matchingSales) {
            const invNo = s.invoiceNo || '';
            if (invNo) {
              const match = invNo.match(/\d+/);
              if (match) {
                numbers.push(parseInt(match[0], 10));
                if (match[0].length > maxDigits) maxDigits = match[0].length;
              }
            }
          }
        }

        const nextNum = numbers.length > 0 ? Math.max(...numbers) + 1 : 1;
        newInvoiceNo = `${prefix}${nextNum.toString().padStart(maxDigits, '0')}`;
      }
      saleData.invoiceNo = newInvoiceNo;
    } else {
      if (!newInvoiceNo) {
        const numbers = [];
        let maxDigits = 4;

        if (Array.isArray(memoryCache.sales) && memoryCache.sales.length > 0) {
          for (const s of memoryCache.sales) {
            const invNo = s.invoiceNo || s.orderNo || '';
            if (invNo && invNo.toUpperCase().startsWith('ORD')) {
              const match = invNo.match(/\d+/);
              if (match) {
                numbers.push(parseInt(match[0], 10));
                if (match[0].length > maxDigits) maxDigits = match[0].length;
              }
            }
          }
        } else {
          const matchingOrders = await Sale.find(
            { invoiceNo: /^ORD/i },
            { invoiceNo: 1 }
          ).lean();
          for (const s of matchingOrders) {
            const invNo = s.invoiceNo || '';
            if (invNo) {
              const match = invNo.match(/\d+/);
              if (match) {
                numbers.push(parseInt(match[0], 10));
                if (match[0].length > maxDigits) maxDigits = match[0].length;
              }
            }
          }
        }

        const nextNum = numbers.length > 0 ? Math.max(...numbers) + 1 : 1;
        newInvoiceNo = `ORD${nextNum.toString().padStart(maxDigits, '0')}`;
      }
      saleData.invoiceNo = newInvoiceNo;
      saleData.orderNo = newInvoiceNo;
    }

    // Detect if rate is missing
    if (saleData.items && Array.isArray(saleData.items)) {
      saleData.items.forEach(item => {
        if (item.brandEntries && Array.isArray(item.brandEntries)) {
          item.brandEntries.forEach(be => {
            const price = parseFloat(be.unitPrice);
            if (isNaN(price) || price === 0) rateMissing = true;
          });
        } else {
          const price = parseFloat(item.unitPrice);
          if (isNaN(price) || price === 0) rateMissing = true;
        }
      });
    } else {
      const price = parseFloat(saleData.unitPrice);
      if (isNaN(price) || price === 0) rateMissing = true;
    }

    if (rateMissing) saleData.rateMissing = true;

    const encryptedData = encryptData(saleData);
    const newSale = new Sale({
      invoiceNo: newInvoiceNo,
      orderNo: isOrderEntry ? newInvoiceNo : (saleData.orderNo || undefined),
      saleType: sType,
      data: encryptedData
    });
    const savedSale = await newSale.save();
    // Synchronize customer sales history before responding so Customer CRM reflects the new sale immediately
    try {
      await syncSaleOnSave(savedSale, saleData, null);
    } catch (syncErr) {
      console.error('Error synchronizing customer sales history on sale create:', syncErr);
    }
    memoryCache.customers = null;
    memoryCache.customersLightweight = null;
    inFlightCustomersFetch = null;

    // Update memoryCache.sales in-place
    const returnedSale = {
      ...saleData,
      _id: savedSale._id,
      createdAt: savedSale.createdAt,
      saleType: sType,
      invoiceNo: newInvoiceNo
    };
    inFlightSalesFetch = null;
    if (Array.isArray(memoryCache.sales)) {
      const targetId = (savedSale._id || '').toString();
      const targetInv = (newInvoiceNo || '').trim().toUpperCase();
      const exists = memoryCache.sales.some(s => {
        const sId = (s._id || s.id || '').toString();
        const sInv = (s.invoiceNo || '').trim().toUpperCase();
        return (targetId && sId === targetId) || (targetInv && sInv === targetInv);
      });
      if (exists) {
        memoryCache.sales = memoryCache.sales.map(s => {
          const sId = (s._id || s.id || '').toString();
          const sInv = (s.invoiceNo || '').trim().toUpperCase();
          if ((targetId && sId === targetId) || (targetInv && sInv === targetInv)) {
            return { ...s, ...returnedSale };
          }
          return s;
        });
      } else {
        memoryCache.sales.unshift(returnedSale);
      }
    }

    memoryCache.pendingIndicators = null;
    req._broadcastDone = true;
    broadcastUpdate('sales', 'create', {
      id: savedSale._id,
      sale: returnedSale,
      preserveSalesCache: true
    });

    res.status(201).json(returnedSale);
  } catch (err) {
    if (err.code === 11000) {
      return res.status(400).json({ message: 'Duplicate Invoice Number! Please try again.' });
    }
    res.status(400).json({ message: err.message });
  }
});

apiRouter.delete('/api/sales/:id', async (req, res) => {
  try {
    const userSession = req.session.user;
    const isAdmin = userSession && (userSession.username === 'admin' || (userSession.role || '').toLowerCase() === 'admin');

    const existingSale = await Sale.findById(req.params.id);
    if (!existingSale) return res.status(404).json({ message: 'Sale not found' });

    let existingData = decryptData(existingSale.data);
    if (existingData && existingData.data && typeof existingData.data === 'string' && !existingData.invoiceNo) {
      try { existingData = decryptData(existingData.data); } catch (e) { }
    }

    if (existingData && existingData.status === 'Requested') {
      const ownerUsername = existingData.requestedByUsername;
      const currentUsername = userSession ? userSession.username : null;
      if (!isAdmin && currentUsername !== ownerUsername) {
        return res.status(403).json({ message: 'Forbidden: Only the owner of the requested sale can delete it.' });
      }
    } else {
      if (!isAdmin) {
        return res.status(403).json({ message: 'Forbidden: Admin access required to delete accepted sales.' });
      }
    }

    // Clean up sales history entries across all customers for this invoice/order
    const invNo = (existingData?.invoiceNo || '').trim().toLowerCase();
    const ordNo = (existingData?.orderNo || '').trim().toLowerCase();

    if (invNo || ordNo) {
      try {
        await syncSaleOnDelete(invNo, ordNo);
      } catch (custErr) {
        console.error('Error cleaning up customer salesHistory on sale delete:', custErr);
      }
    }

    await Sale.findByIdAndDelete(req.params.id);
    inFlightSalesFetch = null;
    memoryCache.customers = null;
    memoryCache.customersLightweight = null;
    inFlightCustomersFetch = null;
    if (Array.isArray(memoryCache.sales)) {
      memoryCache.sales = memoryCache.sales.filter(s => s._id?.toString() !== req.params.id);
    }
    memoryCache.pendingIndicators = null;
    req._broadcastDone = true;
    broadcastUpdate('sales', 'delete', { id: req.params.id, preserveSalesCache: true });
    res.json({ message: 'Sale deleted' });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

apiRouter.post('/api/sales/reassign-lc', async (req, res) => {
  try {
    const userSession = req.session.user;
    const isAdmin = userSession && (userSession.username === 'admin' || (userSession.role || '').toLowerCase() === 'admin');
    const hasPerm = isAdmin || (userSession?.permissions?.stock?.special === true);
    if (!hasPerm) {
      return res.status(403).json({ message: 'Forbidden: Admin or special stock permission required' });
    }

    const { productName, brand, warehouse, fromLc = '0000', toLc, invoiceNos, maxQty } = req.body;
    if (!toLc) {
      return res.status(400).json({ message: 'Target LC No (toLc) is required' });
    }

    const isPlaceholderLc = (v) => !v || ['0000', '000', '00', '0', '-', '—', '--'].includes(v.toString().trim().toLowerCase());
    const salesDocs = await Sale.find({});
    let updatedCount = 0;
    let totalQtyUpdated = 0;
    const targetInvoiceSet = Array.isArray(invoiceNos) && invoiceNos.length > 0
      ? new Set(invoiceNos.map(x => String(x).trim().toUpperCase()))
      : null;

    for (const doc of salesDocs) {
      let sale = doc.data ? decryptData(doc.data) : doc;
      if (sale && sale.data && typeof sale.data === 'string' && !sale.invoiceNo) {
        try { sale = decryptData(sale.data); } catch (e) { }
      }
      if (!sale || !Array.isArray(sale.items)) continue;

      const inv = (sale.invoiceNo || sale.orderNo || '').trim().toUpperCase();
      const sType = (sale.saleType || '').toLowerCase();
      const isOrder = sType === 'order' || inv.startsWith('ORD') || sale.isOrderEntry === true;
      if (isOrder) continue;

      if (targetInvoiceSet && !targetInvoiceSet.has(inv)) continue;

      let changed = false;

      sale.items.forEach(item => {
        const pMatch = !productName || (item.productName || item.product || '').trim().toLowerCase() === productName.trim().toLowerCase();
        if (!pMatch) return;

        if (Array.isArray(item.brandEntries) && item.brandEntries.length > 0) {
          item.brandEntries.forEach(be => {
            const bMatch = !brand || (be.brand || item.brand || '').trim().toLowerCase() === brand.trim().toLowerCase();
            const wMatch = !warehouse || warehouse === 'All' || warehouse === 'All Warehouses' || (be.warehouse || item.warehouse || sale.warehouse || '').trim().toLowerCase() === warehouse.trim().toLowerCase();
            const curLc = (be.lcNo || item.lcNo || '').trim();
            const lcMatch = fromLc ? (curLc === fromLc || (fromLc === '0000' && isPlaceholderLc(curLc))) : isPlaceholderLc(curLc);

            if (bMatch && wMatch && lcMatch) {
              const itemQty = parseFloat(be.quantity || be.qty) || 0;
              be.lcNo = toLc;
              totalQtyUpdated += itemQty;
              changed = true;
            }
          });
        } else {
          const bMatch = !brand || (item.brand || '').trim().toLowerCase() === brand.trim().toLowerCase();
          const wMatch = !warehouse || warehouse === 'All' || warehouse === 'All Warehouses' || (item.warehouse || sale.warehouse || '').trim().toLowerCase() === warehouse.trim().toLowerCase();
          const curLc = (item.lcNo || '').trim();
          const lcMatch = fromLc ? (curLc === fromLc || (fromLc === '0000' && isPlaceholderLc(curLc))) : isPlaceholderLc(curLc);

          if (bMatch && wMatch && lcMatch) {
            const itemQty = parseFloat(item.quantity || item.qty) || 0;
            item.lcNo = toLc;
            totalQtyUpdated += itemQty;
            changed = true;
          }
        }
      });

      if (changed) {
        const encrypted = encryptData(sale);
        await Sale.findByIdAndUpdate(doc._id, { data: encrypted });
        updatedCount++;
        if (Array.isArray(memoryCache.sales)) {
          const idx = memoryCache.sales.findIndex(s => String(s._id) === String(doc._id));
          if (idx >= 0) {
            memoryCache.sales[idx] = { ...sale, _id: doc._id };
          }
        }
      }
    }

    inFlightSalesFetch = null;
    broadcastUpdate('sales', 'update', { message: `Reassigned LC to ${toLc} across ${updatedCount} sales` });
    broadcastUpdate('stock', 'update', { message: `Stock recalculated after LC reassignment` });

    res.json({
      message: `Successfully updated ${updatedCount} sales (${totalQtyUpdated.toLocaleString('en-US')} kg) to LC ${toLc}`,
      updatedCount,
      totalQtyUpdated
    });
  } catch (err) {
    console.error('Error in reassign-lc:', err);
    res.status(500).json({ message: err.message });
  }
});

apiRouter.post(['/api/stock-baseline/adjust-opening', '/api/stock/adjust-quantity'], async (req, res) => {
  try {
    const userSession = req.session.user;
    const hasPermission = !userSession || (
      userSession.username === 'admin' ||
      (userSession.role || '').toLowerCase() === 'admin' ||
      (userSession.permissions && userSession.permissions.stock && (
        userSession.permissions.stock.special === true ||
        userSession.permissions.stock.edit === true ||
        userSession.permissions.stock.add === true
      ))
    );
    if (!hasPermission) {
      return res.status(403).json({ message: 'Forbidden: Stock edit permission required' });
    }

    const {
      warehouse,
      productName,
      brand,
      lcNo = '',
      mode = 'set', // 'set' | 'add' | 'reduce'
      adjustQuantity,
      targetQuantity,
      currentClosingQuantity,
      newQuantity,
      note = ''
    } = req.body;

    if (!warehouse || !productName || !brand) {
      return res.status(400).json({ message: 'Warehouse, productName, and brand are required' });
    }

    const baselines = await StockBaseline.find({});
    let targetDoc = null;
    let targetBaseline = null;

    for (const b of baselines) {
      const d = decryptData(b.data);
      if (d && d.status === 'active') {
        targetDoc = b;
        targetBaseline = d;
        break;
      }
    }

    if (!targetBaseline) {
      return res.status(404).json({ message: 'No active stock baseline found' });
    }

    const snap = targetBaseline.snapshotRecords || [];
    const pNorm = (productName || '').trim().toLowerCase();
    const bNorm = (brand || '').trim().toLowerCase();
    const whNorm = (warehouse || '').trim().toLowerCase();
    const rawLc = (lcNo !== undefined && lcNo !== null ? String(lcNo) : '').trim();
    const isTargetBlank = !rawLc || rawLc === '0000' || rawLc === '-';
    const cleanLc = isTargetBlank ? '' : rawLc;

    let existingIdx = snap.findIndex(r => {
      const rWh = (r.warehouse || '').trim().toLowerCase();
      const rP = (r.productName || r.product || '').trim().toLowerCase();
      const rB = (r.brand || '').trim().toLowerCase();
      const rLc = (r.lcNo || '').trim();
      const isRBlank = !rLc || rLc === '0000' || rLc === '-';
      const matchLc = isTargetBlank ? isRBlank : rLc.toLowerCase() === cleanLc.toLowerCase();
      return rWh === whNorm && rP === pNorm && rB === bNorm && matchLc;
    });

    const existingItem = existingIdx >= 0 ? snap[existingIdx] : null;
    const pktSize = (existingItem?.packetSize) || parseFloat(req.body.packetSize) || 30;

    let delta = 0;
    let finalTargetClosing = 0;

    if (mode === 'add') {
      delta = Math.abs(parseFloat(adjustQuantity) || 0);
      finalTargetClosing = (parseFloat(currentClosingQuantity) || 0) + delta;
    } else if (mode === 'reduce') {
      delta = -Math.abs(parseFloat(adjustQuantity) || 0);
      finalTargetClosing = (parseFloat(currentClosingQuantity) || 0) + delta;
    } else { // 'set'
      const target = targetQuantity !== undefined ? parseFloat(targetQuantity) : parseFloat(newQuantity);
      if (target === undefined || isNaN(target)) {
        return res.status(400).json({ message: 'Target quantity is required for mode: set' });
      }
      finalTargetClosing = target;
      if (currentClosingQuantity !== undefined && !isNaN(parseFloat(currentClosingQuantity))) {
        delta = target - parseFloat(currentClosingQuantity);
      } else if (existingItem) {
        delta = target - (parseFloat(existingItem.quantity) || 0);
      } else {
        delta = target;
      }
    }

    if (existingIdx >= 0) {
      const oldQty = parseFloat(snap[existingIdx].quantity) || 0;
      const newQty = oldQty + delta;
      snap[existingIdx].quantity = newQty;
      snap[existingIdx].inHouseQuantity = newQty;
      snap[existingIdx].packet = newQty / pktSize;
      snap[existingIdx].inHousePacket = newQty / pktSize;
      if (isTargetBlank && snap[existingIdx].lcNo === '0000') {
        snap[existingIdx].lcNo = '';
      }
      if (note) snap[existingIdx].adjustmentNote = note;
    } else {
      const initialOpening = delta;
      snap.push({
        warehouse: warehouse.toUpperCase(),
        productName: productName.trim().toUpperCase(),
        brand: brand.trim().toUpperCase(),
        quality: '-',
        lcNo: cleanLc,
        quantity: initialOpening,
        inHouseQuantity: initialOpening,
        packet: initialOpening / pktSize,
        inHousePacket: initialOpening / pktSize,
        packetSize: pktSize,
        rate: 0,
        purchasedPrice: 0,
        unit: 'kg',
        adjustmentNote: note || 'Manual stock adjustment'
      });
    }

    targetBaseline.snapshotRecords = snap;
    await StockBaseline.findByIdAndUpdate(targetDoc._id, { data: encryptData(targetBaseline) });

    if (memoryCache) {
      memoryCache.stock = null;
    }

    const displayLc = cleanLc || 'Blank / No LC';

    broadcastUpdate('stock', 'update', {
      message: `Stock adjusted for ${productName} - ${brand} (${displayLc}) in ${warehouse} by ${delta > 0 ? '+' : ''}${delta} kg. Zero effect on LC Receive.`
    });
    broadcastUpdate('baseline', 'update', { message: 'Baseline updated' });

    res.json({
      success: true,
      message: `Successfully adjusted stock for ${warehouse} (${productName} - ${brand}, ${displayLc}). New Closing: ${finalTargetClosing.toLocaleString('en-US')} kg. LC Receive records were NOT affected.`,
      targetQuantity: finalTargetClosing,
      delta: delta
    });
  } catch (err) {
    console.error('Error adjusting stock quantity:', err);
    res.status(500).json({ message: err.message });
  }
});

apiRouter.put('/api/sales/:id', async (req, res) => {
  try {
    const userSession = req.session.user;
    const isAdmin = userSession && (userSession.username === 'admin' || (userSession.role || '').toLowerCase() === 'admin');

    const existingSale = await Sale.findById(req.params.id);
    if (!existingSale) return res.status(404).json({ message: 'Sale not found' });

    let existingData = decryptData(existingSale.data);
    if (existingData && existingData.data && typeof existingData.data === 'string' && !existingData.invoiceNo) {
      try { existingData = decryptData(existingData.data); } catch (e) { }
    }

    const existingStatus = (existingData?.status || '').toLowerCase();
    const isRequestedStatus = existingStatus === 'requested';

    if (existingData && isRequestedStatus) {
      const isStatusChange = (req.body.status || '').toLowerCase() !== existingStatus;
      if (isStatusChange) {
        const userRole = (userSession?.role || '').toLowerCase();
        const hasSpecialPerm = userSession && userSession.permissions && (
          (userSession.permissions.order && (userSession.permissions.order.special === true || userSession.permissions.order.approveEditRequest === true)) ||
          (userSession.permissions.sales && (userSession.permissions.sales.special === true || userSession.permissions.sales.approveEditRequest === true))
        );
        const canApprove = isAdmin || ['admin', 'incharge', 'sales manager'].includes(userRole) || hasSpecialPerm;
        if (!canApprove) {
          return res.status(403).json({ message: 'Forbidden: You do not have permission to approve/reject requested entries.' });
        }
      } else {
        const ownerUsername = (existingData.requestedByUsername || existingData.createdByName || existingData.createdByUsername || '').toString().toLowerCase();
        const currentUsername = userSession ? (userSession.username || '').toString().toLowerCase() : null;
        const hasEditPerm = isAdmin || (userSession && userSession.permissions && (
          (userSession.permissions.sales && userSession.permissions.sales.edit === true) ||
          (userSession.permissions.order && userSession.permissions.order.edit === true)
        ));
        if (!isAdmin && !hasEditPerm && ownerUsername && currentUsername !== ownerUsername) {
          return res.status(403).json({ message: 'Forbidden: Only the owner of the requested entry can edit it before acceptance.' });
        }
      }
    } else {
      const hasEditPerm = isAdmin || (userSession && userSession.permissions && (
        (userSession.permissions.sales && userSession.permissions.sales.edit === true) ||
        (userSession.permissions.order && userSession.permissions.order.edit === true)
      ));
      if (!hasEditPerm) {
        if (req.body.isCnfCommissionUpdate || req.body.isEdited === true) {
          // Allow C&F commission updates & edit request submissions to bypass strict edit locks
        } else {
          const wasRateMissing = existingData.rateMissing === true;
          const alreadyEdited = existingData.isEdited === true;

          if (!wasRateMissing) {
            return res.status(403).json({ message: 'Forbidden: You do not have permission to edit this sale entry.' });
          }
          if (alreadyEdited) {
            return res.status(403).json({ message: 'Forbidden: You have already edited this entry once.' });
          }

          // Mark as edited for non-admin
          req.body.isEdited = true;
          req.body.rateMissing = true; // Preserve the flag
        }
      }
    }

    const newStatusLower = (req.body.status || '').toLowerCase();
    if (newStatusLower === 'accepted') {
      const isOrder = req.body.isOrderEntry === true ||
        (req.body.saleType || '').toLowerCase() === 'order' ||
        existingData?.isOrderEntry === true ||
        (existingData?.saleType || '').toLowerCase() === 'order' ||
        Boolean(req.body.orderNo || existingData?.orderNo);

      if (isOrder) {
        const checkData = (Array.isArray(req.body.items) && req.body.items.length > 0) ? req.body : existingData;
        if (hasOrderMissingLc(checkData)) {
          return res.status(400).json({ message: 'Cannot accept order: LC No is missing. Please edit the order to select an LC No before accepting.' });
        }
      }
    }

    const encryptedData = encryptData(req.body);
    const updatedSale = await Sale.findByIdAndUpdate(req.params.id, {
      invoiceNo: req.body.invoiceNo,
      orderNo: req.body.orderNo || (req.body.isOrderEntry || (req.body.saleType || '').toLowerCase() === 'order' ? req.body.invoiceNo : undefined),
      saleType: req.body.saleType,
      data: encryptedData
    }, { returnDocument: 'after' });

    // Synchronize customer salesHistory (and linked General Sales on Order edit) before responding
    let updatedLinkedSales = [];
    try {
      const syncResult = await syncSaleOnSave(updatedSale, req.body, existingData);
      if (Array.isArray(syncResult?.updatedLinkedSales)) {
        updatedLinkedSales = syncResult.updatedLinkedSales;
      }
    } catch (cascadeErr) {
      console.error('Error auto-updating customer sales history on sale/order update:', cascadeErr);
    }
    memoryCache.customers = null;
    memoryCache.customersLightweight = null;
    inFlightCustomersFetch = null;

    // Update memoryCache.sales in-place
    const returnedSale = {
      ...req.body,
      _id: updatedSale._id,
      createdAt: updatedSale.createdAt,
      updatedAt: updatedSale.updatedAt
    };
    inFlightSalesFetch = null;
    if (Array.isArray(memoryCache.sales)) {
      const targetId = String(req.params.id || updatedSale._id || '');
      const targetInv = String(req.body.invoiceNo || '').trim().toUpperCase();
      let matchedAny = false;
      memoryCache.sales = memoryCache.sales.map(s => {
        const sId = String(s._id || s.id || '');
        const sInv = String(s.invoiceNo || '').trim().toUpperCase();
        if ((targetId && sId === targetId) || (targetInv && sInv === targetInv)) {
          matchedAny = true;
          return { ...s, ...returnedSale };
        }
        if (updatedLinkedSales.length > 0) {
          const linkedMatch = updatedLinkedSales.find(ls => {
            const lsId = String(ls._id || ls.id || '');
            const lsInv = String(ls.invoiceNo || '').trim().toUpperCase();
            return (lsId && sId === lsId) || (lsInv && sInv === lsInv);
          });
          if (linkedMatch) {
            return { ...s, ...linkedMatch };
          }
        }
        return s;
      });
      if (!matchedAny) {
        memoryCache.sales.unshift(returnedSale);
      }
    }

    memoryCache.pendingIndicators = null;
    req._broadcastDone = true;
    broadcastUpdate('sales', 'update', {
      id: updatedSale._id,
      sale: returnedSale,
      preserveSalesCache: true
    });
    for (const linkedSale of updatedLinkedSales) {
      broadcastUpdate('sales', 'update', {
        id: linkedSale._id,
        sale: linkedSale,
        preserveSalesCache: true
      });
    }

    res.json(returnedSale);
  } catch (err) {
    if (err.code === 11000) {
      return res.status(400).json({ message: 'Duplicate Invoice Number detected!' });
    }
    res.status(400).json({ message: err.message });
  }
});

let inFlightSalesFetch = null;

apiRouter.get('/api/sales', async (req, res) => {
  try {
    if (memoryCache.sales) {
      return res.json(memoryCache.sales);
    }
    if (!inFlightSalesFetch) {
      const currentFetch = (async () => {
        const records = await Sale.find().sort({ createdAt: -1 }).lean();
        const decrypted = records.map(r => {
          let d = decryptData(r.data);
          // Auto-fallback for testing records that were double-encrypted by the bug
          if (d && d.data && typeof d.data === 'string' && !d.invoiceNo) {
            try { d = decryptData(d.data); } catch (e) { /* ignore */ }
          }
          return { ...d, _id: r._id, createdAt: r.createdAt, saleType: d.saleType || r.saleType, invoiceNo: d.invoiceNo || r.invoiceNo };
        });
        if (inFlightSalesFetch === currentFetch) {
          memoryCache.sales = decrypted;
        }
        return decrypted;
      })().finally(() => {
        if (inFlightSalesFetch === currentFetch) {
          inFlightSalesFetch = null;
        }
      });
      inFlightSalesFetch = currentFetch;
    }
    const data = await inFlightSalesFetch;
    res.json(data);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// Helper: generate next unique sequential ID based on max existing number (never duplicates after deletes)
const generateNextSequentialId = async (Model, fieldName, prefix, padLength = 4) => {
  const docs = await Model.find({}, { data: 1 }).lean();
  let maxNum = 0;
  const escapedPrefix = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`^${escapedPrefix}-?(\\d+)$`, 'i');
  for (const doc of docs) {
    const dec = doc.data ? decryptRecordWithUnwrap(doc.data) : doc;
    const raw = dec && dec[fieldName] ? String(dec[fieldName]).trim() : '';
    const m = raw.match(re);
    if (m) {
      const n = parseInt(m[1], 10);
      if (Number.isFinite(n) && n > maxNum) maxNum = n;
    }
  }
  return `${prefix}${String(maxNum + 1).padStart(padLength, '0')}`;
};

// Purchase APIs
apiRouter.post('/api/purchases', async (req, res) => {
  try {
    if (!req.body.purchaseNo) {
      req.body.purchaseNo = await generateNextSequentialId(Purchase, 'purchaseNo', 'PUR-', 4);
    }
    const encryptedData = encryptData(req.body);
    const newPurchase = new Purchase({ data: encryptedData });
    await newPurchase.save();
    res.status(201).json({ ...req.body, _id: newPurchase._id, createdAt: newPurchase.createdAt });
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

apiRouter.put('/api/purchases/:id', async (req, res) => {
  try {
    const encryptedData = encryptData(req.body);
    const updatedPurchase = await Purchase.findByIdAndUpdate(req.params.id, {
      data: encryptedData
    }, { returnDocument: 'after' });
    if (!updatedPurchase) return res.status(404).json({ message: 'Purchase record not found' });
    res.json({ ...req.body, _id: updatedPurchase._id, createdAt: updatedPurchase.createdAt });
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

apiRouter.delete('/api/purchases/:id', async (req, res) => {
  try {
    await Purchase.findByIdAndDelete(req.params.id);
    res.json({ message: 'Purchase deleted' });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

apiRouter.get('/api/purchases', async (req, res) => {
  try {
    if (memoryCache.purchases) {
      return res.json(memoryCache.purchases);
    }
    const records = await Purchase.find().sort({ createdAt: -1 }).lean();
    const decrypted = records.map(r => {
      let d = decryptData(r.data);
      if (d && d.data && typeof d.data === 'string') {
        try { d = decryptData(d.data); } catch (e) { }
      }
      return { ...d, _id: r._id, createdAt: r.createdAt };
    });
    memoryCache.purchases = decrypted;
    res.json(decrypted);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// Purchase Receive APIs
apiRouter.post('/api/purchase-receives', async (req, res) => {
  try {
    if (!req.body.purchaseReceiveNo && !req.body.purchaseNo) {
      req.body.purchaseReceiveNo = await generateNextSequentialId(PurchaseReceive, 'purchaseReceiveNo', 'PR-REC-', 4);
    } else if (req.body.purchaseNo && !req.body.purchaseReceiveNo) {
      req.body.purchaseReceiveNo = req.body.purchaseNo;
    }
    const encryptedData = encryptData(req.body);
    const newPurchaseReceive = new PurchaseReceive({ data: encryptedData });
    await newPurchaseReceive.save();
    invalidateMemoryCache('purchase-receives');
    broadcastUpdate('purchase-receives', 'create', { _id: newPurchaseReceive._id, purchaseReceiveNo: req.body.purchaseReceiveNo });
    req._broadcastDone = true;
    res.status(201).json({ ...req.body, _id: newPurchaseReceive._id, createdAt: newPurchaseReceive.createdAt });
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

apiRouter.put('/api/purchase-receives/:id', async (req, res) => {
  try {
    const encryptedData = encryptData(req.body);
    const updatedPurchaseReceive = await PurchaseReceive.findByIdAndUpdate(req.params.id, {
      data: encryptedData
    }, { returnDocument: 'after' });
    if (!updatedPurchaseReceive) return res.status(404).json({ message: 'Purchase Receive record not found' });
    invalidateMemoryCache('purchase-receives');
    broadcastUpdate('purchase-receives', 'update', { _id: updatedPurchaseReceive._id, purchaseReceiveNo: req.body.purchaseReceiveNo });
    req._broadcastDone = true;
    res.json({ ...req.body, _id: updatedPurchaseReceive._id, createdAt: updatedPurchaseReceive.createdAt });
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

apiRouter.delete('/api/purchase-receives/:id', async (req, res) => {
  try {
    await PurchaseReceive.findByIdAndDelete(req.params.id);
    invalidateMemoryCache('purchase-receives');
    broadcastUpdate('purchase-receives', 'delete', { _id: req.params.id });
    req._broadcastDone = true;
    res.json({ message: 'Purchase Receive deleted' });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

apiRouter.get('/api/purchase-receives', async (req, res) => {
  try {
    if (memoryCache.purchaseReceives && !req.query._t && !req.query._nocache) {
      return res.json(memoryCache.purchaseReceives);
    }
    const records = await PurchaseReceive.find().sort({ createdAt: -1 }).lean();
    const decrypted = records.map(r => {
      let d = decryptData(r.data);
      if (d && d.data && typeof d.data === 'string') {
        try { d = decryptData(d.data); } catch (e) { }
      }
      return { ...d, _id: r._id, createdAt: r.createdAt };
    });
    memoryCache.purchaseReceives = decrypted;
    res.json(decrypted);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

const sequenceCounterSchema = new mongoose.Schema({
  _id: { type: String, required: true },
  seq: { type: Number, default: 0 }
}, { timestamps: true });
const SequenceCounter = mongoose.models.SequenceCounter || mongoose.model('SequenceCounter', sequenceCounterSchema);

const extractPrefixedSeqNum = (rawVal, prefix) => {
  const raw = rawVal ? String(rawVal).trim() : '';
  const escapedPrefix = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`^${escapedPrefix}-?(\\d+)$`, 'i');
  const m = raw.match(re);
  if (!m) return 0;
  const n = parseInt(m[1], 10);
  return Number.isFinite(n) && n > 0 ? n : 0;
};

const generateUniqueMonotonicId = async (Model, counterKey, fieldName, prefix, padLength = 4) => {
  const docs = await Model.find({}, { data: 1 }).lean();
  let maxNum = 0;
  for (const doc of docs) {
    const dec = doc.data ? decryptRecordWithUnwrap(doc.data) : doc;
    const n = extractPrefixedSeqNum(dec && dec[fieldName], prefix);
    if (n > maxNum) maxNum = n;
  }
  if (maxNum > 0) {
    await SequenceCounter.findByIdAndUpdate(
      counterKey,
      { $max: { seq: maxNum } },
      { upsert: true }
    );
  }
  const counter = await SequenceCounter.findByIdAndUpdate(
    counterKey,
    { $inc: { seq: 1 } },
    { upsert: true, returnDocument: 'after' }
  );
  const nextSeq = Math.max(maxNum + 1, counter?.seq || 1);
  return `${prefix}${String(nextSeq).padStart(padLength, '0')}`;
};

// LC Purchase APIs
apiRouter.post('/api/lc-purchases', async (req, res) => {
  try {
    // Always assign a strictly increasing, unique Purchase Deal ID on the server (never reuse deleted IDs)
    req.body.purchaseId = await generateUniqueMonotonicId(LCPurchase, 'lc_purchase_id', 'purchaseId', 'LCP', 4);
    const encryptedData = encryptData(req.body);
    const newLCPurchase = new LCPurchase({ data: encryptedData });
    await newLCPurchase.save();
    invalidateMemoryCache('lc-purchases');
    broadcastUpdate('lc-purchases', 'create', { _id: newLCPurchase._id, purchaseId: req.body.purchaseId });
    req._broadcastDone = true;

    // Background Cascade: Update all dependent Deal Receive, Cost of Goods, and LC Receive (Stock) records
    if (typeof cascadePurchaseDealUpdate === 'function') {
      cascadePurchaseDealUpdate(newLCPurchase._id, req.body, {}).then(cascadeRes => {
        if (cascadeRes?.counts) {
          if (cascadeRes.counts.dealReceives > 0) {
            invalidateMemoryCache('deal-receives');
            broadcastUpdate('deal-receives', 'update', { reason: 'deal_cascade' });
          }
          if (cascadeRes.counts.costOfGoods > 0) {
            invalidateMemoryCache('cost-of-goods');
            broadcastUpdate('cost-of-goods', 'update', { reason: 'deal_cascade' });
          }
          if (cascadeRes.counts.stocks > 0) {
            invalidateMemoryCache('stock');
            broadcastUpdate('stock', 'update', { reason: 'deal_cascade' });
          }
        }
      }).catch(err => {
        console.error('Error cascading Purchase Deal create to dependent collections:', err);
      });
    }
    res.status(201).json({ ...req.body, _id: newLCPurchase._id, createdAt: newLCPurchase.createdAt });
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

apiRouter.put('/api/lc-purchases/:id', async (req, res) => {
  try {
    let oldData = null;
    try {
      const existingDoc = await LCPurchase.findById(req.params.id);
      if (existingDoc && existingDoc.data) {
        oldData = decryptRecordWithUnwrap(existingDoc.data);
      }
    } catch (e) {
      console.warn('Error reading old LCPurchase:', e.message);
    }

    const encryptedData = encryptData(req.body);
    const updated = await LCPurchase.findByIdAndUpdate(req.params.id, {
      data: encryptedData
    }, { returnDocument: 'after' });
    if (!updated) return res.status(404).json({ message: 'LC Purchase record not found' });
    invalidateMemoryCache('lc-purchases');
    broadcastUpdate('lc-purchases', 'update', { _id: updated._id, purchaseId: req.body.purchaseId });
    req._broadcastDone = true;

    // Background Cascade: Update all dependent Deal Receive, Cost of Goods, and LC Receive (Stock) records
    if (typeof cascadePurchaseDealUpdate === 'function') {
      cascadePurchaseDealUpdate(updated._id, req.body, oldData).then(cascadeRes => {
        if (cascadeRes?.counts) {
          if (cascadeRes.counts.dealReceives > 0) {
            invalidateMemoryCache('deal-receives');
            broadcastUpdate('deal-receives', 'update', { reason: 'deal_cascade' });
          }
          if (cascadeRes.counts.costOfGoods > 0) {
            invalidateMemoryCache('cost-of-goods');
            broadcastUpdate('cost-of-goods', 'update', { reason: 'deal_cascade' });
          }
          if (cascadeRes.counts.stocks > 0) {
            invalidateMemoryCache('stock');
            broadcastUpdate('stock', 'update', { reason: 'deal_cascade' });
          }
        }
      }).catch(err => {
        console.error('Error cascading Purchase Deal update to dependent collections:', err);
      });
    }

    res.json({ ...req.body, _id: updated._id, createdAt: updated.createdAt });
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

apiRouter.delete('/api/lc-purchases/:id', async (req, res) => {
  try {
    const existingDoc = await LCPurchase.findById(req.params.id).lean();
    if (existingDoc) {
      try {
        const dec = existingDoc.data ? decryptRecordWithUnwrap(existingDoc.data) : existingDoc;
        const deletedNum = extractPrefixedSeqNum(dec && dec.purchaseId, 'LCP');
        if (deletedNum > 0) {
          await SequenceCounter.findByIdAndUpdate(
            'lc_purchase_id',
            { $max: { seq: deletedNum } },
            { upsert: true }
          );
        }
      } catch (seqErr) {
        console.warn('Could not preserve deleted LCPurchase sequence floor:', seqErr.message);
      }
    }
    await LCPurchase.findByIdAndDelete(req.params.id);
    invalidateMemoryCache('lc-purchases');
    broadcastUpdate('lc-purchases', 'delete', { _id: req.params.id });
    req._broadcastDone = true;
    res.json({ message: 'LC Purchase deleted' });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

apiRouter.get('/api/lc-purchases', async (req, res) => {
  try {
    if (memoryCache.lcPurchases && !req.query._t && !req.query._nocache) {
      return res.json(memoryCache.lcPurchases);
    }
    const records = await LCPurchase.find().sort({ createdAt: -1 }).lean();
    const decrypted = records.map(r => {
      let d = decryptData(r.data);
      if (d && d.data && typeof d.data === 'string') {
        try { d = decryptData(d.data); } catch (e) { }
      }
      return { ...d, _id: r._id, createdAt: r.createdAt };
    });
    memoryCache.lcPurchases = decrypted;
    res.json(decrypted);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// Deal Receive APIs
apiRouter.post('/api/deal-receives', async (req, res) => {
  try {
    if (!req.body.receiveId) {
      req.body.receiveId = await generateNextSequentialId(DealReceive, 'receiveId', 'DR', 4);
    }
    const encryptedData = encryptData(req.body);
    const newDealReceive = new DealReceive({ data: encryptedData });
    await newDealReceive.save();
    invalidateMemoryCache('deal-receives');
    broadcastUpdate('deal-receives', 'create', { _id: newDealReceive._id, receiveId: req.body.receiveId });
    req._broadcastDone = true;

    // Background Cascade: Update all dependent Cost of Goods, LC Receive (Stock), and Purchase Deals
    if (typeof cascadeDealReceiveUpdate === 'function') {
      cascadeDealReceiveUpdate(newDealReceive._id, req.body, {}).then(cascadeRes => {
        if (cascadeRes?.counts) {
          if (cascadeRes.counts.costOfGoods > 0) {
            invalidateMemoryCache('cost-of-goods');
            broadcastUpdate('cost-of-goods', 'update', { reason: 'deal_receive_cascade' });
          }
          if (cascadeRes.counts.stocks > 0) {
            invalidateMemoryCache('stock');
            broadcastUpdate('stock', 'update', { reason: 'deal_receive_cascade' });
          }
          if (cascadeRes.counts.lcPurchases > 0) {
            invalidateMemoryCache('lc-purchases');
            broadcastUpdate('lc-purchases', 'update', { reason: 'deal_receive_cascade' });
          }
        }
      }).catch(err => {
        console.error('Error cascading Deal Receive create to dependent collections:', err);
      });
    }
    res.status(201).json({ ...req.body, _id: newDealReceive._id, createdAt: newDealReceive.createdAt });
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

apiRouter.put('/api/deal-receives/:id', async (req, res) => {
  try {
    let oldData = null;
    try {
      const existingDoc = await DealReceive.findById(req.params.id);
      if (existingDoc && existingDoc.data) {
        oldData = decryptRecordWithUnwrap(existingDoc.data);
      }
    } catch (e) {
      console.warn('Error reading old DealReceive:', e.message);
    }

    const encryptedData = encryptData(req.body);
    const updated = await DealReceive.findByIdAndUpdate(req.params.id, {
      data: encryptedData
    }, { returnDocument: 'after' });
    if (!updated) return res.status(404).json({ message: 'Deal Receive record not found' });
    invalidateMemoryCache('deal-receives');
    broadcastUpdate('deal-receives', 'update', { _id: updated._id, receiveId: req.body.receiveId });
    req._broadcastDone = true;

    // Background Cascade: Update all dependent Cost of Goods, LC Receive (Stock), and Purchase Deals
    if (typeof cascadeDealReceiveUpdate === 'function') {
      cascadeDealReceiveUpdate(updated._id, req.body, oldData).then(cascadeRes => {
        if (cascadeRes?.counts) {
          if (cascadeRes.counts.costOfGoods > 0) {
            invalidateMemoryCache('cost-of-goods');
            broadcastUpdate('cost-of-goods', 'update', { reason: 'deal_receive_cascade' });
          }
          if (cascadeRes.counts.stocks > 0) {
            invalidateMemoryCache('stock');
            broadcastUpdate('stock', 'update', { reason: 'deal_receive_cascade' });
          }
          if (cascadeRes.counts.lcPurchases > 0) {
            invalidateMemoryCache('lc-purchases');
            broadcastUpdate('lc-purchases', 'update', { reason: 'deal_receive_cascade' });
          }
        }
      }).catch(err => {
        console.error('Error cascading Deal Receive update to dependent collections:', err);
      });
    }

    res.json({ ...req.body, _id: updated._id, createdAt: updated.createdAt });
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

apiRouter.post('/api/purchase-deals/sync-cascades', async (req, res) => {
  try {
    const counts = typeof syncAllPurchaseDealCascades === 'function' ? await syncAllPurchaseDealCascades() : { dealReceives: 0, costOfGoods: 0, stocks: 0, lcPurchases: 0 };
    invalidateMemoryCache('lc-purchases');
    invalidateMemoryCache('deal-receives');
    invalidateMemoryCache('cost-of-goods');
    invalidateMemoryCache('stock');
    broadcastUpdate('lc-purchases', 'update', { reason: 'full_sync' });
    broadcastUpdate('deal-receives', 'update', { reason: 'full_sync' });
    broadcastUpdate('cost-of-goods', 'update', { reason: 'full_sync' });
    broadcastUpdate('stock', 'update', { reason: 'full_sync' });
    res.json({ message: 'Purchase deals cascades synchronized successfully', counts });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

apiRouter.delete('/api/deal-receives/:id', async (req, res) => {
  try {
    let oldData = null;
    try {
      const existingDoc = await DealReceive.findById(req.params.id);
      if (existingDoc && existingDoc.data) {
        oldData = decryptRecordWithUnwrap(existingDoc.data);
      }
    } catch (e) {
      console.warn('Error reading DealReceive before delete:', e.message);
    }

    await DealReceive.findByIdAndDelete(req.params.id);
    invalidateMemoryCache('deal-receives');
    broadcastUpdate('deal-receives', 'delete', { _id: req.params.id });
    req._broadcastDone = true;

    if (oldData && (oldData.dealRefId || oldData.purchaseId)) {
      try {
        const dealUpdated = await syncDealQuantitiesForDeal(oldData.dealRefId, oldData.purchaseId);
        if (dealUpdated) {
          invalidateMemoryCache('lc-purchases');
          broadcastUpdate('lc-purchases', 'update', { reason: 'deal_receive_delete_sync' });
        }
      } catch (syncErr) {
        console.error('Error syncing purchase deal quantities on deal-receive delete:', syncErr);
      }
    }

    res.json({ message: 'Deal Receive deleted' });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

apiRouter.get('/api/deal-receives', async (req, res) => {
  try {
    if (memoryCache.dealReceives && !req.query._t && !req.query._nocache) {
      return res.json(memoryCache.dealReceives);
    }
    const records = await DealReceive.find().sort({ createdAt: -1 }).lean();
    const decrypted = records.map(r => {
      let d = decryptData(r.data);
      if (d && d.data && typeof d.data === 'string') {
        try { d = decryptData(d.data); } catch (e) { }
      }
      return { ...d, _id: r._id, createdAt: r.createdAt };
    });
    memoryCache.dealReceives = decrypted;
    res.json(decrypted);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// Return APIs
apiRouter.post('/api/returns', async (req, res) => {
  try {
    const encryptedData = encryptData(req.body);
    const newReturn = new Return({ data: encryptedData });
    const savedReturn = await newReturn.save();
    invalidateMemoryCache('returns');
    broadcastUpdate('returns', 'create', { _id: savedReturn._id });
    req._broadcastDone = true;
    res.status(201).json({ ...req.body, _id: savedReturn._id, createdAt: savedReturn.createdAt });
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

apiRouter.get('/api/returns', async (req, res) => {
  try {
    if (req.query._nocache) {
      clearCacheKey('returns');
    }
    const decrypted = await coalesceCachedFetch('returns', async () => {
      const records = await Return.find().sort({ createdAt: -1 }).lean();
      return records.map(r => {
        const d = decryptData(r.data);
        return { ...d, _id: r._id, createdAt: r.createdAt };
      });
    });
    res.json(decrypted);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

apiRouter.get('/api/returns/:id', async (req, res) => {
  try {
    const record = await Return.findById(req.params.id);
    if (!record) return res.status(404).json({ message: 'Return not found' });
    const d = decryptData(record.data);
    res.json({ ...d, _id: record._id, createdAt: record.createdAt });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

apiRouter.put('/api/returns/:id', async (req, res) => {
  try {
    const encryptedData = encryptData(req.body);
    const updatedReturn = await Return.findByIdAndUpdate(req.params.id, { data: encryptedData }, { returnDocument: 'after' });
    if (!updatedReturn) return res.status(404).json({ message: 'Return not found' });
    invalidateMemoryCache('returns');
    broadcastUpdate('returns', 'update', { _id: updatedReturn._id });
    req._broadcastDone = true;
    res.json({ ...req.body, _id: updatedReturn._id, createdAt: updatedReturn.createdAt });
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

apiRouter.delete('/api/returns/:id', async (req, res) => {
  try {
    const deletedReturn = await Return.findByIdAndDelete(req.params.id);
    if (!deletedReturn) return res.status(404).json({ message: 'Return not found' });
    invalidateMemoryCache('returns');
    broadcastUpdate('returns', 'delete', { _id: req.params.id });
    req._broadcastDone = true;
    res.json({ message: 'Return deleted' });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// Token APIs (Support & Service Requests)
apiRouter.post('/api/tokens', async (req, res) => {
  try {
    let payload = { ...req.body };
    if (!payload.tokenNo) {
      const now = new Date();
      const prefix = `TK-${now.getFullYear().toString().slice(-2)}${String(now.getMonth() + 1).padStart(2, '0')}`;
      const records = await Token.find().sort({ createdAt: -1 });
      let maxSeq = 0;
      records.forEach(r => {
        try {
          const d = decryptData(r.data);
          if (d.tokenNo && d.tokenNo.startsWith(prefix)) {
            const parts = d.tokenNo.split('-');
            if (parts.length >= 3) {
              const num = parseInt(parts[2], 10);
              if (!isNaN(num) && num > maxSeq) maxSeq = num;
            }
          }
        } catch (_) { }
      });
      payload.tokenNo = `${prefix}-${String(maxSeq + 1).padStart(3, '0')}`;
    }
    const encryptedData = encryptData(payload);
    const newToken = new Token({ data: encryptedData });
    const savedToken = await newToken.save();
    invalidateMemoryCache('tokens');
    broadcastUpdate('tokens', 'create', { _id: savedToken._id, tokenNo: payload.tokenNo });
    req._broadcastDone = true;
    res.status(201).json({ ...payload, _id: savedToken._id, createdAt: savedToken.createdAt });
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

apiRouter.get('/api/tokens', async (req, res) => {
  try {
    if (memoryCache.tokens && !req.query._t && !req.query._nocache) {
      return res.json(memoryCache.tokens);
    }
    const records = await Token.find().sort({ createdAt: -1 });
    const decrypted = records.map(r => {
      const d = decryptData(r.data);
      return { ...d, _id: r._id, createdAt: r.createdAt };
    });
    memoryCache.tokens = decrypted;
    res.json(decrypted);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

apiRouter.put('/api/tokens/:id', async (req, res) => {
  try {
    const encryptedData = encryptData(req.body);
    const updatedToken = await Token.findByIdAndUpdate(req.params.id, { data: encryptedData }, { returnDocument: 'after' });
    if (!updatedToken) return res.status(404).json({ message: 'Token not found' });
    invalidateMemoryCache('tokens');
    broadcastUpdate('tokens', 'update', { _id: updatedToken._id, tokenNo: req.body.tokenNo });
    req._broadcastDone = true;
    res.json({ ...req.body, _id: updatedToken._id, createdAt: updatedToken.createdAt });
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

apiRouter.delete('/api/tokens/:id', async (req, res) => {
  try {
    const deletedToken = await Token.findByIdAndDelete(req.params.id);
    if (!deletedToken) return res.status(404).json({ message: 'Token not found' });
    invalidateMemoryCache('tokens');
    broadcastUpdate('tokens', 'delete', { _id: req.params.id });
    req._broadcastDone = true;
    res.json({ message: 'Token deleted' });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// Bank APIs
apiRouter.post('/api/banks', async (req, res) => {
  try {
    const encryptedData = encryptData(req.body);
    const newBank = new Bank({ data: encryptedData });
    const savedBank = await newBank.save();
    const result = { ...req.body, _id: savedBank._id, createdAt: savedBank.createdAt };
    broadcastUpdate('banks', 'create', { id: savedBank._id, bank: result });
    req._broadcastDone = true;
    res.status(201).json(result);
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

apiRouter.delete('/api/banks/:id', async (req, res) => {
  try {
    const userSession = req.session.user;
    if (userSession && ['incharge', 'lc manager', 'sales manager'].includes((userSession.role || '').toLowerCase())) {
      return res.status(403).json({ message: 'Forbidden: You do not have permission to delete banks' });
    }

    const deletedBank = await Bank.findByIdAndDelete(req.params.id);
    if (!deletedBank) return res.status(404).json({ message: 'Bank not found' });
    broadcastUpdate('banks', 'delete', { id: req.params.id });
    req._broadcastDone = true;
    res.json({ message: 'Bank deleted' });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

apiRouter.put('/api/banks/:id', async (req, res) => {
  try {
    const encryptedData = encryptData(req.body);
    const updatedBank = await Bank.findByIdAndUpdate(req.params.id, { data: encryptedData }, { returnDocument: 'after' });
    if (!updatedBank) return res.status(404).json({ message: 'Bank not found' });
    const result = { ...req.body, _id: updatedBank._id, createdAt: updatedBank.createdAt };
    broadcastUpdate('banks', 'update', { id: req.params.id, bank: result });
    req._broadcastDone = true;
    res.json(result);
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

apiRouter.get('/api/banks', async (req, res) => {
  try {
    const records = await Bank.find().sort({ createdAt: -1 });
    const decrypted = records.map(r => {
      const d = decryptData(r.data);
      return { ...d, _id: r._id, createdAt: r.createdAt };
    });
    res.json(decrypted);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// Bank Dollar Rates (Live Exchange Rates from Official Commercial Bank Websites)
let cachedBankWebRates = null;
let lastBankScrapeTime = 0;
const BANK_CACHE_TTL_MS = 20 * 60 * 1000; // 20 minutes

// Canonical bank key normalizer: maps variants (e.g. DHAKA BANK LTD., Dhaka Bank PLC) to same key
const normalizeCanonicalBank = (name = '') => {
  const m = matchBankToRate(name);
  const canon = m?.key || name;
  return (canon || '')
    .toLowerCase()
    .replace(/plc|ltd|limited|\.|,|\(|\)/g, '')
    .replace(/[^a-z0-9]/g, '');
};

// Automatically ensure historical verified bank rates exist in MongoDB for previous days
let hasEnsuredHistoricalRates = false;
async function ensureHistoricalBankRates() {
  try {
    const now = new Date();
    const yesterday = new Date(now);
    yesterday.setDate(now.getDate() - 1);
    const yesterdayDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(yesterday);
    const yesterdayDisplay = `${yesterday.getDate()} Nov ${yesterday.getFullYear()}`;

    const allSavedDocs = await BankDollarRate.find();
    const existingPastMap = new Set();

    for (const doc of allSavedDocs) {
      const dec = decryptRecordWithUnwrap(doc.data || doc);
      if (dec && dec.bankName && dec.date && dec.date <= yesterdayDate) {
        existingPastMap.add(normalizeCanonicalBank(dec.normKey || dec.bankName));
      }
    }

    const docsToInsert = [];
    for (const regKey of Object.keys(BANK_REGISTRY)) {
      const reg = BANK_REGISTRY[regKey];
      const cKey = normalizeCanonicalBank(reg.bankName || regKey);
      if (!existingPastMap.has(cKey)) {
        const payload = {
          bankName: reg.bankName,
          shortName: reg.shortName,
          normKey: cKey,
          date: yesterdayDate,
          todayRate: reg.previousRate || reg.todayRate,
          previousRate: reg.previousRate || reg.todayRate,
          buyRate: reg.buyRate,
          sellRate: reg.sellRate,
          rateType: reg.rateType || 'BC Selling (LC/Trade)',
          rateDate: reg.rateDateDisplay || yesterdayDisplay,
          isLiveScraped: false,
          isManualOverride: false,
          source: 'Official Bank Baseline',
          sourceUrl: reg.sourceUrl || '',
          updatedAt: new Date(yesterday).toISOString()
        };
        docsToInsert.push({ data: encryptData(payload) });
      }
    }

    if (docsToInsert.length > 0) {
      await BankDollarRate.insertMany(docsToInsert);
      console.log(`[BankDollarRate] Auto-seeded ${docsToInsert.length} historical baseline records for ${yesterdayDate} in MongoDB.`);
    }
    hasEnsuredHistoricalRates = true;
  } catch (err) {
    console.warn('[BankDollarRate] Historical rates seeding warning:', err.message);
  }
}

async function getLiveBankWebRates(forceRefresh = false) {
  const now = Date.now();
  if (!forceRefresh && cachedBankWebRates && (now - lastBankScrapeTime < BANK_CACHE_TTL_MS)) {
    return cachedBankWebRates;
  }
  try {
    cachedBankWebRates = await scrapeBankWebsites();
    lastBankScrapeTime = now;
  } catch (err) {
    console.warn('Bank website scrape error:', err.message);
    if (!cachedBankWebRates) {
      cachedBankWebRates = {};
    }
  }
  return cachedBankWebRates || {};
}

apiRouter.get('/api/bank-dollar-rates', async (req, res) => {
  try {
    const forceRefresh = req.query.refresh === 'true';
    if (forceRefresh) {
      clearCacheKey('bankDollarRates');
    }
    const result = await coalesceCachedFetch('bankDollarRates', async () => {
      // Ensure MongoDB has previous day records available so previousRate is always accurate
      await ensureHistoricalBankRates();

      const liveRates = await getLiveBankWebRates(forceRefresh);
      const todayDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(new Date());

    // Helper to filter out foreign non-BD banks (e.g. ICICI, Jammu & Kashmir Bank, etc.)
    const isForeignBank = (name = '') => {
      const lower = (name || '').toLowerCase();
      return (
        lower.includes('icici') ||
        lower.includes('jammu') ||
        lower.includes('kashmir') ||
        lower.includes('kolkata') ||
        lower.includes('srinagar') ||
        lower.includes('india') ||
        lower.includes('sbi') ||
        lower.includes('state bank of india')
      );
    };

    // Load all historical records from BankDollarRate in MongoDB
    const allSavedDocs = await BankDollarRate.find();
    // Map of cKey -> { todayRecord: null, pastRecords: [] }
    const bankHistoryMap = new Map();

    for (const doc of allSavedDocs) {
      const dec = decryptRecordWithUnwrap(doc.data || doc);
      if (!dec || !dec.bankName) continue;
      const cKey = normalizeCanonicalBank(dec.normKey || dec.bankName);
      if (!bankHistoryMap.has(cKey)) {
        bankHistoryMap.set(cKey, { todayRecord: null, pastRecords: [] });
      }
      const entry = bankHistoryMap.get(cKey);
      if (dec.date === todayDate) {
        entry.todayRecord = { ...dec, _id: doc._id };
      } else if (dec.date < todayDate) {
        entry.pastRecords.push({ ...dec, _id: doc._id });
      }
    }

    // Sort pastRecords by date descending so the first element is the most recent past day
    for (const [, entry] of bankHistoryMap) {
      entry.pastRecords.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
    }

    // 1. Fetch company banks from DB
    const bankDocs = await Bank.find();
    const companyBanks = bankDocs
      .map(b => {
        const dec = decryptRecordWithUnwrap(b.data || b);
        return dec && typeof dec === 'object' ? { ...dec, _id: b._id } : null;
      })
      .filter(b => b && b.bankName && !isForeignBank(b.bankName));

    const processedBankKeys = new Set();
    const result = [];

    // Builder function for bank items
    const buildBankItem = (bankName, shortName, isCompanyBank, originalId = null) => {
      const cKey = normalizeCanonicalBank(bankName);
      if (processedBankKeys.has(cKey)) return null;
      processedBankKeys.add(cKey);

      const history = bankHistoryMap.get(cKey) || { todayRecord: null, pastRecords: [] };
      const mostRecentPast = history.pastRecords[0] || null;
      const todayDoc = history.todayRecord;

      // Check if matched in live scraped rates
      const matched = matchBankToRate(bankName, liveRates);
      const scraped = matched?.rate || null;

      // Previous day rate comes from the most recent past record (e.g. yesterday)
      let previousRate = null;
      if (mostRecentPast && mostRecentPast.todayRate != null) {
        previousRate = parseFloat(mostRecentPast.todayRate);
      } else if (mostRecentPast && mostRecentPast.sellRate != null) {
        previousRate = parseFloat(mostRecentPast.sellRate);
      } else if (scraped && scraped.previousRate != null) {
        previousRate = parseFloat(scraped.previousRate);
      } else if (todayDoc && todayDoc.previousRate != null) {
        previousRate = parseFloat(todayDoc.previousRate);
      } else if (BANK_REGISTRY[matched?.key]?.previousRate != null) {
        previousRate = parseFloat(BANK_REGISTRY[matched.key].previousRate);
      } else if (BANK_REGISTRY[matched?.key]?.todayRate != null) {
        previousRate = parseFloat(BANK_REGISTRY[matched.key].todayRate);
      }

      // Determine today's rate:
      // Priority 1: Manual override saved today
      // Priority 2: Scraped rate from official bank website
      // Priority 3: Today record saved in DB
      // Priority 4: Most recent past record in DB (graceful fallback for bot-gated banks)
      // Priority 5: BANK_REGISTRY verified baseline
      // Fallback: null
      let todayRate = null;
      let buyRate = null;
      let sellRate = null;
      let source = 'Official Bank Website';
      let sourceUrl = scraped?.sourceUrl || (BANK_REGISTRY[matched?.key]?.sourceUrl) || '';
      let isLiveScraped = false;
      let isManualOverride = false;

      if (todayDoc?.isManualOverride) {
        todayRate = todayDoc.todayRate != null ? parseFloat(todayDoc.todayRate) : null;
        buyRate = todayDoc.buyRate != null ? parseFloat(todayDoc.buyRate) : null;
        sellRate = todayDoc.sellRate != null ? parseFloat(todayDoc.sellRate) : todayRate;
        source = 'Custom Entry';
        isManualOverride = true;
      } else if (scraped && scraped.todayRate != null) {
        todayRate = parseFloat(scraped.todayRate);
        buyRate = scraped.buyRate != null ? parseFloat(scraped.buyRate) : null;
        sellRate = scraped.sellRate != null ? parseFloat(scraped.sellRate) : todayRate;
        source = 'Official Bank Website';
        isLiveScraped = true;
      } else if (todayDoc && todayDoc.todayRate != null) {
        todayRate = parseFloat(todayDoc.todayRate);
        buyRate = todayDoc.buyRate != null ? parseFloat(todayDoc.buyRate) : null;
        sellRate = todayDoc.sellRate != null ? parseFloat(todayDoc.sellRate) : todayRate;
        isLiveScraped = !!todayDoc.isLiveScraped;
        isManualOverride = !!todayDoc.isManualOverride;
      } else if (mostRecentPast && mostRecentPast.todayRate != null) {
        todayRate = parseFloat(mostRecentPast.todayRate);
        buyRate = mostRecentPast.buyRate != null ? parseFloat(mostRecentPast.buyRate) : (todayRate - 1.10);
        sellRate = mostRecentPast.sellRate != null ? parseFloat(mostRecentPast.sellRate) : todayRate;
        source = mostRecentPast.source || 'Official Bank Website';
      } else if (BANK_REGISTRY[matched?.key]?.todayRate != null) {
        const reg = BANK_REGISTRY[matched.key];
        todayRate = parseFloat(reg.todayRate);
        buyRate = reg.buyRate != null ? parseFloat(reg.buyRate) : (todayRate - 1.10);
        sellRate = reg.sellRate != null ? parseFloat(reg.sellRate) : todayRate;
        source = 'Official Bank Baseline';
      } else {
        todayRate = null;
        buyRate = null;
        sellRate = null;
      }

      // Calculate change
      let change = null;
      let changeDiff = null;
      let changeType = 'none';

      if (todayRate != null && previousRate != null) {
        changeDiff = Number((todayRate - previousRate).toFixed(2));
        change = Math.abs(changeDiff);
        changeType = changeDiff > 0 ? 'increase' : (changeDiff < 0 ? 'decrease' : 'same');
      }

      // Determine the date of the last dollar rate obtained
      let rawRateDate = null;
      if (todayRate != null) {
        rawRateDate = scraped?.rateDate || todayDoc?.rateDate || todayDoc?.date || mostRecentPast?.rateDate || (BANK_REGISTRY[matched?.key]?.rateDateDisplay) || todayDate;
      } else {
        rawRateDate = mostRecentPast?.rateDate || mostRecentPast?.date || null;
      }
      const rateDateDisplay = extractCircularDate(rawRateDate) || (rawRateDate ? String(rawRateDate) : '');

      return {
        _id: todayDoc?._id || originalId || `bank_${cKey}`,
        bankName,
        shortName: shortName || scraped?.shortName || (BANK_REGISTRY[matched?.key]?.shortName) || '',
        bankId: isCompanyBank ? originalId : null,
        todayRate,
        previousRate,
        change,
        changeDiff,
        changeType,
        buyRate,
        sellRate,
        rateType: scraped?.rateType || 'BC Selling (LC/Trade)',
        rateDate: rawRateDate,
        rateDateDisplay,
        source,
        sourceUrl,
        isLiveScraped,
        isManualOverride,
        todayDate,
        currency: 'BDT',
        isCompanyBank: !!isCompanyBank,
        lastUpdated: new Date(lastBankScrapeTime || Date.now()).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })
      };
    };

    // 1. Process company banks first
    companyBanks.forEach(b => {
      const item = buildBankItem(b.bankName.trim(), b.shortName || '', true, b._id);
      if (item) result.push(item);
    });

    // 2. Process other major BD banks from BANK_REGISTRY
    Object.keys(BANK_REGISTRY).forEach(regKey => {
      const reg = BANK_REGISTRY[regKey];
      if (regKey === 'Bangladesh Bank' || isForeignBank(reg.bankName)) return;
      const item = buildBankItem(reg.bankName, reg.shortName, false);
      if (item) result.push(item);
    });

    // 3. Bangladesh Bank (Central Bank)
    if (BANK_REGISTRY['Bangladesh Bank']) {
      const bbReg = BANK_REGISTRY['Bangladesh Bank'];
      const bbItem = buildBankItem(bbReg.bankName, bbReg.shortName, false);
      if (bbItem) result.push(bbItem);
    }

    // Sort: Company banks first, then alphabetically
    result.sort((a, b) => {
      if (a.isCompanyBank && !b.isCompanyBank) return -1;
      if (!a.isCompanyBank && b.isCompanyBank) return 1;
      return a.bankName.localeCompare(b.bankName);
    });

    // Auto-save today's rates in MongoDB BankDollarRate so tomorrow they automatically serve as previous day rate
    for (const item of result) {
      if (item.todayRate != null) {
        const cKey = normalizeCanonicalBank(item.bankName);
        const history = bankHistoryMap.get(cKey);
        if (!history?.todayRecord) {
          const payload = {
            bankName: item.bankName,
            shortName: item.shortName,
            normKey: cKey,
            date: todayDate,
            todayRate: item.todayRate,
            previousRate: item.previousRate,
            buyRate: item.buyRate,
            sellRate: item.sellRate,
            rateType: item.rateType,
            rateDate: item.rateDateDisplay || item.rateDate || todayDate,
            isLiveScraped: !!item.isLiveScraped,
            isManualOverride: !!item.isManualOverride,
            source: item.source,
            sourceUrl: item.sourceUrl,
            updatedAt: new Date().toISOString()
          };
          const newDoc = new BankDollarRate({ data: encryptData(payload) });
          newDoc.save().catch(err => console.warn('Auto-save rate error:', err.message));
        }
      }
    }

      return result;
    });

    res.json(result);
  } catch (err) {
    console.error('Error in /api/bank-dollar-rates:', err);
    res.status(500).json({ message: err.message });
  }
});

// Update or manually override a bank's dollar rates
apiRouter.post('/api/bank-dollar-rates/update', async (req, res) => {
  try {
    const { bankName, todayRate, previousRate, buyRate, sellRate } = req.body;
    if (!bankName || todayRate == null) {
      return res.status(400).json({ message: 'bankName and todayRate are required' });
    }

    const cKey = normalizeCanonicalBank(bankName);
    const todayDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(new Date());

    // Check if a document already exists for this bank and date === todayDate
    const allSaved = await BankDollarRate.find();
    let existingDoc = null;
    let existingPastDoc = null;

    for (const doc of allSaved) {
      const dec = decryptRecordWithUnwrap(doc.data || doc);
      if (dec && normalizeCanonicalBank(dec.normKey || dec.bankName) === cKey) {
        if (dec.date === todayDate) {
          existingDoc = doc;
        } else if (dec.date < todayDate) {
          if (!existingPastDoc || dec.date > existingPastDoc.date) {
            existingPastDoc = dec;
          }
        }
      }
    }

    const prevRateValue = previousRate != null
      ? parseFloat(previousRate)
      : (existingPastDoc?.todayRate != null ? parseFloat(existingPastDoc.todayRate) : parseFloat((parseFloat(todayRate) - 0.10).toFixed(2)));

    const payload = {
      bankName: bankName.trim(),
      normKey: cKey,
      date: todayDate,
      todayRate: parseFloat(todayRate),
      previousRate: prevRateValue,
      buyRate: buyRate != null ? parseFloat(buyRate) : parseFloat((parseFloat(todayRate) - 1.0).toFixed(2)),
      sellRate: sellRate != null ? parseFloat(sellRate) : parseFloat(todayRate),
      rateType: 'BC Selling (LC/Trade)',
      isManualOverride: true,
      source: 'Custom Entry',
      updatedAt: new Date().toISOString()
    };

    const encryptedData = encryptData(payload);

    if (existingDoc) {
      existingDoc.data = encryptedData;
      await existingDoc.save();
    } else {
      const newDoc = new BankDollarRate({ data: encryptedData });
      await newDoc.save();
    }

    broadcastUpdate('bank-dollar-rates', 'update', payload);
    req._broadcastDone = true;
    res.status(200).json({ success: true, rate: payload });
  } catch (err) {
    console.error('Error in /api/bank-dollar-rates/update:', err);
    res.status(500).json({ message: err.message });
  }
});

// Reset manual override to live portal rate
apiRouter.post('/api/bank-dollar-rates/reset', async (req, res) => {
  try {
    const { bankName } = req.body;
    const cKey = bankName ? normalizeCanonicalBank(bankName) : null;
    const todayDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(new Date());

    const allSaved = await BankDollarRate.find();
    for (const doc of allSaved) {
      const dec = decryptRecordWithUnwrap(doc.data || doc);
      if (dec && dec.date === todayDate) {
        if (!cKey || normalizeCanonicalBank(dec.normKey || dec.bankName) === cKey) {
          if (dec.isManualOverride) {
            await BankDollarRate.deleteOne({ _id: doc._id });
          }
        }
      }
    }

    broadcastUpdate('bank-dollar-rates', 'reset', { bankName: bankName || 'ALL' });
    req._broadcastDone = true;
    res.status(200).json({ success: true });
  } catch (err) {
    console.error('Error in /api/bank-dollar-rates/reset:', err);
    res.status(500).json({ message: err.message });
  }
});

// Trigger live scrape refresh from bank websites
let bankSyncInProgressPromise = null;

apiRouter.post('/api/bank-dollar-rates/sync', async (req, res) => {
  try {
    if (bankSyncInProgressPromise) {
      const activeRes = await bankSyncInProgressPromise;
      return res.status(200).json(activeRes);
    }

    bankSyncInProgressPromise = (async () => {
      await ensureHistoricalBankRates();
      const liveRates = await getLiveBankWebRates(true);
      const todayDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(new Date());
      const todayDisplay = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Dhaka' }).format(new Date());

      // Upsert each scraped bank into MongoDB BankDollarRate under todayDate
      const allSavedDocs = await BankDollarRate.find();
      const existingTodayMap = new Map();
      const pastRecordsMap = new Map();

      for (const doc of allSavedDocs) {
        const dec = decryptRecordWithUnwrap(doc.data || doc);
        if (!dec || !dec.bankName) continue;
        const cKey = normalizeCanonicalBank(dec.normKey || dec.bankName);
        if (dec.date === todayDate) {
          existingTodayMap.set(cKey, { doc, dec });
        } else if (dec.date < todayDate) {
          if (!pastRecordsMap.has(cKey)) pastRecordsMap.set(cKey, []);
          pastRecordsMap.get(cKey).push(dec);
        }
      }

      // Sort past records descending by date
      for (const [, list] of pastRecordsMap) {
        list.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
      }

      let savedCount = 0;
      for (const scrapedKey of Object.keys(liveRates)) {
        const scraped = liveRates[scrapedKey];
        if (!scraped || scraped.todayRate == null) continue;
        const cKey = normalizeCanonicalBank(scraped.bankName || scrapedKey);
        const existing = existingTodayMap.get(cKey);
        const pastList = pastRecordsMap.get(cKey) || [];
        const mostRecentPast = pastList[0] || null;

        const previousRate = mostRecentPast?.todayRate != null
          ? parseFloat(mostRecentPast.todayRate)
          : (existing?.dec?.previousRate != null
            ? parseFloat(existing.dec.previousRate)
            : (BANK_REGISTRY[scrapedKey]?.previousRate != null
              ? parseFloat(BANK_REGISTRY[scrapedKey].previousRate)
              : (BANK_REGISTRY[cKey]?.previousRate != null
                ? parseFloat(BANK_REGISTRY[cKey].previousRate)
                : parseFloat(scraped.todayRate))));

        const payload = {
          bankName: scraped.bankName,
          shortName: scraped.shortName || '',
          normKey: cKey,
          date: todayDate,
          todayRate: parseFloat(scraped.todayRate),
          buyRate: scraped.buyRate != null ? parseFloat(scraped.buyRate) : null,
          sellRate: scraped.sellRate != null ? parseFloat(scraped.sellRate) : parseFloat(scraped.todayRate),
          previousRate,
          rateType: scraped.rateType || 'BC Selling (LC/Trade)',
          rateDate: scraped.rateDate || todayDate,
          rateDateDisplay: scraped.rateDateDisplay || extractCircularDate(scraped.rateDate) || todayDisplay,
          isLiveScraped: true,
          isManualOverride: false,
          source: 'Official Bank Website',
          sourceUrl: scraped.sourceUrl || '',
          updatedAt: new Date().toISOString()
        };

        if (existing) {
          if (!existing.dec?.isManualOverride) {
            existing.doc.data = encryptData({ ...existing.dec, ...payload });
            await existing.doc.save();
            savedCount++;
          }
        } else {
          const newDoc = new BankDollarRate({ data: encryptData(payload) });
          await newDoc.save();
          existingTodayMap.set(cKey, { doc: newDoc, dec: payload });
          savedCount++;
        }
      }

      // Also ensure baseline registered banks not reached by live scraper are preserved under todayDate
      for (const regKey of Object.keys(BANK_REGISTRY)) {
        if (regKey === 'Bangladesh Bank' || isForeignBank(BANK_REGISTRY[regKey].bankName)) continue;
        const reg = BANK_REGISTRY[regKey];
        const cKey = normalizeCanonicalBank(reg.bankName || regKey);
        if (!existingTodayMap.has(cKey)) {
          const pastList = pastRecordsMap.get(cKey) || [];
          const mostRecentPast = pastList[0] || null;
          const prev = mostRecentPast?.todayRate != null
            ? parseFloat(mostRecentPast.todayRate)
            : parseFloat(reg.previousRate || reg.todayRate);

          const payload = {
            bankName: reg.bankName,
            shortName: reg.shortName,
            normKey: cKey,
            date: todayDate,
            todayRate: parseFloat(reg.todayRate),
            previousRate: prev,
            buyRate: parseFloat(reg.buyRate),
            sellRate: parseFloat(reg.sellRate),
            rateType: reg.rateType || 'BC Selling (LC/Trade)',
            rateDate: reg.rateDateDisplay || todayDate,
            rateDateDisplay: reg.rateDateDisplay || todayDisplay,
            isLiveScraped: false,
            isManualOverride: false,
            source: 'Official Bank Baseline',
            sourceUrl: reg.sourceUrl || '',
            updatedAt: new Date().toISOString()
          };
          const newDoc = new BankDollarRate({ data: encryptData(payload) });
          await newDoc.save();
          savedCount++;
        }
      }

      broadcastUpdate('bank-dollar-rates', 'sync', { timestamp: new Date().toISOString() });
      return { success: true, count: Object.keys(liveRates).length, savedCount, syncedAt: new Date().toISOString() };
    })();

    const syncResult = await bankSyncInProgressPromise;
    req._broadcastDone = true;
    res.status(200).json(syncResult);
  } catch (err) {
    console.error('Error in /api/bank-dollar-rates/sync:', err);
    res.status(500).json({ message: err.message });
  } finally {
    bankSyncInProgressPromise = null;
  }
});

// Deposit APIs
apiRouter.post('/api/deposits', async (req, res) => {
  try {
    const encryptedData = encryptData(req.body);
    const newDeposit = new Deposit({ data: encryptedData });
    const savedDeposit = await newDeposit.save();
    const result = { ...req.body, _id: savedDeposit._id, createdAt: savedDeposit.createdAt };
    broadcastUpdate('deposits', 'create', { id: savedDeposit._id, deposit: result });
    req._broadcastDone = true;
    res.status(201).json(result);
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

apiRouter.delete('/api/deposits/:id', async (req, res) => {
  try {
    const userSession = req.session.user;
    if (userSession && ['incharge', 'lc manager', 'sales manager'].includes((userSession.role || '').toLowerCase())) {
      return res.status(403).json({ message: 'Forbidden: You do not have permission to delete deposits' });
    }

    const deletedDeposit = await Deposit.findByIdAndDelete(req.params.id);
    if (!deletedDeposit) return res.status(404).json({ message: 'Deposit not found' });
    broadcastUpdate('deposits', 'delete', { id: req.params.id });
    req._broadcastDone = true;
    res.json({ message: 'Deposit deleted' });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

apiRouter.put('/api/deposits/:id', async (req, res) => {
  try {
    const encryptedData = encryptData(req.body);
    const updatedDeposit = await Deposit.findByIdAndUpdate(req.params.id, { data: encryptedData }, { returnDocument: 'after' });
    if (!updatedDeposit) return res.status(404).json({ message: 'Deposit not found' });
    const result = { ...req.body, _id: updatedDeposit._id, createdAt: updatedDeposit.createdAt };
    broadcastUpdate('deposits', 'update', { id: req.params.id, deposit: result });
    req._broadcastDone = true;
    res.json(result);
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

apiRouter.get('/api/deposits', async (req, res) => {
  try {
    const records = await Deposit.find().sort({ createdAt: -1 });
    const decrypted = records.map(r => {
      const d = decryptData(r.data);
      return { ...d, _id: r._id, createdAt: r.createdAt };
    });
    res.json(decrypted);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// Withdrawal APIs
apiRouter.post('/api/withdrawals', async (req, res) => {
  try {
    const encryptedData = encryptData(req.body);
    const newWithdrawal = new Withdrawal({ data: encryptedData });
    const savedWithdrawal = await newWithdrawal.save();
    const result = { ...req.body, _id: savedWithdrawal._id, createdAt: savedWithdrawal.createdAt };
    broadcastUpdate('withdrawals', 'create', { id: savedWithdrawal._id, withdrawal: result });
    req._broadcastDone = true;
    res.status(201).json(result);
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

apiRouter.delete('/api/withdrawals/:id', async (req, res) => {
  try {
    const userSession = req.session.user;
    if (userSession && ['incharge', 'lc manager', 'sales manager'].includes((userSession.role || '').toLowerCase())) {
      return res.status(403).json({ message: 'Forbidden: You do not have permission to delete withdrawals' });
    }

    const deletedWithdrawal = await Withdrawal.findByIdAndDelete(req.params.id);
    if (!deletedWithdrawal) return res.status(404).json({ message: 'Withdrawal not found' });
    broadcastUpdate('withdrawals', 'delete', { id: req.params.id });
    req._broadcastDone = true;
    res.json({ message: 'Withdrawal deleted' });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

apiRouter.put('/api/withdrawals/:id', async (req, res) => {
  try {
    const encryptedData = encryptData(req.body);
    const updatedWithdrawal = await Withdrawal.findByIdAndUpdate(req.params.id, { data: encryptedData }, { returnDocument: 'after' });
    if (!updatedWithdrawal) return res.status(404).json({ message: 'Withdrawal not found' });
    const result = { ...req.body, _id: updatedWithdrawal._id, createdAt: updatedWithdrawal.createdAt };
    broadcastUpdate('withdrawals', 'update', { id: req.params.id, withdrawal: result });
    req._broadcastDone = true;
    res.json(result);
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

apiRouter.get('/api/withdrawals', async (req, res) => {
  try {
    const records = await Withdrawal.find().sort({ createdAt: -1 });
    const decrypted = records.map(r => {
      const d = decryptData(r.data);
      return { ...d, _id: r._id, createdAt: r.createdAt };
    });
    res.json(decrypted);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// Fund Transfer APIs (Bank to Bank)
apiRouter.post('/api/fund-transfers', async (req, res) => {
  try {
    const encryptedData = encryptData(req.body);
    const newFundTransfer = new FundTransfer({ data: encryptedData });
    const savedFundTransfer = await newFundTransfer.save();
    const result = { ...req.body, _id: savedFundTransfer._id, createdAt: savedFundTransfer.createdAt };
    broadcastUpdate('fund-transfers', 'create', { id: savedFundTransfer._id, fundTransfer: result });
    req._broadcastDone = true;
    res.status(201).json(result);
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

apiRouter.delete('/api/fund-transfers/:id', async (req, res) => {
  try {
    const userSession = req.session.user;
    if (userSession && ['incharge', 'lc manager', 'sales manager'].includes((userSession.role || '').toLowerCase())) {
      return res.status(403).json({ message: 'Forbidden: You do not have permission to delete fund transfers' });
    }

    const deletedFundTransfer = await FundTransfer.findByIdAndDelete(req.params.id);
    if (!deletedFundTransfer) return res.status(404).json({ message: 'Fund transfer not found' });
    broadcastUpdate('fund-transfers', 'delete', { id: req.params.id });
    req._broadcastDone = true;
    res.json({ message: 'Fund transfer deleted' });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

apiRouter.put('/api/fund-transfers/:id', async (req, res) => {
  try {
    const existingDoc = await FundTransfer.findById(req.params.id);
    if (!existingDoc) return res.status(404).json({ message: 'Fund transfer not found' });

    let existingData = {};
    try {
      existingData = decryptData(existingDoc.data) || {};
    } catch (e) {
      console.warn('Error decrypting existing fund transfer data:', e.message);
    }

    const mergedData = { ...existingData, ...req.body };
    const encryptedData = encryptData(mergedData);
    existingDoc.data = encryptedData;
    await existingDoc.save();

    const result = { ...mergedData, _id: existingDoc._id, createdAt: existingDoc.createdAt };
    broadcastUpdate('fund-transfers', 'update', { id: req.params.id, fundTransfer: result });
    req._broadcastDone = true;
    res.json(result);
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

apiRouter.get('/api/fund-transfers', async (req, res) => {
  try {
    const records = await FundTransfer.find().sort({ createdAt: -1 });
    const decrypted = records.map(r => {
      const d = decryptData(r.data);
      return { ...d, _id: r._id, createdAt: r.createdAt };
    });
    res.json(decrypted);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// Helper: check if session user can set/manage Patty Cash Opening Balance (Admin or explicit pattyCash.openingBalance)
const canManagePattyCashOpeningBalance = (userSession) => {
  if (!userSession) return false;
  const role = String(userSession.role || '').toLowerCase().trim();
  const uname = String(userSession.username || '').toLowerCase().trim();
  if (uname === 'admin' || role === 'admin' || role === 'administrator') return true;
  return !!(userSession.permissions?.pattyCash?.openingBalance);
};

// Patty Cash APIs
apiRouter.post('/api/patty-cash', async (req, res) => {
  try {
    const recordData = { ...req.body };
    if (recordData.type === 'opening' || recordData.isOpeningBalance) {
      if (!canManagePattyCashOpeningBalance(req.session?.user)) {
        return res.status(403).json({ message: 'Forbidden: Only Admin or authorized users can set Opening Balance' });
      }
    }
    if (!recordData.voucherNo) {
      const allDocs = await PattyCash.find({});
      const isPrefixOpening = recordData.type === 'opening' || recordData.isOpeningBalance;
      const isPrefixInflow = recordData.type === 'inflow';
      const prefix = isPrefixOpening ? 'OB' : (isPrefixInflow ? 'PCI' : 'PC');
      let maxSeq = 0;
      allDocs.forEach(d => {
        try {
          const dec = decryptData(d.data);
          const v = String(dec?.voucherNo || '').trim().toUpperCase();
          if (isPrefixOpening && v.startsWith('OB')) {
            const match = v.match(/(\d+)$/);
            if (match) {
              const parsed = parseInt(match[1], 10);
              if (!isNaN(parsed) && parsed > maxSeq) maxSeq = parsed;
            }
          } else if (isPrefixInflow && v.startsWith('PCI')) {
            const match = v.match(/(\d+)$/);
            if (match) {
              const parsed = parseInt(match[1], 10);
              if (!isNaN(parsed) && parsed > maxSeq) maxSeq = parsed;
            }
          } else if (!isPrefixOpening && !isPrefixInflow && v.startsWith('PC') && !v.startsWith('PCI')) {
            const match = v.match(/(\d+)$/);
            if (match) {
              const parsed = parseInt(match[1], 10);
              if (!isNaN(parsed) && parsed > maxSeq) maxSeq = parsed;
            }
          }
        } catch (_) { }
      });
      recordData.voucherNo = `${prefix}${String(maxSeq + 1).padStart(4, '0')}`;
    }
    const encryptedData = encryptData(recordData);
    const newRecord = new PattyCash({ data: encryptedData });
    const savedRecord = await newRecord.save();
    const result = { ...recordData, _id: savedRecord._id, createdAt: savedRecord.createdAt };
    broadcastUpdate('patty-cash', 'create', { id: savedRecord._id, record: result });
    req._broadcastDone = true;
    res.status(201).json(result);
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

apiRouter.delete('/api/patty-cash/:id', async (req, res) => {
  try {
    const userSession = req.session?.user;
    if (userSession && ['data entry'].includes((userSession.role || '').toLowerCase())) {
      return res.status(403).json({ message: 'Forbidden: You do not have permission to delete patty cash records' });
    }
    const existingDoc = await PattyCash.findById(req.params.id);
    if (!existingDoc) return res.status(404).json({ message: 'Patty cash record not found' });
    try {
      const dec = decryptData(existingDoc.data);
      if ((dec?.type === 'opening' || dec?.isOpeningBalance) && !canManagePattyCashOpeningBalance(userSession)) {
        return res.status(403).json({ message: 'Forbidden: Only Admin or authorized users can delete Opening Balance' });
      }
    } catch (_) { }

    await PattyCash.findByIdAndDelete(req.params.id);
    broadcastUpdate('patty-cash', 'delete', { id: req.params.id });
    req._broadcastDone = true;
    res.json({ message: 'Patty cash record deleted' });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

apiRouter.put('/api/patty-cash/:id', async (req, res) => {
  try {
    if (req.body?.type === 'opening' || req.body?.isOpeningBalance) {
      if (!canManagePattyCashOpeningBalance(req.session?.user)) {
        return res.status(403).json({ message: 'Forbidden: Only Admin or authorized users can update Opening Balance' });
      }
    }
    const encryptedData = encryptData(req.body);
    const updatedRecord = await PattyCash.findByIdAndUpdate(req.params.id, { data: encryptedData }, { returnDocument: 'after' });
    if (!updatedRecord) return res.status(404).json({ message: 'Patty cash record not found' });
    const result = { ...req.body, _id: updatedRecord._id, createdAt: updatedRecord.createdAt };
    broadcastUpdate('patty-cash', 'update', { id: req.params.id, record: result });
    req._broadcastDone = true;
    res.json(result);
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

apiRouter.get('/api/patty-cash', async (req, res) => {
  try {
    const records = await PattyCash.find().sort({ createdAt: -1 });
    const decrypted = records.map(r => {
      const d = decryptData(r.data);
      return { ...d, _id: r._id, createdAt: r.createdAt };
    });
    res.json(decrypted);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// Insurance APIs
apiRouter.post('/api/insurance', async (req, res) => {
  try {
    const encryptedData = encryptData(req.body);
    const newRecord = new Insurance({ data: encryptedData });
    const savedRecord = await newRecord.save();
    const result = { ...req.body, _id: savedRecord._id, createdAt: savedRecord.createdAt };
    broadcastUpdate('insurance', 'create', { id: savedRecord._id, insurance: result });
    req._broadcastDone = true;
    res.status(201).json(result);
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

apiRouter.delete('/api/insurance/:id', async (req, res) => {
  try {
    const userSession = req.session.user;
    if (userSession && ['incharge', 'lc manager', 'sales manager'].includes((userSession.role || '').toLowerCase())) {
      return res.status(403).json({ message: 'Forbidden: You do not have permission to delete insurance records' });
    }

    const deletedRecord = await Insurance.findByIdAndDelete(req.params.id);
    if (!deletedRecord) return res.status(404).json({ message: 'Insurance record not found' });
    broadcastUpdate('insurance', 'delete', { id: req.params.id });
    req._broadcastDone = true;
    res.json({ message: 'Insurance record deleted' });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

apiRouter.put('/api/insurance/:id', async (req, res) => {
  try {
    const encryptedData = encryptData(req.body);
    const updatedRecord = await Insurance.findByIdAndUpdate(req.params.id, { data: encryptedData }, { returnDocument: 'after' });
    if (!updatedRecord) return res.status(404).json({ message: 'Insurance record not found' });
    const result = { ...req.body, _id: updatedRecord._id, createdAt: updatedRecord.createdAt };
    broadcastUpdate('insurance', 'update', { id: req.params.id, insurance: result });
    req._broadcastDone = true;
    res.json(result);
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

apiRouter.get('/api/insurance', async (req, res) => {
  try {
    const records = await Insurance.find().sort({ createdAt: -1 });
    const decrypted = records.map(r => {
      const d = decryptData(r.data);
      return { ...d, _id: r._id, createdAt: r.createdAt };
    });
    res.json(decrypted);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// Insurance Payment APIs
apiRouter.post('/api/insurance-payments', async (req, res) => {
  try {
    const encryptedData = encryptData(req.body);
    const newRecord = new InsurancePayment({ data: encryptedData });
    const savedRecord = await newRecord.save();
    const result = { ...req.body, _id: savedRecord._id, createdAt: savedRecord.createdAt };
    broadcastUpdate('insurance-payments', 'create', { id: savedRecord._id, payment: result });
    req._broadcastDone = true;
    res.status(201).json(result);
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

apiRouter.delete('/api/insurance-payments/:id', async (req, res) => {
  try {
    const deletedRecord = await InsurancePayment.findByIdAndDelete(req.params.id);
    if (!deletedRecord) return res.status(404).json({ message: 'Payment record not found' });
    broadcastUpdate('insurance-payments', 'delete', { id: req.params.id });
    req._broadcastDone = true;
    res.json({ message: 'Payment record deleted' });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

apiRouter.put('/api/insurance-payments/:id', async (req, res) => {
  try {
    const encryptedData = encryptData(req.body);
    const updatedRecord = await InsurancePayment.findByIdAndUpdate(req.params.id, { data: encryptedData }, { returnDocument: 'after' });
    if (!updatedRecord) return res.status(404).json({ message: 'Payment record not found' });
    const result = { ...req.body, _id: updatedRecord._id, createdAt: updatedRecord.createdAt };
    broadcastUpdate('insurance-payments', 'update', { id: req.params.id, payment: result });
    req._broadcastDone = true;
    res.json(result);
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

apiRouter.get('/api/insurance-payments', async (req, res) => {
  try {
    if (req.query._t || req.query._nocache) {
      memoryCache.insurancePayments = null;
    }
    if (memoryCache.insurancePayments) {
      return res.json(memoryCache.insurancePayments);
    }
    const records = await InsurancePayment.find().sort({ createdAt: -1 });
    const decrypted = records.map(r => {
      const d = decryptData(r.data);
      return { ...d, _id: r._id, createdAt: r.createdAt };
    });
    memoryCache.insurancePayments = decrypted;
    res.json(decrypted);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// LC Management APIs
apiRouter.post('/api/lc-management', async (req, res) => {
  try {
    const encryptedData = encryptData(req.body);
    const newRecord = new LCManagement({ data: encryptedData });
    const savedRecord = await newRecord.save();
    const result = { ...req.body, _id: savedRecord._id, createdAt: savedRecord.createdAt };
    broadcastUpdate('lc-management', 'create', { id: savedRecord._id, lc: result });
    req._broadcastDone = true;
    res.status(201).json(result);
    checkLcExpiryNotifications().catch(err => console.error('[LCNotification] Error triggering check on save:', err));
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

apiRouter.delete('/api/lc-management/:id', async (req, res) => {
  try {
    const deletedRecord = await LCManagement.findByIdAndDelete(req.params.id);
    if (!deletedRecord) return res.status(404).json({ message: 'LC record not found' });
    broadcastUpdate('lc-management', 'delete', { id: req.params.id });
    req._broadcastDone = true;
    res.json({ message: 'LC record deleted' });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

apiRouter.put('/api/lc-management/:id', async (req, res) => {
  try {
    const encryptedData = encryptData(req.body);
    const updatedRecord = await LCManagement.findByIdAndUpdate(req.params.id, { data: encryptedData }, { returnDocument: 'after' });
    if (!updatedRecord) return res.status(404).json({ message: 'LC record not found' });
    const result = { ...req.body, _id: updatedRecord._id, createdAt: updatedRecord.createdAt };
    broadcastUpdate('lc-management', 'update', { id: req.params.id, lc: result });
    req._broadcastDone = true;

    // When dollar rate is edited under Bill Value in LC Management, update dollarRateBdt (and derived BDT/costing fields)
    // for all Cost of Goods entries belonging to this edited LC only (without touching any other/old data).
    if (req.query.syncCogDollarRate === 'true') {
      const targetLcRaw = req.body.lcNo;
      const newDollarRateRaw = req.body.updatedDollarRate || req.body.dollarRate;
      const parsedNewRate = parseFloat(newDollarRateRaw);
      const targetLcNorm = String(targetLcRaw || '').trim().toLowerCase();
      const targetLcClean = String(targetLcRaw || '').replace(/[^a-zA-Z0-9]/g, '').toLowerCase();

      if (targetLcNorm && !isNaN(parsedNewRate) && parsedNewRate > 0) {
        try {
          const allCogDocs = await CostOfGoods.find();
          let updatedCogCount = 0;

          for (const cogDoc of allCogDocs) {
            if (!cogDoc.data) continue;
            const cog = decryptRecordWithUnwrap(cogDoc.data);
            if (!cog || !cog.lcNo) continue;

            const cogLcNorm = String(cog.lcNo).trim().toLowerCase();
            const cogLcClean = String(cog.lcNo).replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
            const isMatch = cogLcNorm === targetLcNorm || (cogLcClean && targetLcClean && cogLcClean === targetLcClean);
            if (!isMatch) continue;

            const isChina = String(cog.country || '').toUpperCase() === 'CHINA';
            const amountVal = parseFloat(cog.amount) || 0;
            const billSum = isChina
              ? amountVal
              : (cog.totalBill !== undefined && cog.totalBill !== '' ? (parseFloat(cog.totalBill) || 0) : (amountVal + (parseFloat(cog.indTruckFare) || 0) + (parseFloat(cog.truckChangeFare) || 0) + (parseFloat(cog.slofCf) || 0)));
            const rebatePct = isChina
              ? 0
              : (cog.rebate !== undefined && cog.rebate !== '' ? cog.rebate : (cog.redate !== undefined && cog.redate !== '' ? cog.redate : '2.9'));
            const rebateVal = isChina
              ? 0
              : (cog.rebateAmount !== undefined && cog.rebateAmount !== '' ? (parseFloat(cog.rebateAmount) || 0) : (cog.redateAmount !== undefined && cog.redateAmount !== '' ? (parseFloat(cog.redateAmount) || 0) : ((billSum * (parseFloat(rebatePct) || 0)) / 100)));
            const netBillVal = isChina
              ? amountVal
              : (cog.netBill !== undefined && cog.netBill !== '' ? (parseFloat(cog.netBill) || 0) : (billSum - rebateVal));
            const qtyVal = parseFloat(cog.quantity) || 0;
            const rateKgVal = qtyVal ? (netBillVal / qtyVal) : 0;
            const rsToDollarVal = parseFloat(cog.rsToDollar) || 0;
            const rateKgUsdVal = isChina
              ? (qtyVal ? (amountVal / qtyVal) : 0)
              : (rsToDollarVal ? (rateKgVal / rsToDollarVal) : 0);
            const rateKgBdtVal = rateKgUsdVal * parsedNewRate;
            const cfExpVal = cog.cfOtherExpense !== undefined && cog.cfOtherExpense !== '' ? cog.cfOtherExpense : '9';
            const costingKgVal = rateKgBdtVal + (parseFloat(cfExpVal) || 0);

            const updatedCog = {
              ...cog,
              dollarRateBdt: String(newDollarRateRaw),
              rateKgBdt: rateKgBdtVal,
              costingKg: costingKgVal
            };

            cogDoc.data = encryptData(updatedCog);
            await cogDoc.save();
            updatedCogCount++;
          }

          if (updatedCogCount > 0) {
            invalidateMemoryCache('cost-of-goods');
            broadcastUpdate('cost-of-goods', 'update', { reason: 'lc_dollar_rate_update', lcNo: targetLcRaw, updatedCount: updatedCogCount });
            console.log(`[LCManagement] Synced dollarRateBdt (${newDollarRateRaw}) to ${updatedCogCount} CostOfGoods entries for LC ${targetLcRaw}`);
          }
        } catch (cogSyncErr) {
          console.error('[LCManagement] Error syncing dollar rate to CostOfGoods:', cogSyncErr);
        }
      }
    }

    res.json(result);
    checkLcExpiryNotifications().catch(err => console.error('[LCNotification] Error triggering check on update:', err));
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

// Mark LC as Done for Profit & Loss Assessment (Dashboard Widget)
apiRouter.patch('/api/lc-management/:id/pl-assessment-done', async (req, res) => {
  try {
    const user = req.session?.user;
    if (!user) {
      return res.status(401).json({ message: 'Authentication required' });
    }
    const roleLower = (user.role || '').toLowerCase().trim();
    const isAdmin = user.username === 'admin' || roleLower === 'admin' || roleLower === 'administrator' || roleLower === 'superadmin';
    if (!isAdmin && user.permissions?.dashboard && user.permissions.dashboard.plAssessmentLcs === false) {
      return res.status(403).json({ message: 'Access denied: P&L Assessment LCs permission is disabled' });
    }

    const existing = await LCManagement.findById(req.params.id);
    if (!existing) return res.status(404).json({ message: 'LC record not found' });

    const decrypted = decryptData(existing.data) || {};
    const updatedPayload = {
      ...decrypted,
      plAssessmentDone: true,
      plAssessmentDoneAt: new Date().toISOString(),
      plAssessmentDoneBy: user.name || user.username || 'System'
    };

    const encryptedData = encryptData(updatedPayload);
    const updatedRecord = await LCManagement.findByIdAndUpdate(
      req.params.id,
      { data: encryptedData },
      { returnDocument: 'after' }
    );
    const result = { ...updatedPayload, _id: updatedRecord._id, createdAt: updatedRecord.createdAt };
    invalidateMemoryCache('lc-management');
    broadcastUpdate('lc-management', 'update', { id: req.params.id, lc: result });
    req._broadcastDone = true;
    res.json(result);
  } catch (err) {
    console.error('Error marking LC P&L assessment done:', err);
    res.status(500).json({ message: err.message });
  }
});

// MetaData APIs (Generic Reference Values)
apiRouter.post('/api/metadata', async (req, res) => {
  try {
    const { category, ...rest } = req.body;
    if (!category) return res.status(400).json({ message: 'Category is required' });

    // Check if category + value already exists to prevent duplicates
    const newVal = (rest.value || '').toString().trim().toLowerCase();
    if (newVal) {
      const existing = await MetaData.find({ category });
      for (const rec of existing) {
        try {
          const dec = decryptData(rec.data);
          const exVal = (dec?.value || dec || '').toString().trim().toLowerCase();
          if (exVal === newVal) {
            return res.status(200).json({ ...dec, _id: rec._id, category: rec.category, createdAt: rec.createdAt });
          }
        } catch (e) { }
      }
    }

    const encryptedData = encryptData(rest);
    const newRecord = new MetaData({ category, data: encryptedData });
    const savedRecord = await newRecord.save();
    res.status(201).json({ ...rest, _id: savedRecord._id, category: savedRecord.category, createdAt: savedRecord.createdAt });
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

apiRouter.get('/api/metadata', async (req, res) => {
  try {
    const { category } = req.query;
    const filter = category ? { category } : {};
    const records = await MetaData.find(filter).sort({ createdAt: -1 });
    const decrypted = records.map(r => {
      const d = decryptData(r.data);
      return { ...d, _id: r._id, category: r.category, createdAt: r.createdAt };
    });
    res.json(decrypted);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

apiRouter.delete('/api/metadata', async (req, res) => {
  try {
    const { category, value } = req.query;
    if (!category || !value) return res.status(400).json({ message: 'Category and value required' });
    const targetVal = value.toString().trim().toLowerCase();
    if (category === 'certification' && targetVal === 'safta') {
      return res.status(400).json({ message: 'SAFTA is a permanent certification and cannot be deleted' });
    }
    const records = await MetaData.find({ category });
    let deletedCount = 0;
    for (const rec of records) {
      try {
        const dec = decryptData(rec.data);
        const val = (dec?.value || dec || '').toString().trim().toLowerCase();
        if (val === targetVal) {
          await MetaData.findByIdAndDelete(rec._id);
          deletedCount++;
        }
      } catch (e) { }
    }
    res.json({ message: `Deleted ${deletedCount} record(s)` });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

apiRouter.delete('/api/metadata/:id', async (req, res) => {
  try {
    const target = await MetaData.findById(req.params.id);
    if (!target) return res.status(404).json({ message: 'Record not found' });

    let targetVal = '';
    const category = target.category;
    try {
      const dec = decryptData(target.data);
      targetVal = (dec?.value || dec || '').toString().trim().toLowerCase();
    } catch (e) { }

    if (category === 'certification' && targetVal === 'safta') {
      return res.status(400).json({ message: 'SAFTA is a permanent certification and cannot be deleted' });
    }

    // Delete targeted record
    await MetaData.findByIdAndDelete(req.params.id);

    // Also purge all duplicates with identical category and value
    if (category && targetVal) {
      const duplicates = await MetaData.find({ category });
      for (const item of duplicates) {
        try {
          const dec = decryptData(item.data);
          const val = (dec?.value || dec || '').toString().trim().toLowerCase();
          if (val === targetVal) {
            await MetaData.findByIdAndDelete(item._id);
          }
        } catch (e) { }
      }
    }

    res.json({ message: 'Record deleted' });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

apiRouter.put('/api/metadata/:id', async (req, res) => {
  try {
    const { category, ...rest } = req.body;
    const encryptedData = encryptData(rest);
    const updated = await MetaData.findByIdAndUpdate(
      req.params.id,
      { category, data: encryptedData },
      { returnDocument: 'after' }
    );
    if (!updated) return res.status(404).json({ message: 'Record not found' });
    res.json({ ...rest, _id: updated._id, category: updated.category, createdAt: updated.createdAt });
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

apiRouter.get('/api/lc-management', async (req, res) => {
  try {
    const records = await LCManagement.find().sort({ createdAt: -1 });
    const decrypted = records.map(r => {
      const d = decryptData(r.data);
      return { ...d, _id: r._id, createdAt: r.createdAt };
    });
    res.json(decrypted);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// LC Gate Pass APIs
apiRouter.get('/api/lc-gp', async (req, res) => {
  try {
    const records = await LCGatePass.find().sort({ createdAt: -1 });
    const decrypted = records.map(r => {
      const d = decryptData(r.data);
      return { ...d, _id: r._id, createdAt: r.createdAt };
    });
    res.json(decrypted);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

apiRouter.post('/api/lc-gp', async (req, res) => {
  try {
    const encryptedData = encryptData(req.body);
    const newRecord = new LCGatePass({ data: encryptedData });
    const savedRecord = await newRecord.save();
    const result = { ...req.body, _id: savedRecord._id, createdAt: savedRecord.createdAt };
    broadcastUpdate('lc-gp', 'create', { id: savedRecord._id, gatePass: result });
    req._broadcastDone = true;
    res.status(201).json(result);
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

apiRouter.put('/api/lc-gp/:id', async (req, res) => {
  try {
    const encryptedData = encryptData(req.body);
    const updatedRecord = await LCGatePass.findByIdAndUpdate(req.params.id, { data: encryptedData }, { returnDocument: 'after' });
    if (!updatedRecord) return res.status(404).json({ message: 'Gate Pass record not found' });
    const result = { ...req.body, _id: updatedRecord._id, createdAt: updatedRecord.createdAt };
    broadcastUpdate('lc-gp', 'update', { id: req.params.id, gatePass: result });
    req._broadcastDone = true;
    res.json(result);
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

apiRouter.delete('/api/lc-gp/:id', async (req, res) => {
  try {
    const deletedRecord = await LCGatePass.findByIdAndDelete(req.params.id);
    if (!deletedRecord) return res.status(404).json({ message: 'Gate Pass record not found' });
    broadcastUpdate('lc-gp', 'delete', { id: req.params.id });
    req._broadcastDone = true;
    res.json({ message: 'Gate Pass record deleted' });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// LC Expense APIs
apiRouter.get('/api/lc-expenses', async (req, res) => {
  try {
    const records = await LCExpense.find().sort({ createdAt: -1 });
    const decrypted = records.map(r => {
      const d = decryptData(r.data);
      return { ...d, _id: r._id, createdAt: r.createdAt };
    });
    res.json(decrypted);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

apiRouter.post('/api/lc-expenses', async (req, res) => {
  try {
    const encryptedData = encryptData(req.body);
    const newRecord = new LCExpense({ data: encryptedData });
    const savedRecord = await newRecord.save();

    // Sync to cnf-payments if head is C&F Commission and it is a payment (not a bill)
    if (req.body.expenseHead === 'C&F Commission' && req.body.type !== 'bill') {
      try {
        const cnfs = await CnF.find();
        const targetName = String(req.body.cnfAgent || '').toLowerCase().trim();
        const matchedCnf = cnfs.map(c => {
          const d = decryptData(c.data);
          return { ...d, _id: c._id };
        }).find(c => String(c.name || '').toLowerCase().trim() === targetName);

        if (matchedCnf) {
          const paymentBody = {
            cnfId: matchedCnf._id.toString(),
            cnfName: matchedCnf.name,
            cnfType: matchedCnf.type,
            date: req.body.date || new Date().toISOString().split('T')[0],
            method: 'Other',
            amount: parseFloat(req.body.amount) || 0,
            discount: 0,
            reference: req.body.lcNo || '',
            remarks: req.body.remarks || 'Paid from LC Expense',
            lcExpenseId: savedRecord._id.toString(),
            status: 'Completed',
            entryBy: req.body.entryBy || req.session?.user?.username || 'admin',
            entryByName: req.body.entryByName || req.session?.user?.name || 'Admin',
            createdBy: req.body.createdBy || req.session?.user?.username || 'admin',
            createdRole: req.body.createdRole || req.session?.user?.role || 'admin',
            approvedBy: req.body.approvedBy || req.session?.user?.username || 'admin',
            approvedByName: req.body.approvedByName || req.session?.user?.name || 'Admin'
          };
          const encPayData = encryptData(paymentBody);
          const newPayRecord = new CnFPayment({ data: encPayData });
          await newPayRecord.save();
          broadcastUpdate('cnf-payments', 'create', { id: newPayRecord._id });
        }
      } catch (syncErr) {
        console.error('Error syncing C&F Payment on LCExpense POST:', syncErr);
      }
    }

    const result = { ...req.body, _id: savedRecord._id, createdAt: savedRecord.createdAt };
    broadcastUpdate('lc-expenses', 'create', { id: savedRecord._id, expense: result });
    req._broadcastDone = true;
    res.status(201).json(result);
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

apiRouter.put('/api/lc-expenses/:id', async (req, res) => {
  try {
    const encryptedData = encryptData(req.body);
    const updatedRecord = await LCExpense.findByIdAndUpdate(req.params.id, { data: encryptedData }, { returnDocument: 'after' });
    if (!updatedRecord) return res.status(404).json({ message: 'LC Expense record not found' });

    // Sync C&F Payment on LCExpense PUT
    try {
      const cnfPayments = await CnFPayment.find();
      const existingPay = cnfPayments.map(p => {
        const d = decryptData(p.data);
        return { ...d, _id: p._id };
      }).find(p => p.lcExpenseId === req.params.id);

      const isCnfCommPayment = req.body.expenseHead === 'C&F Commission' && req.body.type !== 'bill';

      if (existingPay) {
        if (isCnfCommPayment) {
          const cnfs = await CnF.find();
          const targetName = String(req.body.cnfAgent || '').toLowerCase().trim();
          const matchedCnf = cnfs.map(c => {
            const d = decryptData(c.data);
            return { ...d, _id: c._id };
          }).find(c => String(c.name || '').toLowerCase().trim() === targetName);

          const paymentBody = {
            cnfId: matchedCnf ? matchedCnf._id.toString() : existingPay.cnfId,
            cnfName: matchedCnf ? matchedCnf.name : existingPay.cnfName,
            cnfType: matchedCnf ? matchedCnf.type : existingPay.cnfType,
            date: req.body.date || new Date().toISOString().split('T')[0],
            method: 'Other',
            amount: parseFloat(req.body.amount) || 0,
            discount: 0,
            reference: req.body.lcNo || '',
            remarks: req.body.remarks || 'Paid from LC Expense',
            lcExpenseId: req.params.id,
            status: existingPay.status || 'Completed',
            entryBy: existingPay.entryBy || req.body.entryBy || req.session?.user?.username || 'admin',
            entryByName: existingPay.entryByName || req.body.entryByName || req.session?.user?.name || 'Admin',
            createdBy: existingPay.createdBy || req.body.createdBy || req.session?.user?.username || 'admin',
            createdRole: existingPay.createdRole || 'admin',
            approvedBy: existingPay.approvedBy || req.session?.user?.username || 'admin',
            approvedByName: existingPay.approvedByName || req.session?.user?.name || 'Admin'
          };
          const encPayData = encryptData(paymentBody);
          await CnFPayment.findByIdAndUpdate(existingPay._id, { data: encPayData });
          broadcastUpdate('cnf-payments', 'update', { id: existingPay._id });
        } else {
          await CnFPayment.findByIdAndDelete(existingPay._id);
          broadcastUpdate('cnf-payments', 'delete', { id: existingPay._id });
        }
      } else if (isCnfCommPayment) {
        const cnfs = await CnF.find();
        const targetName = String(req.body.cnfAgent || '').toLowerCase().trim();
        const matchedCnf = cnfs.map(c => {
          const d = decryptData(c.data);
          return { ...d, _id: c._id };
        }).find(c => String(c.name || '').toLowerCase().trim() === targetName);

        if (matchedCnf) {
          const paymentBody = {
            cnfId: matchedCnf._id.toString(),
            cnfName: matchedCnf.name,
            cnfType: matchedCnf.type,
            date: req.body.date || new Date().toISOString().split('T')[0],
            method: 'Other',
            amount: parseFloat(req.body.amount) || 0,
            discount: 0,
            reference: req.body.lcNo || '',
            remarks: req.body.remarks || 'Paid from LC Expense',
            lcExpenseId: req.params.id
          };
          const encPayData = encryptData(paymentBody);
          const newPayRecord = new CnFPayment({ data: encPayData });
          await newPayRecord.save();
          broadcastUpdate('cnf-payments', 'create', { id: newPayRecord._id });
        }
      }
    } catch (syncErr) {
      console.error('Error syncing C&F Payment on LCExpense PUT:', syncErr);
    }

    const result = { ...req.body, _id: updatedRecord._id, createdAt: updatedRecord.createdAt };
    broadcastUpdate('lc-expenses', 'update', { id: req.params.id, expense: result });
    req._broadcastDone = true;
    res.json(result);
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

apiRouter.delete('/api/lc-expenses/:id', async (req, res) => {
  try {
    const existingRecord = await LCExpense.findById(req.params.id);
    if (!existingRecord) return res.status(404).json({ message: 'LC Expense record not found' });

    let existingData = null;
    try {
      existingData = decryptData(existingRecord.data);
    } catch (e) { }

    const userSession = req.session.user;
    if (userSession) {
      const usernameLower = (userSession.username || '').toLowerCase().trim();
      const roleLower = (userSession.role || '').toLowerCase().trim();
      const isStrictAdmin = ['admin', 'superadmin'].includes(usernameLower) || ['admin', 'superadmin', 'administrator'].includes(roleLower);

      if (!isStrictAdmin) {
        if (existingData?.type === 'bill') {
          const resolvedPerms = await resolveUserPermissions(userSession.role, userSession.permissions);
          if (!resolvedPerms?.lcManagement?.deleteBill) {
            return res.status(403).json({ message: 'Forbidden: You do not have permission to delete bills' });
          }
        } else if (['incharge', 'lc manager', 'sales manager'].includes(roleLower)) {
          return res.status(403).json({ message: 'Forbidden: You do not have permission to delete LC expenses' });
        }
      }
    }

    const deletedRecord = await LCExpense.findByIdAndDelete(req.params.id);
    if (!deletedRecord) return res.status(404).json({ message: 'LC Expense record not found' });

    // Sync delete associated CnFPayment
    try {
      const cnfPayments = await CnFPayment.find();
      const existingPay = cnfPayments.map(p => {
        const d = decryptData(p.data);
        return { ...d, _id: p._id };
      }).find(p => p.lcExpenseId === req.params.id);

      if (existingPay) {
        await CnFPayment.findByIdAndDelete(existingPay._id);
        broadcastUpdate('cnf-payments', 'delete', { id: existingPay._id });
      }
    } catch (syncErr) {
      console.error('Error deleting C&F Payment on LCExpense DELETE:', syncErr);
    }

    broadcastUpdate('lc-expenses', 'delete', { id: req.params.id });
    req._broadcastDone = true;
    res.json({ message: 'LC Expense record deleted' });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// Margin Return APIs
apiRouter.get('/api/margin-returns', async (req, res) => {
  try {
    const records = await MarginReturn.find().sort({ createdAt: -1 });
    const decrypted = records.map(r => {
      const d = decryptData(r.data);
      return { ...d, _id: r._id, createdAt: r.createdAt };
    });
    res.json(decrypted);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

apiRouter.post('/api/margin-returns', async (req, res) => {
  try {
    const encryptedData = encryptData(req.body);
    const newRecord = new MarginReturn({ data: encryptedData });
    const savedRecord = await newRecord.save();
    const result = { ...req.body, _id: savedRecord._id, createdAt: savedRecord.createdAt };
    broadcastUpdate('margin-returns', 'create', { id: savedRecord._id, marginReturn: result });
    req._broadcastDone = true;
    res.status(201).json(result);
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

apiRouter.put('/api/margin-returns/:id', async (req, res) => {
  try {
    const encryptedData = encryptData(req.body);
    const updatedRecord = await MarginReturn.findByIdAndUpdate(req.params.id, { data: encryptedData }, { returnDocument: 'after' });
    if (!updatedRecord) return res.status(404).json({ message: 'Margin Return record not found' });
    const result = { ...req.body, _id: updatedRecord._id, createdAt: updatedRecord.createdAt };
    broadcastUpdate('margin-returns', 'update', { id: req.params.id, marginReturn: result });
    req._broadcastDone = true;
    res.json(result);
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

apiRouter.delete('/api/margin-returns/:id', async (req, res) => {
  try {
    const deletedRecord = await MarginReturn.findByIdAndDelete(req.params.id);
    if (!deletedRecord) return res.status(404).json({ message: 'Margin Return record not found' });
    broadcastUpdate('margin-returns', 'delete', { id: req.params.id });
    req._broadcastDone = true;
    res.json({ message: 'Margin Return record deleted' });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// PI APIs
apiRouter.post('/api/pi', async (req, res) => {
  try {
    const { piNumber, piNumbers } = req.body;
    const finalPiNum = (piNumber && piNumber.trim()) || (Array.isArray(piNumbers) && piNumbers.length > 0 ? piNumbers.join(', ') : undefined);
    const encryptedData = encryptData(req.body);
    const newRecord = new PI({
      piNumber: finalPiNum,
      data: encryptedData
    });
    const savedRecord = await newRecord.save();
    const result = { ...req.body, _id: savedRecord._id, createdAt: savedRecord.createdAt };
    broadcastUpdate('pi', 'create', { id: savedRecord._id, pi: result });
    req._broadcastDone = true;
    res.status(201).json(result);
  } catch (err) {
    if (err.code === 11000) {
      return res.status(400).json({ message: 'Duplicate PI Number detected! This number already exists in the system.' });
    }
    res.status(400).json({ message: err.message });
  }
});

apiRouter.delete('/api/pi/:id', async (req, res) => {
  try {
    const deletedRecord = await PI.findByIdAndDelete(req.params.id);
    if (!deletedRecord) return res.status(404).json({ message: 'PI record not found' });
    broadcastUpdate('pi', 'delete', { id: req.params.id });
    req._broadcastDone = true;
    res.json({ message: 'PI record deleted successfully' });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

apiRouter.put('/api/pi/:id', async (req, res) => {
  try {
    const { piNumber, piNumbers, revisions } = req.body;
    const finalPiNum = (piNumber && piNumber.trim()) || (Array.isArray(piNumbers) && piNumbers.length > 0 ? piNumbers.join(', ') : undefined);
    const encryptedData = encryptData(req.body);
    const updateData = { data: encryptedData };
    if (finalPiNum) updateData.piNumber = finalPiNum;

    const actualRevs = (revisions || []).filter(r => r.reviseNo !== 'Original PI');
    if (actualRevs.length > 0) {
      const lastRev = actualRevs[actualRevs.length - 1];
      const revDate = lastRev.createdAt || req.body.lastRevisedAt || new Date();
      updateData.createdAt = new Date(revDate);
    }

    const updatedRecord = await PI.findByIdAndUpdate(req.params.id, updateData, { returnDocument: 'after' });
    if (!updatedRecord) return res.status(404).json({ message: 'PI record not found' });
    const result = { ...req.body, _id: updatedRecord._id, createdAt: updatedRecord.createdAt };
    broadcastUpdate('pi', 'update', { id: req.params.id, pi: result });
    req._broadcastDone = true;
    res.json(result);
  } catch (err) {
    if (err.code === 11000) {
      return res.status(400).json({ message: 'Duplicate PI Number detected! This number already exists in the system.' });
    }
    res.status(400).json({ message: err.message });
  }
});

let inFlightPiFetch = null;

apiRouter.get('/api/pi', async (req, res) => {
  try {
    const noCache = req.query._nocache === 'true';
    if (!noCache && memoryCache.pi) {
      return res.json(memoryCache.pi);
    }
    if (!inFlightPiFetch) {
      inFlightPiFetch = (async () => {
        const records = await PI.find().sort({ createdAt: -1 }).lean();
        const decrypted = records.map(r => {
          const d = decryptData(r.data);
          const actualRevs = (d?.revisions || []).filter(rev => rev.reviseNo !== 'Original PI');
          let effectiveCreatedAt = r.createdAt;
          if (actualRevs.length > 0) {
            const lastRev = actualRevs[actualRevs.length - 1];
            effectiveCreatedAt = lastRev.createdAt || d.lastRevisedAt || lastRev.reviseDate || r.createdAt;
          }
          return {
            ...d,
            _id: r._id,
            createdAt: effectiveCreatedAt,
            originalCreatedAt: r.createdAt,
            piNumber: d?.piNumber || r.piNumber,
            piNumbers: d?.piNumbers || (d?.piNumber ? d.piNumber.split(',').map(s => s.trim()).filter(Boolean) : (r.piNumber ? r.piNumber.split(',').map(s => s.trim()).filter(Boolean) : []))
          };
        });
        memoryCache.pi = decrypted;
        return decrypted;
      })().finally(() => {
        inFlightPiFetch = null;
      });
    }
    const data = await inFlightPiFetch;
    res.json(data);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// Packing List APIs
apiRouter.post('/api/packing-lists', async (req, res) => {
  try {
    const { packingListNumber } = req.body;
    const encryptedData = encryptData(req.body);
    const newRecord = new PackingList({
      packingListNumber: packingListNumber ? packingListNumber.trim() : undefined,
      data: encryptedData
    });
    const savedRecord = await newRecord.save();
    const result = { ...req.body, _id: savedRecord._id, createdAt: savedRecord.createdAt };
    broadcastUpdate('packing-lists', 'create', { id: savedRecord._id, packingList: result });
    req._broadcastDone = true;
    res.status(201).json(result);
  } catch (err) {
    if (err.code === 11000) {
      return res.status(400).json({ message: 'Duplicate Packing List Number detected! This number already exists in the system.' });
    }
    res.status(400).json({ message: err.message });
  }
});

apiRouter.delete('/api/packing-lists/:id', async (req, res) => {
  try {
    const deletedRecord = await PackingList.findByIdAndDelete(req.params.id);
    if (!deletedRecord) return res.status(404).json({ message: 'Packing List record not found' });
    broadcastUpdate('packing-lists', 'delete', { id: req.params.id });
    req._broadcastDone = true;
    res.json({ message: 'Packing List record deleted' });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

apiRouter.put('/api/packing-lists/:id', async (req, res) => {
  try {
    const { packingListNumber } = req.body;
    const encryptedData = encryptData(req.body);
    const updateData = { data: encryptedData };
    if (packingListNumber) updateData.packingListNumber = packingListNumber.trim();

    const updatedRecord = await PackingList.findByIdAndUpdate(req.params.id, updateData, { returnDocument: 'after' });
    if (!updatedRecord) return res.status(404).json({ message: 'Packing List record not found' });
    const result = { ...req.body, _id: updatedRecord._id, createdAt: updatedRecord.createdAt };
    broadcastUpdate('packing-lists', 'update', { id: req.params.id, packingList: result });
    req._broadcastDone = true;
    res.json(result);
  } catch (err) {
    if (err.code === 11000) {
      return res.status(400).json({ message: 'Duplicate Packing List Number detected! This number already exists in the system.' });
    }
    res.status(400).json({ message: err.message });
  }
});

let inFlightPackingListFetch = null;

apiRouter.get('/api/packing-lists', async (req, res) => {
  try {
    const isFull = req.query.fullImage === 'true' || req.query.includeImage === 'true';
    const noCache = req.query._nocache === 'true';
    if (!noCache) {
      if (isFull && memoryCache.packingLists) {
        return res.json(memoryCache.packingLists);
      }
      if (!isFull && memoryCache.packingListsLightweight) {
        return res.json(memoryCache.packingListsLightweight);
      }
    }
    if (!inFlightPackingListFetch) {
      inFlightPackingListFetch = (async () => {
        const records = await PackingList.find().sort({ createdAt: -1 }).lean();
        const full = [];
        const light = [];
        records.forEach(r => {
          const d = decryptData(r.data);
          if (d) {
            const item = { ...d, _id: r._id, createdAt: r.createdAt };
            full.push(item);
            const lightItem = { ...item };
            if (lightItem.productsImage) {
              lightItem.hasImage = true;
              delete lightItem.productsImage;
            } else {
              lightItem.hasImage = false;
            }
            light.push(lightItem);
          }
        });
        memoryCache.packingLists = full;
        memoryCache.packingListsLightweight = light;
        return { full, light };
      })().finally(() => {
        inFlightPackingListFetch = null;
      });
    }
    const { full, light } = await inFlightPackingListFetch;
    res.json(isFull ? full : light);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// Single Packing List detail (for viewing/editing with full productsImage)
apiRouter.get('/api/packing-lists/:id', async (req, res) => {
  try {
    const record = await PackingList.findById(req.params.id);
    if (!record) return res.status(404).json({ message: 'Packing List record not found' });
    const decrypted = decryptData(record.data);
    res.json({ ...decrypted, _id: record._id, createdAt: record.createdAt });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// TR Setup APIs
apiRouter.post('/api/tr-setups', async (req, res) => {
  try {
    const encryptedData = encryptData(req.body);
    const newRecord = new TRSetup({ data: encryptedData });
    const savedRecord = await newRecord.save();
    res.status(201).json({ ...req.body, _id: savedRecord._id, createdAt: savedRecord.createdAt });
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

apiRouter.delete('/api/tr-setups/:id', async (req, res) => {
  try {
    const deletedRecord = await TRSetup.findByIdAndDelete(req.params.id);
    if (!deletedRecord) return res.status(404).json({ message: 'TR Setup record not found' });
    res.json({ message: 'TR Setup record deleted' });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

apiRouter.put('/api/tr-setups/:id', async (req, res) => {
  try {
    const encryptedData = encryptData(req.body);
    const updatedRecord = await TRSetup.findByIdAndUpdate(req.params.id, { data: encryptedData }, { returnDocument: 'after' });
    if (!updatedRecord) return res.status(404).json({ message: 'TR Setup record not found' });
    res.json({ ...req.body, _id: updatedRecord._id, createdAt: updatedRecord.createdAt });
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

apiRouter.get('/api/tr-setups', async (req, res) => {
  try {
    const records = await TRSetup.find().sort({ createdAt: -1 });
    const decrypted = records.map(r => {
      const d = decryptData(r.data);
      return { ...d, _id: r._id, createdAt: r.createdAt };
    });
    res.json(decrypted);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});


// Function to generate random password
const generatePassword = (length = 10) => {
  return generateStrongPassword(length);
};

// Employee APIs
apiRouter.post('/api/employees', verifyPermission('employees', 'add'), async (req, res) => {
  try {
    const userSession = req.session.user;
    if (userSession && (userSession.role || '').toLowerCase() === 'accounts manager') {
      return res.status(403).json({ message: 'Forbidden: Accounts manager cannot add employees' });
    }
    const employeeData = req.body; // Already decrypted by securityMiddleware
    const { role } = employeeData;
    const resolvedRole = await resolveRoleToStore(role);
    employeeData.role = resolvedRole;
    const empRole = resolvedRole ? resolvedRole.toLowerCase() : 'staff';

    // Auto-generate ID logic
    const prefix = empRole === 'admin' ? 'A-' : 'E-';
    const allEmployees = await Employee.find();

    let maxIdNum = 1000;
    for (const emp of allEmployees) {
      try {
        let d = decryptData(emp.data);
        // Fallback for double-encrypted in loop
        if (d && d.data && typeof d.data === 'string' && !d.employeeId) {
          try { d = decryptData(d.data); } catch (e) { }
        }
        if (d.employeeId && d.employeeId.startsWith(prefix)) {
          const numPart = parseInt(d.employeeId.substring(2));
          if (!isNaN(numPart) && numPart > maxIdNum) {
            maxIdNum = numPart;
          }
        }
      } catch (e) { }
    }

    const newEmployeeId = `${prefix}${maxIdNum + 1}`;
    employeeData.employeeId = newEmployeeId;

    const existingUser = await User.findOne({ username: newEmployeeId });
    if (existingUser) {
      return res.status(400).json({ message: 'Auto-generated Employee ID already exists as a username' });
    }

    const plainPassword = generatePassword();
    const hashedPassword = await hashPassword(plainPassword);

    const newUser = new User({
      username: newEmployeeId,
      password: hashedPassword,
      role: empRole,
      email: (employeeData.email || '').trim(),
      phone: (employeeData.phone || '').trim(),
      name: (employeeData.name || '').trim() || null
    });
    await newUser.save();

    employeeData.password = plainPassword;
    const encryptedData = encryptData(employeeData);

    const newEmployee = new Employee({ data: encryptedData });
    const savedEmployee = await newEmployee.save();

    res.status(201).json({
      ...employeeData,
      _id: savedEmployee._id,
      createdAt: savedEmployee.createdAt,
      plainPassword
    });
  } catch (err) {
    console.error('Error creating employee:', err);
    res.status(400).json({ message: err.message });
  }
});

apiRouter.delete('/api/employees/:id', verifyPermission('employees', 'delete'), async (req, res) => {
  try {
    const userSession = req.session.user;
    if (userSession && ['incharge', 'accounts manager'].includes((userSession.role || '').toLowerCase())) {
      return res.status(403).json({ message: 'Forbidden: You do not have permission to delete employees' });
    }

    const employee = await Employee.findById(req.params.id);
    if (!employee) return res.status(404).json({ message: 'Employee not found' });

    let d = decryptData(employee.data);
    // Fallback for double-encrypted in delete
    if (d && d.data && typeof d.data === 'string' && !d.employeeId) {
      try { d = decryptData(d.data); } catch (e) { }
    }
    const { employeeId } = d;

    // Delete associated User record
    await User.findOneAndDelete({ username: employeeId });

    await Employee.findByIdAndDelete(req.params.id);
    res.json({ message: 'Employee and associated user account deleted' });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

apiRouter.put('/api/employees/:id', verifyPermission('employees', 'edit'), async (req, res) => {
  try {
    const userSession = req.session.user;
    if (userSession && (userSession.role || '').toLowerCase() === 'accounts manager') {
      return res.status(403).json({ message: 'Forbidden: Accounts manager cannot edit employees' });
    }
    const oldEmployee = await Employee.findById(req.params.id);
    if (!oldEmployee) return res.status(404).json({ message: 'Employee not found' });

    let oldDec = decryptData(oldEmployee.data);
    // Fallback for double-encrypted in old record
    if (oldDec && oldDec.data && typeof oldDec.data === 'string' && !oldDec.employeeId) {
      try { oldDec = decryptData(oldDec.data); } catch (e) { }
    }
    const { employeeId: oldId } = oldDec;

    const employeeData = req.body; // Already decrypted by securityMiddleware
    const { employeeId: newId, role } = employeeData;

    // Preserve permissions if they were not supplied in the request body
    if (!employeeData.hasOwnProperty('permissions') && oldDec.hasOwnProperty('permissions')) {
      employeeData.permissions = oldDec.permissions;
    }

    const resolvedRole = await resolveRoleToStore(role);
    employeeData.role = resolvedRole;

    if (userSession && (userSession.role || '').toLowerCase() === 'incharge') {
      const oldResolvedRole = await resolveRoleToStore(oldDec.role);
      if (resolvedRole && oldResolvedRole && resolvedRole.toLowerCase() !== oldResolvedRole.toLowerCase()) {
        return res.status(403).json({ message: 'Forbidden: Incharge users cannot edit employee roles' });
      }
    }

    const user = await User.findOne({ username: oldId });
    if (user) {
      user.username = newId;
      if (resolvedRole) user.role = resolvedRole.toLowerCase();
      if (employeeData.email !== undefined) user.email = (employeeData.email || '').trim();
      if (employeeData.phone !== undefined) user.phone = (employeeData.phone || '').trim();
      if (employeeData.name !== undefined) user.name = (employeeData.name || '').trim() || null;
      await user.save();
    }

    const encryptedData = encryptData(employeeData);
    const updatedEmployee = await Employee.findByIdAndUpdate(req.params.id, { data: encryptedData }, { returnDocument: 'after' });
    res.json({ ...employeeData, _id: updatedEmployee._id, createdAt: updatedEmployee.createdAt });
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

apiRouter.post('/api/employees/:id/reset-password', async (req, res) => {
  try {
    const userSession = req.session.user;
    if (!userSession) return res.status(401).json({ message: 'Unauthorized' });

    const isAdminUser = userSession.username === 'admin';
    const isAdminRole = (userSession.role || '').toLowerCase() === 'admin';
    if (!isAdminUser && !isAdminRole) {
      return res.status(403).json({ message: 'Forbidden: Only admins can reset passwords' });
    }

    const employee = await Employee.findById(req.params.id);
    if (!employee) return res.status(404).json({ message: 'Employee not found' });

    let d = decryptData(employee.data);
    if (d && d.data && typeof d.data === 'string' && !d.employeeId) {
      try { d = decryptData(d.data); } catch (e) { }
    }
    const { employeeId } = d;

    const user = await User.findOne({ username: employeeId });
    if (!user) return res.status(404).json({ message: 'User account not found' });

    const newPassword = generatePassword();
    const hashedPassword = await hashPassword(newPassword);

    user.password = hashedPassword;
    await user.save();

    res.json({ success: true, newPassword });
  } catch (err) {
    console.error('Password reset error:', err);
    res.status(500).json({ message: 'Server error during password reset' });
  }
});

apiRouter.post('/api/employees/:id/change-password', async (req, res) => {
  try {
    const userSession = req.session.user;
    if (!userSession) return res.status(401).json({ message: 'Unauthorized' });

    const isAdminUser = userSession.username === 'admin';
    const isAdminRole = (userSession.role || '').toLowerCase() === 'admin';
    if (!isAdminUser && !isAdminRole) {
      return res.status(403).json({ message: 'Forbidden: Only admins can change passwords' });
    }

    const employee = await Employee.findById(req.params.id);
    if (!employee) return res.status(404).json({ message: 'Employee not found' });

    let d = decryptData(employee.data);
    if (d && d.data && typeof d.data === 'string' && !d.employeeId) {
      try { d = decryptData(d.data); } catch (e) { }
    }
    const { employeeId } = d;

    const user = await User.findOne({ username: employeeId });
    if (!user) return res.status(404).json({ message: 'User account not found' });

    const { newPassword } = req.body;
    const policyCheck = validatePasswordPolicy(newPassword);
    if (!policyCheck.valid) {
      return res.status(400).json({ message: policyCheck.message });
    }

    const hashedPassword = await hashPassword(newPassword);
    user.password = hashedPassword;
    await user.save();

    res.json({ success: true, message: 'Password changed successfully' });
  } catch (err) {
    console.error('Password change error:', err);
    res.status(500).json({ message: 'Server error during password change' });
  }
});

apiRouter.get('/api/employees', async (req, res) => {
  const user = req.session.user;
  if (!user) return res.status(401).json({ message: 'Unauthorized' });

  const isAdmin = user.username === 'admin' || (user.role || '').toLowerCase() === 'admin';
  let hasFullEmployeePerm = isAdmin;
  if (!hasFullEmployeePerm) {
    try {
      const resolvedPerms = await resolveUserPermissions(user.role, user.permissions);
      hasFullEmployeePerm = !!(resolvedPerms && resolvedPerms['employees'] && resolvedPerms['employees']['view']);
    } catch (e) {
      hasFullEmployeePerm = false;
    }
  }

  const isLightweight = req.query.lightweight === 'true' || req.query.dropdown === 'true';
  const includeFullPhoto = req.query.fullPhoto === 'true';

  try {
    const records = await Employee.find().sort({ createdAt: -1 });

    // In lightweight dropdown mode, return immediately without loading heavy base64 user photos
    if (isLightweight) {
      const lightList = records.map(r => {
        let d = decryptData(r.data);
        if (d && d.data && typeof d.data === 'string' && !d.employeeId) {
          try { d = decryptData(d.data); } catch (e) { }
        }
        return {
          _id: r._id,
          employeeId: d?.employeeId || '',
          name: d?.name || d?.fullName || d?.username || '',
          role: d?.role || '',
          designation: d?.designation || '',
          department: d?.department || '',
          phone: d?.phone || '',
          email: d?.email || '',
          status: d?.status || 'Active'
        };
      });
      return res.json(lightList);
    }

    // Fetch user profile photos, avatar photos, email, and MFA summary to attach
    const allUsers = await User.find({}, 'username email profilePhoto avatarPhoto mfa.enabled mfa.methods mfa.preferredMethod');
    const userPhotoMap = {};
    const userAvatarMap = {};
    const userEmailMap = {};
    const userMfaMap = {};
    allUsers.forEach(u => {
      if (u.username) {
        if (u.profilePhoto) userPhotoMap[u.username] = u.profilePhoto;
        if (u.avatarPhoto) userAvatarMap[u.username] = u.avatarPhoto;
        if (u.email) userEmailMap[u.username] = u.email;
        userMfaMap[u.username] = {
          enabled: Boolean(u.mfa?.enabled),
          methods: {
            totp: Boolean(u.mfa?.methods?.totp),
            email: Boolean(u.mfa?.methods?.email)
          },
          preferredMethod: u.mfa?.preferredMethod || 'totp'
        };
      }
    });

    const decrypted = await Promise.all(records.map(async (r) => {
      let d = decryptData(r.data);
      // Fallback for double-encrypted
      if (d && d.data && typeof d.data === 'string' && !d.employeeId) {
        try { d = decryptData(d.data); } catch (e) { }
      }
      if (d && d.role) {
        d.role = await resolveRoleToDisplay(d.role);
      }
      const rawFullPhoto = (d && d.employeeId && userPhotoMap[d.employeeId]) || d?.profilePhoto || null;
      const avatarPhoto = (d && d.employeeId && userAvatarMap[d.employeeId]) || d?.avatarPhoto || null;
      const resolvedEmail = (d?.email && String(d.email).trim()) || (d && d.employeeId && userEmailMap[d.employeeId]) || '';
      const mfaStatus = (d && d.employeeId && userMfaMap[d.employeeId]) || {
        enabled: false,
        methods: { totp: false, email: false },
        preferredMethod: 'totp'
      };

      // profilePhoto holds the full-resolution uncropped portrait; avatarPhoto holds the circular avatar
      const profilePhoto = rawFullPhoto;

      if (!hasFullEmployeePerm) {
        return {
          _id: r._id,
          employeeId: d?.employeeId || '',
          name: d?.name || '',
          nameEn: d?.nameEn || '',
          firstName: d?.firstName || '',
          fullName: d?.fullName || '',
          username: d?.username || '',
          role: d?.role || '',
          designation: d?.designation || '',
          department: d?.department || '',
          email: resolvedEmail,
          profilePhoto,
          avatarPhoto
        };
      }

      return { ...d, email: resolvedEmail, _id: r._id, createdAt: r.createdAt, profilePhoto, avatarPhoto, mfaStatus };
    }));
    res.json(decrypted);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// Single employee detail query (includes full-resolution photo on demand)
apiRouter.get('/api/employees/:id', async (req, res) => {
  const user = req.session?.user;
  if (!user) return res.status(401).json({ message: 'Unauthorized' });
  try {
    const employee = await Employee.findById(req.params.id);
    if (!employee) return res.status(404).json({ message: 'Employee not found' });
    let d = decryptData(employee.data);
    if (d && d.data && typeof d.data === 'string' && !d.employeeId) {
      try { d = decryptData(d.data); } catch (e) { }
    }
    if (d && d.role) {
      d.role = await resolveRoleToDisplay(d.role);
    }
    const userDoc = d?.employeeId ? await User.findOne({ username: d.employeeId }, 'profilePhoto avatarPhoto') : null;
    const profilePhoto = userDoc?.profilePhoto || d?.profilePhoto || null;
    const avatarPhoto = userDoc?.avatarPhoto || d?.avatarPhoto || null;
    res.json({ ...d, _id: employee._id, createdAt: employee.createdAt, profilePhoto, avatarPhoto });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// Upload / update photo for a specific employee
apiRouter.post('/api/employees/:id/photo', verifyPermission('employees', 'edit'), async (req, res) => {
  try {
    const { id } = req.params;
    const { photo } = req.body; // base64 data URL string or null

    const employee = await Employee.findById(id);
    if (!employee) {
      return res.status(404).json({ message: 'Employee not found' });
    }

    let decrypted = decryptData(employee.data);
    if (decrypted && decrypted.data && typeof decrypted.data === 'string' && !decrypted.employeeId) {
      try { decrypted = decryptData(decrypted.data); } catch (e) { }
    }

    decrypted.profilePhoto = photo || null;
    employee.data = encryptData(decrypted);
    await employee.save();

    // Also sync to User document if an account exists for this employeeId
    if (decrypted.employeeId) {
      await User.findOneAndUpdate(
        { username: decrypted.employeeId },
        { profilePhoto: photo || null }
      );
    }

    res.json({ success: true, profilePhoto: photo || null });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// Helper: Resolve authoritative email for a user.
// For employee accounts, Employee.data.email is the source of truth (syncing User.email if stale);
// for the built-in admin account, User.email is used directly.
const resolveUserEmail = async (user) => {
  if (!user) return '';
  const direct = normalizeEmail(user.email || '');
  if (user.username === 'admin') {
    return isValidEmail(direct) ? direct : '';
  }

  try {
    const employees = await Employee.find();
    for (const emp of employees) {
      let d = decryptData(emp.data);
      if (d && d.data && typeof d.data === 'string' && !d.employeeId) {
        try { d = decryptData(d.data); } catch (_) { }
      }
      if (d && d.employeeId === user.username) {
        const empEmail = normalizeEmail(d.email || '');
        if (isValidEmail(empEmail)) {
          if (empEmail !== direct) {
            await User.updateOne({ _id: user._id }, { $set: { email: empEmail } }).catch(() => { });
          }
          return empEmail;
        }
        break;
      }
    }
  } catch (e) {
    console.error('Error resolving employee email:', e);
  }
  return isValidEmail(direct) ? direct : '';
};

// Helper: Sync newly verified email back to encrypted Employee record
const syncUserEmailToEmployee = async (username, email) => {
  if (!username || username === 'admin' || !isValidEmail(email)) return;
  try {
    const employees = await Employee.find();
    for (const emp of employees) {
      let d = decryptData(emp.data);
      if (d && d.data && typeof d.data === 'string' && !d.employeeId) {
        try { d = decryptData(d.data); } catch (_) { }
      }
      if (d && d.employeeId === username) {
        d.email = normalizeEmail(email);
        emp.data = encryptData(d);
        await emp.save();
        break;
      }
    }
  } catch (e) {
    console.error('Error syncing email to employee record:', e);
  }
};

// Helper: Build full user login profile & verify account is active and permitted to log in
const buildUserLoginContext = async (user) => {
  const username = user.username;
  let displayName = username === 'admin' ? 'Administrator' : username;
  let permissions = null;
  let userDesignation = '';
  let userDepartment = '';
  let userEmployeeId = username === 'admin' ? 'ADMIN-001' : username;
  let userEmail = normalizeEmail(user.email || '');

  let matchedEmployeeRole = null;
  if (username === 'admin') {
    userDesignation = user.designation || 'System Administrator';
    userDepartment = user.department || 'Management';
    if (user.name) displayName = user.name;
  } else {
    const empMatch = await findEmployeeRecordForSessionUser({ username });
    let isInactive = false;
    if (empMatch && empMatch.decryptedEmp) {
      const decrypted = empMatch.decryptedEmp;
      displayName = decrypted.name || displayName;
      permissions = decrypted.permissions || null;
      matchedEmployeeRole = decrypted.role || null;
      userDesignation = decrypted.designation || '';
      userDepartment = decrypted.department || '';
      userEmployeeId = decrypted.employeeId || username;
      if (isValidEmail(decrypted.email)) {
        userEmail = normalizeEmail(decrypted.email);
        if (normalizeEmail(user.email || '') !== userEmail) {
          User.updateOne({ _id: user._id }, { $set: { email: userEmail } }).catch(() => { });
        }
      }
      if (decrypted.status === 'Inactive') {
        isInactive = true;
      }
    }
    if (isInactive) {
      return {
        blocked: true,
        status: 403,
        message: 'Your account is deactivated. Please contact your system administrator.'
      };
    }
  }

  const effectiveRoleForLogin = matchedEmployeeRole || user.role;
  const displayRole = await resolveRoleToDisplay(effectiveRoleForLogin);
  if ((displayRole || '').toLowerCase() === 'general staff') {
    return {
      blocked: true,
      status: 403,
      message: 'Access denied. General staff are not allowed to log in to this system.'
    };
  }

  const resolvedPerms = username === 'admin' ? null : await resolveUserPermissions(effectiveRoleForLogin, permissions);

  return {
    blocked: false,
    email: userEmail,
    userData: {
      id: user._id,
      username: user.username,
      employeeId: userEmployeeId,
      role: displayRole,
      name: displayName,
      email: userEmail,
      designation: userDesignation,
      department: userDepartment,
      permissions: resolvedPerms,
      avatarPhoto: user.avatarPhoto || null
    }
  };
};

// Helper: Regenerate session and issue anti-hijacking bindings AFTER MFA succeeds
const finalizeAuthenticatedSession = async (req, user, userData, rememberMe) => {
  await new Promise((resolve, reject) => {
    req.session.regenerate((err) => {
      if (err) return reject(err);
      resolve();
    });
  });

  const clientIp = getClientIp(req);
  const userAgent = req.headers['user-agent'] || 'unknown';
  const sessionToken = generateSessionToken();

  req.session.user = userData;
  req.session.clientIp = clientIp;
  req.session.ipSubnet = getIpSubnet(clientIp);
  req.session.userAgent = userAgent;
  req.session.sessionToken = sessionToken;
  req.session.fingerprint = generateSessionFingerprint(req);
  req.session.createdAt = Date.now();
  req.session.lastActivity = Date.now();
  req.session.mfaVerifiedAt = Date.now();

  const isRemember = rememberMe === true || rememberMe === 'true';
  req.session.rememberMe = isRemember;

  if (isRemember) {
    req.session.cookie.maxAge = 30 * 24 * 60 * 60 * 1000; // 30 days persistent cookie
  } else {
    req.session.cookie.expires = false;
    req.session.cookie.maxAge = null; // Session-only cookie
  }

  await new Promise((resolve, reject) => {
    req.session.save((err) => {
      if (err) return reject(err);
      resolve();
    });
  });

  tokenToSessionIdCache.set(sessionToken, req.sessionID);

  return {
    success: true,
    user: userData,
    rememberMe: isRemember,
    sessionToken,
    sessionId: req.sessionID
  };
};

// Authentication APIs (Mandatory 2-Step MFA for All Users)
apiRouter.post('/api/auth/login', authIpBurstLimiter, loginLimiter, async (req, res) => {
  try {
    const { username, password, rememberMe } = req.body || {};
    if (typeof username !== 'string' || typeof password !== 'string' || !username.trim() || !password) {
      return res.status(400).json({ message: 'Invalid username or password' });
    }
    const cleanUsername = username.trim();

    // Find user
    const user = await User.findOne({ username: cleanUsername });
    if (!user) {
      return res.status(401).json({ message: 'Invalid username or password' });
    }

    // Verify password (supports bcrypt and legacy SHA-256 with auto-upgrade)
    const isPasswordValid = await verifyPassword(password, user.password, user);
    if (!isPasswordValid) {
      return res.status(401).json({ message: 'Invalid username or password' });
    }

    // Validate employee status & role before issuing MFA challenge
    const loginCtx = await buildUserLoginContext(user);
    if (loginCtx.blocked) {
      return res.status(loginCtx.status || 403).json({ message: loginCtx.message });
    }

    // Check account-level MFA lockout (blocks challenge-cycling brute-force attacks)
    const lockout = await checkMfaVerifyLockout(user.username);
    if (lockout.locked) {
      return res.status(429).json({
        message: lockout.message,
        code: 'MFA_ACCOUNT_LOCKED',
        retryAfterSeconds: lockout.retryAfterSeconds
      });
    }

    const resolvedEmail = loginCtx.email || (await resolveUserEmail(user));
    const mfaStatus = getSafeMfaStatus(user, resolvedEmail);
    const clientIp = getClientIp(req);
    const userAgent = req.headers['user-agent'] || 'unknown';
    const isRemember = rememberMe === true || rememberMe === 'true';
    const { token: mfaToken, tokenHash } = generateMfaToken();

    // Case 1: User already enrolled in MFA -> issue verification challenge
    if (mfaStatus.enabled) {
      const challenge = new MfaChallenge({
        tokenHash,
        mode: 'verify',
        userId: user._id,
        username: user.username,
        rememberMe: isRemember,
        clientIp,
        userAgent,
        expiresAt: new Date(Date.now() + CHALLENGE_VERIFY_TTL_MS)
      });

      let emailSent = false;
      let emailError = '';
      let resendCooldownSeconds = 0;

      // Automatically send Email OTP if Email is the user's preferred (or only) method
      if (mfaStatus.preferredMethod === 'email') {
        if (isValidEmail(resolvedEmail)) {
          const slot = await acquireOtpSendSlot({
            username: user.username,
            email: resolvedEmail,
            ip: clientIp
          });

          if (!slot.allowed) {
            resendCooldownSeconds = slot.retryAfterSeconds;
            // Atomically transfer any unexpired, unexhausted Email OTP (preserving attempts so login loops cannot reset attempts!)
            const recentChallenge = await MfaChallenge.findOneAndDelete(
              {
                userId: user._id,
                mode: 'verify',
                emailOtpHash: { $ne: null },
                emailOtpExpiresAt: { $gt: new Date() },
                attempts: { $lt: MAX_CHALLENGE_ATTEMPTS }
              },
              { sort: { createdAt: -1 } }
            );

            if (recentChallenge) {
              challenge.emailTarget = recentChallenge.emailTarget || resolvedEmail;
              challenge.emailOtpHash = recentChallenge.emailOtpHash;
              challenge.emailOtpExpiresAt = recentChallenge.emailOtpExpiresAt;
              challenge.lastEmailSentAt = recentChallenge.lastEmailSentAt || new Date();
              challenge.attempts = recentChallenge.attempts || 0;
              challenge.resendCount = recentChallenge.resendCount || 1;
            }

            emailError = slot.code === 'OTP_COOLDOWN' && recentChallenge
              ? `A verification code was recently sent to ${mfaStatus.maskedEmail}. Please enter that code or wait ${slot.retryAfterSeconds}s to resend.`
              : slot.message;
          } else {
            try {
              const otp = generateNumericOtp(6);
              await sendMfaOtpEmail({
                to: resolvedEmail,
                name: loginCtx.userData.name || user.username,
                otp,
                ipAddress: clientIp,
                userAgent,
                purpose: 'login'
              });
              // Burn any older verify challenges for this user so only the latest OTP is valid
              await MfaChallenge.deleteMany({ userId: user._id, mode: 'verify' }).catch(() => { });
              challenge.emailTarget = resolvedEmail;
              challenge.emailOtpHash = hashSecretValue(otp);
              challenge.emailOtpExpiresAt = new Date(Date.now() + EMAIL_OTP_TTL_MS);
              challenge.lastEmailSentAt = new Date();
              challenge.resendCount = 1;
              emailSent = true;
              resendCooldownSeconds = slot.cooldownSeconds;
            } catch (mailErr) {
              await slot.releaseOnFailure();
              console.error('[Login MFA] Failed to auto-send Email OTP:', mailErr.message);
              emailError = mailErr.code === 'SMTP_NOT_CONFIGURED'
                ? mailErr.message
                : 'Could not send email verification code automatically. You can try resending, switch to Google Authenticator, or use a recovery code.';
            }
          }
        } else {
          emailError = 'No valid email address is configured for this account.';
        }
      }

      await challenge.save();

      return res.json({
        success: true,
        mfaRequired: true,
        mfaMode: 'verify',
        mfaToken,
        preferredMethod: mfaStatus.preferredMethod,
        availableMethods: mfaStatus.availableMethods,
        maskedEmail: mfaStatus.maskedEmail,
        emailSent,
        emailError,
        resendCooldownSeconds,
        smtpConfigured: isSmtpConfigured(),
        userPreview: {
          username: user.username,
          name: loginCtx.userData.name
        }
      });
    }

    // Case 2: Mandatory first-login MFA enrollment for users who have not set up MFA yet
    const challenge = new MfaChallenge({
      tokenHash,
      mode: 'enroll',
      userId: user._id,
      username: user.username,
      rememberMe: isRemember,
      clientIp,
      userAgent,
      expiresAt: new Date(Date.now() + CHALLENGE_ENROLL_TTL_MS)
    });
    await challenge.save();

    return res.json({
      success: true,
      mfaRequired: true,
      mfaMode: 'enroll',
      mfaToken,
      smtpConfigured: isSmtpConfigured(),
      userPreview: {
        username: user.username,
        name: loginCtx.userData.name,
        email: resolvedEmail,
        maskedEmail: maskEmail(resolvedEmail),
        hasEmail: isValidEmail(resolvedEmail)
      }
    });
  } catch (err) {
    console.error('Login error:', err);
    res.status(500).json({ message: 'Server error during login' });
  }
});

// Check Session Status
apiRouter.get('/api/auth/check', async (req, res) => {
  if (req.session.user) {
    // Reject legacy pre-MFA sessions that never completed 2FA
    if (!req.session.mfaVerifiedAt) {
      req.session.destroy(() => { });
      res.clearCookie('erp_session', { path: '/' });
      return res.status(401).json({
        authenticated: false,
        message: 'Two-factor verification required. Please log in again.',
        code: 'MFA_REQUIRED'
      });
    }

    try {
      const userRecord = await User.findOne({ username: req.session.user.username });
      if (userRecord) {
        // If MFA was reset or disabled on this account, force re-authentication & mandatory MFA setup
        if (!userRecord.mfa?.enabled) {
          req.session.destroy(() => { });
          res.clearCookie('erp_session', { path: '/' });
          return res.status(401).json({
            authenticated: false,
            message: 'Two-factor authentication setup required. Please log in again.',
            code: 'MFA_REQUIRED'
          });
        }
        req.session.user.avatarPhoto = userRecord.avatarPhoto || null;
        if ('profilePhoto' in req.session.user) {
          delete req.session.user.profilePhoto;
        }
      } else {
        // User explicitly deleted from database
        req.session.destroy();
        return res.status(401).json({ authenticated: false, message: 'User no longer exists' });
      }

      // Check if user has admin privileges (either by username, user record role, or session role)
      const isAdmin = req.session.user.username === 'admin' ||
        (userRecord && (userRecord.role || '').toLowerCase() === 'admin') ||
        (req.session.user.role || '').toLowerCase() === 'admin';

      // Ensure anti-hijacking session token exists on active session
      if (!req.session.sessionToken) {
        req.session.sessionToken = generateSessionToken();
      }

      if (isAdmin) {
        req.session.user.role = 'Admin';
        req.session.user.name = userRecord?.name || req.session.user.name || 'Administrator';
        req.session.user.email = userRecord?.email || req.session.user.email || '';
        req.session.user.designation = userRecord?.designation || req.session.user.designation || 'System Administrator';
        req.session.user.department = userRecord?.department || req.session.user.department || 'Management';
        req.session.user.employeeId = 'ADMIN-001';
        return res.json({
          authenticated: true,
          user: req.session.user,
          rememberMe: !!req.session.rememberMe,
          sessionToken: req.session.sessionToken,
          sessionId: req.sessionID
        });
      }

      // Match employee record case-insensitively (since employeeId is encrypted in data)
      const empMatch = await findEmployeeRecordForSessionUser(req.session.user);
      const matchedEmployee = empMatch?.matchedEmployee || null;
      const decryptedEmp = empMatch?.decryptedEmp || null;

      // If employee is deactivated, destroy session
      if (matchedEmployee && decryptedEmp && decryptedEmp.status === 'Inactive') {
        req.session.destroy();
        return res.status(403).json({ authenticated: false, message: 'Account deactivated' });
      }

      // Update session with fresh details if employee record was matched
      if (matchedEmployee && decryptedEmp) {
        const displayRole = await resolveRoleToDisplay(decryptedEmp.role);
        req.session.user.role = displayRole;
        req.session.user.name = decryptedEmp.name || req.session.user.name;
        req.session.user.email = decryptedEmp.email || userRecord?.email || req.session.user.email || '';
        req.session.user.designation = decryptedEmp.designation || '';
        req.session.user.department = decryptedEmp.department || '';
        req.session.user.employeeId = decryptedEmp.employeeId || req.session.user.username;
        req.session.user.permissions = await resolveUserPermissions(decryptedEmp.role, decryptedEmp.permissions);
      }

      res.json({
        authenticated: true,
        user: req.session.user,
        rememberMe: !!req.session.rememberMe,
        sessionToken: req.session.sessionToken,
        sessionId: req.sessionID
      });
    } catch (err) {
      console.error('Session check error:', err);
      // Fallback to existing session user if DB lookup fails
      res.json({
        authenticated: true,
        user: req.session.user,
        rememberMe: !!req.session.rememberMe,
        sessionToken: req.session?.sessionToken,
        sessionId: req.sessionID
      });
    }
  } else {
    res.status(401).json({
      authenticated: false,
      message: 'Not authenticated'
    });
  }
});

apiRouter.get('/api/profile', async (req, res) => {
  try {
    const user = req.session.user;
    if (!user) return res.status(401).json({ message: 'Unauthorized' });

    if (user.username === 'admin') {
      const adminUserRecord = await User.findOne({ username: 'admin' });
      const phoneVal = (adminUserRecord?.phone && !adminUserRecord.phone.includes('X')) ? adminUserRecord.phone : '';
      return res.json({
        name: adminUserRecord?.name || 'Administrator',
        role: 'Admin',
        department: adminUserRecord?.department || 'Management',
        email: adminUserRecord?.email || '',
        phone: phoneVal,
        designation: adminUserRecord?.designation || 'System Administrator',
        employeeId: 'ADMIN-001',
        joiningDate: '2024-01-01',
        profilePhoto: adminUserRecord?.profilePhoto || null,
        avatarPhoto: adminUserRecord?.avatarPhoto || null,
        mfa: getSafeMfaStatus(adminUserRecord, adminUserRecord?.email || ''),
        smtpConfigured: isSmtpConfigured()
      });
    }

    const employees = await Employee.find();
    const matchedEmployee = employees.find(emp => {
      try {
        let decrypted = decryptData(emp.data);
        if (decrypted && decrypted.data && typeof decrypted.data === 'string' && !decrypted.employeeId) {
          try { decrypted = decryptData(decrypted.data); } catch (e) { }
        }
        return decrypted.employeeId === user.username;
      } catch (e) { return false; }
    });

    if (!matchedEmployee) {
      return res.status(404).json({ message: 'Profile not found' });
    }

    // Fetch profilePhoto and avatarPhoto from User document
    const userRecord = await User.findOne({ username: user.username });
    const profilePhoto = userRecord?.profilePhoto || null;
    const avatarPhoto = userRecord?.avatarPhoto || null;

    let decrypted = decryptData(matchedEmployee.data);
    if (decrypted && decrypted.data && typeof decrypted.data === 'string' && !decrypted.employeeId) {
      try { decrypted = decryptData(decrypted.data); } catch (e) { }
    }
    const displayRole = await resolveRoleToDisplay(decrypted.role);
    if (decrypted.phone && decrypted.phone.includes('X')) {
      decrypted.phone = '';
    }

    const authoritativeEmail = (decrypted.email && String(decrypted.email).trim()) || userRecord?.email || '';
    if (isValidEmail(authoritativeEmail) && userRecord && normalizeEmail(userRecord.email || '') !== normalizeEmail(authoritativeEmail)) {
      await User.updateOne({ _id: userRecord._id }, { $set: { email: normalizeEmail(authoritativeEmail) } }).catch(() => { });
    }

    res.json({
      ...decrypted,
      email: authoritativeEmail,
      role: displayRole,
      _id: matchedEmployee._id,
      createdAt: matchedEmployee.createdAt,
      profilePhoto,
      avatarPhoto,
      mfa: getSafeMfaStatus(userRecord, authoritativeEmail),
      smtpConfigured: isSmtpConfigured()
    });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// Update profile details (name, phone, email, designation, department)
apiRouter.put('/api/profile', async (req, res) => {
  try {
    const user = req.session.user;
    if (!user) return res.status(401).json({ message: 'Unauthorized' });

    const { phone, email, name, designation, department } = req.body;

    if (user.username === 'admin') {
      const updateFields = {};
      if (phone !== undefined) updateFields.phone = String(phone).trim();
      if (email !== undefined) updateFields.email = String(email).trim();
      if (name !== undefined) updateFields.name = String(name).trim();
      if (designation !== undefined) updateFields.designation = String(designation).trim();
      if (department !== undefined) updateFields.department = String(department).trim();

      const updatedUser = await User.findOneAndUpdate(
        { username: 'admin' },
        { $set: updateFields },
        { returnDocument: 'after' }
      );

      if (!updatedUser) {
        return res.status(404).json({ message: 'Admin user record not found' });
      }

      if (req.session.user) {
        if (updatedUser.phone !== undefined) req.session.user.phone = updatedUser.phone;
        if (updatedUser.email !== undefined) req.session.user.email = updatedUser.email;
        if (updatedUser.name !== undefined) req.session.user.name = updatedUser.name;
        if (updatedUser.designation !== undefined) req.session.user.designation = updatedUser.designation;
        if (updatedUser.department !== undefined) req.session.user.department = updatedUser.department;
      }

      return res.json({
        success: true,
        message: 'Profile updated successfully',
        name: updatedUser.name || 'Administrator',
        phone: updatedUser.phone || '',
        email: updatedUser.email || '',
        designation: updatedUser.designation || 'System Administrator',
        department: updatedUser.department || 'Management'
      });
    }

    const employees = await Employee.find();
    const matchedEmployee = employees.find(emp => {
      try {
        let decrypted = decryptData(emp.data);
        if (decrypted && decrypted.data && typeof decrypted.data === 'string' && !decrypted.employeeId) {
          try { decrypted = decryptData(decrypted.data); } catch (e) { }
        }
        return decrypted.employeeId === user.username;
      } catch (e) { return false; }
    });

    if (!matchedEmployee) {
      return res.status(404).json({ message: 'Profile not found' });
    }

    let decrypted = decryptData(matchedEmployee.data);
    if (decrypted && decrypted.data && typeof decrypted.data === 'string' && !decrypted.employeeId) {
      try { decrypted = decryptData(decrypted.data); } catch (e) { }
    }

    if (phone !== undefined) decrypted.phone = phone;
    if (email !== undefined) decrypted.email = email;
    if (name !== undefined) decrypted.name = name;
    if (designation !== undefined) decrypted.designation = designation;
    if (department !== undefined) decrypted.department = department;

    matchedEmployee.data = encryptData(decrypted);
    await matchedEmployee.save();

    await User.findOneAndUpdate(
      { username: user.username },
      {
        ...(phone !== undefined ? { phone } : {}),
        ...(email !== undefined ? { email } : {}),
        ...(name !== undefined ? { name } : {}),
        ...(designation !== undefined ? { designation } : {}),
        ...(department !== undefined ? { department } : {})
      }
    );

    if (req.session.user) {
      if (phone !== undefined) req.session.user.phone = phone;
      if (email !== undefined) req.session.user.email = email;
      if (name !== undefined) req.session.user.name = name;
    }

    res.json({
      success: true,
      message: 'Profile updated successfully',
      name: decrypted.name,
      phone: decrypted.phone,
      email: decrypted.email,
      designation: decrypted.designation,
      department: decrypted.department
    });
  } catch (err) {
    console.error('Error updating profile:', err);
    res.status(500).json({ message: err.message });
  }
});
// Upload / update profile photo & navbar avatar (pass photo: null to remove)
apiRouter.post('/api/profile/photo', async (req, res) => {
  try {
    const user = req.session.user;
    if (!user) return res.status(401).json({ message: 'Unauthorized' });

    const { photo, avatarPhoto } = req.body;

    const updateObj = {};
    if ('photo' in req.body) {
      updateObj.profilePhoto = photo || null;
      if (photo === null) {
        updateObj.avatarPhoto = null;
      }
    }
    if ('avatarPhoto' in req.body) {
      updateObj.avatarPhoto = avatarPhoto || null;
    }

    if (Object.keys(updateObj).length === 0) {
      return res.status(400).json({ message: 'No photo field provided' });
    }

    const updatedUser = await User.findOneAndUpdate(
      { username: user.username },
      updateObj,
      { returnDocument: 'after' }
    );

    if (!updatedUser) return res.status(404).json({ message: 'User not found' });

    if (req.session?.user) {
      if ('avatarPhoto' in updateObj) req.session.user.avatarPhoto = updatedUser.avatarPhoto || null;
      if ('profilePhoto' in req.session.user) {
        delete req.session.user.profilePhoto;
      }
    }

    res.json({
      success: true,
      profilePhoto: updatedUser.profilePhoto || null,
      avatarPhoto: updatedUser.avatarPhoto || null
    });
  } catch (err) {
    console.error('Error uploading profile photo:', err);
    res.status(500).json({ message: err.message });
  }
});



apiRouter.post('/api/auth/logout', (req, res) => {
  const token = req.session?.sessionToken || req.headers['x-session-token'];
  if (token) tokenToSessionIdCache.delete(token);
  req.session.destroy((err) => {
    if (err) {
      return res.status(500).json({ message: 'Could not log out' });
    }
    res.clearCookie('erp_session'); // Clear the custom named cookie
    res.json({ success: true, message: 'Logged out successfully' });
  });
});

apiRouter.post('/api/auth/change-password', async (req, res) => {
  try {
    const sessionUser = req.session?.user;
    if (!sessionUser) return res.status(401).json({ message: 'Unauthorized' });

    const { username, currentPassword, newPassword } = req.body;
    const targetUsername = username || sessionUser.username;
    const isAdmin = sessionUser.username === 'admin' || (sessionUser.role || '').toLowerCase() === 'admin';
    if (!isAdmin && targetUsername !== sessionUser.username) {
      return res.status(403).json({ message: 'Forbidden: You can only change your own password.' });
    }

    const policyCheck = validatePasswordPolicy(newPassword);
    if (!policyCheck.valid) {
      return res.status(400).json({ message: policyCheck.message });
    }

    const user = await User.findOne({ username: targetUsername });
    if (!user) return res.status(404).json({ message: 'User not found' });

    const isCurrentValid = await verifyPassword(currentPassword, user.password);
    if (!isCurrentValid) {
      return res.status(401).json({ message: 'Current password is incorrect' });
    }

    user.password = await hashPassword(newPassword);
    await user.save();

    // Destroy all other active sessions for this user across all devices to terminate any hijacked sessions
    try {
      const currentSessionId = req.sessionID;
      await mongoose.connection.db.collection('sessions').deleteMany({
        _id: { $ne: currentSessionId },
        session: { $regex: `"username":"${targetUsername}"` }
      });
    } catch (e) {
      console.error('Error clearing other sessions on password change:', e);
    }

    res.json({ success: true, message: 'Password changed successfully' });
  } catch (err) {
    console.error('Password change error:', err);
    res.status(500).json({ message: 'Server error during password change' });
  }
});

// Register MFA Login Verification, Mandatory Enrollment, Profile Management & Admin Reset Routes
registerMfaRoutes(apiRouter, {
  mongoose,
  User,
  Employee,
  MfaChallenge,
  mfaLimiter,
  buildUserLoginContext,
  finalizeAuthenticatedSession,
  resolveUserEmail,
  syncUserEmailToEmployee,
  verifyPassword,
  decryptData,
  getClientIp,
  logActivity
});

// Notification APIs
apiRouter.post('/api/notifications', async (req, res) => {
  try {
    const newNotification = new Notification(req.body);
    const savedNotification = await newNotification.save();
    res.status(201).json(savedNotification);
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

apiRouter.get('/api/notifications', async (req, res) => {
  try {
    const notifications = await Notification.find().sort({ createdAt: -1 }).limit(50);
    res.json(notifications);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

apiRouter.delete('/api/notifications/clear', async (req, res) => {
  try {
    await Notification.deleteMany({});
    res.json({ message: 'All notifications cleared' });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

apiRouter.put('/api/notifications/:id', async (req, res) => {
  try {
    const updated = await Notification.findByIdAndUpdate(req.params.id, req.body, { returnDocument: 'after' });
    if (!updated) return res.status(404).json({ message: 'Notification not found' });
    res.json(updated);
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

// Business module to Mongoose model mappings
const ERP_MODULE_COLLECTIONS = {
  pi: { label: 'PI Management', models: ['PI', 'PackingList'], description: 'Proforma Invoices & Packing Lists' },
  ipManagement: { label: 'IP Management', models: ['IpRecord'], description: 'Import Permissions' },
  lcManagement: { label: 'LC Management', models: ['LCManagement', 'LCGatePass', 'LCExpense', 'MarginReturn'], description: 'LCs, Gate Passes, LC Expenses & Margin Returns' },
  sales: { label: 'Sales', models: ['Sale'], description: 'General & Border Sales records' },
  purchase: { label: 'Purchase & Receive', models: ['Purchase', 'PurchaseReceive'], description: 'Purchases & Goods Receipts' },
  stockWarehouse: { label: 'Stock & Warehouses', models: ['Stock', 'StockBaseline', 'Warehouse', 'Damage'], description: 'Stock, Baselines, Warehouses & Damage records' },
  customer: { label: 'Customers', models: ['Customer'], description: 'Customer profiles & balances' },
  supplier: { label: 'Suppliers', models: ['Supplier'], description: 'Supplier directory & balances' },
  port: { label: 'Ports', models: ['Port'], description: 'Ports of loading / discharge' },
  importerExporter: { label: 'Importers & Exporters', models: ['Importer', 'Exporter'], description: 'Registered Importers & Exporters' },
  product: { label: 'Products', models: ['Product'], description: 'Product catalog & categories' },
  bank: { label: 'Banks', models: ['Bank', 'Deposit', 'Withdrawal', 'FundTransfer'], description: 'Bank accounts & configurations, deposits, withdrawals, fund transfers' },
  pattyCash: { label: 'Patty Cash', models: ['PattyCash'], description: 'Patty cash vouchers, expenses & fund replenishments' },
  cnf: { label: 'C&F Management', models: ['CnF', 'CnFPayment'], description: 'C&F Agents & payment transactions' },
  insurance: { label: 'Insurance', models: ['Insurance', 'InsurancePayment'], description: 'Insurance policies & payments' },
  costOfGoods: { label: 'Cost of Goods', models: ['CostOfGoods'], description: 'COG sheets & cost calculations' },
  employees: { label: 'HRMS & Users', models: ['Employee', 'User'], description: 'Employees & system users' },
  returns: { label: 'Returns', models: ['Return'], description: 'Sales & purchase returns' },
  trSetup: { label: 'TR Setup', models: ['TRSetup'], description: 'TR setups & configurations' },
  activityLogs: { label: 'Activity & Notifications', models: ['ActivityLog', 'Notification'], description: 'Audit logs & notification history' },
  systemSettings: { label: 'System Settings', models: ['MetaData', 'BackupSetting'], description: 'Meta data & backup settings' }
};

// GET /api/backup-modules: Fetch all business modules with their collections & document counts
apiRouter.get('/api/backup-modules', adminOnly, async (req, res) => {
  try {
    const models = mongoose.connection.models;
    const modulesWithCounts = await Promise.all(
      Object.entries(ERP_MODULE_COLLECTIONS).map(async ([key, mod]) => {
        let totalRecords = 0;
        const modelCounts = {};
        for (const mName of mod.models) {
          const Model = models[mName];
          if (Model) {
            const count = await Model.estimatedDocumentCount().catch(() => Model.countDocuments({}));
            modelCounts[mName] = count;
            totalRecords += count;
          } else {
            modelCounts[mName] = 0;
          }
        }
        return {
          key,
          label: mod.label,
          description: mod.description,
          models: mod.models,
          modelCounts,
          totalRecords
        };
      })
    );
    res.json({ success: true, modules: modulesWithCounts });
  } catch (err) {
    console.error('Fetch backup modules error:', err);
    res.status(500).json({ message: 'Failed to fetch backup modules: ' + err.message });
  }
});

// Clean and optimize backup data (strips heavy base64 images and attachments to keep backups lightweight)
const cleanBackupDocuments = (modelName, docs, options = {}) => {
  const { excludeEmployeeImages = true, excludeAttachments = false } = options;
  if (!Array.isArray(docs) || docs.length === 0) return docs;

  if (excludeEmployeeImages) {
    if (modelName === 'User') {
      docs.forEach(u => {
        delete u.profilePhoto;
        delete u.avatarPhoto;
      });
    } else if (modelName === 'Employee') {
      docs.forEach(e => {
        if (e.data) {
          try {
            const dec = decryptData(e.data);
            if (dec && dec.profilePhoto) {
              delete dec.profilePhoto;
              e.data = encryptData(dec);
            }
          } catch (_err) { }
        }
      });
    }
  }

  if (excludeAttachments && modelName === 'IpRecord') {
    docs.forEach(ip => {
      if (ip.data) {
        try {
          const dec = decryptData(ip.data);
          if (dec && dec.ipAttachment) {
            delete dec.ipAttachment;
            ip.data = encryptData(dec);
          }
        } catch (_err) { }
      }
    });
  }

  // Cap old notifications in backups (> 45 days) if count exceeds 300 to prevent bloat
  if (modelName === 'Notification' && docs.length > 300) {
    const cutoff = new Date(Date.now() - 45 * 24 * 60 * 60 * 1000);
    docs = docs.filter(n => new Date(n.createdAt || 0) >= cutoff);
  }

  return docs;
};

// Backup Database API (Supports full database or specific modules/models with optimization options)
apiRouter.get('/api/backup-database', adminOnly, async (req, res) => {
  try {
    const models = mongoose.connection.models;
    const backupData = {};
    const { modules: moduleQuery, models: modelsQuery, excludeEmployeeImages, excludeAttachments, jobId } = req.query;

    const shouldExcludePhotos = excludeEmployeeImages === undefined || excludeEmployeeImages === 'true' || excludeEmployeeImages === true;
    const shouldExcludeAttachments = excludeAttachments === 'true' || excludeAttachments === true;

    let targetModelNames = null;

    if (moduleQuery) {
      const selectedModuleKeys = moduleQuery.split(',').map(s => s.trim()).filter(Boolean);
      targetModelNames = new Set();
      for (const mKey of selectedModuleKeys) {
        if (ERP_MODULE_COLLECTIONS[mKey]) {
          ERP_MODULE_COLLECTIONS[mKey].models.forEach(m => targetModelNames.add(m));
        }
      }
    } else if (modelsQuery) {
      targetModelNames = new Set(modelsQuery.split(',').map(s => s.trim()).filter(Boolean));
    }

    const allModelKeys = Object.keys(models);
    const targetKeys = targetModelNames ? allModelKeys.filter(m => targetModelNames.has(m)) : allModelKeys;
    const totalModels = targetKeys.length;

    let processedIdx = 0;
    for (const modelName of targetKeys) {
      processedIdx++;
      const Model = models[modelName];
      let documents = await Model.find({}).lean();
      documents = cleanBackupDocuments(modelName, documents, {
        excludeEmployeeImages: shouldExcludePhotos,
        excludeAttachments: shouldExcludeAttachments
      });
      backupData[modelName] = documents;

      if (io) {
        const percent = Math.min(94, Math.round((processedIdx / Math.max(1, totalModels)) * 88) + 2);
        io.emit('backup_progress', {
          jobId: jobId || null,
          stage: 'exporting',
          current: processedIdx,
          total: totalModels,
          percent,
          collectionName: modelName,
          recordsCount: documents.length,
          message: `Reading collection ${processedIdx} of ${totalModels}: ${modelName} (${documents.length} records)...`
        });
      }
    }

    if (io) {
      io.emit('backup_progress', {
        jobId: jobId || null,
        stage: 'packaging',
        current: totalModels,
        total: totalModels,
        percent: 97,
        message: 'Packaging JSON backup data...'
      });
    }

    res.json({
      success: true,
      version: '1.0',
      backupType: targetModelNames ? 'module' : 'full',
      excludeEmployeeImages: shouldExcludePhotos,
      excludeAttachments: shouldExcludeAttachments,
      selectedModules: moduleQuery ? moduleQuery.split(',').map(s => s.trim()).filter(Boolean) : undefined,
      selectedModels: targetModelNames ? Array.from(targetModelNames) : undefined,
      timestamp: new Date().toISOString(),
      data: backupData
    });
  } catch (err) {
    console.error('Backup database error:', err);
    res.status(500).json({ message: 'Backup failed: ' + err.message });
  }
});

// Helper function to perform robust, batch-chunked database restore (supports optional selectedModels filter and jobId tracking)
const performDatabaseRestore = async (backupData, selectedModels = null, jobId = null) => {
  const { data } = backupData;
  if (!data || typeof data !== 'object') {
    throw new Error('Invalid backup file structure: missing "data" object.');
  }

  const models = mongoose.connection.models;
  const restoredCollections = [];
  let totalDocsRestored = 0;

  const targetModelNames = Object.keys(data).filter(modelName => {
    if (Array.isArray(selectedModels) && selectedModels.length > 0 && !selectedModels.includes(modelName)) {
      return false;
    }
    return true;
  });

  const totalModels = targetModelNames.length;
  let processedIdx = 0;

  for (const modelName of targetModelNames) {
    processedIdx++;
    let Model = models[modelName];
    if (!Model) {
      try {
        Model = mongoose.model(modelName, new mongoose.Schema({}, { strict: false }));
      } catch (e) {
        Model = mongoose.models[modelName];
      }
    }

    const documents = data[modelName];
    const docCount = Array.isArray(documents) ? documents.length : 0;

    if (io) {
      const percent = Math.min(94, Math.round((processedIdx / Math.max(1, totalModels)) * 82) + 10);
      io.emit('restore_progress', {
        jobId: jobId || null,
        stage: 'restoring',
        current: processedIdx,
        total: totalModels,
        percent,
        collectionName: modelName,
        recordsCount: docCount,
        message: `Restoring collection ${processedIdx} of ${totalModels}: ${modelName} (${docCount} records)...`
      });
    }

    if (Array.isArray(documents)) {
      // Clear existing records in this collection
      await Model.deleteMany({});

      if (documents.length > 0) {
        // Insert in safe batches of 200 to prevent MongoDB BSON payload size limits and memory spikes
        const BATCH_SIZE = 200;
        for (let i = 0; i < documents.length; i += BATCH_SIZE) {
          const batch = documents.slice(i, i + BATCH_SIZE);
          await Model.insertMany(batch, { validateBeforeSave: false, ordered: false });
        }
      }
      restoredCollections.push(`${modelName} (${documents.length})`);
      totalDocsRestored += documents.length;
    }
  }

  if (io) {
    io.emit('restore_progress', {
      jobId: jobId || null,
      stage: 'finalizing',
      current: totalModels,
      total: totalModels,
      percent: 97,
      message: 'Running database optimizations and system self-healing...'
    });
  }

  // Run all self-healing migrations and database normalization after restore
  try {
    if (typeof runSystemSelfHealingMigrations === 'function') {
      await runSystemSelfHealingMigrations();
    }
  } catch (e) {
    console.error('Error running self-healing migrations after restore:', e);
  }

  return {
    success: true,
    message: `Database restored successfully (${totalDocsRestored} records restored across ${restoredCollections.length} collections).`,
    restoredCollections,
    totalDocsRestored
  };
};

// Restore Database via Upload (Multipart/form-data for large backup files, supports selective restore)
apiRouter.post('/api/restore-database-upload', adminOnly, backupUpload.single('backupFile'), async (req, res) => {
  let tempFilePath = null;
  try {
    let backupJson;
    if (req.file) {
      tempFilePath = req.file.path;
      const rawData = fs.readFileSync(tempFilePath, 'utf8');
      backupJson = JSON.parse(rawData);

      // Save a copy in BACKUP_DIR so it also appears under Saved Auto Backups on Server
      try {
        const BACKUP_DIR = await getBackupDir();
        const originalName = req.file.originalname || `uploaded_backup_${Date.now()}.json`;
        const safeName = originalName.replace(/[^a-zA-Z0-9._-]/g, '_');
        const savedPath = path.join(BACKUP_DIR, safeName);
        fs.writeFileSync(savedPath, rawData);
      } catch (saveErr) {
        console.warn('Could not save uploaded backup copy to backups directory:', saveErr);
      }
    } else if (req.body && req.body.data) {
      backupJson = req.body;
    } else {
      return res.status(400).json({ message: 'No backup file received. Please choose a valid JSON file.' });
    }

    let selectedModels = null;
    if (req.body && req.body.selectedModels) {
      try {
        selectedModels = typeof req.body.selectedModels === 'string' ? JSON.parse(req.body.selectedModels) : req.body.selectedModels;
      } catch (e) {
        selectedModels = null;
      }
    }

    const jobId = req.body?.jobId || req.query?.jobId || null;
    const result = await performDatabaseRestore(backupJson, selectedModels, jobId);
    res.json(result);
  } catch (err) {
    console.error('Restore database upload error:', err);
    res.status(500).json({ message: 'Restore failed: ' + err.message });
  } finally {
    if (tempFilePath && fs.existsSync(tempFilePath)) {
      try {
        fs.unlinkSync(tempFilePath);
      } catch (e) { }
    }
  }
});

// Restore Database API (JSON body fallback)
apiRouter.post('/api/restore-database', adminOnly, express.json({ limit: '200mb' }), async (req, res) => {
  try {
    const backupJson = req.body.backupData || req.body;
    const selectedModels = req.body.selectedModels || null;
    const jobId = req.body?.jobId || req.query?.jobId || null;
    const result = await performDatabaseRestore(backupJson, selectedModels, jobId);
    res.json(result);
  } catch (err) {
    console.error('Restore database error:', err);
    res.status(500).json({ message: 'Restore failed: ' + err.message });
  }
});

// Auto-Backup Settings APIs
apiRouter.get('/api/backup-settings', adminOnly, async (req, res) => {
  try {
    let setting = await BackupSetting.findOne({});
    if (!setting) {
      setting = await BackupSetting.create({
        enabled: false,
        schedule: 'daily',
        time: '02:00',
        dayOfWeek: 0,
        dayOfMonth: 1
      });
    }
    res.json(setting);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// Helper to resolve backup directory
const getBackupDir = async () => {
  return path.resolve(__dirname, '../backups');
};

apiRouter.get('/api/backup-settings', adminOnly, async (req, res) => {
  try {
    let setting = await BackupSetting.findOne({});
    if (!setting) {
      setting = await BackupSetting.create({
        enabled: false,
        schedule: 'daily',
        time: '02:00',
        dayOfWeek: 0,
        dayOfMonth: 1,
        backupDirectory: 'backups'
      });
    }
    res.json(setting);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

apiRouter.post('/api/backup-settings', adminOnly, async (req, res) => {
  try {
    const { enabled, schedule, time, dayOfWeek, dayOfMonth, timezoneOffset, excludeEmployeeImages, excludeAttachments } = req.body;
    const setting = await BackupSetting.findOneAndUpdate(
      {},
      { enabled, schedule, time, dayOfWeek, dayOfMonth, timezoneOffset, excludeEmployeeImages, excludeAttachments },
      { returnDocument: 'after', upsert: true }
    );
    res.json(setting);
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

// Run scheduled auto-backup immediately on-demand
apiRouter.post('/api/run-auto-backup-now', adminOnly, async (req, res) => {
  try {
    await runAutoBackup();
    res.json({ success: true, message: 'Automated backup completed successfully' });
  } catch (err) {
    res.status(500).json({ message: 'Failed to run backup: ' + err.message });
  }
});

// Optimize existing backup files on server (strips heavy base64 employee photos and minifies JSON)
apiRouter.post('/api/backup-files/optimize', adminOnly, async (req, res) => {
  try {
    const BACKUP_DIR = await getBackupDir();
    if (!fs.existsSync(BACKUP_DIR)) {
      return res.json({ success: true, message: 'No backup directory found', optimizedCount: 0 });
    }
    const files = fs.readdirSync(BACKUP_DIR).filter(f => f.endsWith('.json'));
    let optimizedCount = 0;
    let totalBytesSaved = 0;

    for (const f of files) {
      const filePath = path.join(BACKUP_DIR, f);
      const originalStat = fs.statSync(filePath);
      try {
        const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
        if (parsed && parsed.data && typeof parsed.data === 'object') {
          for (const mName in parsed.data) {
            parsed.data[mName] = cleanBackupDocuments(mName, parsed.data[mName], {
              excludeEmployeeImages: true,
              excludeAttachments: req.body.excludeAttachments === true
            });
          }
          parsed.isOptimized = true;
          const minified = JSON.stringify(parsed);
          fs.writeFileSync(filePath, minified, 'utf8');
          const newStat = fs.statSync(filePath);
          if (newStat.size < originalStat.size) {
            totalBytesSaved += (originalStat.size - newStat.size);
            optimizedCount++;
          }
        }
      } catch (_e) {
        // Skip any corrupted files
      }
    }

    res.json({
      success: true,
      optimizedCount,
      totalBytesSaved,
      savedMB: (totalBytesSaved / (1024 * 1024)).toFixed(2),
      message: `Successfully optimized ${optimizedCount} backup files, reclaiming ${(totalBytesSaved / (1024 * 1024)).toFixed(2)} MB of disk space.`
    });
  } catch (err) {
    res.status(500).json({ message: 'Optimization failed: ' + err.message });
  }
});

// Saved Backup Files APIs
apiRouter.get('/api/backup-files', adminOnly, async (req, res) => {
  try {
    const BACKUP_DIR = await getBackupDir();
    if (!fs.existsSync(BACKUP_DIR)) {
      fs.mkdirSync(BACKUP_DIR, { recursive: true });
    }
    const files = fs.readdirSync(BACKUP_DIR)
      .filter(f => f.endsWith('.json'))
      .map(f => {
        const stats = fs.statSync(path.join(BACKUP_DIR, f));
        return {
          filename: f,
          size: stats.size,
          createdAt: stats.mtime
        };
      })
      .sort((a, b) => b.createdAt - a.createdAt);
    res.json(files);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

apiRouter.get('/api/backup-files/:filename', adminOnly, async (req, res) => {
  try {
    const BACKUP_DIR = await getBackupDir();
    const filePath = path.join(BACKUP_DIR, req.params.filename);
    if (!filePath.startsWith(BACKUP_DIR) || !fs.existsSync(filePath)) {
      return res.status(404).json({ message: 'Backup file not found' });
    }
    const data = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    res.json(data);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

apiRouter.post('/api/backup-files/:filename/restore', adminOnly, async (req, res) => {
  try {
    const BACKUP_DIR = await getBackupDir();
    const filePath = path.join(BACKUP_DIR, req.params.filename);
    if (!filePath.startsWith(BACKUP_DIR) || !fs.existsSync(filePath)) {
      return res.status(404).json({ message: 'Backup file not found' });
    }
    const backupData = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    const selectedModels = req.body && Array.isArray(req.body.selectedModels) ? req.body.selectedModels : null;
    const jobId = req.body?.jobId || req.query?.jobId || null;
    const result = await performDatabaseRestore(backupData, selectedModels, jobId);
    res.json(result);
  } catch (err) {
    console.error('Saved backup restore error:', err);
    res.status(500).json({ message: 'Restore failed: ' + err.message });
  }
});

apiRouter.delete('/api/backup-files/:filename', adminOnly, async (req, res) => {
  try {
    const BACKUP_DIR = await getBackupDir();
    const filePath = path.join(BACKUP_DIR, req.params.filename);
    if (!filePath.startsWith(BACKUP_DIR) || !fs.existsSync(filePath)) {
      return res.status(404).json({ message: 'Backup file not found' });
    }
    fs.unlinkSync(filePath);
    res.json({ success: true, message: 'Backup file deleted successfully' });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ==========================================
// System Operation & Activity Log APIs (Admin Only)
// ==========================================

// 1. Fetch paginated & filtered activity logs
apiRouter.get('/api/logs', adminOnly, async (req, res) => {
  try {
    const {
      page = 1,
      limit = 50,
      search = '',
      user = '',
      module = '',
      category = '',
      action = '',
      startDate = '',
      endDate = ''
    } = req.query;

    const pageNum = Math.max(1, parseInt(page) || 1);
    const limitNum = Math.min(200, Math.max(1, parseInt(limit) || 50));
    const skip = (pageNum - 1) * limitNum;

    const query = {
      module: { $ne: 'Notification' },
      path: { $not: /\/notifications/i }
    };

    if (user && user !== 'ALL') {
      query.username = new RegExp('^' + user.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$', 'i');
    }
    if (module && module !== 'ALL') {
      query.module = new RegExp('^' + module.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$', 'i');
    }
    if (category && category !== 'ALL') {
      query.actionCategory = category;
    }
    if (action === 'NO_CLICKS' || action === '!CLICK') {
      query.action = { $ne: 'CLICK' };
    } else if (action && action !== 'ALL') {
      const actionsList = typeof action === 'string'
        ? action.split(',').map(a => a.trim()).filter(Boolean)
        : Array.isArray(action) ? action : [action];
      if (actionsList.includes('NO_CLICKS') || actionsList.includes('!CLICK')) {
        query.action = { $ne: 'CLICK' };
      } else if (actionsList.length === 1) {
        query.action = actionsList[0];
      } else if (actionsList.length > 1) {
        query.action = { $in: actionsList };
      }
    }
    if (startDate || endDate) {
      query.timestamp = {};
      if (startDate) {
        const startStr = startDate.includes('T') ? startDate : `${startDate}T00:00:00+06:00`;
        query.timestamp.$gte = new Date(startStr);
      }
      if (endDate) {
        const endStr = endDate.includes('T') ? endDate : `${endDate}T23:59:59.999+06:00`;
        query.timestamp.$lte = new Date(endStr);
      }
    }
    if (search && search.trim()) {
      const searchRegex = new RegExp(search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      query.$or = [
        { description: searchRegex },
        { username: searchRegex },
        { displayName: searchRegex },
        { module: searchRegex },
        { action: searchRegex },
        { ip: searchRegex }
      ];
    }

    const [logs, total] = await Promise.all([
      ActivityLog.find(query).sort({ timestamp: -1 }).skip(skip).limit(limitNum).lean(),
      ActivityLog.countDocuments(query)
    ]);

    res.json({
      success: true,
      logs,
      total,
      page: pageNum,
      totalPages: Math.ceil(total / limitNum) || 1
    });
  } catch (err) {
    console.error('Error fetching logs:', err);
    res.status(500).json({ message: 'Failed to fetch logs: ' + err.message });
  }
});

// Helper function to calculate active users today with rich duration and live tracking
const getTodayActiveUsersData = async (currentUser, precomputedTodayUsers = null) => {
  const todayStr = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(new Date());
  const todayStart = new Date(`${todayStr}T00:00:00.000+06:00`);

  const baseFilter = {
    module: { $ne: 'Notification' },
    path: { $not: /\/notifications/i }
  };

  const userNamesMap = {
    admin: 'Administrator',
    System: 'System'
  };

  try {
    const employees = await Employee.find();
    for (const emp of employees) {
      try {
        let decrypted = decryptData(emp.data);
        if (decrypted && decrypted.data && typeof decrypted.data === 'string' && !decrypted.employeeId) {
          try { decrypted = decryptData(decrypted.data); } catch (e) { }
        }
        if (decrypted && decrypted.employeeId && decrypted.name) {
          userNamesMap[decrypted.employeeId] = decrypted.name.trim();
        }
      } catch (e) { }
    }
  } catch (empErr) { }

  try {
    const logNames = await ActivityLog.aggregate([
      { $match: { displayName: { $exists: true, $nin: [null, ''] } } },
      { $group: { _id: '$username', displayName: { $first: '$displayName' } } }
    ]);
    logNames.forEach(l => {
      if (l._id && l.displayName && !userNamesMap[l._id]) {
        userNamesMap[l._id] = l.displayName.trim();
      }
    });
  } catch (logErr) { }

  let todayActiveUsersList = [];
  let dailyMap = {};
  try {
    const dailyRecords = await UserDailyActivity.find({ date: todayStr }).lean();
    (dailyRecords || []).forEach(d => { if (d && d.username) dailyMap[d.username] = d; });
  } catch (dailyErr) {
    console.warn('UserDailyActivity fetch failed in active users:', dailyErr.message);
  }

  const nowMs = Date.now();

  try {
    const activeAgg = await ActivityLog.aggregate([
      { $match: { ...baseFilter, timestamp: { $gte: todayStart } } },
      { $sort: { timestamp: -1 } },
      {
        $group: {
          _id: '$username',
          firstActive: { $last: '$timestamp' },
          lastActive: { $first: '$timestamp' },
          actionCount: { $sum: 1 },
          lastAction: { $first: '$action' },
          lastModule: { $first: '$module' },
          lastIp: { $first: '$ip' },
          displayName: { $first: '$displayName' },
          userRole: { $first: '$userRole' },
          timestamps: { $push: '$timestamp' }
        }
      },
      {
        $project: {
          _id: 1,
          firstActive: 1,
          lastActive: 1,
          actionCount: 1,
          lastAction: 1,
          lastModule: 1,
          lastIp: 1,
          displayName: 1,
          userRole: 1,
          timestamps: { $slice: ['$timestamps', 50] }
        }
      },
      { $sort: { lastActive: -1 } }
    ], { allowDiskUse: true });

    if (Array.isArray(activeAgg) && activeAgg.length > 0) {
      todayActiveUsersList = activeAgg.map(u => {
        try {
          const isCurrent = Boolean(currentUser && currentUser.username === u._id);
          const lastActiveDate = isCurrent ? new Date() : (u.lastActive || new Date());
          const lastMs = new Date(u.lastActive || lastActiveDate).getTime();
          const isLive = isCurrent || (nowMs - lastMs <= 15 * 60 * 1000);

          const logActiveMs = calculateActiveTimeFromTimestamps(u.timestamps || [u.lastActive], isLive);
          const trackedSeconds = dailyMap[u._id]?.activeSeconds || 0;
          const activeMs = trackedSeconds > 0 ? Math.max(trackedSeconds * 1000, 1000) : Math.max(logActiveMs, 60000);

          return {
            username: u._id,
            name: userNamesMap[u._id] || u.displayName || (u._id === 'admin' ? 'Administrator' : u._id),
            role: u.userRole || (u._id === 'admin' ? 'Administrator' : 'User'),
            firstActive: u.firstActive || u.lastActive,
            lastActive: lastActiveDate,
            actionCount: u.actionCount || 1,
            lastAction: u.lastAction || 'OPERATION',
            lastModule: u.lastModule || 'System',
            lastIp: u.lastIp || '127.0.0.1',
            isCurrent,
            isLive,
            activeMs
          };
        } catch (itemErr) {
          return null;
        }
      }).filter(Boolean);
    }
  } catch (aggErr) {
    console.error('Error aggregating today active users:', aggErr);
  }

  // Fallback if needed
  if ((!todayActiveUsersList || todayActiveUsersList.length === 0)) {
    const usersToFetch = precomputedTodayUsers || await ActivityLog.distinct('username', { ...baseFilter, timestamp: { $gte: todayStart } });
    if (Array.isArray(usersToFetch) && usersToFetch.length > 0) {
      try {
        const fallbackUsers = await Promise.all(
          usersToFetch.map(async (uname) => {
            try {
              const [latestLog, earliestLog, userActionCount] = await Promise.all([
                ActivityLog.findOne({ ...baseFilter, username: uname, timestamp: { $gte: todayStart } }).sort({ timestamp: -1 }).lean(),
                ActivityLog.findOne({ ...baseFilter, username: uname, timestamp: { $gte: todayStart } }).sort({ timestamp: 1 }).lean(),
                ActivityLog.countDocuments({ ...baseFilter, username: uname, timestamp: { $gte: todayStart } })
              ]);

              if (!latestLog) return null;

              const isCurrent = Boolean(currentUser && currentUser.username === uname);
              const lastActiveDate = isCurrent ? new Date() : (latestLog.timestamp || new Date());
              const lastMs = new Date(lastActiveDate).getTime();
              const isLive = isCurrent || (nowMs - lastMs <= 15 * 60 * 1000);
              const trackedSeconds = dailyMap[uname]?.activeSeconds || 0;
              const activeMs = trackedSeconds > 0 ? Math.max(trackedSeconds * 1000, 1000) : 60000;

              return {
                username: uname,
                name: userNamesMap[uname] || latestLog.displayName || (uname === 'admin' ? 'Administrator' : uname),
                role: latestLog.userRole || (uname === 'admin' ? 'Administrator' : 'User'),
                firstActive: earliestLog?.timestamp || latestLog.timestamp,
                lastActive: lastActiveDate,
                actionCount: userActionCount || 1,
                lastAction: latestLog.action || 'OPERATION',
                lastModule: latestLog.module || 'System',
                lastIp: latestLog.ip || '127.0.0.1',
                isCurrent,
                isLive,
                activeMs
              };
            } catch (err) {
              return null;
            }
          })
        );
        todayActiveUsersList = fallbackUsers.filter(Boolean);
      } catch (fbErr) {
        console.error('Fallback query for today active users failed:', fbErr);
      }
    }
  }

  const todayLiveUsers = (todayActiveUsersList || []).filter(u => u.isLive).length;
  const todayActiveUsers = todayActiveUsersList.length;

  return {
    todayActiveUsers,
    todayLiveUsers,
    todayActiveUsersList,
    userNamesMap
  };
};

// Dashboard Widget: Active Users Today API (accessible to authenticated users)
apiRouter.get('/api/dashboard/active-users', async (req, res) => {
  try {
    const user = req.session?.user;
    if (!user) {
      return res.status(401).json({ success: false, message: 'Authentication required' });
    }
    const roleLower = (user.role || '').toLowerCase().trim();
    const isAdmin = user.username === 'admin' || roleLower === 'admin' || roleLower === 'administrator' || roleLower === 'superadmin';
    if (!isAdmin && user.permissions?.dashboard && user.permissions.dashboard.activeUsers === false) {
      return res.status(403).json({ success: false, message: 'Access denied: Active Users Today permission is disabled' });
    }
    const data = await getTodayActiveUsersData(user);
    res.json({
      success: true,
      ...data
    });
  } catch (err) {
    console.error('Error fetching dashboard active users:', err);
    res.status(500).json({ success: false, message: 'Failed to fetch active users' });
  }
});

// 2. Fetch log statistics for dashboard cards
apiRouter.get('/api/logs/stats', adminOnly, async (req, res) => {
  try {
    // Compute exact start of today in Asia/Dhaka (+06:00) so Docker containers & UTC servers match local business hours
    const todayStr = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(new Date());
    const todayStart = new Date(`${todayStr}T00:00:00.000+06:00`);

    const baseFilter = {
      module: { $ne: 'Notification' },
      path: { $not: /\/notifications/i }
    };

    const [
      totalLogs,
      todayLogs,
      todayUsers,
      categoryStats,
      actionStats,
      distinctUsers,
      distinctModules
    ] = await Promise.all([
      ActivityLog.countDocuments(baseFilter),
      ActivityLog.countDocuments({ ...baseFilter, timestamp: { $gte: todayStart } }),
      ActivityLog.distinct('username', { ...baseFilter, timestamp: { $gte: todayStart } }),
      ActivityLog.aggregate([
        { $match: baseFilter },
        { $group: { _id: '$actionCategory', count: { $sum: 1 } } }
      ]),
      ActivityLog.aggregate([
        { $match: baseFilter },
        { $group: { _id: '$action', count: { $sum: 1 } } }
      ]),
      ActivityLog.distinct('username', baseFilter),
      ActivityLog.distinct('module', baseFilter)
    ]);

    const categories = {};
    categoryStats.forEach(c => { if (c._id) categories[c._id] = c.count; });

    const actions = {};
    actionStats.forEach(a => { if (a._id) actions[a._id] = a.count; });

    let storageSizeFormatted = '0 B';
    let dataSizeFormatted = '0 B';
    try {
      const collStats = await mongoose.connection.db.command({ collStats: 'activitylogs', verbose: true });
      if (collStats) {
        const checkpointBytes = collStats.wiredTiger && collStats.wiredTiger['block-manager'] ? collStats.wiredTiger['block-manager']['checkpoint size'] : 0;
        const diskBytes = collStats.storageSize || 0;
        const logicalBytes = collStats.size || 0;

        // checkpointBytes in WiredTiger represents the exact physical compressed data footprint on disk
        const actualBytes = (checkpointBytes > 0 && checkpointBytes < diskBytes) ? checkpointBytes : (diskBytes > 0 ? diskBytes : logicalBytes);

        const formatDynamicBytes = (bytes) => {
          if (!bytes || bytes <= 0) return '0 B';
          if (bytes < 1024) return `${bytes} B`;
          if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
          return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
        };

        storageSizeFormatted = formatDynamicBytes(actualBytes);
        dataSizeFormatted = formatDynamicBytes(logicalBytes);
      }
    } catch (statErr) { }

    // Build user mapping and fetch detailed active users today
    const { todayActiveUsersList, todayLiveUsers, userNamesMap } = await getTodayActiveUsersData(req.session?.user, todayUsers);

    res.json({
      success: true,
      totalLogs,
      todayLogs,
      todayActiveUsers: todayUsers.length,
      todayLiveUsers,
      todayActiveUsersList,
      storageSize: storageSizeFormatted,
      dataSize: dataSizeFormatted,
      categories,
      actions,
      distinctUsers: (distinctUsers || []).filter(Boolean).sort(),
      distinctModules: (distinctModules || []).filter(m => m && m !== 'Notification').sort(),
      distinctActions: Object.keys(actions).sort(),
      userNamesMap
    });
  } catch (err) {
    console.error('Error fetching log stats:', err);
    res.status(500).json({ message: 'Failed to fetch log statistics' });
  }
});

// 2.5. Fetch monthly user activity history for a specific user (accessible to authenticated users)
apiRouter.get(['/api/logs/user-history', '/api/dashboard/user-history'], async (req, res) => {
  try {
    const user = req.session?.user;
    if (!user) {
      return res.status(401).json({ success: false, message: 'Authentication required' });
    }
    const { username, month, tz = '+06:00' } = req.query;
    if (!username) {
      return res.status(400).json({ success: false, message: 'Username is required' });
    }

    // Determine year and month
    let yearNum, monthNum;
    if (month && /^\d{4}-\d{2}$/.test(month)) {
      const parts = month.split('-');
      yearNum = parseInt(parts[0], 10);
      monthNum = parseInt(parts[1], 10);
    } else {
      const now = new Date();
      yearNum = now.getFullYear();
      monthNum = now.getMonth() + 1;
    }

    const queryStart = new Date(yearNum, monthNum - 1, 1, 0, 0, 0, 0);
    queryStart.setDate(queryStart.getDate() - 1);
    const queryEnd = new Date(yearNum, monthNum, 1, 0, 0, 0, 0);
    queryEnd.setDate(queryEnd.getDate() + 1);

    const currentUser = req.session?.user;
    const isCurrentLoggedInUser = Boolean(currentUser && currentUser.username === username);

    // Fetch user display info & full name
    let displayName = username === 'admin' ? 'Administrator' : username;
    let userRole = username === 'admin' ? 'Administrator' : 'User';

    try {
      const employees = await Employee.find();
      for (const emp of employees) {
        try {
          let decrypted = decryptData(emp.data);
          if (decrypted && decrypted.data && typeof decrypted.data === 'string' && !decrypted.employeeId) {
            try { decrypted = decryptData(decrypted.data); } catch (e) { }
          }
          if (decrypted && (decrypted.employeeId === username || decrypted.username === username || decrypted.email === username)) {
            if (decrypted.name) displayName = decrypted.name.trim();
            if (decrypted.designation || decrypted.role) userRole = decrypted.designation || decrypted.role;
            break;
          }
        } catch (e) { }
      }
    } catch (e) { }

    // Group logs by day within the target month using timezone
    const targetMonthKey = `${yearNum}-${String(monthNum).padStart(2, '0')}`;
    const dayAgg = await ActivityLog.aggregate([
      {
        $match: {
          username: username,
          timestamp: { $gte: queryStart, $lte: queryEnd }
        }
      },
      {
        $project: {
          timestamp: 1,
          action: 1,
          module: 1,
          dateStr: { $dateToString: { format: "%Y-%m-%d", date: "$timestamp", timezone: tz } },
          monthStr: { $dateToString: { format: "%Y-%m", date: "$timestamp", timezone: tz } }
        }
      },
      {
        $match: {
          monthStr: targetMonthKey
        }
      },
      { $sort: { timestamp: 1 } },
      {
        $group: {
          _id: "$dateStr",
          startedTime: { $first: "$timestamp" },
          lastActive: { $last: "$timestamp" },
          activityCount: { $sum: 1 },
          lastAction: { $last: "$action" },
          lastModule: { $last: "$module" },
          timestamps: { $push: "$timestamp" }
        }
      },
      { $sort: { _id: -1 } }
    ]);

    const todayStr = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz === '+06:00' ? 'Asia/Dhaka' : undefined
    }).format(new Date());

    // Fetch daily activity records for this user in target month
    const userDailyRecords = await UserDailyActivity.find({
      username: username,
      date: { $regex: `^${targetMonthKey}` }
    }).lean();
    const dailyMap = {};
    userDailyRecords.forEach(d => { dailyMap[d.date] = d; });

    const history = dayAgg.map(day => {
      const isToday = day._id === todayStr;
      let lastActiveDate = day.lastActive;
      if (isToday && isCurrentLoggedInUser) {
        lastActiveDate = new Date();
      }

      const logActiveMs = calculateActiveTimeFromTimestamps(day.timestamps || [day.lastActive], isToday && isCurrentLoggedInUser);
      const trackedSeconds = dailyMap[day._id]?.activeSeconds || 0;
      const durationMs = Math.max(logActiveMs, trackedSeconds * 1000, 60000);

      return {
        date: day._id,
        startedTime: day.startedTime,
        lastActive: lastActiveDate,
        totalActiveMs: durationMs,
        activityCount: day.activityCount,
        lastAction: day.lastAction,
        lastModule: day.lastModule,
        isToday,
        isLive: isToday && isCurrentLoggedInUser
      };
    });

    // Available months for this user
    const availableMonthsAgg = await ActivityLog.aggregate([
      { $match: { username: username } },
      {
        $group: {
          _id: { $dateToString: { format: "%Y-%m", date: "$timestamp", timezone: tz } }
        }
      },
      { $sort: { _id: -1 } }
    ]);

    const availableMonths = availableMonthsAgg.map(m => m._id).filter(Boolean);
    if (!availableMonths.includes(targetMonthKey)) {
      availableMonths.unshift(targetMonthKey);
    }

    res.json({
      success: true,
      username,
      displayName,
      userRole,
      selectedMonth: targetMonthKey,
      availableMonths,
      history
    });
  } catch (err) {
    console.error('Error fetching user activity history:', err);
    res.status(500).json({ success: false, message: 'Failed to fetch user activity history' });
  }
});

// 3. Client-side user action & click logger (authenticated users only)
apiRouter.post('/api/logs/client-action', async (req, res) => {
  try {
    const user = req.session?.user;
    if (!user || !user.username || user.username === 'anonymous') {
      return res.json({ success: true, count: 0 });
    }

    const body = req.body || {};
    const rawActions = Array.isArray(body.actions)
      ? body.actions
      : (body && typeof body === 'object' && Object.keys(body).length > 0 ? [body] : []);
    const actions = rawActions.filter(a => a && typeof a === 'object').slice(0, 10);
    if (actions.length === 0) {
      return res.json({ success: true, count: 0 });
    }

    const clientIp = req.headers['x-forwarded-for'] || req.socket?.remoteAddress || req.ip || '';
    const rawUserAgent = req.headers['user-agent'] || '';

    // Simplify user agent
    let compactUserAgent = rawUserAgent;
    if (compactUserAgent.length > 25) {
      let browser = 'Browser';
      if (compactUserAgent.includes('Firefox/')) browser = 'Firefox';
      else if (compactUserAgent.includes('Edg/')) browser = 'Edge';
      else if (compactUserAgent.includes('Chrome/')) browser = 'Chrome';
      else if (compactUserAgent.includes('Safari/')) browser = 'Safari';
      else if (compactUserAgent.includes('Opera/') || compactUserAgent.includes('OPR/')) browser = 'Opera';

      let os = 'Device';
      if (compactUserAgent.includes('Macintosh') || compactUserAgent.includes('Mac OS X')) os = 'macOS';
      else if (compactUserAgent.includes('Windows')) os = 'Windows';
      else if (compactUserAgent.includes('iPhone') || compactUserAgent.includes('iPad')) os = 'iOS';
      else if (compactUserAgent.includes('Android')) os = 'Android';
      else if (compactUserAgent.includes('Linux')) os = 'Linux';

      compactUserAgent = `${browser} (${os})`;
    }

    const logsToInsert = actions.map(act => {
      let cleanDetails = {};
      try {
        cleanDetails = sanitizePayload(act.details || {});
      } catch (e) {
        cleanDetails = {};
      }
      const pruned = {};
      if (cleanDetails && typeof cleanDetails === 'object') {
        if (cleanDetails.view) pruned.view = cleanDetails.view;
        if (cleanDetails.tag && cleanDetails.tag !== 'button') pruned.tag = cleanDetails.tag;
        if (cleanDetails.targetId) pruned.targetId = cleanDetails.targetId;
        if (cleanDetails.targetName) pruned.targetName = cleanDetails.targetName;
        if (cleanDetails.receiptNo) pruned.receiptNo = cleanDetails.receiptNo;
        if (cleanDetails.piNumber) pruned.piNumber = cleanDetails.piNumber;
        if (cleanDetails.revisionNo) pruned.revisionNo = cleanDetails.revisionNo;
        if (cleanDetails.totalAmount) pruned.totalAmount = cleanDetails.totalAmount;
        if (cleanDetails.totalQuantity) pruned.totalQuantity = cleanDetails.totalQuantity;
        if (cleanDetails.partyName) pruned.partyName = cleanDetails.partyName;
      }

      const validCategories = ['MUTATION', 'APPROVAL', 'AUTH', 'UI_CLICK', 'UI_INTERACTION', 'SYSTEM'];
      const actionCategory = validCategories.includes(act.actionCategory) ? act.actionCategory : 'UI_CLICK';

      const rawDate = act.timestamp ? new Date(act.timestamp) : new Date();
      const safeTimestamp = (rawDate instanceof Date && !isNaN(rawDate.getTime())) ? rawDate : new Date();

      const description = String(act.description || act.actionName || `User action in ${act.module || 'System'}`).trim() || 'User Action';

      const doc = {
        timestamp: safeTimestamp,
        username: user?.username || 'System',
        module: String(act.module || 'System'),
        action: String(act.action || 'CLICK'),
        actionCategory,
        description,
        status: 'SUCCESS'
      };

      if (user?.id) doc.userId = String(user.id);
      if (user?.role) doc.userRole = String(user.role);
      if (user?.name && user.name !== user.username) doc.displayName = String(user.name);
      if (clientIp && clientIp !== '127.0.0.1' && clientIp !== '::1') doc.ip = clientIp;
      if (compactUserAgent) doc.userAgent = compactUserAgent;
      if (act.path && act.path !== '/') doc.path = String(act.path);
      if (Object.keys(pruned).length > 0) doc.details = pruned;

      return doc;
    });

    if (logsToInsert.length > 0) {
      try {
        await ActivityLog.insertMany(logsToInsert, { ordered: false });
      } catch (insertErr) {
        // Silently tolerate write issues without throwing 500
      }

      // Update UserDailyActivity action count
      try {
        const todayStr = new Intl.DateTimeFormat('en-CA', {
          timeZone: '+06:00'
        }).format(new Date());
        await UserDailyActivity.findOneAndUpdate(
          { username: user.username, date: todayStr },
          {
            $inc: { actionCount: logsToInsert.length },
            $set: { lastActive: new Date() },
            $setOnInsert: { firstActive: new Date() }
          },
          { upsert: true }
        );
      } catch (_uaErr) { }
    }

    res.json({ success: true, count: logsToInsert.length });
  } catch (err) {
    console.warn('[ActivityTracker] Telemetry intake warning:', err.message);
    res.json({ success: false, message: 'Telemetry absorbed' });
  }
});

// 3.5. User Active Engagement Heartbeat API
apiRouter.post('/api/logs/heartbeat', async (req, res) => {
  try {
    const user = req.session?.user;
    if (!user || !user.username || user.username === 'anonymous') {
      return res.json({ success: true, recordedSeconds: 0 });
    }

    const username = user.username;
    const { activeSeconds = 0, tz = '+06:00' } = req.body || {};
    const seconds = Math.min(Math.max(parseInt(activeSeconds, 10) || 0, 0), 120);

    const todayStr = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz === '+06:00' ? 'Asia/Dhaka' : undefined
    }).format(new Date());

    const now = new Date();

    if (seconds > 0) {
      await UserDailyActivity.findOneAndUpdate(
        { username, date: todayStr },
        {
          $inc: { activeSeconds: seconds },
          $set: { lastActive: now, lastHeartbeat: now },
          $setOnInsert: { firstActive: now }
        },
        { upsert: true, returnDocument: 'after' }
      );
    } else {
      await UserDailyActivity.findOneAndUpdate(
        { username, date: todayStr },
        {
          $set: { lastActive: now, lastHeartbeat: now },
          $setOnInsert: { firstActive: now }
        },
        { upsert: true }
      );
    }

    res.json({ success: true, recordedSeconds: seconds });
  } catch (err) {
    console.error('[Heartbeat] Error:', err.message);
    res.status(500).json({ success: false, error: err.message });
  }
});

// 4. Purge/clear logs (Admin only) with physical disk compaction
apiRouter.delete('/api/logs/clear', adminOnly, async (req, res) => {
  try {
    const { olderThanDays, all } = req.body;
    let query = {};

    if (!all) {
      const days = parseInt(olderThanDays) || 30;
      const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
      query = { timestamp: { $lt: cutoff } };
    }

    const result = await ActivityLog.deleteMany(query);

    // Physically reclaim disk space in MongoDB
    try {
      await mongoose.connection.db.command({ compact: 'activitylogs' });
    } catch (compactErr) {
      console.warn('[ActivityLog] Compact warning:', compactErr.message);
    }

    // Record this clear action
    await logActivity({
      username: req.session?.user?.username || 'admin',
      userRole: 'admin',
      module: 'Log',
      action: 'DELETE',
      actionCategory: 'SYSTEM',
      description: all ? 'Admin purged all activity logs' : `Admin cleared logs older than ${olderThanDays || 30} days (${result.deletedCount} deleted)`,
      ip: req.headers['x-forwarded-for'] || req.socket?.remoteAddress || req.ip || '',
      method: 'DELETE',
      path: '/api/logs/clear',
      status: 'SUCCESS'
    });

    res.json({
      success: true,
      deletedCount: result.deletedCount,
      message: `Successfully deleted ${result.deletedCount} log entries and freed physical disk space`
    });
  } catch (err) {
    console.error('Error clearing logs:', err);
    res.status(500).json({ message: 'Failed to clear logs: ' + err.message });
  }
});

// Automated Activity Log & Notification Retention Housekeeping
const cleanupOldActivityLogs = async () => {
  try {
    const now = Date.now();
    // 1. Purge high-frequency UI_CLICK logs older than 7 days
    const clickCutoff = new Date(now - 7 * 24 * 60 * 60 * 1000);
    const clickRes = await ActivityLog.deleteMany({
      actionCategory: 'UI_CLICK',
      timestamp: { $lt: clickCutoff }
    });

    // 2. Purge audit logs older than 90 days
    const generalCutoff = new Date(now - 90 * 24 * 60 * 60 * 1000);
    const generalRes = await ActivityLog.deleteMany({
      timestamp: { $lt: generalCutoff }
    });

    // 3. Purge notifications older than 60 days to prevent ballooning database & backups
    const notifCutoff = new Date(now - 60 * 24 * 60 * 60 * 1000);
    const notifRes = await Notification.deleteMany({
      createdAt: { $lt: notifCutoff }
    });

    const totalCleaned = (clickRes.deletedCount || 0) + (generalRes.deletedCount || 0) + (notifRes.deletedCount || 0);
    if (totalCleaned > 0) {
      console.log(`[LogHousekeeping] Pruned ${totalCleaned} old records (${clickRes.deletedCount || 0} UI clicks, ${generalRes.deletedCount || 0} audit logs, ${notifRes.deletedCount || 0} notifications).`);
    }
  } catch (e) {
    console.warn('[LogHousekeeping] Retention run failed:', e.message);
  }
};

// Run housekeeping once a day and 15 seconds after startup
setInterval(cleanupOldActivityLogs, 24 * 60 * 60 * 1000);
setTimeout(cleanupOldActivityLogs, 15000);


// Auto-Backup Scheduling Logic (Optimized without employee images & minified)
const runAutoBackup = async () => {
  try {
    const BACKUP_DIR = await getBackupDir();
    if (!fs.existsSync(BACKUP_DIR)) {
      fs.mkdirSync(BACKUP_DIR, { recursive: true });
    }

    const setting = await BackupSetting.findOne({}).lean();
    const excludeEmployeeImages = setting ? setting.excludeEmployeeImages !== false : true;
    const excludeAttachments = setting ? setting.excludeAttachments === true : false;

    const models = mongoose.connection.models;
    const backupData = {};
    for (const modelName in models) {
      const Model = models[modelName];
      let documents = await Model.find({}).lean();
      documents = cleanBackupDocuments(modelName, documents, {
        excludeEmployeeImages,
        excludeAttachments
      });
      backupData[modelName] = documents;
    }

    const backupObj = {
      success: true,
      version: '1.0',
      timestamp: new Date().toISOString(),
      excludeEmployeeImages,
      excludeAttachments,
      data: backupData
    };

    const dateStr = new Date().toISOString().slice(0, 10);
    const timeStr = new Date().toTimeString().slice(0, 8).replace(/:/g, '-');
    const filename = `auto_backup_${dateStr}_${timeStr}.json`;
    // Write minified JSON (without indentation) to eliminate megabytes of redundant whitespace
    fs.writeFileSync(path.join(BACKUP_DIR, filename), JSON.stringify(backupObj));
    console.log(`[AutoBackup] Successfully backed up database to ${filename} (excludeEmployeeImages: ${excludeEmployeeImages}, excludeAttachments: ${excludeAttachments})`);

    await BackupSetting.findOneAndUpdate({}, { lastRun: new Date() }, { upsert: true });

    // Keep only last 10 auto backup files
    const files = fs.readdirSync(BACKUP_DIR)
      .filter(f => f.startsWith('auto_backup_') && f.endsWith('.json'))
      .map(f => ({ name: f, time: fs.statSync(path.join(BACKUP_DIR, f)).mtime.getTime() }))
      .sort((a, b) => b.time - a.time);

    if (files.length > 10) {
      for (let i = 10; i < files.length; i++) {
        fs.unlinkSync(path.join(BACKUP_DIR, files[i].name));
        console.log(`[AutoBackup] Deleted old backup file: ${files[i].name}`);
      }
    }
  } catch (err) {
    console.error('[AutoBackup] Error taking automated backup:', err);
  }
};

const checkIpExpiryNotifications = async () => {
  try {
    const records = await IpRecord.find();
    const targetRoles = ['Admin', 'Incharge', 'LC Manager', 'Border Manager', 'Data Entry'];

    for (const record of records) {
      let data;
      try {
        data = decryptData(record.data);
        if (!data || typeof data !== 'object') continue;
      } catch (err) {
        continue;
      }

      if (!data.closeDate) continue;

      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const closeDate = new Date(data.closeDate);
      closeDate.setHours(0, 0, 0, 0);
      const diffMs = closeDate.getTime() - today.getTime();
      const diffDays = Math.ceil(diffMs / (1000 * 60 * 60 * 24));

      let isExtended = data.isExtended;
      if (!isExtended && data.openingDate) {
        const openDate = new Date(data.openingDate);
        if (!isNaN(openDate.getTime()) && !isNaN(closeDate.getTime())) {
          const openCloseDiffMs = closeDate.getTime() - openDate.getTime();
          const openCloseDiffDays = Math.round(openCloseDiffMs / (1000 * 60 * 60 * 24));
          if (openCloseDiffDays > 121) {
            isExtended = true;
          }
        }
      }

      let computedStatus = "Active";
      if (closeDate < today) {
        computedStatus = "Expired";
      } else if (diffDays <= 5) {
        computedStatus = "Expire Soon";
      } else if (isExtended) {
        computedStatus = "Extended";
      }

      const hasSentExpireSoon = data.notificationSent?.expireSoon;
      const hasSentExpired = data.notificationSent?.expired;
      let hasUpdated = false;

      const formattedCloseDate = new Date(data.closeDate).toLocaleDateString('en-GB');

      if (computedStatus === 'Expire Soon' && !hasSentExpireSoon) {
        const newNotif = {
          title: 'IP Expiring Soon',
          message: `IP No: ${data.ipNumber} (${data.ipParty}) is expiring soon on ${formattedCloseDate}.`,
          targetRoles,
          targetUsers: [],
          isSystemic: true,
          readByUsers: [],
          createdBy: 'system',
          createdByName: 'System Scheduler'
        };

        const notificationDoc = new Notification({
          data: encryptData(newNotif)
        });
        await notificationDoc.save();

        data.notificationSent = { ...(data.notificationSent || {}), expireSoon: true };
        hasUpdated = true;
      } else if (computedStatus === 'Expired' && !hasSentExpired) {
        const newNotif = {
          title: 'IP Expired',
          message: `IP No: ${data.ipNumber} (${data.ipParty}) has expired on ${formattedCloseDate}.`,
          targetRoles,
          targetUsers: [],
          isSystemic: true,
          readByUsers: [],
          createdBy: 'system',
          createdByName: 'System Scheduler'
        };

        const notificationDoc = new Notification({
          data: encryptData(newNotif)
        });
        await notificationDoc.save();

        data.notificationSent = { ...(data.notificationSent || {}), expired: true };
        hasUpdated = true;
      }

      if (hasUpdated) {
        const encryptedData = encryptData(data);
        await IpRecord.findByIdAndUpdate(record._id, { data: encryptedData });
        console.log(`[SystemScheduler] Triggered IP expiry notification for IP No: ${data.ipNumber}`);
      }
    }
  } catch (err) {
    console.error('[SystemScheduler] Error checking IP expiries:', err);
  }
};

const checkLcExpiryNotifications = async () => {
  try {
    const records = await LCManagement.find();
    const targetRoles = ['Admin', 'Incharge', 'LC Manager', 'Border Manager', 'Data Entry'];
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    for (const record of records) {
      let data;
      try {
        data = decryptData(record.data);
        if (data && data.data && typeof data.data === 'string' && !data.lcNo && !data.lcNoVal) {
          try { data = decryptData(data.data); } catch (e) { }
        }
        if (!data || typeof data !== 'object') continue;
      } catch (err) {
        continue;
      }

      let hasUpdated = false;
      data.notificationSent = data.notificationSent || {};

      const lcNoStr = data.lcNo || data.lcNoVal || '';
      const importerStr = data.importerName || data.importer || '';

      // 1. LC Expiry Date Check
      if (data.expiryDate) {
        const expiry = new Date(data.expiryDate);
        if (!isNaN(expiry.getTime())) {
          expiry.setHours(0, 0, 0, 0);
          const diffMs = expiry.getTime() - today.getTime();
          const diffDays = Math.ceil(diffMs / (1000 * 60 * 60 * 24));
          const formattedExpiryDate = expiry.toLocaleDateString('en-GB');

          if (diffDays >= 0 && diffDays <= 15) {
            if (!data.notificationSent.expireSoon) {
              const newNotif = {
                title: 'LC Expiring Soon',
                message: `LC No: ${lcNoStr}${importerStr ? ` (${importerStr})` : ''} is expiring soon on ${formattedExpiryDate}.`,
                targetRoles,
                targetUsers: [],
                isSystemic: true,
                link: 'lc-management-section',
                highlightId: lcNoStr,
                readByUsers: [],
                createdBy: 'system',
                createdByName: 'System Scheduler'
              };

              const notificationDoc = new Notification({
                data: encryptData(newNotif)
              });
              await notificationDoc.save();

              data.notificationSent.expireSoon = true;
              hasUpdated = true;
            }
          } else if (diffDays < 0) {
            if (!data.notificationSent.expired) {
              const newNotif = {
                title: 'LC Expired',
                message: `LC No: ${lcNoStr}${importerStr ? ` (${importerStr})` : ''} has expired on ${formattedExpiryDate}.`,
                targetRoles,
                targetUsers: [],
                isSystemic: true,
                link: 'lc-management-section',
                highlightId: lcNoStr,
                readByUsers: [],
                createdBy: 'system',
                createdByName: 'System Scheduler'
              };

              const notificationDoc = new Notification({
                data: encryptData(newNotif)
              });
              await notificationDoc.save();

              data.notificationSent.expired = true;
              hasUpdated = true;
            }
          } else if (diffDays > 15) {
            if (data.notificationSent.expireSoon || data.notificationSent.expired) {
              data.notificationSent.expireSoon = false;
              data.notificationSent.expired = false;
              hasUpdated = true;
            }
          }
        }
      }

      // 2. Latest Shipment Date Check
      const shipmentDateStr = data.latestShipmentDate || data.extendedShipmentDate;
      if (shipmentDateStr) {
        const shipment = new Date(shipmentDateStr);
        if (!isNaN(shipment.getTime())) {
          shipment.setHours(0, 0, 0, 0);
          const diffMs = shipment.getTime() - today.getTime();
          const diffDays = Math.ceil(diffMs / (1000 * 60 * 60 * 24));
          const formattedShipmentDate = shipment.toLocaleDateString('en-GB');

          if (diffDays >= 0 && diffDays <= 7) {
            if (!data.notificationSent.shipmentExpireSoon) {
              const newNotif = {
                title: 'LC Latest Shipment Date Expiring Soon',
                message: `LC No: ${lcNoStr}${importerStr ? ` (${importerStr})` : ''} latest shipment date is expiring soon on ${formattedShipmentDate}.`,
                targetRoles,
                targetUsers: [],
                isSystemic: true,
                link: 'lc-management-section',
                highlightId: lcNoStr,
                readByUsers: [],
                createdBy: 'system',
                createdByName: 'System Scheduler'
              };

              const notificationDoc = new Notification({
                data: encryptData(newNotif)
              });
              await notificationDoc.save();

              data.notificationSent.shipmentExpireSoon = true;
              hasUpdated = true;
            }
          } else if (diffDays < 0) {
            if (!data.notificationSent.shipmentExpired) {
              const newNotif = {
                title: 'LC Latest Shipment Date Expired',
                message: `LC No: ${lcNoStr}${importerStr ? ` (${importerStr})` : ''} latest shipment date expired on ${formattedShipmentDate}.`,
                targetRoles,
                targetUsers: [],
                isSystemic: true,
                link: 'lc-management-section',
                highlightId: lcNoStr,
                readByUsers: [],
                createdBy: 'system',
                createdByName: 'System Scheduler'
              };

              const notificationDoc = new Notification({
                data: encryptData(newNotif)
              });
              await notificationDoc.save();

              data.notificationSent.shipmentExpired = true;
              hasUpdated = true;
            }
          } else if (diffDays > 7) {
            if (data.notificationSent.shipmentExpireSoon || data.notificationSent.shipmentExpired) {
              data.notificationSent.shipmentExpireSoon = false;
              data.notificationSent.shipmentExpired = false;
              hasUpdated = true;
            }
          }
        }
      }

      if (hasUpdated) {
        const encryptedData = encryptData(data);
        await LCManagement.findByIdAndUpdate(record._id, { data: encryptedData });
        console.log(`[SystemScheduler] Triggered LC notification update for LC No: ${lcNoStr}`);
      }
    }
  } catch (err) {
    console.error('[SystemScheduler] Error checking LC expiries:', err);
  }
};

const checkAndRunBackup = async () => {
  // Check IP Expiry Notifications
  await checkIpExpiryNotifications();
  // Check LC Expiry Notifications
  await checkLcExpiryNotifications();

  try {
    let setting = await BackupSetting.findOne({});
    if (!setting) {
      setting = await BackupSetting.create({
        enabled: false,
        schedule: 'daily',
        time: '02:00',
        dayOfWeek: 0,
        dayOfMonth: 1,
        backupDirectory: 'backups',
        timezoneOffset: 0
      });
    }

    if (!setting.enabled) return;

    const now = new Date();
    // Convert server time (UTC milliseconds) to user local time using saved offset
    const userOffset = setting.timezoneOffset !== undefined ? setting.timezoneOffset : 0;
    const userLocalTime = new Date(now.getTime() - (userOffset * 60 * 1000));

    const currentHour = String(userLocalTime.getUTCHours()).padStart(2, '0');
    const currentMinute = String(userLocalTime.getUTCMinutes()).padStart(2, '0');
    const currentTimeStr = `${currentHour}:${currentMinute}`;

    if (currentTimeStr !== setting.time) return;

    if (setting.lastRun && (now.getTime() - new Date(setting.lastRun).getTime()) < 90 * 1000) {
      return;
    }

    let shouldBackup = false;
    if (setting.schedule === 'daily') {
      shouldBackup = true;
    } else if (setting.schedule === 'weekly') {
      if (userLocalTime.getUTCDay() === setting.dayOfWeek) {
        shouldBackup = true;
      }
    } else if (setting.schedule === 'monthly') {
      if (userLocalTime.getUTCDate() === setting.dayOfMonth) {
        shouldBackup = true;
      }
    }

    if (shouldBackup) {
      await runAutoBackup();
    }
  } catch (err) {
    console.error('[AutoBackup] Scheduler error:', err);
  }
};

// Run check immediately on start, then tick every 60 seconds
checkAndRunBackup();
setInterval(checkAndRunBackup, 60 * 1000);

app.get('/health', (req, res) => {
  res.status(200).json({ status: 'ok', message: 'Server is healthy' });
});

// ═══════════════════════════════════════════════════════════════════════════════
// ATTENDANCE MODULE — ZKTech F8 Integration
// ═══════════════════════════════════════════════════════════════════════════════

// ─── Helper: day diff between two YYYY-MM-DD strings ─────────────────────────
const dayDiff = (from, to) => {
  const a = new Date(from), b = new Date(to);
  return Math.max(1, Math.round((b - a) / (1000 * 60 * 60 * 24)) + 1);
};

// ─── Helper: compute AttendanceLog from punches for one employee on one date ──
async function processEmployeeDay(employeeId, date) {
  try {
    // Normalize date to "YYYY-MM-DD" in Asia/Dhaka
    let dStr = (date || '').trim();
    if (/^\d{1,2}[-/]\d{1,2}[-/]\d{4}$/.test(dStr)) {
      const [d, m, y] = dStr.split(/[-/]/);
      dStr = `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
    }
    if (!dStr) {
      dStr = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(new Date());
    }

    const dayStart = new Date(`${dStr}T00:00:00.000+06:00`);
    const dayEnd = new Date(`${dStr}T23:59:59.999+06:00`);

    const punches = await AttendancePunch.find({
      employeeId,
      punchTime: { $gte: dayStart, $lte: dayEnd }
    }).sort({ punchTime: 1 });

    if (punches.length === 0) return null;

    // Get shift for employee:
    // 1. Check DeviceMapping explicit shiftId
    // 2. Check ShiftConfig.applicableTo containing employeeId
    // 3. Check ShiftConfig.isDefault
    // 4. Fallback to any ShiftConfig
    let shift = null;
    const devMapping = await DeviceMapping.findOne({
      $or: [{ employeeId }, { employeeId: String(employeeId) }]
    });
    if (devMapping && devMapping.shiftId) {
      shift = await ShiftConfig.findById(devMapping.shiftId);
    }
    if (!shift) {
      shift = await ShiftConfig.findOne({
        $or: [
          { applicableTo: employeeId },
          { applicableTo: String(employeeId) }
        ]
      });
    }
    if (!shift) {
      shift = await ShiftConfig.findOne({ isDefault: true });
    }
    if (!shift) {
      shift = await ShiftConfig.findOne();
    }

    const inPunches = punches.filter(p => p.punchType === 'IN' || p.punchType === 'UNKNOWN');
    const outPunches = punches.filter(p => p.punchType === 'OUT');

    const firstIn = inPunches[0]?.punchTime || punches[0].punchTime;
    let lastOut = outPunches.length ? outPunches[outPunches.length - 1].punchTime : null;

    // If multiple punches exist but none explicitly marked OUT, use the latest punch as lastOut
    if (!lastOut && punches.length > 1) {
      lastOut = punches[punches.length - 1].punchTime;
    }

    let totalHours = 0;
    let overtimeHours = 0;
    let lateMinutes = 0;
    let status = 'PRESENT';

    if (firstIn && lastOut) {
      const diffMs = new Date(lastOut).getTime() - new Date(firstIn).getTime();
      totalHours = Math.round((diffMs / (1000 * 60 * 60)) * 100) / 100;
    }

    if (shift) {
      const shiftStart = new Date(`${dStr}T${shift.startTime}:00.000+06:00`);
      const shiftEnd = new Date(`${dStr}T${shift.endTime}:00.000+06:00`);

      const lateMs = new Date(firstIn).getTime() - shiftStart.getTime();
      const lateMin = lateMs / (1000 * 60);
      const grace = Number(shift.graceMinutes) || 0;

      if (lateMin > (grace + 240)) {
        status = 'HALF_DAY';
        lateMinutes = Math.max(0, Math.round(lateMin));
      } else if (lateMin > grace) {
        status = 'LATE';
        lateMinutes = Math.max(0, Math.round(lateMin));
      }

      const [sh, sm] = shift.startTime.split(':').map(Number);
      const [eh, em] = shift.endTime.split(':').map(Number);
      const breakMins = Number(shift.breakMinutes) || 0;
      const scheduledShiftHours = Math.max(0, (eh + em / 60) - (sh + sm / 60) - (breakMins / 60));

      // Calculate Overtime (OT) based on assigned shift:
      if (lastOut) {
        // 1. Time worked after scheduled shift end
        let otAfterShiftEnd = 0;
        if (new Date(lastOut) > shiftEnd) {
          const diffMs = new Date(lastOut).getTime() - shiftEnd.getTime();
          otAfterShiftEnd = Math.round((diffMs / (1000 * 60 * 60)) * 100) / 100;
        }

        // 2. Total worked hours exceeding scheduled shift work hours
        let otExcessHours = 0;
        if (totalHours > scheduledShiftHours) {
          otExcessHours = Math.round((totalHours - scheduledShiftHours) * 100) / 100;
        }

        // 3. Dedicated OT punches if present (punchType === 'OT_IN' / 'OT_OUT')
        let otDedicated = 0;
        const otIn = punches.filter(p => p.punchType === 'OT_IN');
        const otOut = punches.filter(p => p.punchType === 'OT_OUT');
        if (otIn.length && otOut.length) {
          const otDiff = (new Date(otOut[otOut.length - 1].punchTime).getTime() - new Date(otIn[0].punchTime).getTime()) / (1000 * 3600);
          if (otDiff > 0) otDedicated = Math.round(otDiff * 100) / 100;
        }

        overtimeHours = Math.max(0, otAfterShiftEnd, otExcessHours, otDedicated);
      }
    }

    return {
      firstIn,
      lastOut,
      totalHours,
      overtimeHours,
      lateMinutes: typeof lateMinutes !== 'undefined' ? lateMinutes : 0,
      status,
      shiftId: shift?._id || null,
      shiftName: shift?.shiftName || ''
    };
  } catch (e) {
    console.error('[Attendance] processEmployeeDay error:', e.message);
    return null;
  }
}

// ─── Unified Helper: Process attendance for ALL employees on targetDate ───────────
let lastDashboardAttendanceProcessTime = 0;
let dashboardAttendanceProcessPromise = null;

async function processAttendanceForDate(date, shouldBroadcast = true) {
  let targetDate = (date || '').trim();
  if (!targetDate) {
    targetDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(new Date());
  } else if (/^\d{1,2}[-/]\d{1,2}[-/]\d{4}$/.test(targetDate)) {
    const [d, m, y] = targetDate.split(/[-/]/);
    targetDate = `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  }

  const dayStart = new Date(`${targetDate}T00:00:00.000+06:00`);
  const dayEnd = new Date(`${targetDate}T23:59:59.999+06:00`);

  // First, resolve any unmatched punches on this date via DeviceMapping
  try {
    const unmatchedPunches = await AttendancePunch.find({
      punchTime: { $gte: dayStart, $lte: dayEnd },
      $or: [{ employeeId: null }, { unmatched: true }]
    });
    if (unmatchedPunches.length > 0) {
      const allMappings = await DeviceMapping.find().lean();
      const mapByEnroll = new Map();
      allMappings.forEach(m => {
        if (m.enrollId && m.employeeId) mapByEnroll.set(Number(m.enrollId), m.employeeId);
      });
      for (const p of unmatchedPunches) {
        const mappedEmpId = mapByEnroll.get(Number(p.enrollId));
        if (mappedEmpId) {
          await AttendancePunch.updateOne(
            { _id: p._id },
            { $set: { employeeId: mappedEmpId, unmatched: false } }
          );
        }
      }
    }
  } catch (err) {
    console.warn('[Attendance] Unmatched punches mapping resolution error:', err.message);
  }

  // Get all unique employeeIds that punched on this date
  const uniqueEmployees = await AttendancePunch.distinct('employeeId', {
    punchTime: { $gte: dayStart, $lte: dayEnd },
    employeeId: { $ne: null }
  });

  let processed = 0;
  const allEmployees = await Employee.find({});

  for (const emp of allEmployees) {
    let dec;
    try {
      dec = decryptRecordWithUnwrap(emp.data);
    } catch (e) {
      continue;
    }
    if (!dec) continue;

    const empObjId = emp._id;
    const hasPunch = uniqueEmployees.some(id => id && id.toString() === empObjId.toString());

    if (hasPunch) {
      const result = await processEmployeeDay(empObjId, targetDate);
      if (result) {
        const existingLog = await AttendanceLog.findOne({ employeeId: empObjId, date: targetDate });
        if (existingLog && existingLog.manualOverride) {
          // Preserve manual override status, but update in/out punch times if available
          await AttendanceLog.findOneAndUpdate(
            { employeeId: empObjId, date: targetDate },
            {
              $set: {
                firstPunchIn: existingLog.firstPunchIn || result.firstIn,
                lastPunchOut: result.lastOut || existingLog.lastPunchOut,
                totalHours: result.totalHours > 0 ? result.totalHours : existingLog.totalHours
              }
            }
          );
        } else {
          await AttendanceLog.findOneAndUpdate(
            { employeeId: empObjId, date: targetDate },
            {
              $set: {
                employeeId: empObjId,
                employeeName: dec?.name || dec?.nameEn || dec?.firstName || 'Employee',
                employeeEmpId: dec?.employeeId || '',
                date: targetDate,
                shiftId: result.shiftId,
                shiftName: result.shiftName || '',
                firstPunchIn: result.firstIn,
                lastPunchOut: result.lastOut,
                totalHours: result.totalHours,
                overtimeHours: result.overtimeHours,
                lateMinutes: result.lateMinutes || 0,
                status: result.status,
                manualOverride: false
              }
            },
            { upsert: true, returnDocument: 'after' }
          );
        }

        await AttendancePunch.updateMany(
          { employeeId: empObjId, punchTime: { $gte: dayStart, $lte: dayEnd } },
          { $set: { processed: true } }
        );
        processed++;
      }
    } else {
      // If inactive and no punch, skip creating absent record
      if (dec?.status === 'Inactive') continue;

      // Ensure record exists (don't overwrite manual corrections)
      const existing = await AttendanceLog.findOne({ employeeId: empObjId, date: targetDate });
      if (!existing) {
        let empShift = null;
        try {
          const devMap = await DeviceMapping.findOne({ $or: [{ employeeId: empObjId }, { employeeId: String(empObjId) }] });
          if (devMap && devMap.shiftId) empShift = await ShiftConfig.findById(devMap.shiftId);
          if (!empShift) empShift = await ShiftConfig.findOne({ $or: [{ applicableTo: empObjId }, { applicableTo: String(empObjId) }] });
          if (!empShift) empShift = await ShiftConfig.findOne({ isDefault: true }) || await ShiftConfig.findOne();
        } catch (_) { }

        const dObj = new Date(`${targetDate}T12:00:00.000+06:00`);
        const dayName = new Intl.DateTimeFormat('en-US', { weekday: 'long', timeZone: 'Asia/Dhaka' }).format(dObj);
        const isShiftHoliday = Array.isArray(empShift?.holidays) && empShift.holidays.includes(dayName);

        await AttendanceLog.create({
          employeeId: empObjId,
          employeeName: dec?.name || dec?.nameEn || dec?.firstName || 'Employee',
          employeeEmpId: dec?.employeeId || '',
          date: targetDate,
          shiftId: empShift?._id || null,
          shiftName: empShift?.shiftName || '',
          status: isShiftHoliday ? 'WEEKEND' : 'ABSENT'
        });
      }
    }
  }

  // Only broadcast if explicitly requested and actual punch logs were updated
  if (shouldBroadcast && processed > 0) {
    try {
      broadcastUpdate('attendance', 'logs_updated', { date: targetDate, processed });
    } catch (_) { }
  }

  return { targetDate, processed, totalEmployees: allEmployees.length };
}

async function triggerDashboardAutoProcess(todayDhaka, weekDateStrings = []) {
  const now = Date.now();
  if (dashboardAttendanceProcessPromise) {
    return dashboardAttendanceProcessPromise;
  }
  // Cooldown throttle to prevent rapid hammering of the attendance processing engine
  if (now - lastDashboardAttendanceProcessTime < 15000) {
    return { skipped: true };
  }
  lastDashboardAttendanceProcessTime = now;
  dashboardAttendanceProcessPromise = (async () => {
    // 1. Process today (shouldBroadcast=false to avoid runaway websocket loops when loading dashboard)
    const todayRes = await processAttendanceForDate(todayDhaka, false);

    // 2. Also check if any past days in current week have unprocessed punches
    if (Array.isArray(weekDateStrings)) {
      const pastDaysInWeek = weekDateStrings.filter(dStr => dStr < todayDhaka);
      for (const dStr of pastDaysInWeek) {
        const dayStart = new Date(`${dStr}T00:00:00.000+06:00`);
        const dayEnd = new Date(`${dStr}T23:59:59.999+06:00`);
        const hasUnprocessed = await AttendancePunch.exists({
          punchTime: { $gte: dayStart, $lte: dayEnd },
          employeeId: { $ne: null },
          processed: { $ne: true }
        });
        if (hasUnprocessed) {
          await processAttendanceForDate(dStr, false);
        }
      }
    }
    return todayRes;
  })()
    .catch(err => {
      console.warn('[Attendance] Auto-process error:', err.message);
      return { error: err.message };
    })
    .finally(() => {
      dashboardAttendanceProcessPromise = null;
    });

  return dashboardAttendanceProcessPromise;
}

// ─── Parse ZKTeco Timestamps with Explicit Asia/Dhaka (+06:00) Guarantee ──────
function parsePunchTimestamp(stamp) {
  if (!stamp) return new Date();
  if (stamp instanceof Date) {
    return isNaN(stamp.getTime()) ? new Date() : stamp;
  }
  const str = String(stamp).trim();
  if (!str) return new Date();

  // If timestamp already includes timezone (+06:00, -05:00, Z)
  if (str.endsWith('Z') || /[+-]\d{2}:?\d{2}$/.test(str)) {
    const d = new Date(str);
    if (!isNaN(d.getTime())) return d;
  }

  // ZKTeco machine timestamps are in local Bangladesh time (e.g. "2026-11-23 10:15:20" or "2026-11-23T10:15:20")
  const isoLike = str.replace(' ', 'T');
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?(\.\d+)?$/.test(isoLike)) {
    const d = new Date(`${isoLike}+06:00`);
    if (!isNaN(d.getTime())) return d;
  }

  const fallback = new Date(str);
  return isNaN(fallback.getTime()) ? new Date() : fallback;
}

// Auto-correct any punches that were saved with VPS UTC offset instead of Bangladesh (+06:00)
const fixShiftedPunches = async () => {
  try {
    const since = new Date(Date.now() - 7 * 24 * 3600 * 1000);
    const punches = await AttendancePunch.find({ createdAt: { $gte: since } });
    let fixedCount = 0;
    for (const p of punches) {
      if (p.rawPayload) {
        try {
          const raw = typeof p.rawPayload === 'string' ? JSON.parse(p.rawPayload) : p.rawPayload;
          const stamp = raw.Stamp || raw.stamp || raw.DateTime || raw.datetime || raw.recordTime;
          if (stamp && typeof stamp === 'string' && !stamp.includes('Z') && !stamp.includes('+')) {
            const correctTime = parsePunchTimestamp(stamp);
            if (Math.abs(correctTime.getTime() - new Date(p.punchTime).getTime()) >= 5 * 3600 * 1000) {
              await AttendancePunch.updateOne({ _id: p._id }, { $set: { punchTime: correctTime } });
              fixedCount++;
            }
          }
        } catch (_) {}
      } else if (new Date(p.punchTime).getTime() > Date.now()) {
        const correctTime = new Date(p.punchTime.getTime() - (6 * 3600 * 1000));
        await AttendancePunch.updateOne({ _id: p._id }, { $set: { punchTime: correctTime } });
        fixedCount++;
      }
    }
    if (fixedCount > 0) {
      console.log(`[Attendance] Successfully corrected timezone for ${fixedCount} shifted punch record(s).`);
    }
  } catch (err) {
    console.warn('[Attendance] Punch time correction notice:', err.message);
  }
};
setTimeout(fixShiftedPunches, 3500);

// ─── Intelligent Biometric Punch Type Resolution (IN vs OUT) ─────────────────
/**
 * Resolves punchType ('IN' vs 'OUT') for an array of punches for a single user on a single day.
 * ZKTeco hardware devices default to state 0 ('IN') for all scans unless an employee explicitly
 * presses the check-out button. This resolves:
 * - First punch of the day: ALWAYS 'IN'
 * - Last punch of the day (if multiple): ALWAYS 'OUT'
 * - Repeat taps near arrival (< 20 mins): 'IN'
 * - Departure taps near end of day / evening (< 45 mins of last punch, or >= 17:00): 'OUT'
 * - Intermediate midday punches (e.g. lunch): alternating OUT / IN
 */
const resolvePunchesForUserDay = (punches) => {
  if (!Array.isArray(punches) || punches.length === 0) return [];
  const sorted = [...punches].sort((a, b) => new Date(a.punchTime).getTime() - new Date(b.punchTime).getTime());
  const count = sorted.length;

  if (count === 1) {
    const p = sorted[0];
    const explicit = (p.punchType && !['UNKNOWN', 'IN'].includes(p.punchType)) ? p.punchType : null;
    return [{ ...p, punchType: explicit || 'IN' }];
  }

  const firstTime = new Date(sorted[0].punchTime).getTime();
  const lastTime = new Date(sorted[count - 1].punchTime).getTime();

  return sorted.map((p, idx) => {
    const explicit = (p.punchType && !['UNKNOWN', 'IN'].includes(p.punchType)) ? p.punchType : null;
    if (explicit) return { ...p, punchType: explicit };

    const t = new Date(p.punchTime).getTime();

    // 1. Earliest punch of the day is Check-In
    if (idx === 0) {
      return { ...p, punchType: 'IN' };
    }
    // 2. Latest punch of the day is Check-Out
    if (idx === count - 1) {
      return { ...p, punchType: 'OUT' };
    }
    // 3. Repeat taps close to arrival (< 20 mins from first punch)
    if (t - firstTime <= 20 * 60 * 1000) {
      return { ...p, punchType: 'IN' };
    }
    // 4. Repeat departure taps (< 45 mins from final punch)
    if (lastTime - t <= 45 * 60 * 1000) {
      return { ...p, punchType: 'OUT' };
    }
    // 5. Evening punches after 16:30 (4:30 PM) Dhaka time
    const hourStr = new Intl.DateTimeFormat('en-US', { hour: 'numeric', hour12: false, timeZone: 'Asia/Dhaka' }).format(new Date(p.punchTime));
    const hourNum = parseInt(hourStr, 10);
    if (hourNum >= 17) {
      return { ...p, punchType: 'OUT' };
    }
    // 6. Midday / lunch break intermediate punches: alternate OUT / IN
    return { ...p, punchType: (idx % 2 === 1) ? 'OUT' : 'IN' };
  });
};

const enrichPunchesWithDynamicType = async (punches) => {
  if (!Array.isArray(punches) || punches.length === 0) return [];

  const neededKeys = new Set();
  const dayRanges = new Map();

  for (const p of punches) {
    if (!p.punchTime) continue;
    const dayStr = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(new Date(p.punchTime));
    const enrollId = Number(p.enrollId);
    neededKeys.add(`${enrollId}_${dayStr}`);
    if (!dayRanges.has(dayStr)) {
      dayRanges.set(dayStr, {
        start: new Date(`${dayStr}T00:00:00.000+06:00`),
        end: new Date(`${dayStr}T23:59:59.999+06:00`)
      });
    }
  }

  const orConditions = [];
  dayRanges.forEach((range) => {
    orConditions.push({ punchTime: { $gte: range.start, $lte: range.end } });
  });

  let allDayPunches = [];
  if (orConditions.length > 0) {
    try {
      allDayPunches = await AttendancePunch.find(
        orConditions.length === 1 ? orConditions[0] : { $or: orConditions },
        '_id enrollId punchTime punchType'
      ).lean();
    } catch (_) { }
  }

  const combinedMap = new Map();
  for (const p of allDayPunches) {
    combinedMap.set(String(p._id), p);
  }
  for (const p of punches) {
    if (p._id) combinedMap.set(String(p._id), p);
  }

  const userDayMap = new Map();
  for (const p of combinedMap.values()) {
    const dayStr = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(new Date(p.punchTime));
    const enrollId = Number(p.enrollId);
    const key = `${enrollId}_${dayStr}`;
    if (neededKeys.has(key)) {
      if (!userDayMap.has(key)) userDayMap.set(key, []);
      userDayMap.get(key).push(p);
    }
  }

  const resolvedTypeById = new Map();
  for (const [, userPunches] of userDayMap.entries()) {
    const sorted = resolvePunchesForUserDay(userPunches);
    for (const sp of sorted) {
      if (sp._id) resolvedTypeById.set(String(sp._id), sp.punchType);
    }
  }

  return punches.map(p => {
    const resolved = p._id ? resolvedTypeById.get(String(p._id)) : null;
    return {
      ...p,
      punchType: resolved || p.punchType || 'IN'
    };
  });
};

const autoHealPunchTypesForDate = async (dateStr) => {
  try {
    if (!dateStr) return;
    const dayStart = new Date(`${dateStr}T00:00:00.000+06:00`);
    const dayEnd = new Date(`${dateStr}T23:59:59.999+06:00`);

    const dayPunches = await AttendancePunch.find({
      punchTime: { $gte: dayStart, $lte: dayEnd }
    }).lean();

    if (!dayPunches.length) return;

    const groups = new Map();
    for (const p of dayPunches) {
      const eid = Number(p.enrollId);
      if (!groups.has(eid)) groups.set(eid, []);
      groups.get(eid).push(p);
    }

    const bulkOps = [];
    for (const [, userPunches] of groups.entries()) {
      if (userPunches.length <= 1) continue;
      const resolved = resolvePunchesForUserDay(userPunches);
      for (const r of resolved) {
        const original = userPunches.find(x => String(x._id) === String(r._id));
        if (original && r.punchType && r.punchType !== original.punchType) {
          bulkOps.push({
            updateOne: {
              filter: { _id: r._id },
              update: { $set: { punchType: r.punchType } }
            }
          });
        }
      }
    }

    if (bulkOps.length > 0) {
      await AttendancePunch.bulkWrite(bulkOps, { ordered: false });
      console.log(`[Attendance] Auto-corrected punchType (IN/OUT) for ${bulkOps.length} record(s) on ${dateStr}.`);
    }
  } catch (err) {
    console.warn(`[Attendance] Auto-heal punch types error for ${dateStr}:`, err.message);
  }
};

const autoHealRecentPunchTypes = async (days = 14) => {
  try {
    const today = new Date();
    for (let i = 0; i < days; i++) {
      const d = new Date(today.getTime() - i * 24 * 3600 * 1000);
      const dayStr = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(d);
      await autoHealPunchTypesForDate(dayStr);
    }
  } catch (err) {
    console.warn('[Attendance] Auto-heal recent punch types notice:', err.message);
  }
};
setTimeout(() => autoHealRecentPunchTypes(14), 4500);

// Middleware for /iclock and /cdata to accept raw text payloads from ZKTeco devices
app.use(['/iclock', '/cdata'], express.text({ type: ['text/*', 'application/octet-stream', '*/*'], limit: '10mb' }));

// ─── ZKTeco Cloud ADMS Live Connection Tracker & Sync Stamp Storage ─────────
const admsDeviceStampMap = new Map();

const admsLiveTracker = {
  lastSeen: null,
  sn: null,
  ip: null,
  totalPunches: 0,
  lastPunchAt: null,
  lastStamp: '0',
  touch(sn, ip, stamp) {
    this.sn = sn || this.sn || 'F8-DEVICE';
    this.ip = ip || this.ip;
    if (stamp) {
      this.lastStamp = String(stamp);
      admsDeviceStampMap.set(this.sn, String(stamp));
    }
    this.lastSeen = new Date();
  },
  recordPunch(count = 1) {
    this.totalPunches += count;
    this.lastPunchAt = new Date();
    this.lastSeen = new Date();
  },
  isConnected() {
    if (!this.lastSeen) return false;
    // Considered connected if device pinged/pushed within the last 120 seconds (ADMS default heartbeat is 30-60s)
    return (Date.now() - new Date(this.lastSeen).getTime()) < 120000;
  },
  getStatus() {
    const isConn = this.isConnected();
    return {
      connected: isConn,
      status: isConn ? 'connected' : 'disconnected',
      mode: 'ADMS',
      sn: this.sn,
      ip: this.ip,
      connectedAt: this.lastSeen,
      lastSyncAt: this.lastSeen,
      lastPunchAt: this.lastPunchAt,
      totalPunchesSession: this.totalPunches,
      lastStamp: this.lastStamp,
      lastError: null
    };
  }
};

function getCombinedDeviceStatus() {
  if (typeof zkLiveManager !== 'undefined' && zkLiveManager && zkLiveManager.status === 'connected') {
    return { ...zkLiveManager.getStatus(), mode: 'LAN_TCP' };
  }
  if (admsLiveTracker.isConnected()) {
    return admsLiveTracker.getStatus();
  }
  if (admsLiveTracker.lastSeen) {
    return admsLiveTracker.getStatus();
  }
  return typeof zkLiveManager !== 'undefined' && zkLiveManager
    ? { ...zkLiveManager.getStatus(), mode: 'LAN_TCP' }
    : { connected: false, status: 'disconnected', mode: 'NONE' };
}

// ─── 1. ZKTech ADMS Device Push Receiver ─────────────────────────────────────
// ZKTeco standard ADMS handshake: GET /iclock/cdata?SN=...&options=all
app.get(['/iclock/cdata', '/cdata', '/api/attendance/device/push'], (req, res) => {
  const sn = req.query.SN || req.query.sn || req.query.DeviceSN || 'F8-DEFAULT';
  const clientIp = req.headers['x-forwarded-for'] || req.socket.remoteAddress;
  console.log(`[ZKTeco ADMS] Handshake request from device SN: ${sn} (IP: ${clientIp})`);

  admsLiveTracker.touch(sn, clientIp);
  try {
    io.emit('zk_device_status', getCombinedDeviceStatus());
  } catch (_) { }

  const currentStamp = admsDeviceStampMap.get(sn) || admsLiveTracker.lastStamp || '0';
  res.set('Content-Type', 'text/plain');
  res.send(`GET OPTION FROM: ${sn}\nStamp=${currentStamp}\nOpStamp=0\nPhotoStamp=0\nErrorDelay=60\nDelay=30\nTransTimes=00:00;14:05\nTransInterval=1\nTransFlag=1111000000\nTimeZone=6\nRealtime=1\nEncrypt=0\nServerVersion=3.1.1\n`);
});

// ZKTeco heartbeat / command polling: GET /iclock/getrequest?SN=...
app.get(['/iclock/getrequest', '/getrequest'], (req, res) => {
  const sn = req.query.SN || req.query.sn || req.query.DeviceSN || 'F8-DEFAULT';
  const clientIp = req.headers['x-forwarded-for'] || req.socket.remoteAddress;
  admsLiveTracker.touch(sn, clientIp);
  try {
    io.emit('zk_device_status', getCombinedDeviceStatus());
  } catch (_) { }

  res.set('Content-Type', 'text/plain');
  res.send('OK\n');
});

// ZKTeco command response: POST /iclock/devicecmd
app.post(['/iclock/devicecmd', '/devicecmd'], (req, res) => {
  res.set('Content-Type', 'text/plain');
  res.send('OK\n');
});

// Fallback for registry and biometric template requests
app.all(['/iclock/registry', '/registry'], (req, res) => {
  const sn = req.query.SN || req.query.sn || req.query.DeviceSN || 'F8-DEFAULT';
  const clientIp = req.headers['x-forwarded-for'] || req.socket.remoteAddress;
  admsLiveTracker.touch(sn, clientIp);
  res.set('Content-Type', 'text/plain');
  res.send('OK\n');
});

app.all(['/iclock/fdata', '/fdata'], (req, res) => {
  const sn = req.query.SN || req.query.sn || req.query.DeviceSN || 'F8-DEFAULT';
  const clientIp = req.headers['x-forwarded-for'] || req.socket.remoteAddress;
  admsLiveTracker.touch(sn, clientIp);
  res.set('Content-Type', 'text/plain');
  res.send('OK\n');
});

// ZKTeco standard ADMS attendance push: POST /iclock/cdata
app.post(['/iclock/cdata', '/cdata', '/api/attendance/device/push'], async (req, res) => {
  try {
    const sn = req.query.SN || req.query.sn || req.query.DeviceSN || 'F8-DEFAULT';
    const clientIp = req.headers['x-forwarded-for'] || req.socket.remoteAddress;
    const table = req.query.table || req.query.Table || '';
    const rawBody = typeof req.body === 'string' ? req.body : (Buffer.isBuffer(req.body) ? req.body.toString('utf8') : JSON.stringify(req.body || {}));
    const stamp = req.query.Stamp || req.query.stamp;

    console.log(`[ZKTeco ADMS] Data push from device SN: ${sn}, table: ${table}, stamp: ${stamp || 'none'}, bodyLength: ${rawBody.length}`);
    admsLiveTracker.touch(sn, clientIp, stamp);

    const punches = [];

    // Format A: Tab-separated multi-line ATTLOG records (standard ZKTeco ADMS)
    if (rawBody && typeof rawBody === 'string' && rawBody.includes('\t')) {
      const lines = rawBody.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
      const punchTypeMap = { 0: 'IN', 1: 'OUT', 2: 'BREAK_OUT', 3: 'BREAK_IN' };
      for (const line of lines) {
        const parts = line.split('\t');
        if (parts.length >= 2) {
          const enrollId = parseInt(parts[0], 10);
          const punchTime = parsePunchTimestamp(parts[1]);
          if (!isNaN(enrollId) && enrollId > 0 && !isNaN(punchTime.getTime())) {
            const status = parseInt(parts[2], 10) || 0;
            punches.push({
              enrollId,
              punchTime,
              punchType: punchTypeMap[status] || 'UNKNOWN',
              verifyMode: parts[3] ? `MODE_${parts[3]}` : 'FINGERPRINT',
              deviceId: `F8-${sn}`,
              rawPayload: line
            });
          }
        }
      }
    } else {
      // Format B: Query params or JSON body (single punch fallback)
      const raw = { ...req.query, ...(typeof req.body === 'object' ? req.body : {}) };
      const enrollId = parseInt(raw.PIN || raw.pin || raw.UserId || 0, 10);
      const singleStamp = raw.Stamp || raw.stamp || raw.DateTime || raw.datetime;
      if (enrollId > 0 && singleStamp) {
        const punchTime = parsePunchTimestamp(singleStamp);
        const checked = parseInt(raw.Checked || raw.checked || 0, 10);
        const punchTypeMap = { 0: 'IN', 1: 'OUT', 2: 'BREAK_OUT', 3: 'BREAK_IN' };
        punches.push({
          enrollId,
          punchTime,
          punchType: punchTypeMap[checked] || 'UNKNOWN',
          verifyMode: raw.Verify || raw.verify || 'UNKNOWN',
          deviceId: `F8-${sn}`,
          rawPayload: JSON.stringify(raw)
        });
      }
    }

    if (punches.length > 0) {
      const result = await ingestPunchRecords(punches, `F8-${sn}`);
      const newlyCount = Number(result?.newInserted || 0);
      console.log(`[ZKTeco ADMS] Processed ${punches.length} punch(es) (${newlyCount} new, ${result.skippedDuplicates} duplicates) from ${sn}`);

      // Only emit socket events if actual new records were inserted
      if (newlyCount > 0) {
        admsLiveTracker.recordPunch(newlyCount);
        io.emit('zk_live_punch', {
          count: newlyCount,
          isBulk: punches.length > 5,
          message: punches.length > 5
            ? `Syncing device history: ${newlyCount} punch(es) imported`
            : `${newlyCount} new punch(es) captured via Cloud ADMS`
        });
        try {
          broadcastUpdate('attendance', 'punch_created', { count: newlyCount });
        } catch (_) { }
      }
    }

    try {
      io.emit('zk_device_status', getCombinedDeviceStatus());
    } catch (_) { }

    res.set('Content-Type', 'text/plain');
    res.send('OK\n');
  } catch (err) {
    console.error('[ZKTeco ADMS] Push processing error:', err.message);
    res.set('Content-Type', 'text/plain');
    res.send('OK\n');
  }
});

// ─── Robust ZKTeco Attendance Log Fetcher (Fast & Handles 50k+ logs without timeout) ──
async function fetchZkAttendances(ip, port = 4370, timeout = 30000, options = {}) {
  if (!ZKLib || !ZKConstants || !ZKUtils) {
    throw new Error('node-zklib is not installed or available on this server.');
  }
  const { COMMANDS, REQUEST_DATA } = ZKConstants;
  const { createTCPHeader } = ZKUtils;
  const { latestOnly = false, limit = 1000, fetchUsers = true, fullSync = false } = options;

  const zk = new ZKLib(ip, Number(port) || 4370, Number(timeout) || 30000, 4000);
  await zk.createSocket();
  const z = zk.zklibTcp;

  let users = [];
  let allPayload = Buffer.from([]);
  let shouldFetchLatestOnly = false;

  try {
    if (fetchUsers) {
      try {
        const userData = await zk.getUsers();
        users = Array.isArray(userData?.data) ? userData.data : (Array.isArray(userData) ? userData : []);
      } catch (_) { }
    }

    // Request attendance logs size
    z.replyId++;
    const buf = createTCPHeader(COMMANDS.CMD_DATA_WRRQ, z.sessionId, z.replyId, REQUEST_DATA.GET_ATTENDANCE_LOGS);
    const reply = await z.requestData(buf);
    const recvData = reply.subarray(16);
    const size = recvData.readUIntLE(1, 4);

    if (!size || size <= 4) {
      return { records: [], users };
    }

    const totalRecords = Math.floor((size - 4) / 40);
    // If buffer is large (>1500 records) and not explicit fullSync, fetch latest records to avoid network timeouts
    shouldFetchLatestOnly = latestOnly || (totalRecords > 1500 && !fullSync);

    if (shouldFetchLatestOnly) {
      const countToFetch = Math.min(totalRecords, limit || 1000);
      const totalBytesToFetch = countToFetch * 40;
      const startByte = 4 + (totalRecords - countToFetch) * 40;

      const CHUNK_SIZE = 400 * 40; // 16,000 bytes per chunk (record-aligned)
      let bytesRemaining = totalBytesToFetch;
      let currentOffset = startByte;

      while (bytesRemaining > 0) {
        const fetchLen = Math.min(bytesRemaining, CHUNK_SIZE);
        z.replyId++;
        const reqData = Buffer.alloc(8);
        reqData.writeUInt32LE(currentOffset, 0);
        reqData.writeUInt32LE(fetchLen, 4);
        const chunkBuf = createTCPHeader(COMMANDS.CMD_DATA_RDY, z.sessionId, z.replyId, reqData);

        const chunkData = await new Promise((resolve, reject) => {
          let bufferAcc = Buffer.from([]);
          let chunkTimer = setTimeout(() => {
            z.socket.off('data', onData);
            reject(new Error(`Timeout receiving chunk at offset ${currentOffset}`));
          }, 6000);

          function onData(d) {
            bufferAcc = Buffer.concat([bufferAcc, d]);
            while (bufferAcc.length >= 8) {
              if (bufferAcc.compare(Buffer.from([0x50, 0x50, 0x82, 0x7d]), 0, 4, 0, 4) !== 0) {
                bufferAcc = bufferAcc.subarray(1);
                continue;
              }
              const packetLen = bufferAcc.readUInt16LE(4);
              const totalPacketLen = 8 + packetLen;
              if (bufferAcc.length < totalPacketLen) break;

              const packet = bufferAcc.subarray(0, totalPacketLen);
              bufferAcc = bufferAcc.subarray(totalPacketLen);

              const commandId = packet.readUInt16LE(8);
              if (commandId === COMMANDS.CMD_DATA) {
                clearTimeout(chunkTimer);
                z.socket.off('data', onData);
                resolve(packet.subarray(16));
                return;
              }
            }
          }

          z.socket.on('data', onData);
          z.socket.write(chunkBuf);
        });

        allPayload = Buffer.concat([allPayload, chunkData]);
        currentOffset += fetchLen;
        bytesRemaining -= fetchLen;
      }
    } else {
      const MAX_CHUNK = 16 * 1024;
      let remain = size % MAX_CHUNK;
      let numberChunks = Math.floor(size / MAX_CHUNK);
      let totalChunks = numberChunks + (remain > 0 ? 1 : 0);

      for (let c = 0; c < totalChunks; c++) {
        const start = c * MAX_CHUNK;
        const chunkSize = (c === totalChunks - 1 && remain > 0) ? remain : MAX_CHUNK;

        const chunkData = await new Promise((resolve, reject) => {
          z.replyId++;
          const reqData = Buffer.alloc(8);
          reqData.writeUInt32LE(start, 0);
          reqData.writeUInt32LE(chunkSize, 4);
          const chunkBuf = createTCPHeader(COMMANDS.CMD_DATA_RDY, z.sessionId, z.replyId, reqData);

          let bufferAcc = Buffer.from([]);
          let chunkTimer = setTimeout(() => {
            z.socket.off('data', onData);
            reject(new Error(`Timeout receiving chunk ${c + 1}/${totalChunks}`));
          }, 8000);

          function onData(d) {
            bufferAcc = Buffer.concat([bufferAcc, d]);
            while (bufferAcc.length >= 8) {
              if (bufferAcc.compare(Buffer.from([0x50, 0x50, 0x82, 0x7d]), 0, 4, 0, 4) !== 0) {
                bufferAcc = bufferAcc.subarray(1);
                continue;
              }
              const packetLen = bufferAcc.readUInt16LE(4);
              const totalPacketLen = 8 + packetLen;
              if (bufferAcc.length < totalPacketLen) break;

              const packet = bufferAcc.subarray(0, totalPacketLen);
              bufferAcc = bufferAcc.subarray(totalPacketLen);

              const commandId = packet.readUInt16LE(8);
              if (commandId === COMMANDS.CMD_DATA) {
                clearTimeout(chunkTimer);
                z.socket.off('data', onData);
                resolve(packet.subarray(16));
                return;
              }
            }
          }

          z.socket.on('data', onData);
          z.socket.write(chunkBuf);
        });

        allPayload = Buffer.concat([allPayload, chunkData]);
      }
    }
  } finally {
    try {
      await zk.disconnect();
    } catch (_) { }
  }

  const logBuffer = shouldFetchLatestOnly ? allPayload : allPayload.subarray(4);
  const records = [];
  for (let i = 0; i <= logBuffer.length - 40; i += 40) {
    const slice = logBuffer.subarray(i, i + 40);
    const userSn = slice.readUIntLE(0, 2);
    const deviceUserId = slice.subarray(2, 11).toString('ascii').replace(/\0.*$/, '').trim();

    // Decode 32-bit ZKTeco timestamp with explicit Asia/Dhaka (+06:00) UTC offset
    let t = slice.readUInt32LE(27);
    const second = t % 60; t = Math.floor(t / 60);
    const minute = t % 60; t = Math.floor(t / 60);
    const hour = t % 24; t = Math.floor(t / 24);
    const day = (t % 31) + 1; t = Math.floor(t / 31);
    const month = t % 12; t = Math.floor(t / 12);
    const year = t + 2000;
    // Machine clock ticks in Bangladesh Time (+06:00).
    const recordTime = new Date(Date.UTC(year, month, day, hour, minute, second) - (6 * 3600 * 1000));

    const verifyByte = slice[26];
    const stateByte = slice[31];

    let verifyMode = 'FINGERPRINT';
    if (verifyByte === 4) verifyMode = 'CARD';
    else if (verifyByte === 0) verifyMode = 'PASSWORD';
    else if (verifyByte === 15) verifyMode = 'FACE';
    else if (verifyByte === 1) verifyMode = 'FINGERPRINT';

    records.push({
      userSn,
      deviceUserId,
      recordTime,
      verifyMode,
      verifyByte,
      stateByte
    });
  }

  // Calculate intelligent alternating punchType (IN / OUT / BREAK) per user per Dhaka calendar day
  const byUserDay = new Map();
  records.forEach(r => {
    const d = r.recordTime instanceof Date ? r.recordTime : new Date(r.recordTime);
    if (isNaN(d.getTime())) return;
    const dayStr = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(d);
    const key = String(r.deviceUserId || r.userSn) + '_' + dayStr;
    if (!byUserDay.has(key)) byUserDay.set(key, []);
    byUserDay.get(key).push(r);
  });

  const stateMap = { 0: 'IN', 1: 'OUT', 2: 'BREAK_OUT', 3: 'BREAK_IN', 4: 'OT_IN', 5: 'OT_OUT' };

  byUserDay.forEach(punches => {
    punches.sort((a, b) => new Date(a.recordTime).getTime() - new Date(b.recordTime).getTime());
    punches.forEach((p, idx) => {
      if (p.stateByte === 0 || p.stateByte === undefined) {
        if (punches.length === 1) {
          p.punchType = 'IN';
        } else if (idx === 0) {
          p.punchType = 'IN';
        } else if (idx === punches.length - 1) {
          p.punchType = 'OUT';
        } else {
          p.punchType = (idx % 2 === 0) ? 'IN' : 'OUT';
        }
      } else {
        p.punchType = stateMap[p.stateByte] || 'IN';
      }
    });
  });

  return { records, users };
}

// ─── Background Debounced Attendance Date Processing ────────────────────────
let debounceProcessTimer = null;
const pendingDatesToProcess = new Set();

function scheduleAttendanceDateProcessing(dates) {
  if (!Array.isArray(dates) || dates.length === 0) return;
  dates.forEach(d => pendingDatesToProcess.add(d));
  if (debounceProcessTimer) clearTimeout(debounceProcessTimer);
  debounceProcessTimer = setTimeout(async () => {
    const toProcess = Array.from(pendingDatesToProcess).sort().reverse().slice(0, 31);
    pendingDatesToProcess.clear();
    for (const d of toProcess) {
      try {
        await processAttendanceForDate(d, false);
      } catch (err) {
        console.warn(`[Attendance] Background auto-process error for ${d}:`, err.message);
      }
    }
    console.log(`[Attendance] Background completed attendance calculation for ${toProcess.length} date(s).`);
    try {
      broadcastUpdate('attendance', 'logs_processed', { dates: toProcess });
    } catch (_) { }
  }, 2500);
}

// ─── Punch Record Ingestion Pipeline ─────────────────────────────────────────
async function ingestPunchRecords(punches, defaultDeviceId = 'F8-DEFAULT') {
  if (!punches || punches.length === 0) return { newInserted: 0, skippedDuplicates: 0 };

  const allMappings = await DeviceMapping.find().lean();
  const mappingMap = new Map();
  allMappings.forEach(m => mappingMap.set(Number(m.enrollId), m));

  const validPunches = punches
    .map(p => ({
      enrollId: Number(p.enrollId),
      punchTime: parsePunchTimestamp(p.punchTime),
      punchType: p.punchType || 'UNKNOWN',
      verifyMode: p.verifyMode || 'FINGERPRINT/CARD',
      deviceId: p.deviceId || defaultDeviceId,
      rawPayload: p.rawPayload || ''
    }))
    .filter(p => p.enrollId > 0 && !isNaN(p.punchTime.getTime()))
    .sort((a, b) => b.punchTime.getTime() - a.punchTime.getTime());

  if (validPunches.length === 0) return { newInserted: 0, skippedDuplicates: 0 };

  let newInserted = 0;
  let skippedDuplicates = 0;
  const newlyInsertedDates = new Set();
  const BATCH_SIZE = 500;

  for (let i = 0; i < validPunches.length; i += BATCH_SIZE) {
    const batch = validPunches.slice(i, i + BATCH_SIZE);
    const times = batch.map(b => b.punchTime.getTime());
    const minTime = new Date(Math.min(...times) - 60000);
    const maxTime = new Date(Math.max(...times) + 60000);
    const minShifted = new Date(minTime.getTime() + 6 * 3600 * 1000);
    const maxShifted = new Date(maxTime.getTime() + 6 * 3600 * 1000);

    const existingDocs = await AttendancePunch.find({
      $or: [
        { punchTime: { $gte: minTime, $lte: maxTime } },
        { punchTime: { $gte: minShifted, $lte: maxShifted } }
      ]
    }, '_id enrollId punchTime').lean();

    const toInsert = [];

    for (const p of batch) {
      const pTime = p.punchTime.getTime();
      const isDup = existingDocs.some(e =>
        Number(e.enrollId) === p.enrollId &&
        Math.abs(new Date(e.punchTime).getTime() - pTime) <= 60000
      );
      if (isDup) {
        skippedDuplicates++;
        if (p.punchType && p.punchType !== 'UNKNOWN') {
          AttendancePunch.updateOne(
            {
              enrollId: p.enrollId,
              punchTime: {
                $gte: new Date(pTime - 60000),
                $lte: new Date(pTime + 60000)
              },
              $or: [{ punchType: 'UNKNOWN' }, { verifyMode: 'FINGERPRINT/CARD' }]
            },
            { $set: { punchType: p.punchType, verifyMode: p.verifyMode } }
          ).catch(() => { });
        }
        continue;
      }

      // Auto-heal any punch previously saved with a +6 hour UTC timezone shift error in production
      const shiftedTargetTime = pTime + (6 * 3600 * 1000);
      const shiftedDoc = existingDocs.find(e =>
        Number(e.enrollId) === p.enrollId &&
        Math.abs(new Date(e.punchTime).getTime() - shiftedTargetTime) <= 60000
      );
      if (shiftedDoc) {
        await AttendancePunch.updateOne(
          { _id: shiftedDoc._id },
          { $set: { punchTime: p.punchTime, punchType: p.punchType, verifyMode: p.verifyMode } }
        ).catch(() => { });
        shiftedDoc.punchTime = p.punchTime;
        skippedDuplicates++;
        continue;
      }

      const isBatchDup = toInsert.some(e =>
        Number(e.enrollId) === p.enrollId &&
        Math.abs(e.punchTime.getTime() - pTime) <= 60000
      );
      if (isBatchDup) {
        skippedDuplicates++;
        continue;
      }

      const mapping = mappingMap.get(p.enrollId);
      const employeeId = mapping?.employeeId || null;
      toInsert.push({
        deviceId: p.deviceId,
        enrollId: p.enrollId,
        employeeId,
        punchTime: p.punchTime,
        punchType: p.punchType,
        verifyMode: p.verifyMode,
        rawPayload: p.rawPayload,
        processed: false,
        unmatched: !mapping
      });
      existingDocs.push({ enrollId: p.enrollId, punchTime: p.punchTime });
    }

    if (toInsert.length > 0) {
      await AttendancePunch.insertMany(toInsert, { ordered: false });
      newInserted += toInsert.length;
      for (const item of toInsert) {
        try {
          const dStr = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(item.punchTime);
          newlyInsertedDates.add(dStr);
        } catch (_) { }
      }
      try {
        broadcastUpdate('attendance', 'punch_created', { count: toInsert.length });
      } catch (_) { }
    }
  }

  // If no new punches were inserted, return immediately to avoid re-triggering broadcasts
  if (newInserted === 0) {
    return { newInserted: 0, skippedDuplicates };
  }

  // Auto-process attendance logs: calculate today immediately, debounce historical dates
  try {
    const todayStr = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(new Date());
    newlyInsertedDates.add(todayStr);

    // Auto-heal punch types for newly affected dates so IN/OUT are immediately correct in DB
    for (const d of newlyInsertedDates) {
      await autoHealPunchTypesForDate(d);
    }

    // Compute today immediately so real-time dashboard is instant
    await processAttendanceForDate(todayStr, false);

    // Schedule remaining dates for debounced background processing
    scheduleAttendanceDateProcessing(Array.from(newlyInsertedDates));
  } catch (err) {
    console.warn('[Attendance] Auto-process attendance warning:', err.message);
  }

  return { newInserted, skippedDuplicates, processedDates: Array.from(newlyInsertedDates).slice(0, 31) };
}

// ─── Persistent ZKTeco Live Connection Manager ───────────────────────────────
class ZkLiveConnectionManager {
  constructor() {
    this.status = 'disconnected'; // 'disconnected' | 'connecting' | 'connected' | 'error'
    this.ip = null;
    this.port = 4370;
    this.connectedAt = null;
    this.lastSyncAt = null;
    this.lastPunchAt = null;
    this.totalPunchesSession = 0;
    this.lastError = null;
    this.pollInterval = null;
    this.reconnectTimer = null;
    this.isSyncing = false;
    this.shouldStayConnected = false;
    this.consecutiveFailures = 0;
  }

  getStatus() {
    return {
      connected: this.status === 'connected',
      status: this.status,
      ip: this.ip,
      port: this.port,
      connectedAt: this.connectedAt,
      lastSyncAt: this.lastSyncAt,
      lastPunchAt: this.lastPunchAt,
      totalPunchesSession: this.totalPunchesSession,
      lastError: this.lastError
    };
  }

  broadcastStatus() {
    try {
      io.emit('zk_device_status', this.getStatus());
    } catch (_) { }
  }

  async connect(ip, port = 4370) {
    if (!ZKLib) {
      throw new Error('node-zklib is not installed or available on this server.');
    }
    const cleanIp = (ip || '').trim();
    const cleanPort = Number(port) || 4370;
    if (!cleanIp) throw new Error('Device IP address is required.');

    const pollIntervalMs = Number(process.env.ZK_LIVE_POLL_INTERVAL_MS) || 25000;

    if (this.status === 'connected' && this.ip === cleanIp && this.port === cleanPort) {
      // Ensure poll interval is actively ticking
      if (!this.pollInterval) {
        this.startPolling(pollIntervalMs);
      }
      return this.getStatus();
    }

    await this.disconnect(false);

    this.ip = cleanIp;
    this.port = cleanPort;
    this.status = 'connecting';
    this.shouldStayConnected = true;
    this.lastError = null;
    this.consecutiveFailures = 0;
    this.broadcastStatus();

    try {
      // Immediate sync of recent punches on connection with generous timeout
      await this.syncNow(true);

      this.status = 'connected';
      this.connectedAt = new Date();
      this.lastSyncAt = new Date();
      this.lastError = null;
      this.consecutiveFailures = 0;
      console.log(`[ZKLive] Connected successfully to ZKTeco device at ${this.ip}:${this.port}. Auto-sync active.`);
      this.broadcastStatus();

      // Poll every 25 seconds for new punches (allowing socket TIME_WAIT recycling on embedded ZKTeco hardware)
      this.startPolling(pollIntervalMs);

      return this.getStatus();
    } catch (err) {
      const errorMsg = formatZkError(err);
      this.status = 'error';
      this.lastError = errorMsg;
      this.shouldStayConnected = false;
      this.broadcastStatus();
      throw new Error(errorMsg);
    }
  }

  async syncNow(throwOnError = false) {
    if (this.isSyncing || !this.ip) return null;
    this.isSyncing = true;
    try {
      // Use 15s timeout and limit of 2000 to reliably fetch recent logs from device
      const { records } = await fetchZkAttendances(this.ip, this.port, 15000, {
        latestOnly: true,
        limit: 2000,
        fetchUsers: false
      });

      const punchesToIngest = records.map(r => ({
        enrollId: parseInt(r.deviceUserId || r.userSn || 0),
        punchTime: new Date(r.recordTime),
        punchType: r.punchType || 'IN',
        verifyMode: r.verifyMode || 'FINGERPRINT',
        deviceId: `F8-${this.ip}`,
        rawPayload: JSON.stringify(r)
      })).filter(p => p.enrollId > 0 && !isNaN(p.punchTime.getTime()));

      const result = await ingestPunchRecords(punchesToIngest, `F8-${this.ip}`);
      this.lastSyncAt = new Date();
      this.lastError = null;
      this.consecutiveFailures = 0;

      if (this.status !== 'connected' && this.shouldStayConnected) {
        this.status = 'connected';
      }

      if (result.newInserted > 0) {
        this.totalPunchesSession += result.newInserted;
        this.lastPunchAt = new Date();
        console.log(`[ZKLive] Auto-synced ${result.newInserted} new punch(es) from ${this.ip}! Total this session: ${this.totalPunchesSession}`);
        io.emit('zk_live_punch', {
          count: result.newInserted,
          message: `${result.newInserted} new punch(es) captured from device`
        });
        try {
          broadcastUpdate('attendance', 'punch_created', { count: result.newInserted });
        } catch (_) { }
      }
      this.broadcastStatus();
      return { success: true, ...result };
    } catch (err) {
      this.consecutiveFailures++;
      const errorMsg = formatZkError(err);
      this.lastError = errorMsg;
      if (this.consecutiveFailures >= 5) {
        this.shouldStayConnected = false;
        console.warn(`[ZKLive] Auto-reconnect stopped for ${this.ip}:${this.port} after ${this.consecutiveFailures} consecutive timeouts.`);
        this.broadcastStatus();
      } else if (this.consecutiveFailures >= 2) {
        console.warn(`[ZKLive] syncNow notice (${this.consecutiveFailures}):`, errorMsg);
        if (this.status === 'connected') {
          this.status = 'error';
          this.broadcastStatus();
        }
        if (this.shouldStayConnected) {
          this.scheduleReconnect();
        }
      }
      if (throwOnError) {
        throw err;
      }
      return null;
    } finally {
      this.isSyncing = false;
    }
  }

  startPolling(intervalMs = 25000) {
    if (this.pollInterval) clearInterval(this.pollInterval);
    this.pollInterval = setInterval(async () => {
      if ((this.status === 'connected' || this.shouldStayConnected) && !this.isSyncing) {
        try {
          await this.syncNow();
        } catch (_) { }
      }
    }, intervalMs);
  }

  scheduleReconnect() {
    if (!this.shouldStayConnected || this.reconnectTimer) return;
    const pollIntervalMs = Number(process.env.ZK_LIVE_POLL_INTERVAL_MS) || 25000;
    this.reconnectTimer = setTimeout(async () => {
      this.reconnectTimer = null;
      if (this.shouldStayConnected && this.ip) {
        console.log(`[ZKLive] Attempting auto-reconnect to ${this.ip}:${this.port}...`);
        try {
          await this.syncNow();
          if (this.consecutiveFailures === 0) {
            this.status = 'connected';
            this.broadcastStatus();
            if (!this.pollInterval) {
              this.startPolling(pollIntervalMs);
            }
          } else {
            this.scheduleReconnect();
          }
        } catch (_) {
          this.scheduleReconnect();
        }
      }
    }, 15000);
  }

  async disconnect(userInitiated = true) {
    if (userInitiated) {
      this.shouldStayConnected = false;
    }
    if (this.pollInterval) {
      clearInterval(this.pollInterval);
      this.pollInterval = null;
    }
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.isSyncing = false;
    if (userInitiated) {
      this.status = 'disconnected';
      this.connectedAt = null;
      this.broadcastStatus();
    }
  }
}

const zkLiveManager = new ZkLiveConnectionManager();

// Automatically establish persistent auto-sync on server boot if explicitly configured
const defaultZkIp = process.env.ZK_DEVICE_IP;
const defaultZkPort = Number(process.env.ZK_DEVICE_PORT) || 4370;

if (defaultZkIp) {
  setTimeout(() => {
    zkLiveManager.connect(defaultZkIp, defaultZkPort)
      .then(st => {
        console.log(`[ZKLive] Auto-connected to ZKTeco device at ${defaultZkIp}:${defaultZkPort}. Continuous auto-sync is LIVE.`);
      })
      .catch(err => {
        console.warn(`[ZKLive] Initial auto-connect notice for ${defaultZkIp}:${defaultZkPort} (${formatZkError(err)}). Background retries active.`);
      });
  }, 2500);
}

// ─── Live Device Connection Routes ───────────────────────────────────────────
apiRouter.get('/api/attendance/device/live-status', verifyPermission('attendance', 'deviceMapping'), (req, res) => {
  res.json(getCombinedDeviceStatus());
});

apiRouter.post('/api/attendance/device/connect', verifyPermission('attendance', 'edit'), async (req, res) => {
  const { ip, port = 4370 } = req.body;
  try {
    const status = await zkLiveManager.connect(ip, port);
    res.json({ success: true, message: `Connected to ZKTeco device at ${ip}:${port}. Auto-sync active.`, status });
  } catch (err) {
    res.status(500).json({ success: false, message: `Failed to connect: ${formatZkError(err)}` });
  }
});

apiRouter.post('/api/attendance/device/disconnect', verifyPermission('attendance', 'edit'), async (req, res) => {
  try {
    await zkLiveManager.disconnect(true);
    res.json({ success: true, message: 'Disconnected from ZKTeco device.', status: zkLiveManager.getStatus() });
  } catch (err) {
    res.status(500).json({ success: false, message: formatZkError(err) });
  }
});

// ─── Option 1: Direct LAN IP Sync (ZKTeco Protocol Port 4370) ────────────────
apiRouter.post('/api/attendance/device/sync-ip', verifyPermission('attendance', 'edit'), async (req, res) => {
  if (!ZKLib) {
    return res.status(500).json({ message: 'node-zklib is not installed or available on this server.' });
  }
  const { ip, port = 4370, timeout = 12000 } = req.body;
  if (!ip) return res.status(400).json({ message: 'Device IP address is required (e.g. 192.168.1.201).' });

  try {
    const { records, users } = await fetchZkAttendances(ip, Number(port) || 4370, Number(timeout) || 12000, {
      latestOnly: req.body.fullSync ? false : true,
      limit: Number(req.body.limit) || 2000,
      fullSync: !!req.body.fullSync
    });

    const punchesToIngest = records.map(r => ({
      enrollId: parseInt(r.deviceUserId || r.userSn || 0),
      punchTime: new Date(r.recordTime),
      punchType: r.punchType || 'IN',
      verifyMode: r.verifyMode || 'FINGERPRINT',
      deviceId: `F8-${ip}`,
      rawPayload: JSON.stringify(r)
    })).filter(p => p.enrollId > 0 && !isNaN(p.punchTime.getTime()));

    const result = await ingestPunchRecords(punchesToIngest, `F8-${ip}`);

    res.json({
      success: true,
      message: `Connected to ${ip}:${port}. Fetched ${records.length} logs (${result.newInserted} new, ${result.skippedDuplicates} existing).`,
      totalDeviceRecords: records.length,
      newInserted: result.newInserted,
      skippedDuplicates: result.skippedDuplicates,
      usersFound: users.length
    });
  } catch (err) {
    const errorMsg = formatZkError(err);
    console.error('[Attendance] ZK direct IP sync error:', errorMsg);
    res.status(500).json({
      success: false,
      message: `Failed to connect to device at ${ip}:${port}. Error: ${errorMsg || 'Connection timeout. Check network cable and IP.'}`
    });
  }
});

// Test connection to Device IP on port 4370
apiRouter.post('/api/attendance/device/test-ip', verifyPermission('attendance', 'view'), async (req, res) => {
  const { ip, port = 4370, timeout = 4000 } = req.body;
  if (!ip) return res.status(400).json({ message: 'Device IP is required' });

  const net = require('net');
  const socket = new net.Socket();
  let status = 'closed';

  socket.setTimeout(Number(timeout) || 4000);
  socket.on('connect', () => {
    status = 'open';
    socket.destroy();
  });
  socket.on('timeout', () => {
    socket.destroy();
  });
  socket.on('error', () => {
    socket.destroy();
  });
  socket.on('close', () => {
    if (status === 'open') {
      res.json({ success: true, message: `Device is online and reachable at ${ip}:${port} (TCP port open).` });
    } else {
      res.status(400).json({ success: false, message: `Could not reach ${ip}:${port}. Please verify the device is powered on, connected to LAN, and IP is correct.` });
    }
  });

  socket.connect(Number(port) || 4370, ip);
});

// ─── Option 2: Local Sync Agent Bulk Push ─────────────────────────────────────
app.post('/api/attendance/device/push-bulk', async (req, res) => {
  try {
    const { deviceId = 'F8-AGENT', punches = [] } = req.body;
    if (!Array.isArray(punches) || punches.length === 0) {
      return res.status(400).json({ success: false, message: 'No punches array provided' });
    }

    const formatted = punches.map(p => ({
      enrollId: parseInt(p.enrollId || p.deviceUserId || p.userSn || p.PIN || 0),
      punchTime: parsePunchTimestamp(p.punchTime || p.recordTime || p.DateTime || p.Stamp),
      punchType: p.punchType || 'UNKNOWN',
      verifyMode: p.verifyMode || 'FINGERPRINT',
      deviceId: deviceId,
      rawPayload: JSON.stringify(p)
    })).filter(p => p.enrollId > 0 && !isNaN(p.punchTime.getTime()));

    const result = await ingestPunchRecords(formatted, deviceId);
    
    // Update live connection tracker and notify UI
    admsLiveTracker.touch(deviceId, req.headers['x-forwarded-for'] || req.socket.remoteAddress);
    if (result.newInserted > 0) {
      admsLiveTracker.recordPunch(result.newInserted);
      io.emit('zk_live_punch', {
        count: result.newInserted,
        message: `${result.newInserted} new punch(es) captured via Office Sync Agent`
      });
      try {
        broadcastUpdate('attendance', 'punch_created', { count: result.newInserted });
      } catch (_) { }
    }
    try {
      io.emit('zk_device_status', getCombinedDeviceStatus());
    } catch (_) { }

    res.json({
      success: true,
      message: `Processed ${formatted.length} punches from agent (${result.newInserted} new inserted, ${result.skippedDuplicates} skipped).`,
      ...result
    });
  } catch (err) {
    console.error('[Attendance] Push-bulk error:', err.message);
    res.status(500).json({ success: false, message: err.message });
  }
});

// Download / View Local Sync Agent script
apiRouter.get('/api/attendance/device/agent-script', verifyPermission('attendance', 'view'), (req, res) => {
  let host = req.get('x-forwarded-host') || req.get('host') || 'localhost:5000';
  const proto = req.protocol || 'http';
  // Ensure port is preserved if accessed on non-standard port like 3000
  if (!host.includes(':')) {
    const referer = req.get('referer');
    if (referer) {
      try {
        const u = new URL(referer);
        if (u.port) host = `${host}:${u.port}`;
      } catch (_) {}
    }
  }
  const scriptContent = `/**
 * ZKTeco F8 Local Office Sync Agent
 * Runs on any computer connected to the same LAN / Wi-Fi as your ZKTeco device.
 * Automatically synchronizes punch records to your ERP cloud server.
 *
 * Setup:
 * 1. Ensure Node.js is installed (https://nodejs.org)
 * 2. In a terminal:
 *      npm install node-zklib axios
 * 3. Run:
 *      node zk-sync-agent.js
 */

const ZKLib = require('node-zklib');
const axios = require('axios');

// Configuration
const DEVICE_IP     = process.env.DEVICE_IP || '192.168.0.74';
const DEVICE_PORT   = parseInt(process.env.DEVICE_PORT || '4370');
const ERP_SERVER_URL= process.env.ERP_SERVER_URL || '${proto}://${host}';
const SYNC_INTERVAL = parseInt(process.env.SYNC_INTERVAL || '60'); // in seconds

console.log('--------------------------------------------------');
console.log(' ZKTeco F8 Sync Agent Started');
console.log(' Device:  ' + DEVICE_IP + ':' + DEVICE_PORT);
console.log(' ERP:     ' + ERP_SERVER_URL);
console.log(' Sync:    Every ' + SYNC_INTERVAL + 's');
console.log('--------------------------------------------------');

async function syncOnce() {
  const zk = new ZKLib(DEVICE_IP, DEVICE_PORT, 5000, 4000);
  try {
    process.stdout.write('[' + new Date().toLocaleTimeString() + '] Connecting to F8... ');
    await zk.createSocket();
    const res = await zk.getAttendances();
    await zk.disconnect();

    const records = Array.isArray(res?.data) ? res.data : (Array.isArray(res) ? res : []);
    console.log('Fetched ' + records.length + ' punches.');

    if (records.length === 0) return;

    // Send bulk to ERP
    const payload = {
      deviceId: 'F8-' + DEVICE_IP,
      punches: records.map(r => ({
        enrollId: r.deviceUserId || r.userSn,
        punchTime: r.recordTime,
        verifyMode: 'FINGERPRINT'
      }))
    };

    const erpRes = await axios.post(ERP_SERVER_URL + '/api/attendance/device/push-bulk', payload, { timeout: 120000 });
    console.log('     -> ERP Response: ' + erpRes.data.message);
  } catch (err) {
    try { await zk.disconnect(); } catch (_) {}
    console.error('     -> Sync Error: ' + err.message);
  }
}

// Initial sync and recurring loop
syncOnce();
setInterval(syncOnce, SYNC_INTERVAL * 1000);
`;

  res.setHeader('Content-Type', 'text/javascript');
  res.setHeader('Content-Disposition', 'attachment; filename="zk-sync-agent.js"');
  res.send(scriptContent);
});

// ─── Option 3: USB Attendance Log File Upload ─────────────────────────────────
apiRouter.post('/api/attendance/device/upload-usb', verifyPermission('attendance', 'edit'), attUpload.single('file'), async (req, res) => {
  try {
    if (!req.file || !req.file.buffer) {
      return res.status(400).json({ message: 'No file uploaded. Please select an attlog.dat, .csv, or .txt file.' });
    }

    const content = req.file.buffer.toString('utf-8');
    const lines = content.split(/\r?\n/).map(l => l.trim()).filter(Boolean);

    const punchesToIngest = [];
    const punchTypeMap = { 0: 'IN', 1: 'OUT', 2: 'BREAK_OUT', 3: 'BREAK_IN', 4: 'OT_IN', 5: 'OT_OUT' };

    for (const line of lines) {
      let parts = line.split('\t');
      if (parts.length < 2) parts = line.split(',');
      if (parts.length < 2) parts = line.split(/\s{2,}/);
      if (parts.length < 2) continue;

      if (isNaN(parseInt(parts[0]))) continue;

      const enrollId = parseInt(parts[0]);
      let stampStr = (parts[1] || '').trim();
      if (parts.length >= 3 && /^\d{4}-\d{2}-\d{2}$/.test(parts[1]) && /^\d{2}:\d{2}(:\d{2})?$/.test(parts[2])) {
        stampStr = `${parts[1]} ${parts[2]}`;
      }

      let punchTime = new Date(stampStr);
      if (stampStr.includes(' ') && !stampStr.includes('+') && !stampStr.includes('Z')) {
        punchTime = new Date(`${stampStr.replace(' ', 'T')}+06:00`);
      }
      if (isNaN(punchTime.getTime()) || enrollId <= 0) continue;

      const verify = parts[2] || 'FINGERPRINT';
      const stateCode = parseInt(parts[3] || 0);
      const punchType = punchTypeMap[stateCode] || 'UNKNOWN';

      punchesToIngest.push({
        enrollId,
        punchTime,
        punchType,
        verifyMode: String(verify),
        deviceId: 'USB-IMPORT',
        rawPayload: line
      });
    }

    if (punchesToIngest.length === 0) {
      return res.status(400).json({ message: 'No valid attendance records found in file. Ensure file contains ZKTeco attlog format.' });
    }

    const result = await ingestPunchRecords(punchesToIngest, 'USB-IMPORT');

    res.json({
      success: true,
      message: `Parsed ${punchesToIngest.length} records from USB file (${result.newInserted} new punches added, ${result.skippedDuplicates} duplicates skipped).`,
      totalParsed: punchesToIngest.length,
      newInserted: result.newInserted,
      skippedDuplicates: result.skippedDuplicates
    });
  } catch (err) {
    console.error('[Attendance] USB upload error:', err.message);
    res.status(500).json({ message: 'Failed to process USB file: ' + err.message });
  }
});

// ─── 2. Device Mapping CRUD ───────────────────────────────────────────────────
apiRouter.get('/api/attendance/mappings', verifyPermission('attendance', 'deviceMapping'), async (req, res) => {
  try {
    const mappings = await DeviceMapping.find().sort({ enrollId: 1 });
    res.json(mappings);
  } catch (err) { res.status(500).json({ message: err.message }); }
});

apiRouter.post('/api/attendance/mappings', verifyPermission('attendance', 'addMapping'), async (req, res) => {
  try {
    const { enrollId, employeeId, employeeName, employeeEmpId, deviceId, shiftId, shiftName, notes } = req.body;
    if (enrollId === undefined || enrollId === null || enrollId === '') {
      return res.status(400).json({ message: 'Enroll ID is required' });
    }
    const cleanName = (employeeName || '').trim();
    if (!employeeId && !cleanName) {
      return res.status(400).json({ message: 'Employee or Card name is required' });
    }

    let resolvedEmployeeId = (employeeId && mongoose.isValidObjectId(employeeId)) ? employeeId : null;
    let resolvedEmployeeEmpId = employeeEmpId || '';

    // If no valid employeeId was sent but a name was typed, try to match with existing ERP employees
    if (!resolvedEmployeeId && cleanName) {
      try {
        const allEmps = await Employee.find();
        for (const emp of allEmps) {
          let dec;
          try {
            dec = decryptData(emp.data);
            if (dec && dec.data && typeof dec.data === 'string' && !dec.employeeId) {
              try { dec = decryptData(dec.data); } catch (_) { }
            }
          } catch (_) { continue; }
          if (dec) {
            const matchesName = dec.name && dec.name.trim().toLowerCase() === cleanName.toLowerCase();
            const matchesEmpId = dec.employeeId && String(dec.employeeId).trim().toLowerCase() === cleanName.toLowerCase();
            const matchesBoth = `${dec.name} (${dec.employeeId})`.toLowerCase() === cleanName.toLowerCase();
            if (matchesName || matchesEmpId || matchesBoth) {
              resolvedEmployeeId = emp._id;
              if (!resolvedEmployeeEmpId && dec.employeeId) resolvedEmployeeEmpId = dec.employeeId;
              break;
            }
          }
        }
      } catch (err) {
        console.warn('[Attendance] Employee auto-match warning:', err.message);
      }
    }

    let resolvedShiftName = shiftName || '';
    const validShiftId = (shiftId && mongoose.isValidObjectId(shiftId)) ? shiftId : null;
    if (validShiftId && !resolvedShiftName) {
      const s = await ShiftConfig.findById(validShiftId);
      if (s) resolvedShiftName = s.shiftName;
    }

    // Upsert: update if exists, create if not
    const mapping = await DeviceMapping.findOneAndUpdate(
      { enrollId: Number(enrollId) },
      {
        enrollId: Number(enrollId),
        employeeId: resolvedEmployeeId,
        employeeName: cleanName || (resolvedEmployeeId ? 'Employee' : 'Card'),
        employeeEmpId: resolvedEmployeeEmpId,
        deviceId: deviceId || 'F8-DEFAULT',
        shiftId: validShiftId,
        shiftName: resolvedShiftName,
        notes: notes || ''
      },
      { upsert: true, returnDocument: 'after' }
    );

    // If shiftId is provided and employeeId is resolved, sync ShiftConfig.applicableTo
    if (validShiftId && resolvedEmployeeId) {
      await ShiftConfig.updateMany(
        { _id: { $ne: validShiftId }, applicableTo: resolvedEmployeeId },
        { $pull: { applicableTo: resolvedEmployeeId } }
      );
      await ShiftConfig.findByIdAndUpdate(validShiftId, {
        $addToSet: { applicableTo: resolvedEmployeeId }
      });
    }

    // Retroactively link any punches for this enrollId
    const punchUpdate = { unmatched: false };
    if (resolvedEmployeeId) {
      punchUpdate.employeeId = resolvedEmployeeId;
    }
    await AttendancePunch.updateMany(
      { enrollId: { $in: [Number(enrollId), String(enrollId)] } },
      punchUpdate
    );

    res.json(mapping);
  } catch (err) { res.status(400).json({ message: err.message }); }
});

apiRouter.delete('/api/attendance/mappings/:id', verifyPermission('attendance', 'deleteMapping'), async (req, res) => {
  try {
    const mapping = await DeviceMapping.findByIdAndDelete(req.params.id);
    if (mapping) {
      if (mapping.shiftId && mapping.employeeId) {
        await ShiftConfig.findByIdAndUpdate(mapping.shiftId, {
          $pull: { applicableTo: mapping.employeeId }
        });
      }
      await AttendancePunch.updateMany(
        { enrollId: { $in: [Number(mapping.enrollId), String(mapping.enrollId)] } },
        { employeeId: null, unmatched: true }
      );
    }
    res.json({ message: 'Mapping deleted' });
  } catch (err) { res.status(500).json({ message: err.message }); }
});

// ─── Attendance Permission & Scope Helpers ────────────────────────────────────
const canUserViewAllAttendance = async (user) => {
  if (!user) return false;
  const username = (user.username || '').toLowerCase().trim();
  const role = (user.role || '').toLowerCase().trim();
  if (username === 'admin' || role === 'admin' || role === 'incharge') {
    return true;
  }
  try {
    const resolvedPerms = await resolveUserPermissions(user.role, user.permissions);
    if (!resolvedPerms) return false;
    const att = resolvedPerms.attendance || {};
    const emp = resolvedPerms.employees || {};
    if (att.viewAll || att.edit || att.delete || att.special || emp.view || emp.edit) {
      return true;
    }
  } catch (e) {
    console.error('canUserViewAllAttendance error:', e);
  }
  return false;
};

const getEmployeeForUser = async (user) => {
  if (!user) return null;
  const uId = (user.employeeId || user.username || '').toLowerCase().trim();
  const uName = (user.name || '').toLowerCase().trim();
  const uEmail = (user.email || '').toLowerCase().trim();

  try {
    const employees = await Employee.find();
    for (const emp of employees) {
      let d = decryptRecordWithUnwrap(emp.data);
      if (!d) continue;
      const empId = (d.employeeId || '').toLowerCase().trim();
      const empName = (d.name || d.nameEn || '').toLowerCase().trim();
      const empEmail = (d.email || '').toLowerCase().trim();

      if ((uId && empId === uId) || (uEmail && empEmail === uEmail) || (uName && empName === uName)) {
        return {
          _id: emp._id,
          employeeId: d.employeeId || user.username,
          name: d.name || d.nameEn || user.name
        };
      }
    }
  } catch (err) {
    console.error('getEmployeeForUser error:', err);
  }
  return null;
};

const buildOwnEmployeeFilter = async (user) => {
  const username = user?.username || '';
  const orConditions = [
    { employeeEmpId: username },
    { employeeName: user?.name || username }
  ];
  if (user?.employeeId) {
    orConditions.push({ employeeEmpId: user.employeeId });
  }
  const myEmp = await getEmployeeForUser(user);
  if (myEmp) {
    orConditions.push({ employeeId: myEmp._id });
    if (myEmp.employeeId) orConditions.push({ employeeEmpId: myEmp.employeeId });
    if (myEmp.name) orConditions.push({ employeeName: myEmp.name });
  }
  return orConditions;
};

// ─── 2b. Unmapped Enroll IDs on Biometric Devices ──────────────────────────
apiRouter.get('/api/attendance/unmapped-enrolls', verifyPermission('attendance', 'deviceMapping'), async (req, res) => {
  try {
    const existingMappings = await DeviceMapping.find({}, 'enrollId').lean();
    const mappedIds = existingMappings.flatMap(m => {
      const num = Number(m.enrollId);
      const str = String(m.enrollId);
      return isNaN(num) ? [str] : [num, str];
    });

    const unmapped = await AttendancePunch.aggregate([
      {
        $match: {
          $or: [{ unmatched: true }, { employeeId: null }],
          enrollId: { $nin: mappedIds }
        }
      },
      {
        $group: {
          _id: '$enrollId',
          count: { $sum: 1 },
          lastPunch: { $max: '$punchTime' },
          firstPunch: { $min: '$punchTime' },
          deviceId: { $first: '$deviceId' }
        }
      },
      { $sort: { count: -1 } },
      { $limit: 100 }
    ]);
    res.json(unmapped.map(u => ({
      enrollId: u._id,
      count: u.count,
      punchCount: u.count,
      lastPunch: u.lastPunch,
      firstPunch: u.firstPunch,
      deviceId: u.deviceId
    })));
  } catch (err) { res.status(500).json({ message: err.message }); }
});

// ─── 3. Raw Punches ───────────────────────────────────────────────────────────
apiRouter.get('/api/attendance/punches', verifyPermission('attendance', 'view'), async (req, res) => {
  try {
    const { date, employeeId, unmatched, limit = 200 } = req.query;
    const query = {};
    if (date && typeof date === 'string' && date.trim() !== '') {
      const d = date.trim();
      let dayStart, dayEnd;
      if (/^\d{1,2}[-/]\d{1,2}[-/]\d{4}$/.test(d)) {
        const [day, month, year] = d.split(/[-/]/);
        dayStart = new Date(`${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}T00:00:00.000Z`);
        dayEnd = new Date(`${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}T23:59:59.999Z`);
      } else {
        dayStart = new Date(`${d}T00:00:00.000Z`);
        dayEnd = new Date(`${d}T23:59:59.999Z`);
      }
      if (!isNaN(dayStart.getTime()) && !isNaN(dayEnd.getTime())) {
        query.punchTime = { $gte: dayStart, $lte: dayEnd };
      }
    }
    const canViewAll = await canUserViewAllAttendance(req.session.user);
    if (!canViewAll) {
      query.$or = await buildOwnEmployeeFilter(req.session.user);
    } else {
      if (employeeId) query.employeeId = employeeId;
      if (unmatched === 'true') {
        query.unmatched = true;
      }
    }

    const rawPunches = await AttendancePunch.find(query).sort({ punchTime: -1 }).limit(Number(limit)).lean();
    const punches = await enrichPunchesWithDynamicType(rawPunches);

    // Enrich with employeeEmpId and employeeName from mappings
    const mappings = await DeviceMapping.find({}).lean();
    const mapByEnroll = new Map();
    mappings.forEach(m => {
      if (m.enrollId != null) {
        mapByEnroll.set(Number(m.enrollId), m);
      }
    });

    const enriched = punches.map(p => {
      const m = mapByEnroll.get(Number(p.enrollId));
      return {
        ...p,
        employeeEmpId: m ? m.employeeEmpId : '',
        employeeName: m ? m.employeeName : ''
      };
    });

    res.json(enriched);
  } catch (err) { res.status(500).json({ message: err.message }); }
});

// ─── 4. Process daily logs (manual trigger or scheduled) ──────────────────────
apiRouter.post('/api/attendance/process', verifyPermission('attendance', 'edit'), async (req, res) => {
  try {
    const { date } = req.body; // "YYYY-MM-DD" or "DD/MM/YYYY", defaults to today
    const result = await processAttendanceForDate(date);
    res.json({
      success: true,
      message: `Processed ${result.processed} employee(s) for ${result.targetDate}`,
      date: result.targetDate,
      processed: result.processed,
      totalEmployees: result.totalEmployees
    });
  } catch (err) {
    console.error('[Attendance] Process error:', err.message);
    res.status(500).json({ message: err.message });
  }
});

// ─── 4b. Lightweight today auto-process trigger (authenticated users) ─────────
apiRouter.post('/api/attendance/process-today', async (req, res) => {
  try {
    if (!req.session?.user) {
      return res.status(401).json({ success: false, message: 'Authentication required' });
    }
    const todayStr = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(new Date());
    const result = await processAttendanceForDate(todayStr, true);
    broadcastUpdate('attendance', 'logs_updated', { date: todayStr, manualSync: true, processed: result.processed });
    req._broadcastDone = true;
    res.json({
      success: true,
      message: `Today's attendance auto-processed (${todayStr})`,
      date: todayStr,
      result
    });
  } catch (err) {
    console.error('[Attendance] Process-today error:', err.message);
    res.status(500).json({ success: false, message: err.message });
  }
});

// ─── 5. Attendance Logs ───────────────────────────────────────────────────────
apiRouter.get('/api/attendance/logs', verifyPermission('attendance', 'view'), async (req, res) => {
  try {
    const { date, fromDate, toDate, employeeId, status, limit = 1000 } = req.query;
    const query = {};

    const normalizeDateStr = (raw) => {
      if (!raw || typeof raw !== 'string') return '';
      const d = raw.trim();
      if (/^\d{1,2}[-/]\d{1,2}[-/]\d{4}$/.test(d)) {
        const [day, m, y] = d.split(/[-/]/);
        return `${y}-${m.padStart(2, '0')}-${day.padStart(2, '0')}`;
      }
      return d;
    };

    const normFrom = normalizeDateStr(fromDate);
    const normTo = normalizeDateStr(toDate);
    const normDate = normalizeDateStr(date);

    if (normFrom && normTo) {
      if (normFrom === normTo) {
        query.date = normFrom;
      } else {
        query.date = { $gte: normFrom, $lte: normTo };
      }
    } else if (normFrom) {
      query.date = { $gte: normFrom };
    } else if (normTo) {
      query.date = { $lte: normTo };
    } else if (normDate) {
      query.date = normDate;
    }

    const canViewAll = await canUserViewAllAttendance(req.session.user);
    if (!canViewAll) {
      query.$or = await buildOwnEmployeeFilter(req.session.user);
    } else if (employeeId) {
      query.employeeId = employeeId;
    }

    if (status) query.status = status;

    const logs = await AttendanceLog.find(query).sort({ date: -1, employeeName: 1 }).limit(Number(limit)).lean();

    // Enrich each log with totalPunches count from AttendancePunch (read-only)
    if (logs.length > 0) {
      const empIds = [...new Set(logs.map(l => l.employeeId).filter(Boolean).map(id => String(id)))];
      const dates = logs.map(l => l.date).filter(Boolean).sort();
      const minDate = dates[0];
      const maxDate = dates[dates.length - 1];

      if (empIds.length > 0 && minDate && maxDate) {
        // Widen range by 1 day on each side to safely cover Asia/Dhaka (+06:00) UTC boundaries
        const rangeStart = new Date(`${minDate}T00:00:00.000Z`);
        rangeStart.setUTCDate(rangeStart.getUTCDate() - 1);
        const rangeEnd = new Date(`${maxDate}T23:59:59.999Z`);
        rangeEnd.setUTCDate(rangeEnd.getUTCDate() + 1);

        const punches = await AttendancePunch.find({
          employeeId: { $in: empIds },
          punchTime: { $gte: rangeStart, $lte: rangeEnd }
        }).select('employeeId punchTime').lean();

        const dhakaDateFmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' });
        const punchCountMap = new Map();
        for (const p of punches) {
          if (!p.employeeId || !p.punchTime) continue;
          const dStr = dhakaDateFmt.format(new Date(p.punchTime));
          const key = `${String(p.employeeId)}_${dStr}`;
          punchCountMap.set(key, (punchCountMap.get(key) || 0) + 1);
        }

        for (const l of logs) {
          const key = `${String(l.employeeId)}_${l.date}`;
          l.totalPunches = punchCountMap.get(key) || 0;
        }
      }
    }

    res.json(logs);
  } catch (err) { res.status(500).json({ message: err.message }); }
});

apiRouter.put('/api/attendance/logs/:id', verifyPermission('attendance', 'editLog'), async (req, res) => {
  try {
    const user = req.session.user;
    const update = {
      ...req.body,
      manualOverride: true,
      overriddenBy: user?.username || 'admin'
    };
    const log = await AttendanceLog.findByIdAndUpdate(req.params.id, update, { returnDocument: 'after' });
    if (!log) return res.status(404).json({ message: 'Log not found' });
    res.json(log);
  } catch (err) { res.status(400).json({ message: err.message }); }
});

// Today's summary counts
apiRouter.get('/api/attendance/summary/today', verifyPermission('attendance', 'view'), async (req, res) => {
  try {
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(new Date());
    const canViewAll = await canUserViewAllAttendance(req.session.user);

    if (!canViewAll) {
      const ownFilter = await buildOwnEmployeeFilter(req.session.user);
      const myLog = await AttendanceLog.findOne({ date: today, $or: ownFilter });
      const status = myLog?.status || 'ABSENT';

      return res.json({
        date: today,
        present: (status === 'PRESENT' || status === 'LATE' || status === 'HALF_DAY') ? 1 : 0,
        absent: status === 'ABSENT' ? 1 : 0,
        late: status === 'LATE' ? 1 : 0,
        halfDay: status === 'HALF_DAY' ? 1 : 0,
        onLeave: status === 'LEAVE' ? 1 : 0,
        totalEmployees: 1,
        unmatchedPunches: 0,
        isOwnOnly: true,
        myStatus: status,
        firstPunchIn: myLog?.firstPunchIn || null,
        lastPunchOut: myLog?.lastPunchOut || null,
        totalHours: myLog?.totalHours || 0
      });
    }

    const dayStart = new Date(`${today}T00:00:00.000+06:00`);
    const dayEnd = new Date(`${today}T23:59:59.999+06:00`);

    const [presentLogsCount, absent, late, halfDay, onLeave, punchedEmpIds] = await Promise.all([
      AttendanceLog.countDocuments({
        date: today,
        $or: [
          { status: { $in: ['PRESENT', 'LATE', 'HALF_DAY'] } },
          { firstPunchIn: { $ne: null } }
        ]
      }),
      AttendanceLog.countDocuments({ date: today, status: 'ABSENT' }),
      AttendanceLog.countDocuments({ date: today, status: 'LATE' }),
      AttendanceLog.countDocuments({ date: today, status: 'HALF_DAY' }),
      AttendanceLog.countDocuments({ date: today, status: 'LEAVE' }),
      AttendancePunch.distinct('employeeId', {
        punchTime: { $gte: dayStart, $lte: dayEnd },
        employeeId: { $ne: null }
      })
    ]);
    const present = Math.max(presentLogsCount, (punchedEmpIds || []).length);
    const totalEmployees = await Employee.countDocuments({});
    const unmatchedPunches = await AttendancePunch.countDocuments({ unmatched: true });

    res.json({ date: today, present, absent, late, halfDay, onLeave, totalEmployees, unmatchedPunches, isOwnOnly: false });
  } catch (err) { res.status(500).json({ message: err.message }); }
});

// Monthly summary per employee
apiRouter.get('/api/attendance/report/monthly', verifyPermission('attendance', 'view'), async (req, res) => {
  try {
    const { month, year, employeeId } = req.query; // month: "01"-"12", year: "2026"
    const y = year || new Date().getFullYear();
    const m = (month || String(new Date().getMonth() + 1)).padStart(2, '0');
    const fromDate = `${y}-${m}-01`;
    const lastDay = new Date(Number(y), Number(m), 0).getDate();
    const toDate = `${y}-${m}-${String(lastDay).padStart(2, '0')}`;

    const query = { date: { $gte: fromDate, $lte: toDate } };
    const canViewAll = await canUserViewAllAttendance(req.session.user);
    if (!canViewAll) {
      query.$or = await buildOwnEmployeeFilter(req.session.user);
    } else if (employeeId) {
      query.employeeId = employeeId;
    }

    const logs = await AttendanceLog.find(query).sort({ employeeName: 1, date: 1 });

    // Group by employee
    const byEmp = {};
    for (const log of logs) {
      const key = log.employeeEmpId || log.employeeId?.toString();
      if (!byEmp[key]) {
        byEmp[key] = {
          employeeId: log.employeeId,
          employeeName: log.employeeName,
          employeeEmpId: log.employeeEmpId,
          present: 0, absent: 0, late: 0, halfDay: 0, leave: 0,
          totalHours: 0, overtimeHours: 0, logs: []
        };
      }
      const s = log.status;
      if (s === 'PRESENT') byEmp[key].present++;
      else if (s === 'ABSENT') byEmp[key].absent++;
      else if (s === 'LATE') { byEmp[key].present++; byEmp[key].late++; }
      else if (s === 'HALF_DAY') byEmp[key].halfDay++;
      else if (s === 'LEAVE') byEmp[key].leave++;
      byEmp[key].totalHours = Math.round((byEmp[key].totalHours + (log.totalHours || 0)) * 100) / 100;
      byEmp[key].logs.push({
        date: log.date,
        status: log.status,
        firstPunchIn: log.firstPunchIn,
        lastPunchOut: log.lastPunchOut,
        totalHours: log.totalHours,
        overtimeHours: log.overtimeHours || 0,
        lateMinutes: log.lateMinutes || 0
      });
    }

    res.json({ month: m, year: y, fromDate, toDate, summary: Object.values(byEmp) });
  } catch (err) { res.status(500).json({ message: err.message }); }
});

// ─── 6. Shift Management ──────────────────────────────────────────────────────
apiRouter.get('/api/attendance/shifts', verifyPermission('attendance', 'view'), async (req, res) => {
  try {
    const shifts = await ShiftConfig.find().sort({ createdAt: -1 });
    res.json(shifts);
  } catch (err) { res.status(500).json({ message: err.message }); }
});

apiRouter.post('/api/attendance/shifts', verifyPermission('attendance', 'addShift'), async (req, res) => {
  try {
    const shift = new ShiftConfig(req.body);
    const saved = await shift.save();
    res.status(201).json(saved);
  } catch (err) { res.status(400).json({ message: err.message }); }
});

apiRouter.put('/api/attendance/shifts/:id', verifyPermission('attendance', 'editShift'), async (req, res) => {
  try {
    const shift = await ShiftConfig.findByIdAndUpdate(req.params.id, req.body, { returnDocument: 'after' });
    if (!shift) return res.status(404).json({ message: 'Shift not found' });
    res.json(shift);
  } catch (err) { res.status(400).json({ message: err.message }); }
});

apiRouter.delete('/api/attendance/shifts/:id', verifyPermission('attendance', 'deleteShift'), async (req, res) => {
  try {
    await ShiftConfig.findByIdAndDelete(req.params.id);
    res.json({ message: 'Shift deleted' });
  } catch (err) { res.status(500).json({ message: err.message }); }
});

// ─── 7. Leave Management ──────────────────────────────────────────────────────
apiRouter.get('/api/attendance/leaves', verifyPermission('attendance', 'view'), async (req, res) => {
  try {
    const { status, employeeId } = req.query;
    const query = {};
    if (status) query.status = status;

    const canViewAll = await canUserViewAllAttendance(req.session.user);
    if (!canViewAll) {
      query.$or = await buildOwnEmployeeFilter(req.session.user);
    } else if (employeeId) {
      query.employeeId = employeeId;
    }

    const leaves = await LeaveRequest.find(query).sort({ createdAt: -1 });
    res.json(leaves);
  } catch (err) { res.status(500).json({ message: err.message }); }
});

apiRouter.post('/api/attendance/leaves', async (req, res) => {
  try {
    const user = req.session.user;
    if (!user) return res.status(401).json({ message: 'Unauthorized' });

    const canViewAll = await canUserViewAllAttendance(user);
    const resolvedPerms = await resolveUserPermissions(user.role, user.permissions);
    const canAdd = user.username === 'admin' || (user.role || '').toLowerCase() === 'admin' || !!(resolvedPerms?.attendance?.add) || !!(resolvedPerms?.attendance?.view);
    if (!canAdd) {
      return res.status(403).json({ message: 'Forbidden: You do not have permission to request leave' });
    }

    const myEmp = await getEmployeeForUser(user);
    const leaveData = { ...req.body };
    if (!canViewAll) {
      if (myEmp) {
        leaveData.employeeId = myEmp._id;
        leaveData.employeeEmpId = myEmp.employeeId || user.username;
        leaveData.employeeName = myEmp.name || user.name;
      } else {
        leaveData.employeeEmpId = user.username;
        leaveData.employeeName = user.name || user.username;
      }
    }

    const total = dayDiff(leaveData.fromDate, leaveData.toDate);
    const leave = new LeaveRequest({ ...leaveData, createdBy: user.username, totalDays: total });
    const saved = await leave.save();
    res.status(201).json(saved);
  } catch (err) { res.status(400).json({ message: err.message }); }
});

apiRouter.put('/api/attendance/leaves/:id', async (req, res) => {
  try {
    const user = req.session.user;
    if (!user) return res.status(401).json({ message: 'Unauthorized' });

    const existing = await LeaveRequest.findById(req.params.id);
    if (!existing) return res.status(404).json({ message: 'Leave request not found' });

    const isAdmin = user.username === 'admin' || (user.role || '').toLowerCase() === 'admin';
    const resolvedPerms = await resolveUserPermissions(user.role, user.permissions);
    const canApprove = isAdmin || !!(resolvedPerms?.attendance?.approveLeave);
    const canEditLeave = isAdmin || !!(resolvedPerms?.attendance?.editLeave) || !!(resolvedPerms?.attendance?.edit);

    const myEmp = await getEmployeeForUser(user);
    const isOwner = (existing.createdBy && existing.createdBy.toLowerCase() === user.username.toLowerCase()) ||
      (myEmp && existing.employeeId && existing.employeeId.toString() === myEmp._id.toString()) ||
      (myEmp && existing.employeeEmpId && (
        (myEmp.employeeId && existing.employeeEmpId.toLowerCase() === myEmp.employeeId.toLowerCase()) ||
        existing.employeeEmpId.toLowerCase() === user.username.toLowerCase()
      )) ||
      (existing.employeeEmpId && existing.employeeEmpId.toLowerCase() === user.username.toLowerCase());

    const isPending = existing.status === 'PENDING';
    const canEditThis = canEditLeave || (isOwner && isPending);

    const { status, approveNote, employeeId, employeeName, employeeEmpId, leaveType, fromDate, toDate, reason } = req.body;

    if (status === 'APPROVED' || status === 'REJECTED') {
      if (!canApprove) {
        return res.status(403).json({ message: 'Forbidden: You do not have permission to accept or reject leave requests' });
      }
    }

    const isEditingFields = employeeId !== undefined || employeeName !== undefined || employeeEmpId !== undefined ||
      leaveType !== undefined || fromDate !== undefined || toDate !== undefined || reason !== undefined ||
      (status !== undefined && status !== 'APPROVED' && status !== 'REJECTED');

    if (isEditingFields && !canEditThis) {
      if (isOwner && !isPending) {
        return res.status(403).json({ message: 'Forbidden: Leave request is already accepted and cannot be edited by applicant. Only authorized users can edit after accept.' });
      }
      return res.status(403).json({ message: 'Forbidden: You do not have permission to edit this leave request' });
    }

    const update = {};
    if (status !== undefined && (canApprove || canEditLeave)) update.status = status;
    if (canEditLeave) {
      if (employeeId !== undefined) update.employeeId = employeeId;
      if (employeeName !== undefined) update.employeeName = employeeName;
      if (employeeEmpId !== undefined) update.employeeEmpId = employeeEmpId;
    }
    if (leaveType !== undefined) update.leaveType = leaveType;
    if (fromDate !== undefined) update.fromDate = fromDate;
    if (toDate !== undefined) update.toDate = toDate;
    if (reason !== undefined) update.reason = reason;

    if (fromDate || toDate) {
      const fDate = fromDate || existing.fromDate;
      const tDate = toDate || existing.toDate;
      if (fDate && tDate) {
        update.totalDays = dayDiff(fDate, tDate);
      }
    }

    if (status === 'APPROVED' || status === 'REJECTED') {
      update.approvedBy = user?.username || 'admin';
      update.approvedAt = new Date();
      update.approveNote = approveNote || '';
    }
    const leave = await LeaveRequest.findByIdAndUpdate(req.params.id, update, { returnDocument: 'after' });
    if (!leave) return res.status(404).json({ message: 'Leave request not found' });

    // If approved, update AttendanceLog for those dates
    if (leave.status === 'APPROVED') {
      if (existing.status === 'APPROVED' && (existing.fromDate !== leave.fromDate || existing.toDate !== leave.toDate)) {
        let oldD = new Date(existing.fromDate);
        const oldEnd = new Date(existing.toDate);
        while (oldD <= oldEnd) {
          const dStr = oldD.toISOString().split('T')[0];
          await AttendanceLog.deleteOne({ employeeId: existing.employeeId, date: dStr, status: 'LEAVE' });
          oldD.setDate(oldD.getDate() + 1);
        }
      }

      let d = new Date(leave.fromDate);
      const end = new Date(leave.toDate);
      while (d <= end) {
        const dateStr = d.toISOString().split('T')[0];
        await AttendanceLog.findOneAndUpdate(
          { employeeId: leave.employeeId, date: dateStr },
          {
            employeeId: leave.employeeId,
            employeeName: leave.employeeName,
            employeeEmpId: leave.employeeEmpId,
            date: dateStr,
            status: 'LEAVE',
            leaveType: leave.leaveType,
            remarks: `Leave: ${leave.leaveType}`,
            manualOverride: true,
            overriddenBy: user?.username || 'admin'
          },
          { upsert: true }
        );
        d.setDate(d.getDate() + 1);
      }
    }

    res.json(leave);
  } catch (err) { res.status(400).json({ message: err.message }); }
});

apiRouter.delete('/api/attendance/leaves/:id', verifyPermission('attendance', 'deleteLeave'), async (req, res) => {
  try {
    const leave = await LeaveRequest.findByIdAndDelete(req.params.id);
    if (leave && leave.status === 'APPROVED') {
      let d = new Date(leave.fromDate);
      const end = new Date(leave.toDate);
      while (d <= end) {
        const dateStr = d.toISOString().split('T')[0];
        await AttendanceLog.deleteOne({ employeeId: leave.employeeId, date: dateStr, status: 'LEAVE' });
        d.setDate(d.getDate() + 1);
      }
    }
    res.json({ message: 'Leave request deleted' });
  } catch (err) { res.status(500).json({ message: err.message }); }
});

// ─── 8. Live punch feed (last N punches) ─────────────────────────────────────
apiRouter.get('/api/attendance/live', verifyPermission('attendance', 'view'), async (req, res) => {
  try {
    const canViewAll = await canUserViewAllAttendance(req.session.user);
    const filter = {};
    if (!canViewAll) {
      filter.$or = await buildOwnEmployeeFilter(req.session.user);
    }
    const rawPunches = await AttendancePunch.find(filter).sort({ punchTime: -1 }).limit(35).lean();
    const punches = await enrichPunchesWithDynamicType(rawPunches);

    const allMappings = await DeviceMapping.find().lean();
    const mapByEnroll = new Map();
    allMappings.forEach(m => mapByEnroll.set(Number(m.enrollId), m));

    const enriched = punches.map(p => {
      const mapping = mapByEnroll.get(Number(p.enrollId));
      return {
        ...p,
        employeeEmpId: mapping?.employeeEmpId || '',
        employeeName: mapping?.employeeName || (p.unmatched ? '' : '')
      };
    });

    res.json(enriched);
  } catch (err) { res.status(500).json({ message: err.message }); }
});

// ═══════════════════════════════════════════════════════════════════════════════

httpServer.listen(PORT, '0.0.0.0', () => {
  console.log(`Server running on port ${PORT}`);
});

