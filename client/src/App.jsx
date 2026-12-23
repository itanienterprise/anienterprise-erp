import React, { useState, useEffect, useRef, useMemo, useDeferredValue } from 'react';
import { flushSync } from 'react-dom';
import axios from './utils/api';
import {
  MenuIcon, SearchIcon, HomeIcon, UsersIcon, UserIcon, AnchorIcon,
  BarChartIcon, FunnelIcon, XIcon, DollarSignIcon, ShoppingCartIcon, ShoppingBagIcon,
  ChevronDownIcon, BoxIcon, BellIcon, TrashIcon, VegetableIcon, ReceiptIcon, TrendingUpIcon, LogOutIcon, BriefcaseIcon, TruckIcon,
  GlobeIcon, ArrowUpRightIcon, ArrowDownLeftIcon, ArrowLeftRightIcon, LinkIcon, BuildingIcon, ShieldIcon, FileTextIcon, LayoutIcon, LCManagerIcon, RotateCcwIcon, ClipboardIcon, SettingsIcon, DatabaseIcon, TransferIcon, ActivityLogIcon, TicketIcon, WalletIcon, MapPinIcon, SunIcon, MoonIcon
} from './components/Icons';

import { encryptData, decryptData } from './utils/encryption';
import { API_BASE_URL, formatDate, parseDate, SortIcon } from './utils/helpers';
import CustomDatePicker from './components/shared/CustomDatePicker';
import { queryClient, hydrateQueryCache, clearPersistentQueryCache, isCacheHydrated, waitForHydration } from './utils/queryClient';
import { safeStorage, cleanStorageQuota, sanitizeUserForStorage } from './utils/storageHelper';
import { getSecureItem, setSecureItem, removeSecureItem } from './utils/secureStorage';
import { QUERY_KEYS } from './hooks/useQueries';
import { getSocket } from './utils/socket';
import { calculateStockData } from './utils/stockHelpers';
import LoginPage from './components/auth/LoginPage';
import Dashboard from './components/modules/Dashboard/Dashboard';
import NotificationMenu from './components/modules/Notification/NotificationMenu';
import ErrorBoundary from './components/shared/ErrorBoundary';

// Code-split / on-demand module loading to drastically reduce initial page download bandwidth
const Importer = React.lazy(() => import('./components/modules/Importer/Importer'));
const Exporter = React.lazy(() => import('./components/modules/Exporter/Exporter'));
const Supplier = React.lazy(() => import('./components/modules/Supplier/Supplier'));
const CnF = React.lazy(() => import('./components/modules/CnF/CnF'));
const Port = React.lazy(() => import('./components/modules/Port/Port'));
const IPManagement = React.lazy(() => import('./components/modules/IPManagement/IPManagement'));
const PI = React.lazy(() => import('./components/modules/PI/PI'));
const PackingList = React.lazy(() => import('./components/modules/PackingList/PackingList'));
const TRSetup = React.lazy(() => import('./components/modules/TRSetup/TRSetup'));
const ProductManagement = React.lazy(() => import('./components/modules/Product/ProductManagement'));
const Customer = React.lazy(() => import('./components/modules/Customer/Customer'));
const LCReceive = React.lazy(() => import('./components/modules/LCReceive/LCReceive'));
const CnFPayment = React.lazy(() => import('./components/modules/CnF/CnFPayment'));
const WarehouseManagement = React.lazy(() => import('./components/modules/Warehouse/WarehouseManagement'));
const DamageManagement = React.lazy(() => import('./components/modules/Warehouse/DamageManagement'));
const TransferManagement = React.lazy(() => import('./components/modules/Transfer/TransferManagement'));
const StockManagement = React.lazy(() => import("./components/modules/StockManagement/StockManagement"));
const StockReport = React.lazy(() => import('./components/modules/StockManagement/StockReport'));
const LCReport = React.lazy(() => import('./components/modules/LCReceive/LCReport'));
const ProductHistoryReport = React.lazy(() => import('./components/modules/StockManagement/ProductHistoryReport'));
const SalesReport = React.lazy(() => import('./components/modules/Sale/SalesReport'));
const SaleManagement = React.lazy(() => import('./components/modules/Sale/SaleManagement'));
const PurchaseManagement = React.lazy(() => import('./components/modules/Purchase/PurchaseManagement'));
const LCPurchaseManagement = React.lazy(() => import('./components/modules/LCPurchase/LCPurchaseManagement'));
const DealReceiveManagement = React.lazy(() => import('./components/modules/LCPurchase/DealReceiveManagement'));
const PurchaseReceiveManagement = React.lazy(() => import('./components/modules/PurchaseReceive/PurchaseReceiveManagement'));
const OrderManagement = React.lazy(() => import('./components/modules/Order/OrderManagement'));
const ProfitLoss = React.lazy(() => import('./components/modules/Sale/ProfitLoss'));
const EmployeeManagement = React.lazy(() => import('./components/modules/Employee/EmployeeManagement'));
const SystemAccess = React.lazy(() => import('./components/modules/Employee/SystemAccess'));
const RoleCreation = React.lazy(() => import('./components/modules/Employee/RoleCreation'));
const PaymentCollection = React.lazy(() => import('./components/modules/PaymentCollection/PaymentCollection'));
const PayToCustomer = React.lazy(() => import('./components/modules/PayToCustomer/PayToCustomer'));
const Bank = React.lazy(() => import('./components/modules/Bank/Bank'));
const Deposit = React.lazy(() => import('./components/modules/Bank/Deposit'));
const Withdrawal = React.lazy(() => import('./components/modules/Bank/Withdrawal'));
const FundTransfer = React.lazy(() => import('./components/modules/Bank/FundTransfer'));
const Statement = React.lazy(() => import('./components/modules/Bank/Statement'));
const PattyCash = React.lazy(() => import('./components/modules/PattyCash/PattyCash'));
const Insurance = React.lazy(() => import('./components/modules/Insurance/Insurance'));
const InsurancePayment = React.lazy(() => import('./components/modules/Insurance/InsurancePayment'));
const LCManagement = React.lazy(() => import('./components/modules/LCManagement/LCManagement'));
const LCGatePass = React.lazy(() => import('./components/modules/LCManagement/LCGatePass'));
const LCExpense = React.lazy(() => import('./components/modules/LCManagement/LCExpense'));
const MarginReturn = React.lazy(() => import('./components/modules/LCManagement/MarginReturn'));
const Profile = React.lazy(() => import('./components/modules/Profile/Profile'));
const ReturnProduct = React.lazy(() => import('./components/modules/ReturnProduct/ReturnProduct'));
const BackupRestore = React.lazy(() => import('./components/modules/BackupRestore/BackupRestore'));
const CostOfGoods = React.lazy(() => import('./components/modules/CostOfGoods/CostOfGoods'));
const Token = React.lazy(() => import('./components/modules/Token/Token'));
const LogManagement = React.lazy(() => import('./components/modules/Log/LogManagement'));
const Attendance = React.lazy(() => import('./components/modules/Attendance/Attendance'));
const MdmManagement = React.lazy(() => import('./components/modules/MDM/MdmManagement'));

const dbName = 'erp_backup_db';
const storeName = 'settings';

const getDirHandle = () => {
  return new Promise((resolve) => {
    const request = indexedDB.open(dbName, 1);
    request.onupgradeneeded = (e) => {
      e.target.result.createObjectStore(storeName);
    };
    request.onsuccess = (e) => {
      const db = e.target.result;
      const tx = db.transaction(storeName, 'readonly');
      const store = tx.objectStore(storeName);
      const getReq = store.get('directory_handle');
      getReq.onsuccess = () => resolve(getReq.result || null);
      getReq.onerror = () => resolve(null);
    };
    request.onerror = () => resolve(null);
  });
};

import { initActivityTracker } from './utils/activityTracker';
import { hasPermission } from './utils/permissionHelper';
import mdmService from './utils/mdmService';


function App() {
  const [isAuthenticated, setIsAuthenticated] = useState(() => {
    const isRemembered = localStorage.getItem('rememberMe') === 'true';
    if (isRemembered) {
      return localStorage.getItem('isAuthenticated') === 'true';
    }
    return sessionStorage.getItem('isAuthenticated') === 'true';
  });
  const [currentUser, setCurrentUser] = useState(() => {
    try {
      const isRemembered = localStorage.getItem('rememberMe') === 'true';
      const saved = isRemembered
        ? localStorage.getItem('currentUser')
        : sessionStorage.getItem('currentUser');
      return saved ? JSON.parse(saved) : null;
    } catch {
      return null;
    }
  });
  const [isCheckingSession, setIsCheckingSession] = useState(() => {
    const isRemembered = localStorage.getItem('rememberMe') === 'true';
    const hasTabSession = sessionStorage.getItem('isAuthenticated') === 'true';
    const savedUser = isRemembered ? localStorage.getItem('currentUser') : sessionStorage.getItem('currentUser');
    return !savedUser || (!isRemembered && !hasTabSession);
  });
  const [isCacheReady, setIsCacheReady] = useState(() => isCacheHydrated());

  useEffect(() => {
    if (isCacheReady) return;
    let cancelled = false;
    waitForHydration().finally(() => {
      if (!cancelled) setIsCacheReady(true);
    });
    return () => { cancelled = true; };
  }, [isCacheReady]);
  const [showProfile, setShowProfile] = useState(false);
  const [darkMode, setDarkMode] = useState(() => {
    try {
      return localStorage.getItem('theme') === 'dark';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.documentElement.classList.toggle('dark', darkMode);
    try {
      localStorage.setItem('theme', darkMode ? 'dark' : 'light');
    } catch { }
  }, [darkMode]);

  useEffect(() => {
    const onStorage = (e) => {
      if (e.key === 'theme') {
        setDarkMode(e.newValue === 'dark');
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const themeTransitionTimerRef = useRef(null);

  useEffect(() => {
    return () => {
      if (themeTransitionTimerRef.current) {
        clearTimeout(themeTransitionTimerRef.current);
      }
    };
  }, []);

  /**
   * Smoothly cross-fades between Light and Dark mode using View Transitions API,
   * with a CSS color transition fallback for older browsers.
   */
  const toggleTheme = () => {
    const nextDarkMode = !darkMode;
    if (typeof document === 'undefined' || typeof window === 'undefined') {
      setDarkMode(nextDarkMode);
      return;
    }

    const root = document.documentElement;
    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;

    if (!reducedMotion && typeof document.startViewTransition === 'function') {
      try {
        document.startViewTransition(() => {
          flushSync(() => {
            setDarkMode(nextDarkMode);
          });
          root.classList.toggle('dark', nextDarkMode);
        });
        return;
      } catch {
        // Fall through to CSS class fade transition
      }
    }

    if (themeTransitionTimerRef.current) {
      clearTimeout(themeTransitionTimerRef.current);
    }
    if (!reducedMotion) {
      root.classList.add('theme-transitioning');
    }
    setDarkMode(nextDarkMode);
    if (!reducedMotion) {
      themeTransitionTimerRef.current = setTimeout(() => {
        root.classList.remove('theme-transitioning');
      }, 660);
    }
  };
  const [showNotifications, setShowNotifications] = useState(false);
  const [notifications, setNotifications] = useState([]);
  const [allModuleNotifications, setAllModuleNotifications] = useState([]);
  const [isSocketConnected, setIsSocketConnected] = useState(false);
  const [socketId, setSocketId] = useState('');
  const lastNotifsFingerprintRef = useRef('');
  const notifDecryptionCacheRef = useRef(new Map());

  // Fetch notifications from backend
  const fetchNotifications = async () => {
    if (!isAuthenticated) return;
    try {
      const response = await axios.get(`${API_BASE_URL}/api/notifications`);
      const cache = notifDecryptionCacheRef.current;
      const decrypted = response.data.map(n => {
        const cacheKey = `${n._id}:${n.updatedAt || ''}:${(n.data || '').length}`;
        let d = cache.get(cacheKey);
        if (!d) {
          try {
            d = decryptData(n.data);
            if (d) {
              if (cache.size > 200) cache.clear();
              cache.set(cacheKey, d);
            }
          } catch (e) {
            console.error('Error decrypting notification:', e);
            return null;
          }
        }
        return d ? { ...d, _id: n._id, createdAt: n.createdAt } : null;
      }).filter(Boolean);

      // Filter based on user role
      // admin user, admin role, incharge, sales manager, head of sales
      const roleFiltered = decrypted.filter(n => {
        const userRole = (currentUser?.role || '').toLowerCase();
        const isAdminUser = currentUser?.username === 'admin' || userRole === 'admin';

        const isTargetRole = n.targetRoles ? n.targetRoles.some(r => {
          const rLow = (r || '').toLowerCase();
          if (rLow === userRole) return true;
          if (isAdminUser && rLow === 'admin') return true;
          if (userRole === 'head of sales' && (rLow === 'head of sales' || rLow === 'sales manager' || rLow === 'incharge')) return true;
          if (userRole === 'incharge' && (rLow === 'incharge' || rLow === 'admin')) return true;
          return false;
        }) : false;
        const isTargetUser = n.targetUsers ? n.targetUsers.includes(currentUser?.username) : false;

        return isTargetRole || isTargetUser;
      }).map(n => ({
        ...n,
        isUnread: n.readByUsers ? !n.readByUsers.includes(currentUser?.username) : true
      }));

      // Bell icon notifications (excludes self-created unless systemic)
      const filtered = roleFiltered.filter(n => {
        const isSelfCreated = n.createdBy === currentUser?.username;
        return !isSelfCreated || n.isSystemic;
      });

      // Avoid re-rendering root App unless notification items or read statuses actually changed
      const newFingerprint = roleFiltered.map(n => `${n._id}_${n.isUnread ? 1 : 0}`).join('|');
      if (lastNotifsFingerprintRef.current !== newFingerprint) {
        lastNotifsFingerprintRef.current = newFingerprint;
        setAllModuleNotifications(roleFiltered);
        setNotifications(filtered);
      }
    } catch (err) {
      if (err?.response?.status === 401) return;
      console.error('Error fetching notifications:', err);
    }
  };

  useEffect(() => {
    let interval;
    if (!isCheckingSession && isAuthenticated && currentUser) {
      fetchNotifications();
      // Socket.IO receives real-time 'data_updated' for 'notifications'. Polling at 60s is a fallback, paused when tab is inactive.
      interval = setInterval(() => {
        if (typeof document !== 'undefined' && document.hidden) return;
        fetchNotifications();
      }, 60000);
    }
    return () => {
      if (interval) clearInterval(interval);
    };
  }, [isCheckingSession, isAuthenticated, currentUser?.username, currentUser?.role]);

  // Cross-tab auth synchronization
  useEffect(() => {
    if (typeof window === 'undefined' || !('BroadcastChannel' in window)) return;
    const channel = new BroadcastChannel('erp_auth_sync');

    channel.onmessage = (event) => {
      const msg = event.data;
      if (!msg) return;

      if (msg.type === 'SESSION_REQUEST') {
        if (isAuthenticated && currentUser) {
          channel.postMessage({
            type: 'SESSION_RESPONSE',
            user: currentUser,
            rememberMe: localStorage.getItem('rememberMe') === 'true',
            sessionToken: sessionStorage.getItem('erp_session_token') || localStorage.getItem('erp_session_token')
          });
        }
      } else if (msg.type === 'LOGOUT') {
        setIsAuthenticated(false);
        setCurrentUser(null);
        sessionStorage.clear();
        safeStorage.removeItem(localStorage, 'currentUser');
        safeStorage.removeItem(localStorage, 'isAuthenticated');
        safeStorage.removeItem(localStorage, 'rememberMe');
        safeStorage.removeItem(localStorage, 'erp_session_token');
        clearPersistentQueryCache();
      } else if (msg.type === 'LOGIN') {
        if (msg.user) {
          setIsAuthenticated(true);
          setCurrentUser(msg.user);
          const safeUser = sanitizeUserForStorage(msg.user);
          safeStorage.setItem(sessionStorage, 'isAuthenticated', 'true');
          safeStorage.setItem(sessionStorage, 'currentUser', JSON.stringify(safeUser));
          safeStorage.setItem(localStorage, 'currentUser', JSON.stringify(safeUser));
          if (msg.sessionToken) {
            safeStorage.setItem(sessionStorage, 'erp_session_token', msg.sessionToken);
            if (msg.rememberMe) {
              safeStorage.setItem(localStorage, 'erp_session_token', msg.sessionToken);
            }
          }
          if (msg.rememberMe) {
            safeStorage.setItem(localStorage, 'rememberMe', 'true');
            safeStorage.setItem(localStorage, 'isAuthenticated', 'true');
          }
        }
      }
    };

    return () => {
      channel.close();
    };
  }, [isAuthenticated, currentUser]);

  // Auto-manage MDM telemetry tracking inside the native Mobile APK
  useEffect(() => {
    const isNativeApk = mdmService.isNative;
    if (isAuthenticated && currentUser && isNativeApk) {
      mdmService.startTracking(30000, true, currentUser);
    } else if (!isAuthenticated) {
      mdmService.stopTracking();
    }
  }, [isAuthenticated, currentUser?.username, currentUser?.id]);

  const handleLogin = (user, rememberMe = false, sessionToken = null, sessionId = null) => {
    setIsAuthenticated(true);
    setCurrentUser(user);
    setSidebarOpen(false);

    const safeUser = sanitizeUserForStorage(user);

    // Active session for current tab/window
    safeStorage.setItem(sessionStorage, 'isAuthenticated', 'true');
    safeStorage.setItem(sessionStorage, 'currentUser', JSON.stringify(safeUser));
    safeStorage.setItem(localStorage, 'currentUser', JSON.stringify(safeUser));

    if (sessionToken) {
      safeStorage.setItem(sessionStorage, 'erp_session_token', sessionToken);
      if (rememberMe) {
        safeStorage.setItem(localStorage, 'erp_session_token', sessionToken);
      } else {
        safeStorage.removeItem(localStorage, 'erp_session_token');
      }
    }

    if (sessionId) {
      safeStorage.setItem(sessionStorage, 'erp_session_id', sessionId);
      if (rememberMe) {
        safeStorage.setItem(localStorage, 'erp_session_id', sessionId);
      } else {
        safeStorage.removeItem(localStorage, 'erp_session_id');
      }
    }

    if (rememberMe) {
      safeStorage.setItem(localStorage, 'rememberMe', 'true');
      safeStorage.setItem(localStorage, 'isAuthenticated', 'true');
    } else {
      safeStorage.removeItem(localStorage, 'rememberMe');
      safeStorage.removeItem(localStorage, 'isAuthenticated');
    }

    setCurrentView('dashboard');
    safeStorage.setItem(localStorage, 'currentView', 'dashboard');

    // Notify other open tabs of login
    if (typeof window !== 'undefined' && 'BroadcastChannel' in window) {
      try {
        const channel = new BroadcastChannel('erp_auth_sync');
        channel.postMessage({ type: 'LOGIN', user, rememberMe, sessionToken, sessionId });
        channel.close();
      } catch (e) { }
    }

    // Collapse all sidebar dropdowns on login
    setPurchaseDropdownOpen(false);
    setStockDropdownOpen(false);
    setSaleDropdownOpen(false);
    setHrmsDropdownOpen(false);
    setImporterDropdownOpen(false);
    setCnfDropdownOpen(false);
    setBankDropdownOpen(false);
    setCrmDropdownOpen(false);
    setCollectionPaymentDropdownOpen(false);
    setLcDropdownOpen(false);
    setInsuranceDropdownOpen(false);
    setIpDropdownOpen(false);
    setPiDropdownOpen(false);
  };

  const handleLogout = async () => {
    try {
      await axios.post(`${API_BASE_URL}/api/auth/logout`);
    } catch (err) {
      console.error('Logout error:', err);
    } finally {
      setIsAuthenticated(false);
      setCurrentUser(null);
      setSidebarOpen(false);

      // Clear both localStorage and sessionStorage
      localStorage.removeItem('currentUser');
      localStorage.removeItem('isAuthenticated');
      localStorage.removeItem('rememberMe');
      localStorage.removeItem('erp_session_token');
      localStorage.removeItem('erp_session_id');
      localStorage.removeItem('currentView');

      sessionStorage.removeItem('currentUser');
      sessionStorage.removeItem('isAuthenticated');
      sessionStorage.removeItem('erp_session_token');
      sessionStorage.removeItem('erp_session_id');

      // Purge secure encrypted offline cache
      clearPersistentQueryCache();

      // Notify other open tabs of logout
      if (typeof window !== 'undefined' && 'BroadcastChannel' in window) {
        try {
          const channel = new BroadcastChannel('erp_auth_sync');
          channel.postMessage({ type: 'LOGOUT' });
          channel.close();
        } catch (e) { }
      }

      // Collapse all sidebar dropdowns on logout
      setPurchaseDropdownOpen(false);
      setStockDropdownOpen(false);
      setSaleDropdownOpen(false);
      setHrmsDropdownOpen(false);
      setImporterDropdownOpen(false);
      setCnfDropdownOpen(false);
      setBankDropdownOpen(false);
      setCrmDropdownOpen(false);
      setCollectionPaymentDropdownOpen(false);
      setLcDropdownOpen(false);
      setInsuranceDropdownOpen(false);
      setIpDropdownOpen(false);
      setPiDropdownOpen(false);
    }
  };

  const handleMarkAllAsRead = async () => {
    try {
      // Optimistic update
      setNotifications(prev => prev.map(n =>
        n.isUnread
          ? { ...n, isUnread: false, readByUsers: [...(n.readByUsers || []), currentUser.username] }
          : n
      ));

      const promises = notifications.filter(n => n.isUnread).map(n => {
        const updated = {
          ...n,
          readByUsers: [...(n.readByUsers || []), currentUser.username]
        };
        const { _id, createdAt, isUnread, ...dataToEncrypt } = updated;
        return axios.put(`${API_BASE_URL}/api/notifications/${n._id}`, {
          data: encryptData(dataToEncrypt)
        });
      });
      await Promise.all(promises);
      // Optional: fetchNotifications(); to sync any other changes
    } catch (err) {
      console.error('Error marking all as read:', err);
      // Revert if error
      fetchNotifications();
    }
  };

  const handleClearAll = async () => {
    try {
      // Optimistic update
      setNotifications([]);

      await axios.delete(`${API_BASE_URL}/api/notifications/clear`);
    } catch (err) {
      console.error('Error clearing notifications:', err);
      // Revert if error
      fetchNotifications();
    }
  };

  const handleMarkAsRead = async (id) => {
    const notif = notifications.find(n => n._id === id);
    if (!notif || !notif.isUnread) return;

    try {
      const updated = {
        ...notif,
        readByUsers: [...(notif.readByUsers || []), currentUser.username]
      };

      // Optimistic update
      setNotifications(prev => prev.map(n =>
        n._id === id
          ? { ...n, isUnread: false, readByUsers: updated.readByUsers }
          : n
      ));

      const { _id, createdAt, isUnread, ...dataToEncrypt } = updated;
      await axios.put(`${API_BASE_URL}/api/notifications/${id}`, {
        data: encryptData(dataToEncrypt)
      });
      // Optional: fetchNotifications();
    } catch (err) {
      console.error('Error marking as read:', err);
      // Revert if error
      fetchNotifications();
    }
  };

  const addNotification = async (title, message, targetRoles = ['admin', 'incharge', 'sales manager', 'head of sales'], targetUsers = [], isSystemic = false, link = '', highlightId = '') => {
    try {
      let resolvedTargetUsers = targetUsers;
      let resolvedLink = link;
      if (typeof targetUsers === 'string' && targetUsers.endsWith('-section')) {
        resolvedLink = targetUsers;
        resolvedTargetUsers = [];
      }

      const newNotif = {
        title,
        message,
        targetRoles,
        targetUsers: resolvedTargetUsers,
        isSystemic,
        link: resolvedLink,
        ...(highlightId ? { highlightId: String(highlightId).trim() } : {}),
        readByUsers: [],
        createdBy: currentUser?.username,
        createdByName: currentUser?.name || currentUser?.username
      };
      await axios.post(`${API_BASE_URL}/api/notifications`, {
        data: encryptData(newNotif)
      });
      fetchNotifications();
    } catch (err) {
      console.error('Error adding notification:', err);
    }
  };

  const unreadCount = notifications.filter(n => n.isUnread).length;

  // --- Pending "Requested" entries indicator for sidebar ---
  const [pendingModules, setPendingModules] = useState({
    lc: false,
    stock: false,
    transfer: false,
    sale: false,
    crm: false,
    paymentCollection: false,
    payToCustomer: false,
    lcReceive: false,
    stockManagement: false,
    generalSale: false,
    borderSale: false,
    purchase: false,
    purchaseReceive: false,
    order: false,
    insurancePayment: false,
    insurance: false,
    cnfPayment: false,
    cnf: false,
    deposit: false,
    withdrawal: false,
    fundTransfer: false,
    bank: false
  });

  const isFetchingPendingRef = useRef(false);
  const pendingDebounceTimerRef = useRef(null);

  const fetchPendingEntriesImmediate = async () => {
    if (!isAuthenticated || isFetchingPendingRef.current) return;
    isFetchingPendingRef.current = true;
    try {
      try {
        const pRes = await axios.get(`${API_BASE_URL}/api/pending-indicators`);
        if (pRes.data && typeof pRes.data === 'object' && !Array.isArray(pRes.data)) {
          setPendingModules(pRes.data);
          return;
        }
      } catch (_e) {
        // Fallback to legacy check if server doesn't support lightweight endpoint
      }

      const [stockRes, salesRes, purchasesRes, purchaseReceivesRes, customersRes, whRes, insPaymentsRes, cnfPaymentsRes, depositsRes, withdrawalsRes, fundTransfersRes] = await Promise.all([
        axios.get(`${API_BASE_URL}/api/stock`),
        axios.get(`${API_BASE_URL}/api/sales`),
        axios.get(`${API_BASE_URL}/api/purchases`),
        axios.get(`${API_BASE_URL}/api/purchase-receives`).catch(() => ({ data: [] })),
        axios.get(`${API_BASE_URL}/api/customers`),
        axios.get(`${API_BASE_URL}/api/warehouses`),
        axios.get(`${API_BASE_URL}/api/insurance-payments`),
        axios.get(`${API_BASE_URL}/api/cnf-payments`).catch(() => ({ data: [] })),
        axios.get(`${API_BASE_URL}/api/deposits`).catch(() => ({ data: [] })),
        axios.get(`${API_BASE_URL}/api/withdrawals`).catch(() => ({ data: [] })),
        axios.get(`${API_BASE_URL}/api/fund-transfers`).catch(() => ({ data: [] }))
      ]);
      const stockData = Array.isArray(stockRes.data) ? stockRes.data : [];
      const salesData = Array.isArray(salesRes.data) ? salesRes.data : [];
      const purchasesData = Array.isArray(purchasesRes.data) ? purchasesRes.data : [];
      const purchaseReceivesData = Array.isArray(purchaseReceivesRes.data) ? purchaseReceivesRes.data : [];
      const customersData = Array.isArray(customersRes.data) ? customersRes.data : [];
      const whData = Array.isArray(whRes.data) ? whRes.data : [];

      const hasRequestedLC = stockData.some(item => (item.status || '').toLowerCase() === 'requested' && !!item.lcNo);
      const hasRequestedStockMgmt = stockData.some(item => (item.status || '').toLowerCase() === 'requested' && !item.lcNo);
      const hasRequestedTransfer = whData.some(item => {
        let dec = item.data ? decryptData(item.data) : item;
        if (typeof dec === 'string') { try { dec = decryptData(dec); } catch (e) { } }
        return (dec?.status || '').toLowerCase() === 'requested';
      });

      const hasRequestedPurchase = purchasesData.some(item => {
        const status = (item.status || '').toLowerCase();
        const isReq = status === 'requested' || status === 'pending';
        const isEditReq = item.isEdited === true && !isReq;
        return isReq || isEditReq;
      });

      const hasRequestedPurchaseReceive = purchaseReceivesData.some(item => {
        const status = (item.status || '').toLowerCase();
        const isReq = status === 'requested' || status === 'pending';
        const isEditReq = item.isEdited === true && !isReq;
        return isReq || isEditReq;
      });

      const hasRequestedOrder = salesData.some(item => {
        const status = (item.status || '').toLowerCase();
        const type = (item.saleType || '').toLowerCase();
        const isOrder = type === 'order' || (item.invoiceNo || item.orderNo || '').startsWith('ORD');
        const isReq = status === 'requested';
        const isEditReq = item.isEdited === true && !isReq;
        return isOrder && (isReq || isEditReq);
      });

      const hasRequestedGeneralSale = salesData.some(item => {
        const status = (item.status || '').toLowerCase();
        const type = (item.saleType || '').toLowerCase();
        const isGeneral = type === 'general' || (item.invoiceNo || '').startsWith('GS');
        const isReq = status === 'requested';
        const isEditReq = item.isEdited === true && !isReq;
        return isGeneral && (isReq || isEditReq);
      });

      const hasRequestedBorderSale = salesData.some(item => {
        const status = (item.status || '').toLowerCase();
        const type = (item.saleType || '').toLowerCase();
        const isBorder = type === 'border' || (item.invoiceNo || '').startsWith('BS');
        const isReq = status === 'requested';
        const isEditReq = item.isEdited === true && !isReq;
        return isBorder && (isReq || isEditReq);
      });

      const hasRequestedPaymentCollection = customersData.some(item => {
        const history = Array.isArray(item.paymentHistory) ? item.paymentHistory : [];
        return history.some(p => {
          const status = (p.status || '').toLowerCase();
          const isReq = status === 'requested';
          const isEditReq = (p.isEdited === true || p.isEdited === 'true') && !isReq;
          return isReq || isEditReq;
        });
      });

      const hasRequestedPayToCustomer = customersData.some(item => {
        const history = Array.isArray(item.payToCustomerHistory) ? item.payToCustomerHistory : [];
        return history.some(p => {
          const status = (p.status || '').toLowerCase();
          const isReq = status === 'requested';
          const isEditReq = (p.isEdited === true || p.isEdited === 'true') && !isReq;
          return isReq || isEditReq;
        });
      });

      const insPaymentsData = Array.isArray(insPaymentsRes?.data) ? insPaymentsRes.data : [];
      const hasRequestedInsurancePayment = insPaymentsData.some(p => (p.status || '').toLowerCase() === 'requested');

      const cnfPaymentsData = Array.isArray(cnfPaymentsRes?.data) ? cnfPaymentsRes.data : [];
      const hasRequestedCnfPayment = cnfPaymentsData.some(p => (p.status || '').toLowerCase() === 'requested');

      const depositsData = Array.isArray(depositsRes?.data) ? depositsRes.data : [];
      const hasRequestedDeposit = depositsData.some(item => (item.status || '').toLowerCase() === 'requested');

      const withdrawalsData = Array.isArray(withdrawalsRes?.data) ? withdrawalsRes.data : [];
      const hasRequestedWithdrawal = withdrawalsData.some(item => (item.status || '').toLowerCase() === 'requested');

      const fundTransfersData = Array.isArray(fundTransfersRes?.data) ? fundTransfersRes.data : [];
      const hasRequestedFundTransfer = fundTransfersData.some(item => (item.status || '').toLowerCase() === 'requested');

      setPendingModules({
        lc: hasRequestedLC,
        stock: hasRequestedStockMgmt || hasRequestedTransfer,
        transfer: hasRequestedTransfer,
        sale: hasRequestedGeneralSale || hasRequestedBorderSale || hasRequestedOrder,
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
        bank: hasRequestedDeposit || hasRequestedWithdrawal || hasRequestedFundTransfer
      });
    } catch (err) {
      if (err?.response?.status === 401) return;
      console.error('Error checking pending entries:', err);
    } finally {
      isFetchingPendingRef.current = false;
    }
  };

  const fetchPendingEntries = () => {
    if (!isAuthenticated) return;
    if (pendingDebounceTimerRef.current) {
      clearTimeout(pendingDebounceTimerRef.current);
    }
    pendingDebounceTimerRef.current = setTimeout(() => {
      fetchPendingEntriesImmediate();
    }, 1200);
  };

  useEffect(() => {
    let interval;
    if (!isCheckingSession && isAuthenticated && currentUser) {
      fetchPendingEntriesImmediate();
      interval = setInterval(() => {
        if (typeof document !== 'undefined' && document.hidden) return;
        fetchPendingEntriesImmediate();
      }, 60000);
    }
    return () => {
      if (interval) clearInterval(interval);
      if (pendingDebounceTimerRef.current) clearTimeout(pendingDebounceTimerRef.current);
    };
  }, [isCheckingSession, isAuthenticated, currentUser?.username]);

  // Check session on mount + poll every 60s to pick up permission changes
  useEffect(() => {
    let isCancelled = false;

    const checkSession = async () => {
      const isRemembered = localStorage.getItem('rememberMe') === 'true';
      const hasTabSession = sessionStorage.getItem('isAuthenticated') === 'true';

      // If neither is true, this tab was newly opened or browser was restarted without rememberMe.
      // Check if another tab in the same browser session is currently active.
      if (!isRemembered && !hasTabSession) {
        let adoptedFromOtherTab = false;

        if (typeof window !== 'undefined' && 'BroadcastChannel' in window) {
          try {
            const channel = new BroadcastChannel('erp_auth_sync');
            const checkPromise = new Promise((resolve) => {
              channel.onmessage = (event) => {
                if (event.data?.type === 'SESSION_RESPONSE' && event.data?.user) {
                  resolve(event.data);
                }
              };
              setTimeout(() => resolve(null), 120);
            });
            channel.postMessage({ type: 'SESSION_REQUEST' });
            const responseData = await checkPromise;
            channel.close();

            if (responseData && !isCancelled) {
              adoptedFromOtherTab = true;
              const safeAdopted = sanitizeUserForStorage(responseData.user);
              safeStorage.setItem(sessionStorage, 'isAuthenticated', 'true');
              safeStorage.setItem(sessionStorage, 'currentUser', JSON.stringify(safeAdopted));
              safeStorage.setItem(localStorage, 'currentUser', JSON.stringify(safeAdopted));
              if (responseData.sessionToken) {
                safeStorage.setItem(sessionStorage, 'erp_session_token', responseData.sessionToken);
                if (responseData.rememberMe) {
                  safeStorage.setItem(localStorage, 'erp_session_token', responseData.sessionToken);
                }
              }
              if (responseData.sessionId) {
                safeStorage.setItem(sessionStorage, 'erp_session_id', responseData.sessionId);
                if (responseData.rememberMe) {
                  safeStorage.setItem(localStorage, 'erp_session_id', responseData.sessionId);
                }
              }
              if (responseData.rememberMe) {
                safeStorage.setItem(localStorage, 'rememberMe', 'true');
                safeStorage.setItem(localStorage, 'isAuthenticated', 'true');
              }
            }
          } catch (e) { }
        }

        if (!adoptedFromOtherTab) {
          // No active tab and rememberMe is false: user closed browser/tab and must log in again
          if (!isCancelled) {
            setIsAuthenticated(false);
            setCurrentUser(null);
            safeStorage.removeItem(localStorage, 'currentUser');
            safeStorage.removeItem(localStorage, 'isAuthenticated');
            safeStorage.removeItem(localStorage, 'rememberMe');
            safeStorage.removeItem(localStorage, 'erp_session_token');
            safeStorage.removeItem(localStorage, 'erp_session_id');
            safeStorage.removeItem(sessionStorage, 'currentUser');
            safeStorage.removeItem(sessionStorage, 'isAuthenticated');
            safeStorage.removeItem(sessionStorage, 'erp_session_token');
            safeStorage.removeItem(sessionStorage, 'erp_session_id');
            try {
              await axios.post(`${API_BASE_URL}/api/auth/logout`);
            } catch (e) { }
            setIsCheckingSession(false);
          }
          return;
        }
      }

      // If we reach here, either rememberMe is true, or this tab has an active session
      try {
        const [response] = await Promise.all([
          axios.get(`${API_BASE_URL}/api/auth/check`),
          hydrateQueryCache().catch(() => { })
        ]);
        if (isCancelled) return;

        if (response.data.authenticated) {
          setIsAuthenticated(true);
          setCurrentUser(response.data.user);
          const safeUser = sanitizeUserForStorage(response.data.user);
          try {
            safeStorage.setItem(sessionStorage, 'isAuthenticated', 'true');
            safeStorage.setItem(sessionStorage, 'currentUser', JSON.stringify(safeUser));
            safeStorage.setItem(localStorage, 'currentUser', JSON.stringify(safeUser));
            if (response.data.sessionToken) {
              safeStorage.setItem(sessionStorage, 'erp_session_token', response.data.sessionToken);
              if (response.data.rememberMe) {
                safeStorage.setItem(localStorage, 'erp_session_token', response.data.sessionToken);
              }
            }
            if (response.data.sessionId) {
              safeStorage.setItem(sessionStorage, 'erp_session_id', response.data.sessionId);
              if (response.data.rememberMe) {
                safeStorage.setItem(localStorage, 'erp_session_id', response.data.sessionId);
              }
            }
            if (response.data.rememberMe) {
              safeStorage.setItem(localStorage, 'rememberMe', 'true');
              safeStorage.setItem(localStorage, 'isAuthenticated', 'true');
            }
          } catch (storageErr) {
            console.warn('Non-critical storage issue during session sync:', storageErr);
          }
          hydrateQueryCache().catch(() => { });
        } else {
          setIsAuthenticated(false);
          setCurrentUser(null);
          safeStorage.removeItem(localStorage, 'currentUser');
          safeStorage.removeItem(localStorage, 'isAuthenticated');
          safeStorage.removeItem(localStorage, 'rememberMe');
          safeStorage.removeItem(localStorage, 'erp_session_token');
          safeStorage.removeItem(localStorage, 'erp_session_id');
          safeStorage.removeItem(sessionStorage, 'currentUser');
          safeStorage.removeItem(sessionStorage, 'isAuthenticated');
          safeStorage.removeItem(sessionStorage, 'erp_session_token');
          safeStorage.removeItem(sessionStorage, 'erp_session_id');
          clearPersistentQueryCache();
        }
      } catch (err) {
        if (!isCancelled) {
          // If server explicitly responds with 401 or 403, session is invalid
          const isExplicitAuthFailure = err.response && (err.response.status === 401 || err.response.status === 403);
          if (isExplicitAuthFailure || !isRemembered) {
            setIsAuthenticated(false);
            setCurrentUser(null);
            safeStorage.removeItem(localStorage, 'currentUser');
            safeStorage.removeItem(localStorage, 'isAuthenticated');
            safeStorage.removeItem(localStorage, 'rememberMe');
            safeStorage.removeItem(localStorage, 'erp_session_token');
            safeStorage.removeItem(localStorage, 'erp_session_id');
            safeStorage.removeItem(sessionStorage, 'currentUser');
            safeStorage.removeItem(sessionStorage, 'isAuthenticated');
            safeStorage.removeItem(sessionStorage, 'erp_session_token');
            safeStorage.removeItem(sessionStorage, 'erp_session_id');
          } else {
            console.warn('Network issue during auth check; maintaining cached session state:', err);
          }
        }
      } finally {
        if (!isCancelled) {
          setIsCheckingSession(false);
        }
      }
    };

    checkSession();

    // Poll every 60 seconds so any permission changes made by admin
    // are automatically reflected in all logged-in users without re-login (pauses when tab is hidden)
    const sessionPollInterval = setInterval(async () => {
      if (typeof document !== 'undefined' && document.hidden) return;
      try {
        const response = await axios.get(`${API_BASE_URL}/api/auth/check`);
        if (response.data.authenticated) {
          setCurrentUser(prev => {
            const fresh = response.data.user;
            // Only update if permissions actually changed to avoid unnecessary re-renders
            if (JSON.stringify(prev?.permissions) !== JSON.stringify(fresh?.permissions) ||
              prev?.role !== fresh?.role || prev?.status !== fresh?.status) {
              const safeFresh = sanitizeUserForStorage(fresh);
              safeStorage.setItem(localStorage, 'currentUser', JSON.stringify(safeFresh));
              safeStorage.setItem(sessionStorage, 'currentUser', JSON.stringify(safeFresh));
              return fresh;
            }
            return prev;
          });
        } else {
          // Session expired
          setIsAuthenticated(false);
          setCurrentUser(null);
          safeStorage.removeItem(localStorage, 'currentUser');
          safeStorage.removeItem(localStorage, 'isAuthenticated');
          safeStorage.removeItem(localStorage, 'rememberMe');
          safeStorage.removeItem(localStorage, 'erp_session_token');
          safeStorage.removeItem(sessionStorage, 'currentUser');
          safeStorage.removeItem(sessionStorage, 'isAuthenticated');
          safeStorage.removeItem(sessionStorage, 'erp_session_token');
        }
      } catch (e) {
        if (e.response && (e.response.status === 401 || e.response.status === 403)) {
          setIsAuthenticated(false);
          setCurrentUser(null);
          localStorage.removeItem('currentUser');
          localStorage.removeItem('isAuthenticated');
          localStorage.removeItem('rememberMe');
          localStorage.removeItem('erp_session_token');
          sessionStorage.removeItem('currentUser');
          sessionStorage.removeItem('isAuthenticated');
          sessionStorage.removeItem('erp_session_token');
        }
      }
    }, 60000);

    return () => {
      isCancelled = true;
      clearInterval(sessionPollInterval);
    };
  }, []);

  // Listen for unauthorized session expiration events from API interceptor
  useEffect(() => {
    const handleAuthUnauthorized = () => {
      setIsAuthenticated(false);
      setCurrentUser(null);
      localStorage.removeItem('currentUser');
      localStorage.removeItem('isAuthenticated');
      localStorage.removeItem('rememberMe');
      localStorage.removeItem('erp_session_token');
      localStorage.removeItem('erp_session_id');
      sessionStorage.removeItem('currentUser');
      sessionStorage.removeItem('isAuthenticated');
      sessionStorage.removeItem('erp_session_token');
      sessionStorage.removeItem('erp_session_id');
      clearPersistentQueryCache();
    };
    window.addEventListener('erp:auth_unauthorized', handleAuthUnauthorized);
    return () => window.removeEventListener('erp:auth_unauthorized', handleAuthUnauthorized);
  }, []);

  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarHovered, setSidebarHovered] = useState(false);

  // Detect touch-only devices (e.g. BB Passport) — must be BOTH coarse pointer AND narrow screen.
  // Desktop touchscreens / MacBook trackpads report 'coarse' too, so we guard with a width check.
  const isTouchOnlyDeviceRaw = typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;
  const [windowWidth, setWindowWidth] = useState(() => typeof window !== 'undefined' ? window.innerWidth : 1024);
  const isTouchOnlyDevice = isTouchOnlyDeviceRaw && windowWidth < 768;

  // Track window width for responsive behaviour
  useEffect(() => {
    const handleResize = () => setWindowWidth(window.innerWidth);
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // Add .touch-device class to <html> for CSS gradient fallbacks on BB Passport
  useEffect(() => {
    if (isTouchOnlyDevice) {
      document.documentElement.classList.add('touch-device');
    } else {
      document.documentElement.classList.remove('touch-device');
    }
    return () => { document.documentElement.classList.remove('touch-device'); };
  }, [isTouchOnlyDevice]);

  // Lock body scroll when mobile sidebar is open
  useEffect(() => {
    if (sidebarOpen && windowWidth < 768) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = 'unset';
    }
    return () => { document.body.style.overflow = ''; };
  }, [sidebarOpen, windowWidth]);

  const handleViewChange = (view) => {
    setCurrentView(view);
    setSidebarOpen(false);
    setSidebarHovered(false);
  };

  const [notifHighlightId, setNotifHighlightId] = useState(null);
  const [notifIsRequested, setNotifIsRequested] = useState(false);
  const notifSetTimerRef = useRef(null);
  const notifClearTimerRef = useRef(null);

  const handleNavigate = (view, highlightId, isRequested) => {
    let hlId = highlightId;
    let isReq = isRequested;
    if (highlightId && typeof highlightId === 'object') {
      hlId = highlightId.highlightId || null;
      isReq = highlightId.isRequested !== undefined ? highlightId.isRequested : isReq;
    }
    if (view) {
      if (notifSetTimerRef.current) {
        clearTimeout(notifSetTimerRef.current);
        notifSetTimerRef.current = null;
      }
      if (notifClearTimerRef.current) {
        clearTimeout(notifClearTimerRef.current);
        notifClearTimerRef.current = null;
      }

      handleViewChange(view);
      setShowNotifications(false);

      if (hlId || isReq) {
        setNotifHighlightId(null);
        setNotifIsRequested(false);
        notifSetTimerRef.current = setTimeout(() => {
          setNotifHighlightId(hlId ? String(hlId).trim() : null);
          setNotifIsRequested(!!isReq);
          notifSetTimerRef.current = null;
        }, 60);
        notifClearTimerRef.current = setTimeout(() => {
          setNotifHighlightId(null);
          setNotifIsRequested(false);
          notifClearTimerRef.current = null;
        }, 12000);
      } else {
        setNotifHighlightId(null);
        setNotifIsRequested(false);
      }
    }
  };


  // Fetch employee name if missing
  useEffect(() => {
    if (isAuthenticated && currentUser && !currentUser.name) {
      if (currentUser.username === 'admin') {
        setCurrentUser(prev => ({ ...prev, name: 'Administrator' }));
      } else {
        api.fetch(`/api/employees`)
          .then(data => {
            const currentEmp = data.find(e => e.employeeId === currentUser.username);
            if (currentEmp) {
              const updatedUser = { ...currentUser, name: currentEmp.name };
              setCurrentUser(updatedUser);
              const safeUser = sanitizeUserForStorage(updatedUser);
              safeStorage.setItem(localStorage, 'currentUser', JSON.stringify(safeUser));
            }
          })
          .catch(err => console.error('Error fetching name:', err));
      }
    }
  }, [isAuthenticated, currentUser]);

  // Restore cached profile photo from secureStorage (IndexedDB) immediately on mount
  useEffect(() => {
    if (isAuthenticated && currentUser?.username && !currentUser.profilePhoto) {
      getSecureItem(`user_photo_${currentUser.username}`).then(cachedPhoto => {
        if (cachedPhoto) {
          setCurrentUser(prev => prev ? { ...prev, profilePhoto: prev.profilePhoto || cachedPhoto } : prev);
        }
      }).catch(() => { });
    }
  }, [isAuthenticated, currentUser?.username]);

  // Sync profile details (including profilePhoto and avatarPhoto) on load
  useEffect(() => {
    if (isAuthenticated && currentUser && (currentUser.profilePhoto === undefined || currentUser.avatarPhoto === undefined)) {
      axios.get(`${API_BASE_URL}/api/profile`)
        .then(res => {
          if (res.data) {
            setCurrentUser(prev => {
              const updated = {
                ...prev,
                profilePhoto: res.data.profilePhoto || null,
                avatarPhoto: res.data.avatarPhoto || null,
                name: prev?.name || res.data.name,
                designation: prev?.designation || res.data.designation,
                department: prev?.department || res.data.department
              };
              const safe = sanitizeUserForStorage(updated);
              safeStorage.setItem(localStorage, 'currentUser', JSON.stringify(safe));
              return updated;
            });
            if (res.data.profilePhoto) {
              setSecureItem(`user_photo_${currentUser.username}`, res.data.profilePhoto).catch(() => { });
            }
          }
        })
        .catch(() => { });
    }
  }, [isAuthenticated, currentUser?.username, currentUser?.profilePhoto, currentUser?.avatarPhoto]);


  // Global auto-backup auto-download polling for administrators
  useEffect(() => {
    if (!isAuthenticated || !currentUser) return;
    const isAdmin = currentUser.username === 'admin' || (currentUser.role || '').toLowerCase() === 'admin';
    if (!isAdmin) return;

    const downloadSavedFile = async (filename) => {
      try {
        const response = await axios.get(`${API_BASE_URL}/api/backup-files/${filename}`);
        const backupJsonString = JSON.stringify(response.data, null, 2);

        // Try using File System Access API if configured
        const dirHandle = await getDirHandle();
        if (dirHandle) {
          try {
            // Request permissions if not granted
            const options = { mode: 'readwrite' };
            if ((await dirHandle.queryPermission(options)) === 'granted' || (await dirHandle.requestPermission(options)) === 'granted') {
              const fileHandle = await dirHandle.getFileHandle(filename, { create: true });
              const writable = await fileHandle.createWritable();
              await writable.write(backupJsonString);
              await writable.close();
              console.log(`[AutoBackup] Successfully saved ${filename} to local target folder.`);
              return; // Successfully saved, skip browser default link download
            }
          } catch (fsErr) {
            console.error('[AutoBackup] File System API write error:', fsErr);
          }
        }

        // Fallback to standard browser download
        const blob = new Blob([backupJsonString], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = filename;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(url);
      } catch (error) {
        console.error('Download error for auto backup:', error);
      }
    };

    const checkAndDownloadNewFiles = async () => {
      // Check if auto-download toggle is enabled in localStorage
      if (localStorage.getItem('auto_download_backups') !== 'true') return;

      try {
        const filesRes = await axios.get(`${API_BASE_URL}/api/backup-files`);
        const currentFiles = Array.isArray(filesRes.data) ? filesRes.data : [];

        let downloadedList = [];
        try {
          const saved = localStorage.getItem('downloaded_backup_files');
          if (!saved) {
            const currentFilenames = currentFiles.map(f => f.filename);
            localStorage.setItem('downloaded_backup_files', JSON.stringify(currentFilenames));
            return;
          }
          downloadedList = JSON.parse(saved);
        } catch (e) {
          downloadedList = [];
        }

        let newlyDownloaded = [...downloadedList];
        let hasNewDownload = false;

        const autoBackupFiles = currentFiles.filter(f => f.filename.startsWith('auto_backup_'));

        for (const file of autoBackupFiles) {
          if (!downloadedList.includes(file.filename)) {
            await downloadSavedFile(file.filename);
            newlyDownloaded.push(file.filename);
            hasNewDownload = true;
          }
        }

        if (hasNewDownload) {
          localStorage.setItem('downloaded_backup_files', JSON.stringify(newlyDownloaded));
          addNotification('Auto-Download Backups', 'New automated backup files downloaded to your device.', ['admin'], [], true);
        }
      } catch (error) {
        console.error('Error in global auto-download check:', error);
      }
    };

    // Run check immediately, then check every 60 seconds (paused when tab is hidden)
    checkAndDownloadNewFiles();
    const intervalId = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      checkAndDownloadNewFiles();
    }, 60000);

    return () => clearInterval(intervalId);
  }, [isAuthenticated, currentUser]);

  const [currentView, setCurrentView] = useState(() => {
    return localStorage.getItem('currentView') || 'dashboard';
  });
  const [purchaseDropdownOpen, setPurchaseDropdownOpen] = useState(() => {
    const saved = localStorage.getItem('currentView');
    return saved === 'purchase-section' || saved === 'purchase-sale-section' || saved === 'purchase-receive-sale-section' || saved === 'lc-purchase-section' || saved === 'deal-receive-section';
  });
  const [stockDropdownOpen, setStockDropdownOpen] = useState(false);
  const [saleDropdownOpen, setSaleDropdownOpen] = useState(false);
  const [hrmsDropdownOpen, setHrmsDropdownOpen] = useState(() => {
    const saved = localStorage.getItem('currentView');
    return saved === 'employee-section' || saved === 'attendance-section' || saved === 'role-creation' || saved === 'system-access' || saved === 'mdm-section';
  });
  const [importerDropdownOpen, setImporterDropdownOpen] = useState(false);
  const [cnfDropdownOpen, setCnfDropdownOpen] = useState(false);
  const [bankDropdownOpen, setBankDropdownOpen] = useState(() => {
    const saved = localStorage.getItem('currentView');
    return saved === 'bank-section' || saved === 'deposit-section' || saved === 'withdrawal-section' || saved === 'fund-transfer-section' || saved === 'statement-section' || saved === 'bank-statement-section';
  });
  const [crmDropdownOpen, setCrmDropdownOpen] = useState(false);
  const [collectionPaymentDropdownOpen, setCollectionPaymentDropdownOpen] = useState(true);
  const [lcDropdownOpen, setLcDropdownOpen] = useState(false);
  const [insuranceDropdownOpen, setInsuranceDropdownOpen] = useState(false);
  const [ipDropdownOpen, setIpDropdownOpen] = useState(false);
  const [piDropdownOpen, setPiDropdownOpen] = useState(false);

  // Initialize user click & operation tracking
  useEffect(() => {
    if (isAuthenticated && currentUser) {
      initActivityTracker(() => currentUser, () => currentView);
    }
  }, [isAuthenticated, currentUser, currentView]);

  const toggleSidebarDropdown = (dropdownName) => {
    setPurchaseDropdownOpen(dropdownName === 'purchase' ? !purchaseDropdownOpen : false);
    setStockDropdownOpen(dropdownName === 'stock' ? !stockDropdownOpen : false);
    setSaleDropdownOpen(dropdownName === 'sale' ? !saleDropdownOpen : false);
    setHrmsDropdownOpen(dropdownName === 'hrms' ? !hrmsDropdownOpen : false);
    setImporterDropdownOpen(dropdownName === 'importer' ? !importerDropdownOpen : false);
    setCnfDropdownOpen(dropdownName === 'cnf' ? !cnfDropdownOpen : false);
    setBankDropdownOpen(dropdownName === 'bank' ? !bankDropdownOpen : false);
    setCrmDropdownOpen(dropdownName === 'crm' ? !crmDropdownOpen : false);
    setCollectionPaymentDropdownOpen(dropdownName === 'collectionPayment' ? !collectionPaymentDropdownOpen : false);
    setLcDropdownOpen(dropdownName === 'lc' ? !lcDropdownOpen : false);
    setInsuranceDropdownOpen(dropdownName === 'insurance' ? !insuranceDropdownOpen : false);
    setIpDropdownOpen(dropdownName === 'ip' ? !ipDropdownOpen : false);
    setPiDropdownOpen(dropdownName === 'pi' ? !piDropdownOpen : false);
  };

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitStatus, setSubmitStatus] = useState(null);
  const [importers, setImporters] = useState([]);
  const [exporters, setExporters] = useState([]);
  const [suppliers, setSuppliers] = useState([]);
  const [cnfs, setCnfs] = useState([]);
  const [ports, setPorts] = useState([]);
  const [showStockForm, setShowStockForm] = useState(false);
  const [showStockReport, setShowStockReport] = useState(false);
  const [showProductHistoryReport, setShowProductHistoryReport] = useState(false);
  const [productHistoryReportData, setProductHistoryReportData] = useState(null);
  const [showRate, setShowRate] = useState(() => {
    return localStorage.getItem('stock_showRate_default') === 'true';
  });

  useEffect(() => {
    localStorage.setItem('stock_showRate_default', showRate ? 'true' : 'false');
  }, [showRate]);
  const [stockFormData, setStockFormData] = useState({
    date: '',
    lcNo: '',
    port: '',
    importer: '',
    exporter: '',
    indianCnF: '',
    indCnFCost: '',
    bdCnF: '',
    bdCnFCost: '',
    billOfEntry: '',
    totalLcTruck: '',
    totalLcQuantity: '',
    status: 'Requested',
    requestedBy: '',
    requestedByUsername: '',
    productEntries: [{
      isMultiBrand: true,
      productName: '',
      truckNo: '',
      brandEntries: [{ brand: '', purchasedPrice: '', packet: '', packetSize: '', quantity: '', unit: 'kg', sweepedPacket: '', sweepedQuantity: '', totalInHousePacket: '', totalInHouseQuantity: '', salePacket: '', saleQuantity: '', inHousePacket: '', inHouseQuantity: '' }]
    }]
  });

  const [isLoading, setIsLoading] = useState(false);
  const [allStockRecords, setAllStockRecords] = useState([]);
  const [activeBaseline, setActiveBaseline] = useState(null);
  const stockRecords = useMemo(() => {
    return allStockRecords.filter(item => {
      const status = (item.status || '').toLowerCase();
      // Keep only fully processed stock for inventory calculations
      return !status.includes('requested') && !status.includes('rejected') && !status.includes('deleted');
    });
  }, [allStockRecords]);

  const [warehouseData, setWarehouseData] = useState([]);
  const [salesRecords, setSalesRecords] = useState(() => {
    const cached = queryClient.getQueryData(QUERY_KEYS.sales);
    return Array.isArray(cached) ? cached : [];
  });
  const [returnsList, setReturnsList] = useState(() => {
    const cached = queryClient.getQueryData(QUERY_KEYS.returns);
    return Array.isArray(cached) ? cached : [];
  });

  const [stockFilters, setStockFilters] = useState({
    startDate: new Date(Date.now() - 86400000).toISOString().split('T')[0],
    endDate: new Date().toISOString().split('T')[0],
    warehouse: 'All Warehouses', brand: '', importer: '', exporter: '', productName: '', category: ''
  });
  const [selectedItems, setSelectedItems] = useState(new Set());
  const [isSelectionMode, setIsSelectionMode] = useState(false);
  const longPressTimer = useRef(null);
  const isLongPressTriggered = useRef(false);
  const [editingId, setEditingId] = useState(null);
  const [deleteConfirm, setDeleteConfirm] = useState({ show: false, type: '', id: null, isBulk: false });
  const [refreshKey, setRefreshKey] = useState(0);

  const [sortConfig, setSortConfig] = useState({
    stock: { key: 'date', direction: 'desc' },
    history: { key: 'date', direction: 'desc' },
    importer: { key: 'name', direction: 'asc' },
    port: { key: 'name', direction: 'asc' },
    ip: { key: 'openingDate', direction: 'desc' },
    customer: { key: 'customerId', direction: 'asc' },
    employee: { key: 'employeeId', direction: 'asc' },
    cnf: { key: 'cnfId', direction: 'asc' }
  });

  const [showLcReport, setShowLcReport] = useState(false);
  const [showSalesReport, setShowSalesReport] = useState(false);
  const [filteredSalesForReport, setFilteredSalesForReport] = useState([]);
  const [salesReportSearchQuery, setSalesReportSearchQuery] = useState('');
  const [saleFilters, setSaleFilters] = useState(() => {
    const saved = localStorage.getItem('sale_quick_range_default') || 'all';
    return { quickRange: saved, selectedMonth: new Date().getMonth() + 1, selectedYear: new Date().getFullYear(), startDate: '', endDate: '', companyName: '', invoiceNo: '', lcNo: '', port: '', productName: '', brand: '', indCnf: '', bdCnf: '' };
  });

  useEffect(() => {
    if (saleFilters.quickRange && saleFilters.quickRange !== 'custom') {
      localStorage.setItem('sale_quick_range_default', saleFilters.quickRange);
    }
  }, [saleFilters.quickRange]);
  const [products, setProducts] = useState([]);
  const [damages, setDamages] = useState([]);


  const initialLcFilterState = {
    quickRange: localStorage.getItem('lcreceive_quick_range_default') || 'all',
    selectedMonth: new Date().getMonth() + 1,
    selectedYear: new Date().getFullYear(),
    startDate: '',
    endDate: '',
    warehouse: '',
    indCnf: '',
    exporter: '',
    bdCnf: '',
    billOfEntry: '',
    productName: '',
    brand: ''
  };

  const [lcFilters, setLcFilters] = useState(initialLcFilterState);

  useEffect(() => {
    if (lcFilters.quickRange && lcFilters.quickRange !== 'custom') {
      localStorage.setItem('lcreceive_quick_range_default', lcFilters.quickRange);
    }
  }, [lcFilters.quickRange]);
  const [lcSearchQuery, setLcSearchQuery] = useState('');
  const deferredLcSearch = useDeferredValue(lcSearchQuery);

  const productNameMap = useMemo(() => {
    const map = new Map();
    (products || []).forEach(p => {
      if (p.name) {
        const n = p.name.trim().toLowerCase();
        map.set(n, p.name);
        if (n.endsWith('s')) map.set(n.slice(0, -1), p.name);
      }
      if (p.ipName) {
        const ip = p.ipName.trim().toLowerCase();
        map.set(ip, p.name);
        if (ip.endsWith('s')) map.set(ip.slice(0, -1), p.name);
      }
    });
    return map;
  }, [products]);

  const lcStockRecords = useMemo(() => {
    return allStockRecords.filter(item => {
      if (item.purchaseReceiveId) return false;
      if (item.requestedBy === 'PurchaseReceive' || item.requestedByUsername === 'PurchaseReceive') return false;
      if (item.isPurchase) return false;
      const lcUpper = (item.lcNo || '').trim().toUpperCase();
      if (lcUpper.startsWith('PUR-') || lcUpper === 'PURCHASE') return false;
      return true;
    });
  }, [allStockRecords]);

  const lcReceiveRecords = useMemo(() => {
    if (!showLcReport && currentView !== 'lc-entry-section') return [];
    const searchLower = (deferredLcSearch || '').toLowerCase().trim();

    const resolveProductName = (name) => {
      if (!name) return '';
      const key = name.trim().toLowerCase();
      const direct = productNameMap.get(key);
      if (direct) return direct;
      if (key.endsWith('s')) {
        const sing = productNameMap.get(key.slice(0, -1));
        if (sing) return sing;
      }
      return name;
    };

    const filtered = lcStockRecords.filter(item => {
      const isSearching = Boolean(searchLower);

      // Apply Advanced Filters (date range bypassed when searching)
      if (!isSearching) {
        if (lcFilters.startDate && item.date && item.date < lcFilters.startDate) return false;
        if (lcFilters.endDate && item.date && item.date > lcFilters.endDate) return false;

        // Quick range filtering
        if (lcFilters.quickRange && lcFilters.quickRange !== 'all' && lcFilters.quickRange !== 'custom') {
          const parseLocalDate = (dVal) => {
            if (!dVal) return null;
            if (dVal instanceof Date) return isNaN(dVal.getTime()) ? null : dVal;
            const str = String(dVal).trim();
            if (/^\d{4}-\d{2}-\d{2}/.test(str)) {
              const [y, m, d] = str.split('T')[0].split('-').map(Number);
              return new Date(y, m - 1, d);
            }
            const d = new Date(str);
            return isNaN(d.getTime()) ? null : d;
          };

          const targetDate = parseLocalDate(item.date) || parseLocalDate(item.createdAt);
          if (!targetDate) return false;

          const now = new Date();
          if (lcFilters.quickRange === 'weekly') {
            const dayOfWeek = now.getDay();
            const diffToMonday = (dayOfWeek === 0 ? -6 : 1 - dayOfWeek);
            const weekStart = new Date(now);
            weekStart.setDate(now.getDate() + diffToMonday);
            weekStart.setHours(0, 0, 0, 0);
            const weekEnd = new Date(weekStart);
            weekEnd.setDate(weekStart.getDate() + 6);
            weekEnd.setHours(23, 59, 59, 999);

            const rollingWeekStart = new Date(now);
            rollingWeekStart.setDate(now.getDate() - 7);
            rollingWeekStart.setHours(0, 0, 0, 0);

            const matchesWeekly = (targetDate >= weekStart && targetDate <= weekEnd) || (targetDate >= rollingWeekStart && targetDate <= now);
            if (!matchesWeekly) return false;
          } else if (lcFilters.quickRange === 'monthly') {
            const month = parseInt(lcFilters.selectedMonth || (now.getMonth() + 1));
            const year = parseInt(lcFilters.selectedYear || now.getFullYear());
            if (targetDate.getMonth() + 1 !== month || targetDate.getFullYear() !== year) {
              return false;
            }
          } else if (lcFilters.quickRange === 'yearly') {
            const year = parseInt(lcFilters.selectedYear || now.getFullYear());
            if (targetDate.getFullYear() !== year) {
              return false;
            }
          }
        }
      }

      if (lcFilters.warehouse && (item.warehouse || '').trim().toLowerCase() !== lcFilters.warehouse.toLowerCase()) return false;
      if (lcFilters.indCnf && (item.indianCnF || '').trim().toLowerCase() !== lcFilters.indCnf.toLowerCase()) return false;
      if (lcFilters.bdCnf && (item.bdCnF || '').trim().toLowerCase() !== lcFilters.bdCnf.toLowerCase()) return false;
      if (lcFilters.billOfEntry && (item.billOfEntry || '').trim().toLowerCase() !== lcFilters.billOfEntry.toLowerCase()) return false;
      if (lcFilters.productName && (item.productName || '').trim().toLowerCase() !== lcFilters.productName.toLowerCase()) return false;
      if (lcFilters.brand) {
        const brandList = item.brand ? [item.brand] : (item.brandEntries || []).map(e => e.brand);
        if (!brandList.some(b => (b || '').trim().toLowerCase() === lcFilters.brand.toLowerCase())) return false;
      }

      // Apply Search Query
      if (!isSearching) return true;

      const matchesLcNo = (item.lcNo || '').toLowerCase().includes(searchLower);
      const matchesPort = (item.port || '').toLowerCase().includes(searchLower);
      const matchesWarehouse = (item.warehouse || '').toLowerCase().includes(searchLower);
      const matchesImporter = (item.importer || '').toLowerCase().includes(searchLower);
      const matchesExporter = (item.exporter || '').toLowerCase().includes(searchLower);
      const matchesBillOfEntry = (item.billOfEntry || '').toLowerCase().includes(searchLower);
      const matchesTruck = (item.truckNo || '').toLowerCase().includes(searchLower);
      const matchesProduct = (item.productName || '').toLowerCase().includes(searchLower);
      const brandList = item.brand ? [item.brand] : (item.brandEntries || []).map(e => e.brand);
      const matchesBrand = brandList.some(b => (b || '').trim().toLowerCase().includes(searchLower));

      const matchesEntryBy = (item.entryByName || '').toLowerCase().includes(searchLower) ||
        (item.entryBy || '').toLowerCase().includes(searchLower) ||
        (item.requestedBy || '').toLowerCase().includes(searchLower) ||
        (item.requestedByUsername || '').toLowerCase().includes(searchLower);

      return matchesLcNo || matchesPort || matchesWarehouse || matchesImporter || matchesExporter || matchesBillOfEntry || matchesTruck || matchesProduct || matchesBrand || matchesEntryBy;
    }).sort((a, b) => new Date(a.date) - new Date(b.date));

    // Map each record to resolve its product name
    return filtered.map(item => {
      if (item.entries && Array.isArray(item.entries)) {
        return {
          ...item,
          productName: resolveProductName(item.productName),
          entries: item.entries.map(e => ({
            ...e,
            productName: resolveProductName(e.productName)
          }))
        };
      }
      return {
        ...item,
        productName: resolveProductName(item.productName)
      };
    });
  }, [showLcReport, currentView, lcStockRecords, deferredLcSearch, lcFilters, productNameMap]);

  const lcReceiveSummary = useMemo(() => {
    if (!showLcReport && currentView !== 'lc-entry-section') return { totalPackets: 0, totalQuantity: 0, totalTrucks: 0, unit: 'kg' };
    const totalPackets = lcReceiveRecords.reduce((sum, item) => sum + (parseFloat(item.packet) || 0), 0);
    const totalQuantity = lcReceiveRecords.reduce((sum, item) => sum + (parseFloat(item.quantity) || 0), 0);

    // Count truckNo only once per unique product entry (date + lcNo + product + truck)
    const uniqueTrucksMap = lcReceiveRecords.reduce((acc, item) => {
      const key = `${item.date || ''}-${item.warehouse || ''}-${item.productName || ''}-${item.truckNo || ''}`;
      if (!acc[key]) {
        acc[key] = parseFloat(item.truckNo) || 0;
      }
      return acc;
    }, {});
    const totalTrucks = Object.values(uniqueTrucksMap).reduce((sum, val) => sum + val, 0);

    const unit = lcReceiveRecords[0]?.unit || 'kg';

    return { totalPackets, totalQuantity, totalTrucks, unit };
  }, [showLcReport, currentView, lcReceiveRecords]);


  const requestSort = (type, key) => {
    setSortConfig(prev => {
      let direction = 'asc';
      if (prev[type].key === key && prev[type].direction === 'asc') {
        direction = 'desc';
      }
      return {
        ...prev,
        [type]: { key, direction }
      };
    });
  };

  const sortData = (data, type) => {
    const { key, direction } = sortConfig[type];
    if (!key) return data;

    return [...data].sort((a, b) => {
      let aVal = a[key] || '';
      let bVal = b[key] || '';

      // Handle numeric values
      if (!isNaN(parseFloat(aVal)) && isFinite(aVal) && !isNaN(parseFloat(bVal)) && isFinite(bVal)) {
        aVal = parseFloat(aVal);
        bVal = parseFloat(bVal);
      } else {
        aVal = aVal.toString().toLowerCase();
        bVal = bVal.toString().toLowerCase();
      }

      if (aVal < bVal) return direction === 'asc' ? -1 : 1;
      if (aVal > bVal) return direction === 'asc' ? 1 : -1;
      return 0;
    });
  };


  useEffect(() => {
    // Attach wheel listener only to the active number input element, avoiding scroll-blocking on window
    const handleFocusIn = (e) => {
      if (e.target && e.target.tagName === 'INPUT' && e.target.type === 'number') {
        const preventWheel = (we) => we.preventDefault();
        e.target.addEventListener('wheel', preventWheel, { passive: false });
        e.target.addEventListener('blur', () => {
          e.target.removeEventListener('wheel', preventWheel);
        }, { once: true });
      }
    };
    document.addEventListener('focusin', handleFocusIn, { passive: true });
    return () => document.removeEventListener('focusin', handleFocusIn);
  }, []);

  useEffect(() => {
    if (!isCacheReady) return;
    setSelectedItems(new Set());
    setEditingId(null);
    localStorage.setItem('currentView', currentView);

    // Close all forms when changing sections
    if (currentView === 'ip-section' || currentView === 'customer-section' || currentView === 'pi-section' || currentView === 'packing-list-section' || currentView === 'tr-setup-section') {
      fetchImporters(); // Fetch importers to populate the dropdown
      fetchExporters();
      fetchPorts(); // Fetch ports to populate the dropdown
      fetchProducts(); // Fetch products to populate the dropdown
    } else if (currentView === 'importer-section' || currentView === 'exporter-section' || currentView === 'supplier-section' || currentView === 'indian-cnf-section' || currentView === 'bd-cnf-section') {
      fetchImporters();
      fetchExporters();
      fetchSuppliers();
      fetchCnFs();
    } else if (currentView === 'port-section') {
      fetchPorts();
    } else if (currentView === 'warehouse-section' || currentView === 'damage-section') {
      fetchWarehouses();
      fetchProducts();
      fetchSales(); // Fetch sales data
      fetchDamages();
      fetchStockRecords(); // Fetch stock records for LC No dropdown
    } else if (currentView === 'stock-section' || currentView === 'lc-entry-section' || currentView === 'general-sale-section' || currentView === 'border-sale-section' || currentView === 'profit-loss-section') {
      fetchStockRecords();
      fetchStockBaseline();
      fetchWarehouses(); // Fetch warehouse data
      fetchSales(); // Fetch sales data
      fetchReturns(); // Fetch returns data for accurate stock order tracking
      fetchPorts(); // Fetch ports to populate the dropdown
      fetchImporters(); // Fetch importers to populate the dropdown
      fetchExporters(); // Fetch exporters to populate the dropdown
      fetchProducts(); // Fetch products to populate the dropdown
      fetchDamages(); // Ensure damages are available for stock calculations
    } else if (currentView === 'products-section') {
      fetchProducts();
      fetchStockRecords();
      fetchWarehouses();
      fetchSales();
      fetchDamages();
    } else if (currentView === 'customer-section') {
      fetchSales();
      fetchReturns();
    } else if (currentView === 'dashboard') {
      fetchStockRecords();
      fetchSales();
      fetchProducts();
      fetchWarehouses();
    }

  }, [currentView, isCacheReady]);


  useEffect(() => {
    const handleSyncData = () => {
      fetchReturns();
      fetchWarehouses();
      fetchSales();
      fetchStockRecords();
    };
    window.addEventListener('returnsUpdated', handleSyncData);
    window.addEventListener('stockUpdated', handleSyncData);
    window.addEventListener('warehousesUpdated', handleSyncData);
    return () => {
      window.removeEventListener('returnsUpdated', handleSyncData);
      window.removeEventListener('stockUpdated', handleSyncData);
      window.removeEventListener('warehousesUpdated', handleSyncData);
    };
  }, []);


  const toggleSelection = (id) => {
    const newSelection = new Set(selectedItems);
    if (newSelection.has(id)) {
      newSelection.delete(id);
    } else {
      newSelection.add(id);
    }
    setSelectedItems(newSelection);
    if (newSelection.size === 0) {
      setIsSelectionMode(false);
    } else if (newSelection.size > 0) {
      setIsSelectionMode(true);
    }
  };


  // Click-outside detection for stock report filter panel

  const toggleSelectAll = (items) => {
    if (selectedItems.size === items.length) {
      setSelectedItems(new Set());
      setIsSelectionMode(false);
    } else {
      setSelectedItems(new Set(items.map(item => item._id)));
      setIsSelectionMode(true);
    }
  };

  const startLongPress = (id) => {
    isLongPressTriggered.current = false;
    longPressTimer.current = setTimeout(() => {
      isLongPressTriggered.current = true;
      if (id) {
        toggleSelection(id);
      } else {
        setIsSelectionMode(true);
      }
    }, 500); // 500ms for long press
  };
  const toggleStockGroupSelection = (productName) => {
    const records = stockRecords.filter(item =>
      (item.productName || '').trim().toLowerCase() === productName.toLowerCase()
    );
    const ids = records.map(r => r._id);
    const newSelection = new Set(selectedItems);

    // Check if the whole group is already selected
    const allSelected = ids.every(id => newSelection.has(id));

    if (allSelected) {
      // Deselect all
      ids.forEach(id => newSelection.delete(id));
    } else {
      // Select all
      ids.forEach(id => newSelection.add(id));
    }

    setSelectedItems(newSelection);
    setIsSelectionMode(newSelection.size > 0);
  };

  const isStockGroupSelected = (productName) => {
    const records = stockRecords.filter(item =>
      (item.productName || '').trim().toLowerCase() === productName.toLowerCase()
    );
    if (records.length === 0) return false;
    return records.every(r => selectedItems.has(r._id));
  };
  const endLongPress = () => {
    if (longPressTimer.current) {
      clearTimeout(longPressTimer.current);
      longPressTimer.current = null;
    }
  };

  const handleDelete = (type, id, isBulk = false, extraData = null) => {
    setDeleteConfirm({ show: true, type, id, isBulk, extraData });
  };

  const confirmDelete = async () => {
    const { type, id, isBulk, extraData } = deleteConfirm;
    const endpoint =
      type === 'sales' ? 'sales' :
        type === 'ip' ? 'ip-records' :
          type === 'importer' ? 'importers' :
            type === 'exporter' ? 'exporters' :
              type === 'supplier' ? 'suppliers' :
                type === 'port' ? 'ports' :
                  type === 'product' ? 'products' :
                    type === 'employees' ? 'employees' :
                      type === 'customer' ? 'customers' :
                        type === 'bank' ? 'banks' :
                          type === 'deposit' ? 'deposits' :
                            type === 'withdrawal' ? 'withdrawals' :
                              type === 'fund-transfer' ? 'fund-transfers' :
                                type === 'patty-cash' ? 'patty-cash' :
                                  type === 'indian-bank' ? 'indian-banks' :
                                    type === 'cnf' ? 'cnfs' :
                                      type === 'pi' ? 'pi' :
                                        type === 'lc-expense' ? 'lc-expenses' :
                                          type === 'packing-list' ? 'packing-lists' :
                                            type === 'tr-setup' ? 'tr-setups' :
                                              type === 'cost-of-goods' ? 'cost-of-goods' :
                                                type === 'insurance' ? 'insurance' :
                                                  'stock';


    try {
      if (type === 'stock') {
        const idsToDelete = isBulk ? Array.from(selectedItems) : [id];

        // Find deleted LCs from current stock list or extraData before deleting
        let deletedLcNos = [];
        if (extraData && extraData.lcNo) {
          deletedLcNos = [extraData.lcNo];
        } else {
          // Fallback manually finding via stockRecords
          const deletedRecords = stockRecords.filter(r => idsToDelete.includes(r._id) || (extraData && extraData.allIds && extraData.allIds.includes(r._id)));
          deletedLcNos = [...new Set(deletedRecords.map(r => r.lcNo).filter(Boolean))];
        }

        const idsToRemove = extraData && extraData.allIds ? extraData.allIds : idsToDelete;

        // 1. Delete Stock Records
        await Promise.all(idsToRemove.map(itemId =>
          fetch(`${API_BASE_URL}/api/stock/${itemId}`, { method: 'DELETE' })
        ));

        // 2. Cascading Delete for Warehouse Transferred Stock
        if (deletedLcNos.length > 0) {
          const whRes = await axios.get(`${API_BASE_URL}/api/warehouses`);
          const rawWhData = Array.isArray(whRes.data) ? whRes.data : [];
          const whRecordsToDelete = rawWhData.filter(record => {
            return deletedLcNos.includes(record.lcNo);
          });

          if (whRecordsToDelete.length > 0) {
            await Promise.all(whRecordsToDelete.map(whRecord =>
              axios.delete(`${API_BASE_URL}/api/warehouses/${whRecord._id}`)
            ));
          }
        }

        if (isBulk) setSelectedItems(new Set());
        fetchStockRecords();
      } else {
        if (isBulk) {
          // Bulk delete logic
          if (type === 'sales') {
            const salesToDelete = salesRecords.filter(s => selectedItems.has(s._id));
            const customerSalesMap = {};
            salesToDelete.forEach(sale => {
              if (sale.customerId) {
                if (!customerSalesMap[sale.customerId]) customerSalesMap[sale.customerId] = [];
                const identifier = sale.invoiceNo || sale.lcNo;
                if (identifier) customerSalesMap[sale.customerId].push(String(identifier));
              }
            });

            await Promise.all(Object.entries(customerSalesMap).map(async ([customerId, identifiers]) => {
              try {
                const res = await axios.get(`${API_BASE_URL}/api/customers/${customerId}`);
                const customer = res.data;
                if (customer && customer.salesHistory) {
                  const updatedHistory = customer.salesHistory.filter(h => {
                    const hInv = h.invoiceNo ? String(h.invoiceNo) : '';
                    const hLc = h.lcNo ? String(h.lcNo) : '';
                    return !identifiers.includes(hInv) && !identifiers.includes(hLc);
                  });
                  await axios.put(`${API_BASE_URL}/api/customers/${customerId}`, {
                    ...customer,
                    salesHistory: updatedHistory
                  });
                }
              } catch (e) {
                console.error('Bulk sales history cleanup failed:', e);
              }
            }));
          }

          await Promise.all(Array.from(selectedItems).map(itemId =>
            axios.delete(`${API_BASE_URL}/api/${endpoint}/${itemId}`)
          ));
          setSelectedItems(new Set());
        } else {
          // Single delete
          await axios.delete(`${API_BASE_URL}/api/${endpoint}/${id}`);

          if (type === 'sales') {
            const targetInv = (extraData?.invoiceNo || '').trim().toLowerCase();
            const targetOrd = (extraData?.orderNo || '').trim().toLowerCase();
            if (targetInv || targetOrd) {
              try {
                const custRes = await axios.get(`${API_BASE_URL}/api/customers`);
                const allCusts = Array.isArray(custRes.data) ? custRes.data : [];
                for (const c of allCusts) {
                  if (c && c.salesHistory && Array.isArray(c.salesHistory)) {
                    const hasMatch = c.salesHistory.some(s => {
                      const sInv = (s.invoiceNo || '').trim().toLowerCase();
                      const sOrd = (s.orderNo || '').trim().toLowerCase();
                      if (targetInv && sInv === targetInv) return true;
                      if (targetOrd && sOrd && sOrd === targetOrd) return true;
                      if (targetOrd && sInv && sInv === targetOrd) return true;
                      return false;
                    });
                    if (hasMatch) {
                      const updatedSalesHistory = c.salesHistory.filter(s => {
                        const sInv = (s.invoiceNo || '').trim().toLowerCase();
                        const sOrd = (s.orderNo || '').trim().toLowerCase();
                        if (targetInv && sInv === targetInv) return false;
                        if (targetOrd && sOrd && sOrd === targetOrd) return false;
                        if (targetOrd && sInv && sInv === targetOrd) return false;
                        return true;
                      });
                      await axios.put(`${API_BASE_URL}/api/customers/${c._id}`, {
                        ...c,
                        salesHistory: updatedSalesHistory
                      });
                    }
                  }
                }
              } catch (err) {
                console.error('Error removing sale from customer history:', err);
              }
            }
          }
        }

        // Optimistic query cache update and invalidation for all ERP entities
        const qKey = type === 'sales' ? QUERY_KEYS.sales :
          type === 'importer' ? QUERY_KEYS.importers :
            type === 'exporter' ? QUERY_KEYS.exporters :
              type === 'supplier' ? QUERY_KEYS.suppliers :
                type === 'port' ? QUERY_KEYS.ports :
                  type === 'product' ? QUERY_KEYS.products :
                    type === 'employees' ? QUERY_KEYS.employees :
                      type === 'stock' ? QUERY_KEYS.stock :
                        type === 'cnf' ? QUERY_KEYS.cnfs :
                          type === 'warehouse' ? QUERY_KEYS.warehouses :
                            type === 'customer' ? ['customers'] :
                              type === 'bank' ? ['banks'] :
                                type === 'patty-cash' ? ['pattyCash'] :
                                  type === 'indian-bank' ? ['indianBanks'] :
                                    type === 'insurance' ? ['insurance'] :
                                      type === 'damage' ? QUERY_KEYS.damages :
                                        type === 'pi' ? ['pi'] :
                                          type === 'lc-expense' ? ['lcExpenses'] :
                                            type === 'packing-list' ? ['packing-lists'] :
                                              type === 'tr-setup' ? ['tr-setups'] :
                                                type === 'cost-of-goods' ? ['cost-of-goods'] :
                                                  type === 'ip' ? ['ip-records'] : [type];

        if (type === 'packing-list') queryClient.invalidateQueries({ queryKey: ['packingLists'] });
        if (type === 'tr-setup') queryClient.invalidateQueries({ queryKey: ['trSetups'] });
        if (type === 'cost-of-goods') queryClient.invalidateQueries({ queryKey: ['costOfGoods'] });

        if (qKey) {
          queryClient.setQueryData(qKey, (old) => {
            if (!Array.isArray(old)) return old;
            return isBulk ? old.filter(item => !selectedItems.has(item._id)) : old.filter(item => item._id !== id);
          });
          queryClient.invalidateQueries({ queryKey: qKey });
        }

        if (type === 'importer') fetchImporters();
        else if (type === 'exporter') fetchExporters();
        else if (type === 'supplier') fetchSuppliers();
        else if (type === 'port') fetchPorts();
        else if (type === 'product') fetchProducts();
        else if (type === 'stock') fetchStockRecords();
        else if (type === 'sales') fetchSales();
        else if (type === 'cnf') fetchCnFs();

        if (['insurance', 'employees', 'sales', 'customer', 'ip', 'cnf', 'bank', 'deposit', 'withdrawal', 'fund-transfer', 'patty-cash', 'indian-bank', 'importer', 'exporter', 'supplier', 'port', 'pi', 'lc-expense', 'packing-list', 'tr-setup', 'cost-of-goods'].includes(type) || type.includes('cnf')) {
          setRefreshKey(prev => prev + 1);
        }

        // Send deletion notification
        const labels = {
          'insurance': 'Insurance Record',
          'sales': 'Sales Record',
          'ip': 'IP Record',
          'importer': 'Importer',
          'exporter': 'Exporter',
          'supplier': 'Supplier',
          'port': 'Port',
          'product': 'Product',
          'employees': 'Employee Account',
          'customer': 'Customer',
          'bank': 'Bank',
          'deposit': 'Deposit',
          'withdrawal': 'Withdrawal',
          'fund-transfer': 'Fund Transfer',
          'patty-cash': 'Patty Cash Record',
          'indian-bank': 'Indian Bank',
          'cnf': 'C&F Agent',
          'pi': 'Proforma Invoice',
          'lc-expense': 'LC Expense',
          'margin-return': 'Margin Return',
          'stock': 'Stock Record',
          'packing-list': 'Packing List',
          'tr-setup': 'TR Setup',
          'cost-of-goods': 'Cost of Goods Entry'
        };
        const label = labels[type] || type.toUpperCase();
        addNotification(
          'Record Deleted',
          `${isBulk ? 'Multiple ' + label + 's' : 'A ' + label} has been deleted by ${currentUser?.name || currentUser?.username}.`,
          ['Admin', 'Incharge', 'Border Manager', 'LC Manager', 'Data Entry']
        );
      }
    } catch (error) {
      console.error('Error deleting:', error);
      alert('Failed to delete. Please check the console for details.');
    } finally {
      setDeleteConfirm({ show: false, type: '', id: null, isBulk: false, extraData: null });
    }
  };

  const handleEdit = (type, item) => {
    // Set editingId using _id or first id in the group to mark as edit mode
    const editId = item._id || (item.allIds && item.allIds[0]);
    setEditingId(editId);
    if (type === 'stock') {
      // Convert single record to productEntries format for editing
      const formattedData = {
        date: item.date,
        lcNo: item.lcNo,
        indianCnF: item.indianCnF,
        indCnFCost: item.indCnFCost,
        bdCnF: item.bdCnF,
        bdCnFCost: item.bdCnFCost,
        billOfEntry: item.billOfEntry || '',
        port: item.port || '',
        importer: item.importer || '',
        exporter: item.exporter || '',
        status: item.status || 'In Stock',
        totalLcTruck: item.totalLcTruck || '',
        totalLcQuantity: item.totalLcQuantity || '',
        originalIds: item.allIds || [item._id],
        productEntries: (() => {
          if (!item.entries || item.entries.length === 0) {
            return [{
              productName: item.productName || item.brand || '',
              truckNo: item.truckNo || '',
              isMultiBrand: item.isMultiBrand || false,
              brandEntries: [{
                _id: item._id,
                brand: item.brand || '',
                purchasedPrice: item.purchasedPrice || '',
                packet: item.packet || '',
                packetSize: item.packetSize || '',
                quantity: item.quantity || '',
                inHousePacket: item.inHousePacket || '',
                inHouseQuantity: item.inHouseQuantity || '',
                sweepedPacket: item.sweepedPacket || '',
                sweepedQuantity: item.sweepedQuantity || '',
                salePacket: item.salePacket || '',
                saleQuantity: item.saleQuantity || '',
                unit: item.unit || 'kg'
              }]
            }];
          }
          // Group entries by productName and truckNo
          const productMap = item.entries.reduce((acc, ent) => {
            const pKey = `${ent.productName || ent.brand}-${ent.truckNo}`;
            if (!acc[pKey]) {
              acc[pKey] = {
                productName: ent.productName || ent.brand || '',
                truckNo: ent.truckNo || '',
                isMultiBrand: ent.isMultiBrand,
                brandEntries: []
              };
            }
            acc[pKey].brandEntries.push({
              _id: ent._id,
              brand: ent.brand || '',
              purchasedPrice: ent.purchasedPrice || '',
              packet: ent.packet || '',
              packetSize: ent.packetSize || '',
              quantity: ent.quantity || '',
              inHousePacket: ent.inHousePacket || '',
              inHouseQuantity: ent.inHouseQuantity || '',
              sweepedPacket: ent.sweepedPacket || ent.shortagePkt || '',
              sweepedQuantity: ent.sweepedQuantity || ent.shortageQty || '',
              salePacket: ent.salePacket || '',
              saleQuantity: ent.saleQuantity || '',
              unit: ent.unit || 'kg'
            });
            return acc;
          }, {});
          const result = Object.values(productMap);
          return result;
        })()
      };
      setStockFormData(formattedData);
      setShowStockForm(true);
    }
  };


  const fetchImporters = async () => {
    const cached = queryClient.getQueryData(QUERY_KEYS.importers);
    if (cached && cached.length > 0) {
      setImporters(cached);
      const isFresh = queryClient.getQueryState(QUERY_KEYS.importers)?.dataUpdatedAt &&
        (Date.now() - queryClient.getQueryState(QUERY_KEYS.importers).dataUpdatedAt < 1000 * 60 * 5);
      if (isFresh) return cached;
    } else if (importers.length === 0) {
      setIsLoading(true);
    }
    try {
      const res = await axios.get(`${API_BASE_URL}/api/importers`);
      const data = Array.isArray(res.data) ? res.data : [];
      setImporters(data);
      queryClient.setQueryData(QUERY_KEYS.importers, data);
    } catch (error) {
      console.error('Error fetching importers:', error);
    } finally {
      setIsLoading(false);
    }
  };

  const fetchExporters = async () => {
    const cached = queryClient.getQueryData(QUERY_KEYS.exporters);
    if (cached && cached.length > 0) {
      setExporters(cached);
      const isFresh = queryClient.getQueryState(QUERY_KEYS.exporters)?.dataUpdatedAt &&
        (Date.now() - queryClient.getQueryState(QUERY_KEYS.exporters).dataUpdatedAt < 1000 * 60 * 5);
      if (isFresh) return cached;
    } else if (exporters.length === 0) {
      setIsLoading(true);
    }
    try {
      const res = await axios.get(`${API_BASE_URL}/api/exporters`);
      const data = Array.isArray(res.data) ? res.data : [];
      setExporters(data);
      queryClient.setQueryData(QUERY_KEYS.exporters, data);
    } catch (error) {
      console.error('Error fetching exporters:', error);
    } finally {
      setIsLoading(false);
    }
  };

  const fetchSuppliers = async () => {
    const cached = queryClient.getQueryData(QUERY_KEYS.suppliers);
    if (cached && cached.length > 0) {
      setSuppliers(cached);
      const isFresh = queryClient.getQueryState(QUERY_KEYS.suppliers)?.dataUpdatedAt &&
        (Date.now() - queryClient.getQueryState(QUERY_KEYS.suppliers).dataUpdatedAt < 1000 * 60 * 5);
      if (isFresh) return cached;
    } else if (suppliers.length === 0) {
      setIsLoading(true);
    }
    try {
      const res = await axios.get(`${API_BASE_URL}/api/suppliers`);
      const data = Array.isArray(res.data) ? res.data : [];
      setSuppliers(data);
      queryClient.setQueryData(QUERY_KEYS.suppliers, data);
    } catch (error) {
      console.error('Error fetching suppliers:', error);
    } finally {
      setIsLoading(false);
    }
  };

  const fetchPorts = async () => {
    const cached = queryClient.getQueryData(QUERY_KEYS.ports);
    if (cached && cached.length > 0) {
      setPorts(cached);
      const isFresh = queryClient.getQueryState(QUERY_KEYS.ports)?.dataUpdatedAt &&
        (Date.now() - queryClient.getQueryState(QUERY_KEYS.ports).dataUpdatedAt < 1000 * 60 * 5);
      if (isFresh) return cached;
    } else if (ports.length === 0) {
      setIsLoading(true);
    }
    try {
      const res = await axios.get(`${API_BASE_URL}/api/ports`);
      const data = Array.isArray(res.data) ? res.data : [];
      setPorts(data);
      queryClient.setQueryData(QUERY_KEYS.ports, data);
    } catch (error) {
      console.error('Error fetching ports:', error);
    } finally {
      setIsLoading(false);
    }
  };

  const fetchStockBaseline = async () => {
    const cached = queryClient.getQueryData(QUERY_KEYS.stockBaseline);
    if (cached) {
      setActiveBaseline(cached);
      const isFresh = queryClient.getQueryState(QUERY_KEYS.stockBaseline)?.dataUpdatedAt &&
        (Date.now() - queryClient.getQueryState(QUERY_KEYS.stockBaseline).dataUpdatedAt < 1000 * 60 * 5);
      if (isFresh) return cached;
    }
    try {
      const data = await queryClient.fetchQuery({
        queryKey: QUERY_KEYS.stockBaseline,
        queryFn: async () => {
          const res = await axios.get(`${API_BASE_URL}/api/stock-baseline/active`);
          return res.data || null;
        }
      });
      setActiveBaseline(data);
    } catch (error) {
      console.error('Error fetching stock baseline:', error);
    }
  };

  const fetchStockRecords = async (force = false) => {
    const cached = queryClient.getQueryData(QUERY_KEYS.stock);
    const queryState = queryClient.getQueryState(QUERY_KEYS.stock);
    const isInvalidated = queryState?.isInvalidated;
    if (!force && !isInvalidated && cached && cached.length > 0) {
      setAllStockRecords(cached);
      const isFresh = queryState?.dataUpdatedAt &&
        (Date.now() - queryState.dataUpdatedAt < 1000 * 60 * 5);
      if (isFresh) {
        return cached;
      }
    } else if (!cached || cached.length === 0) {
      setIsLoading(true);
    }
    try {
      const [rawStock] = await Promise.all([
        queryClient.fetchQuery({
          queryKey: QUERY_KEYS.stock,
          staleTime: force ? 0 : 1000 * 60 * 5,
          queryFn: () => axios.get(`${API_BASE_URL}/api/stock`)
            .then(r => Array.isArray(r.data) ? r.data : [])
        }).catch(() => queryClient.getQueryData(QUERY_KEYS.stock) || []),
        fetchStockBaseline()
      ]);
      setAllStockRecords(rawStock);
      return rawStock;
    } catch (error) {
      console.error('Error fetching stock:', error);
    } finally {
      setIsLoading(false);
    }
  };

  const fetchWarehouses = async () => {
    const cached = queryClient.getQueryData(QUERY_KEYS.warehouses);
    if (cached && cached.length > 0) {
      setWarehouseData(cached);
      const isFresh = queryClient.getQueryState(QUERY_KEYS.warehouses)?.dataUpdatedAt &&
        (Date.now() - queryClient.getQueryState(QUERY_KEYS.warehouses).dataUpdatedAt < 1000 * 60 * 5);
      if (isFresh) {
        return cached;
      }
    }
    try {
      const [rawWhData, rawStockData] = await Promise.all([
        queryClient.fetchQuery({
          queryKey: ['rawWarehouses'],
          queryFn: async () => {
            const whRes = await axios.get(`${API_BASE_URL}/api/warehouses`);
            return Array.isArray(whRes.data) ? whRes.data : [];
          }
        }),
        queryClient.fetchQuery({
          queryKey: QUERY_KEYS.stock,
          queryFn: async () => {
            const stockRes = await axios.get(`${API_BASE_URL}/api/stock`);
            return Array.isArray(stockRes.data) ? stockRes.data : [];
          }
        })
      ]);

      // 1. Warehouse records are now plain objects from server
      const allDecryptedWh = rawWhData.map(item => {
        const whName = (item.whName || item.warehouse || item.name || '').trim();
        const prodName = (item.product || item.productName || '').trim();
        const brand = (item.brand || '').trim();

        return {
          ...item,
          whName,
          productName: prodName,
          brand,
          whPkt: parseFloat(item.whPkt || 0),
          whQty: parseFloat(item.whQty || 0),
          recordType: 'warehouse'
        };
      });

      // 2. Extract Warehouse-Specific Stock from Stock Records (exclude requested/rejected)
      const decryptedStock = rawStockData.map(item => {
        try {
          const itemStatus = (item.status || '').toLowerCase();
          if (itemStatus.includes('requested') || itemStatus.includes('rejected')) return null;

          const rawWh = (item.whName || item.warehouse || '').trim();
          const whName = rawWh || 'General / In Stock';

          const inhousePkt = parseFloat(item.inHousePacket !== undefined ? item.inHousePacket : (item.inhousePkt || 0));
          const inhouseQty = parseFloat(item.inHouseQuantity !== undefined ? item.inHouseQuantity : (item.inhouseQty || 0));
          const whPkt = item.whPkt !== undefined && item.whPkt !== null ? parseFloat(item.whPkt) : inhousePkt;
          const whQty = item.whQty !== undefined && item.whQty !== null ? parseFloat(item.whQty) : inhouseQty;
          const salePacket = parseFloat(item.salePacket || 0);
          const saleQuantity = parseFloat(item.saleQuantity || 0);

          return {
            ...item,
            _id: item._id,
            whName,
            inhousePkt,
            inhouseQty,
            whPkt,
            whQty,
            salePacket,
            saleQuantity,
            productName: item.productName || item.product,
            brand: item.brand || item.quality || '',
            packetSize: item.packetSize || item.size || 0,
            recordType: 'stock',
          };
        } catch { return null; }
      }).filter(Boolean);

      const combinedData = [...allDecryptedWh, ...decryptedStock];
      setWarehouseData(combinedData);
      queryClient.setQueryData(QUERY_KEYS.warehouses, combinedData);
    } catch (error) {
      console.error('Error fetching warehouse data:', error);
    }
  };

  const fetchSales = async (preloadedData) => {
    if (Array.isArray(preloadedData)) {
      setSalesRecords(preloadedData);
      queryClient.setQueryData(QUERY_KEYS.sales, preloadedData);
      return preloadedData;
    }
    const cached = queryClient.getQueryData(QUERY_KEYS.sales);
    const queryState = queryClient.getQueryState(QUERY_KEYS.sales);
    if (cached && cached.length > 0) {
      setSalesRecords(cached);
      const isFresh = !queryState?.isInvalidated && queryState?.dataUpdatedAt &&
        (Date.now() - queryState.dataUpdatedAt < 1000 * 60 * 5);
      if (isFresh) {
        return cached;
      }
    }
    try {
      const data = await queryClient.fetchQuery({
        queryKey: QUERY_KEYS.sales,
        queryFn: async () => {
          const response = await axios.get(`${API_BASE_URL}/api/sales`);
          return Array.isArray(response.data) ? response.data : [];
        }
      });
      setSalesRecords(data);
      return data;
    } catch (error) {
      console.error('Error fetching sales:', error);
    }
  };

  const fetchDamages = async () => {
    const cached = queryClient.getQueryData(QUERY_KEYS.damages);
    if (cached && cached.length > 0) {
      setDamages(cached);
      const isFresh = queryClient.getQueryState(QUERY_KEYS.damages)?.dataUpdatedAt &&
        (Date.now() - queryClient.getQueryState(QUERY_KEYS.damages).dataUpdatedAt < 1000 * 60 * 5);
      if (isFresh) return cached;
    }
    try {
      const data = await queryClient.fetchQuery({
        queryKey: QUERY_KEYS.damages,
        queryFn: async () => {
          const response = await axios.get(`${API_BASE_URL}/api/damages`);
          return Array.isArray(response.data) ? response.data : [];
        }
      });
      setDamages(data);
    } catch (error) {
      console.error('Error fetching damages:', error);
    }
  };

  const fetchReturns = async () => {
    const cached = queryClient.getQueryData(QUERY_KEYS.returns);
    if (cached && cached.length > 0) {
      setReturnsList(cached);
      const isFresh = queryClient.getQueryState(QUERY_KEYS.returns)?.dataUpdatedAt &&
        (Date.now() - queryClient.getQueryState(QUERY_KEYS.returns).dataUpdatedAt < 1000 * 60 * 5);
      if (isFresh) return cached;
    }
    try {
      const data = await queryClient.fetchQuery({
        queryKey: QUERY_KEYS.returns,
        queryFn: async () => {
          const response = await axios.get(`${API_BASE_URL}/api/returns`);
          return Array.isArray(response.data) ? response.data : [];
        }
      });
      setReturnsList(data);
    } catch (error) {
      console.error('Error fetching returns:', error);
    }
  };

  // Products CRUD Functions
  const fetchProducts = async () => {
    const cached = queryClient.getQueryData(QUERY_KEYS.products);
    if (cached && cached.length > 0) {
      setProducts(cached);
      const isFresh = queryClient.getQueryState(QUERY_KEYS.products)?.dataUpdatedAt &&
        (Date.now() - queryClient.getQueryState(QUERY_KEYS.products).dataUpdatedAt < 1000 * 60 * 5);
      if (isFresh) return cached;
    } else {
      setIsLoading(true);
    }
    try {
      const data = await queryClient.fetchQuery({
        queryKey: QUERY_KEYS.products,
        queryFn: async () => {
          const response = await axios.get(`${API_BASE_URL}/api/products`);
          const rawData = Array.isArray(response.data) ? response.data : [];
          rawData.forEach(p => {
            if (p.brands && Array.isArray(p.brands)) {
              p.brands.sort((a, b) => (a.brand || '').localeCompare(b.brand || '', undefined, { sensitivity: 'base' }));
            }
          });
          rawData.sort((a, b) => (a.name || '').localeCompare(b.name || '', undefined, { sensitivity: 'base' }));
          return rawData;
        }
      });
      setProducts(data);
    } catch (error) {
      console.error('Error fetching products:', error);
    } finally {
      setIsLoading(false);
    }
  };

  // Real-time synchronization via WebSockets (Socket.io)
  useEffect(() => {
    if (!isAuthenticated) return;

    const socket = getSocket();

    if (socket.connected) {
      setIsSocketConnected(true);
      setSocketId(socket.id || '');
    }

    const onConnect = () => {
      setIsSocketConnected(true);
      setSocketId(socket.id || '');
    };
    const onDisconnect = () => setIsSocketConnected(false);

    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);

    const onCustomStatus = (e) => {
      if (e?.detail) {
        setIsSocketConnected(Boolean(e.detail.connected));
        if (e.detail.id) setSocketId(e.detail.id);
      }
    };
    window.addEventListener('erp_socket_status', onCustomStatus);

    let stockSyncTimer = null;

    const handleDataUpdate = (event) => {
      const { module } = event || {};
      if (!module) return;

      const moduleKeyMap = {
        'sales': ['sales', 'stock', 'warehouses'],
        'orders': ['sales', 'orders'],
        'stock': ['stock', 'warehouses', 'rawWarehouses', 'stockBaseline'],
        'stock-baseline': ['stock', 'warehouses', 'rawWarehouses', 'stockBaseline'],
        'warehouses': ['warehouses', 'rawWarehouses', 'stock', 'stockBaseline'],
        'warehouse': ['warehouses', 'rawWarehouses', 'stock', 'stockBaseline'],
        'transfers': ['warehouses', 'rawWarehouses', 'stock', 'stockBaseline'],
        'transfer': ['warehouses', 'rawWarehouses', 'stock', 'stockBaseline'],
        'purchases': ['purchases'],
        'purchase-receives': ['purchase-receives', 'stock', 'warehouses', 'rawWarehouses'],
        'purchase-receive': ['purchase-receives', 'stock', 'warehouses', 'rawWarehouses'],
        'purchasereceive': ['purchase-receives', 'stock', 'warehouses', 'rawWarehouses'],
        'purchasereceives': ['purchase-receives', 'stock', 'warehouses', 'rawWarehouses'],
        'customers': ['customers', 'payment-collection', 'pay-to-customer', 'sales'],
        'customer': ['customers', 'payment-collection', 'pay-to-customer', 'sales'],
        'payment-collection': ['customers', 'payment-collection', 'pay-to-customer', 'sales'],
        'paymentcollection': ['customers', 'payment-collection', 'pay-to-customer', 'sales'],
        'payments': ['customers', 'payment-collection', 'pay-to-customer', 'sales'],
        'pay-to-customer': ['customers', 'payment-collection', 'pay-to-customer', 'sales'],
        'paytocustomer': ['customers', 'payment-collection', 'pay-to-customer', 'sales'],
        'employees': ['employees'],
        'products': ['products'],
        'product': ['products'],
        'importers': ['importers'],
        'importer': ['importers'],
        'exporters': ['exporters'],
        'exporter': ['exporters'],
        'suppliers': ['suppliers'],
        'supplier': ['suppliers'],
        'ports': ['ports'],
        'port': ['ports'],
        'banks': ['banks'],
        'bank': ['banks'],
        'ip-records': ['ip-records', 'pi', 'lc-management', 'packing-lists', 'packingLists', 'stock'],
        'ip': ['ip-records', 'pi', 'lc-management', 'packing-lists', 'packingLists', 'stock'],
        'pi': ['pi'],
        'packing-lists': ['packing-lists', 'packingLists'],
        'packing-list': ['packing-lists', 'packingLists'],
        'cnfs': ['cnfs'],
        'cnf': ['cnfs'],
        'cnf-payments': ['cnfs', 'cnf-payments'],
        'cnf-payment': ['cnfs', 'cnf-payments'],
        'insurance': ['insurance', 'insurance-payments'],
        'insurance-payments': ['insurance-payments', 'insurance'],
        'insurance-payment': ['insurance-payments', 'insurance'],
        'lc-management': ['lc-management', 'lc-gp', 'lc-expenses', 'margin-returns'],
        'lc': ['lc-management', 'lc-gp', 'lc-expenses', 'margin-returns'],
        'lc-gp': ['lc-gp', 'lc-management'],
        'lc-expenses': ['lc-expenses', 'lc-management', 'cnfs', 'cnf-payments'],
        'lc-expense': ['lc-expenses', 'lc-management', 'cnfs', 'cnf-payments'],
        'margin-returns': ['margin-returns', 'lc-management'],
        'margin-return': ['margin-returns', 'lc-management'],
        'damages': ['damages', 'stock', 'warehouses', 'rawWarehouses'],
        'returns': ['returns', 'stock', 'warehouses', 'rawWarehouses', 'sales', 'customers'],
        'return': ['returns', 'stock', 'warehouses', 'rawWarehouses', 'sales', 'customers'],
        'return-product': ['returns', 'stock', 'warehouses', 'rawWarehouses', 'sales', 'customers'],
        'return-products': ['returns', 'stock', 'warehouses', 'rawWarehouses', 'sales', 'customers'],
        'returnproduct': ['returns', 'stock', 'warehouses', 'rawWarehouses', 'sales', 'customers'],
        'cost-of-goods': ['cost-of-goods', 'costOfGoods', 'lc-management', 'stock', 'warehouses', 'rawWarehouses'],
        'costofgoods': ['cost-of-goods', 'costOfGoods', 'lc-management', 'stock', 'warehouses', 'rawWarehouses'],
        'cog': ['cost-of-goods', 'costOfGoods', 'lc-management', 'stock', 'warehouses', 'rawWarehouses'],
        'lc-purchases': ['lcPurchases', 'lc-purchases', 'deal-receives', 'dealReceives', 'cost-of-goods', 'costOfGoods', 'stock', 'warehouses', 'rawWarehouses'],
        'lc-purchase': ['lcPurchases', 'lc-purchases', 'deal-receives', 'dealReceives', 'cost-of-goods', 'costOfGoods', 'stock', 'warehouses', 'rawWarehouses'],
        'lcpurchase': ['lcPurchases', 'lc-purchases', 'deal-receives', 'dealReceives', 'cost-of-goods', 'costOfGoods', 'stock', 'warehouses', 'rawWarehouses'],
        'deal-receives': ['deal-receives', 'dealReceives', 'lcPurchases', 'cost-of-goods', 'costOfGoods', 'stock', 'warehouses', 'rawWarehouses'],
        'deal-receive': ['deal-receives', 'dealReceives', 'lcPurchases', 'cost-of-goods', 'costOfGoods', 'stock', 'warehouses', 'rawWarehouses'],
        'dealreceive': ['deal-receives', 'dealReceives', 'lcPurchases', 'cost-of-goods', 'costOfGoods', 'stock', 'warehouses', 'rawWarehouses'],
        'tokens': ['tokens'],
        'token': ['tokens'],
        'notifications': ['notifications'],
      };

      // Only invalidate queries if it's NOT an in-place payload update (prevents re-fetch storms)
      if (!event?.payload?.sale && !event?.payload?.id) {
        const keysToInvalidate = moduleKeyMap[module] || [module];
        keysToInvalidate.forEach((key) => {
          queryClient.invalidateQueries({ queryKey: [key] });
        });
      }

      // Synchronize App state with individual try/catch guards so one failure never halts others
      try {
        if (module === 'sales' || module === 'orders' || module === 'all' || module === 'notifications') {
          if (event?.action === 'update' && event?.payload?.sale) {
            const uSale = event.payload.sale;
            const uId = String(uSale._id || uSale.id || '');
            const uInv = String(uSale.invoiceNo || uSale.orderNo || '').trim().toUpperCase();
            const isMatch = (s) => (uId && String(s._id || s.id || '') === uId) || (uInv && String(s.invoiceNo || s.orderNo || '').trim().toUpperCase() === uInv);
            setSalesRecords(prev => (prev || []).map(s => isMatch(s) ? { ...s, ...uSale } : s));
            queryClient.setQueryData(QUERY_KEYS.sales, (old = []) =>
              Array.isArray(old) ? old.map(s => isMatch(s) ? { ...s, ...uSale } : s) : []
            );
            queryClient.invalidateQueries({ queryKey: ['customers'] });
          } else if (event?.action === 'delete' && event?.payload?.id) {
            const delId = String(event.payload.id);
            setSalesRecords(prev => (prev || []).filter(s => String(s._id || s.id) !== delId));
            queryClient.setQueryData(QUERY_KEYS.sales, (old = []) =>
              Array.isArray(old) ? old.filter(s => String(s._id || s.id) !== delId) : []
            );
            queryClient.invalidateQueries({ queryKey: ['customers'] });
          } else if (event?.action === 'create' && event?.payload?.sale) {
            const nSale = event.payload.sale;
            const nId = String(nSale._id || nSale.id || '');
            const nInv = String(nSale.invoiceNo || '').trim().toUpperCase();
            const isMatch = (s) => (nId && String(s._id || s.id || '') === nId) || (nInv && String(s.invoiceNo || '').trim().toUpperCase() === nInv);

            setSalesRecords(prev => {
              const exists = (prev || []).some(isMatch);
              return exists ? prev.map(s => isMatch(s) ? { ...s, ...nSale } : s) : [nSale, ...(prev || [])];
            });
            queryClient.setQueryData(QUERY_KEYS.sales, (old = []) => {
              const arr = Array.isArray(old) ? old : [];
              const exists = arr.some(isMatch);
              return exists ? arr.map(s => isMatch(s) ? { ...s, ...nSale } : s) : [nSale, ...arr];
            });
            queryClient.invalidateQueries({ queryKey: ['customers'] });
          } else if (event?.action === 'reconnect' || event?.action === 'refresh') {
            if (typeof fetchSales === 'function') fetchSales();
          }
        }
      } catch (err) {
        console.warn('Error syncing sales in handleDataUpdate:', err);
      }

      try {
        if (['stock', 'stock-baseline', 'warehouses', 'warehouse', 'transfer', 'transfers', 'purchase-receives', 'purchase-receive', 'purchasereceive', 'purchasereceives', 'returns', 'return', 'return-product', 'returnproduct', 'cost-of-goods', 'costofgoods', 'cog', 'lc-purchases', 'lc-purchase', 'lcpurchase', 'deal-receives', 'deal-receive', 'dealreceive'].includes(module) || module === 'all') {
          const stockPayload = event?.payload?.stock;
          const stockAction = event?.action;
          const isDirectStockPatch = module === 'stock' && (
            (stockPayload && (stockAction === 'create' || stockAction === 'update')) ||
            (stockAction === 'delete' && event?.payload?.id)
          );

          if (isDirectStockPatch) {
            if (stockAction === 'delete') {
              const delId = String(event.payload.id);
              setAllStockRecords(prev => (prev || []).filter(s => String(s._id || s.id) !== delId));
              queryClient.setQueryData(QUERY_KEYS.stock, (old = []) =>
                Array.isArray(old) ? old.filter(s => String(s._id || s.id) !== delId) : []
              );
            } else {
              const sId = String(stockPayload._id || stockPayload.id || '');
              setAllStockRecords(prev => {
                const arr = prev || [];
                const exists = sId && arr.some(s => String(s._id || s.id) === sId);
                return exists ? arr.map(s => String(s._id || s.id) === sId ? { ...s, ...stockPayload } : s) : [stockPayload, ...arr];
              });
              queryClient.setQueryData(QUERY_KEYS.stock, (old = []) => {
                const arr = Array.isArray(old) ? old : [];
                const exists = sId && arr.some(s => String(s._id || s.id) === sId);
                return exists ? arr.map(s => String(s._id || s.id) === sId ? { ...s, ...stockPayload } : s) : [stockPayload, ...arr];
              });
            }
            queryClient.invalidateQueries({ queryKey: ['warehouses'] });
            if (stockSyncTimer) clearTimeout(stockSyncTimer);
            stockSyncTimer = setTimeout(() => {
              stockSyncTimer = null;
              if (typeof fetchWarehouses === 'function') fetchWarehouses();
            }, 250);
          } else {
            queryClient.invalidateQueries({ queryKey: ['rawWarehouses'] });
            queryClient.invalidateQueries({ queryKey: ['warehouses'] });
            queryClient.invalidateQueries({ queryKey: ['stock'] });
            if (stockSyncTimer) clearTimeout(stockSyncTimer);
            stockSyncTimer = setTimeout(async () => {
              stockSyncTimer = null;
              if (typeof fetchStockRecords === 'function') await fetchStockRecords(true);
              if (typeof fetchWarehouses === 'function') fetchWarehouses();
            }, 250);
          }
        }
      } catch (err) {
        console.warn('Error syncing stock/warehouses in handleDataUpdate:', err);
      }

      try {
        if (module === 'products' || module === 'product' || module === 'all') {
          const action = event?.action;
          const prodPayload = event?.payload?.product;
          if (prodPayload && (action === 'update' || action === 'create')) {
            setProducts(prev => {
              const pId = String(prodPayload._id || prodPayload.id);
              const exists = prev.some(p => String(p._id || p.id) === pId);
              let next;
              if (exists) {
                next = prev.map(p => String(p._id || p.id) === pId ? { ...p, ...prodPayload } : p);
              } else {
                next = [...prev, prodPayload];
              }
              return next;
            });
            queryClient.setQueryData(QUERY_KEYS.products, old => {
              if (!Array.isArray(old)) return old;
              const pId = String(prodPayload._id || prodPayload.id);
              const exists = old.some(p => String(p._id || p.id) === pId);
              if (exists) {
                return old.map(p => String(p._id || p.id) === pId ? { ...p, ...prodPayload } : p);
              }
              return [...old, prodPayload];
            });
          } else if (action === 'delete' && event?.payload?._id) {
            const delId = String(event.payload._id);
            setProducts(prev => prev.filter(p => String(p._id || p.id) !== delId));
            queryClient.setQueryData(QUERY_KEYS.products, old => Array.isArray(old) ? old.filter(p => String(p._id || p.id) !== delId) : old);
          } else {
            if (typeof fetchProducts === 'function') fetchProducts();
          }
        }
      } catch (err) {
        console.warn('Error syncing products in handleDataUpdate:', err);
      }

      try {
        if (module === 'damages' || module === 'all') {
          if (typeof fetchDamages === 'function') fetchDamages();
        }
      } catch (err) {
        console.warn('Error syncing damages in handleDataUpdate:', err);
      }

      try {
        if (['returns', 'return', 'return-product', 'return-products', 'returnproduct'].includes(module) || module === 'all') {
          if (typeof fetchReturns === 'function') fetchReturns();
        }
      } catch (err) {
        console.warn('Error syncing returns in handleDataUpdate:', err);
      }

      try {
        if (module === 'ports' || module === 'port' || module === 'all') {
          if (typeof fetchPorts === 'function') fetchPorts();
        }
      } catch (err) {
        console.warn('Error syncing ports in handleDataUpdate:', err);
      }

      try {
        if (module === 'importers' || module === 'importer' || module === 'all') {
          if (typeof fetchImporters === 'function') fetchImporters();
        }
      } catch (err) {
        console.warn('Error syncing importers in handleDataUpdate:', err);
      }

      try {
        if (module === 'exporters' || module === 'exporter' || module === 'all') {
          if (typeof fetchExporters === 'function') fetchExporters();
        }
      } catch (err) {
        console.warn('Error syncing exporters in handleDataUpdate:', err);
      }

      try {
        if (module === 'suppliers' || module === 'supplier' || module === 'all') {
          if (typeof fetchSuppliers === 'function') fetchSuppliers();
        }
      } catch (err) {
        console.warn('Error syncing suppliers in handleDataUpdate:', err);
      }

      try {
        if (module === 'banks' || module === 'bank' || module === 'deposits' || module === 'deposit' || module === 'withdrawals' || module === 'withdrawal' || module === 'fund-transfers' || module === 'fund-transfer' || module === 'fundtransfer' || module === 'all') {
          queryClient.invalidateQueries({ queryKey: ['banks'] });
          queryClient.invalidateQueries({ queryKey: ['deposits'] });
          queryClient.invalidateQueries({ queryKey: ['withdrawals'] });
          queryClient.invalidateQueries({ queryKey: ['fund-transfers'] });
        }
      } catch (err) {
        console.warn('Error syncing banks and deposits in handleDataUpdate:', err);
      }

      try {
        if (module === 'patty-cash' || module === 'pattycash' || module === 'all') {
          queryClient.invalidateQueries({ queryKey: ['pattyCash'] });
        }
      } catch (err) {
        console.warn('Error syncing patty cash in handleDataUpdate:', err);
      }

      try {
        if (module === 'cnfs' || module === 'cnf' || module === 'cnf-payments' || module === 'cnf-payment' || module === 'all') {
          if (typeof fetchCnFs === 'function') fetchCnFs();
          queryClient.invalidateQueries({ queryKey: QUERY_KEYS.cnfs });
          queryClient.invalidateQueries({ queryKey: ['cnf-payments'] });
        }
      } catch (err) {
        console.warn('Error syncing cnfs in handleDataUpdate:', err);
      }

      try {
        if (module === 'ip-records' || module === 'ip' || module === 'all') {
          queryClient.invalidateQueries({ queryKey: ['ip-records'] });
          queryClient.invalidateQueries({ queryKey: ['pi'] });
          queryClient.invalidateQueries({ queryKey: ['lc-management'] });
          queryClient.invalidateQueries({ queryKey: ['packing-lists'] });
          queryClient.invalidateQueries({ queryKey: ['packingLists'] });
          queryClient.invalidateQueries({ queryKey: ['stock'] });
        }
      } catch (err) {
        console.warn('Error syncing ip-records in handleDataUpdate:', err);
      }

      try {
        if (module === 'pi' || module === 'all') {
          queryClient.invalidateQueries({ queryKey: ['pi'] });
        }
      } catch (err) {
        console.warn('Error syncing pi in handleDataUpdate:', err);
      }

      try {
        if (module === 'packing-lists' || module === 'packing-list' || module === 'all') {
          queryClient.invalidateQueries({ queryKey: ['packing-lists'] });
          queryClient.invalidateQueries({ queryKey: ['packingLists'] });
        }
      } catch (err) {
        console.warn('Error syncing packing-lists in handleDataUpdate:', err);
      }

      try {
        if (module === 'insurance-payments' || module === 'insurance-payment' || module === 'insurance' || module === 'all') {
          queryClient.invalidateQueries({ queryKey: ['insurance-payments'] });
          queryClient.invalidateQueries({ queryKey: ['insurance'] });
        }
      } catch (err) {
        console.warn('Error syncing insurance-payments in handleDataUpdate:', err);
      }

      try {
        if (module === 'lc-management' || module === 'lc' || module === 'lc-gp' || module === 'lc-expenses' || module === 'lc-expense' || module === 'margin-returns' || module === 'margin-return' || module === 'all') {
          queryClient.invalidateQueries({ queryKey: ['lc-management'] });
          queryClient.invalidateQueries({ queryKey: ['lc-gp'] });
          queryClient.invalidateQueries({ queryKey: ['lc-expenses'] });
          queryClient.invalidateQueries({ queryKey: ['margin-returns'] });
        }
      } catch (err) {
        console.warn('Error syncing lc-management in handleDataUpdate:', err);
      }

      try {
        if (module === 'notifications' || module === 'all') {
          if (typeof fetchNotifications === 'function') fetchNotifications();
        }
      } catch (err) {
        console.warn('Error syncing notifications in handleDataUpdate:', err);
      }

      // Immediately refresh current user's live permissions when admin updates employee access or role templates
      try {
        if (module === 'employees' || module === 'employee' || module === 'metadata') {
          axios.get(`${API_BASE_URL}/api/auth/check`).then((response) => {
            if (response.data?.authenticated && response.data?.user) {
              setCurrentUser(prev => {
                const fresh = response.data.user;
                if (
                  JSON.stringify(prev?.permissions) !== JSON.stringify(fresh?.permissions) ||
                  prev?.role !== fresh?.role ||
                  prev?.status !== fresh?.status
                ) {
                  const safeFresh = sanitizeUserForStorage(fresh);
                  safeStorage.setItem(localStorage, 'currentUser', JSON.stringify(safeFresh));
                  safeStorage.setItem(sessionStorage, 'currentUser', JSON.stringify(safeFresh));
                  return fresh;
                }
                return prev;
              });
            }
          }).catch(() => { });
        }
      } catch (err) {
        console.warn('Error syncing permissions in handleDataUpdate:', err);
      }

      // Real-time badge update
      try {
        if (typeof fetchPendingEntries === 'function') fetchPendingEntries();
      } catch (err) {
        console.warn('Error syncing pending entries in handleDataUpdate:', err);
      }

      // Dispatch event to window so child components can react if needed
      window.dispatchEvent(new CustomEvent('erp_data_updated', { detail: { ...(event || {}), _fromApp: true } }));
    };

    socket.on('data_updated', handleDataUpdate);

    // Also handle window-level resync triggers (e.g. socket reconnected, window focused, or page visible)
    const onWindowDataUpdate = (e) => {
      if (e?.detail?._fromApp) return; // Prevent re-triggering from App's own broadcast
      if (e?.detail && (e.detail.action === 'reconnect' || e.detail.action === 'focus' || e.detail.action === 'visible')) {
        handleDataUpdate(e.detail);
      }
    };
    window.addEventListener('erp_data_updated', onWindowDataUpdate);

    return () => {
      if (stockSyncTimer) clearTimeout(stockSyncTimer);
      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
      socket.off('data_updated', handleDataUpdate);
      window.removeEventListener('erp_socket_status', onCustomStatus);
      window.removeEventListener('erp_data_updated', onWindowDataUpdate);
    };
  }, [isAuthenticated]);

  const getFilteredProducts = (query) => {
    if (!query) return products;

    // If query exactly matches a product name, show all products (allows user to see alternatives)
    const exactMatch = products.some(p => p.name.toLowerCase() === query.toLowerCase());
    if (exactMatch) return products;

    return products.filter(p =>
      p.name.toLowerCase().includes(query.toLowerCase()) ||
      (p.hsCode && p.hsCode.toLowerCase().includes(query.toLowerCase()))
    );
  };

  const getFilteredBrands = (query, currentProductName) => {
    if (!currentProductName) return [];

    const selectedProduct = products.find(p => p.name === currentProductName);
    if (!selectedProduct) return [];

    // Determine base list (only from the selected product)
    let baseBrands = [];
    if (selectedProduct.brands && selectedProduct.brands.length > 0) {
      baseBrands = selectedProduct.brands.map(b => b.brand).filter(Boolean);
    } else if (selectedProduct.brand) {
      // Handle products that might still have a single top-level brand field
      baseBrands = [selectedProduct.brand];
    }

    if (!query) return baseBrands;

    // If query exactly matches a brand in our list, show all brands in the base list
    const exactMatch = baseBrands.some(b => b.toLowerCase() === query.toLowerCase());
    if (exactMatch) return baseBrands;

    return baseBrands.filter(b => b.toLowerCase().includes(query.toLowerCase()));
  };

  const fetchEmployees = async () => {
    const cached = queryClient.getQueryData(QUERY_KEYS.employees);
    if (!cached || cached.length === 0) {
      setIsLoading(true);
    }
    try {
      const res = await axios.get(`${API_BASE_URL}/api/employees`);
      const data = Array.isArray(res.data) ? res.data : [];
      queryClient.setQueryData(QUERY_KEYS.employees, data);
    } catch (error) {
      console.error('Error fetching employees:', error);
    } finally {
      setIsLoading(false);
    }
  };

  const fetchCnFs = async () => {
    const cached = queryClient.getQueryData(QUERY_KEYS.cnfs);
    if (cached && cached.length > 0 && cnfs.length === 0) {
      setCnfs(cached);
    } else if (cnfs.length === 0) {
      setIsLoading(true);
    }
    try {
      const response = await axios.get(`${API_BASE_URL}/api/cnfs`);
      const data = Array.isArray(response.data) ? response.data : [];
      setCnfs(data);
      queryClient.setQueryData(QUERY_KEYS.cnfs, data);
    } catch (error) {
      console.error('Error fetching C&Fs:', error);
    } finally {
      setIsLoading(false);
    }
  };
  const renderContent = () => {
    switch (currentView) {
      case 'dashboard':
        return (
          <Dashboard
            currentUser={currentUser}
            salesRecords={salesRecords}
            stockRecords={stockRecords}
            lcStockRecords={lcStockRecords}
            products={products}
            warehouseData={warehouseData}
            onNavigate={handleNavigate}
          />
        );
      case 'lc-entry-section':
        return (
          <LCReceive
            highlightId={notifHighlightId} isRequestedNotif={notifIsRequested}
            currentUser={currentUser}
            stockRecords={lcStockRecords}
            setAllStockRecords={setAllStockRecords}
            addNotification={addNotification}
            fetchStockRecords={fetchStockRecords}
            importers={importers}
            exporters={exporters}
            ports={ports}
            products={products}
            isSelectionMode={isSelectionMode}
            setIsSelectionMode={setIsSelectionMode}
            selectedItems={selectedItems}
            setSelectedItems={setSelectedItems}
            startLongPress={startLongPress}
            endLongPress={endLongPress}
            isLongPressTriggered={isLongPressTriggered}
            toggleSelection={toggleSelection}
            onDelete={handleDelete}
            setShowLcReport={setShowLcReport}
            lcSearchQuery={lcSearchQuery}
            setLcSearchQuery={setLcSearchQuery}
            lcFilters={lcFilters}
            setLcFilters={setLcFilters}
            stockFormData={stockFormData}
            setStockFormData={setStockFormData}
            showStockForm={showStockForm}
            setShowStockForm={setShowStockForm}
            editingId={editingId}
            setEditingId={setEditingId}
            isSubmitting={isSubmitting}
            setIsSubmitting={setIsSubmitting}
            submitStatus={submitStatus}
            setSubmitStatus={setSubmitStatus}
            lcReceiveRecords={lcReceiveRecords}
            lcReceiveSummary={lcReceiveSummary}
            fetchProducts={fetchProducts}
            salesRecords={salesRecords}
            refreshPendingIndicators={fetchPendingEntries}
          />
        );


      case 'cnf-payment-section':
        return (
          <CnFPayment
            currentUser={currentUser}
            addNotification={addNotification}
            highlightId={notifHighlightId}
            isRequestedNotif={notifIsRequested}
            refreshPendingIndicators={fetchPendingEntries}
          />
        );
      case 'ip-section':
        return (
          <IPManagement
            highlightId={notifHighlightId} isRequestedNotif={notifIsRequested}
            key={refreshKey}
            isSelectionMode={isSelectionMode}
            setIsSelectionMode={setIsSelectionMode}
            selectedItems={selectedItems}
            setSelectedItems={setSelectedItems}
            editingId={editingId}
            setEditingId={setEditingId}
            sortConfig={sortConfig}
            setSortConfig={setSortConfig}
            onDeleteConfirm={setDeleteConfirm}
            startLongPress={startLongPress}
            endLongPress={endLongPress}
            isLongPressTriggered={isLongPressTriggered}
            importers={importers}
            ports={ports}
            products={products}
            addNotification={addNotification}
            currentUser={currentUser}
          />
        );
      case 'pi-section':
        return (
          <PI
            highlightId={notifHighlightId} isRequestedNotif={notifIsRequested}
            key={refreshKey}
            importers={importers}
            exporters={exporters}
            ports={ports}
            products={products}
            fetchPorts={fetchPorts}
            onDeleteConfirm={setDeleteConfirm}
            addNotification={addNotification}
            currentUser={currentUser}
          />
        );
      case 'packing-list-section':
        return (
          <PackingList
            highlightId={notifHighlightId} isRequestedNotif={notifIsRequested}
            key={refreshKey}
            importers={importers}
            exporters={exporters}
            ports={ports}
            products={products}
            fetchPorts={fetchPorts}
            onDeleteConfirm={setDeleteConfirm}
            addNotification={addNotification}
            currentUser={currentUser}
          />
        );
      case 'tr-setup-section':
        return (
          <TRSetup
            key={refreshKey}
            currentUser={currentUser}
            onDeleteConfirm={setDeleteConfirm}
          />
        );
      case 'importer-section':
        return (
          <Importer
            key={refreshKey}
            currentUser={currentUser}
            isSelectionMode={isSelectionMode}
            setIsSelectionMode={setIsSelectionMode}
            selectedItems={selectedItems}
            setSelectedItems={setSelectedItems}
            editingId={editingId}
            setEditingId={setEditingId}
            sortConfig={sortConfig}
            setSortConfig={setSortConfig}
            onDeleteConfirm={setDeleteConfirm}
            startLongPress={startLongPress}
            endLongPress={endLongPress}
            isLongPressTriggered={isLongPressTriggered}
            fetchImportersGlobal={fetchImporters}
          />
        );
      case 'exporter-section':
        return (
          <Exporter
            key={refreshKey}
            currentUser={currentUser}
            isSelectionMode={isSelectionMode}
            setIsSelectionMode={setIsSelectionMode}
            selectedItems={selectedItems}
            setSelectedItems={setSelectedItems}
            editingId={editingId}
            setEditingId={setEditingId}
            sortConfig={sortConfig}
            setSortConfig={setSortConfig}
            onDeleteConfirm={setDeleteConfirm}
            startLongPress={startLongPress}
            endLongPress={endLongPress}
            isLongPressTriggered={isLongPressTriggered}
            fetchExportersGlobal={fetchExporters}
          />
        );
      case 'supplier-section':
        return (
          <Supplier
            key={refreshKey}
            exporters={exporters}
            currentUser={currentUser}
            isSelectionMode={isSelectionMode}
            setIsSelectionMode={setIsSelectionMode}
            selectedItems={selectedItems}
            setSelectedItems={setSelectedItems}
            editingId={editingId}
            setEditingId={setEditingId}
            sortConfig={sortConfig}
            setSortConfig={setSortConfig}
            onDeleteConfirm={setDeleteConfirm}
            startLongPress={startLongPress}
            endLongPress={endLongPress}
            isLongPressTriggered={isLongPressTriggered}
            fetchSuppliersGlobal={fetchSuppliers}
          />
        );
      case 'indian-cnf-section':
        return (
          <CnF
            key={refreshKey}
            moduleType="Indian"
            currentUser={currentUser}
            isSelectionMode={isSelectionMode}
            setIsSelectionMode={setIsSelectionMode}
            selectedItems={selectedItems}
            setSelectedItems={setSelectedItems}
            editingId={editingId}
            setEditingId={setEditingId}
            sortConfig={sortConfig}
            setSortConfig={setSortConfig}
            onDeleteConfirm={setDeleteConfirm}
            startLongPress={startLongPress}
            endLongPress={endLongPress}
            isLongPressTriggered={isLongPressTriggered}
            fetchCnFsGlobal={fetchCnFs}
          />
        );
      case 'bd-cnf-section':
        return (
          <CnF
            key={refreshKey}
            moduleType="BD"
            currentUser={currentUser}
            isSelectionMode={isSelectionMode}
            setIsSelectionMode={setIsSelectionMode}
            selectedItems={selectedItems}
            setSelectedItems={setSelectedItems}
            editingId={editingId}
            setEditingId={setEditingId}
            sortConfig={sortConfig}
            setSortConfig={setSortConfig}
            onDeleteConfirm={setDeleteConfirm}
            startLongPress={startLongPress}
            endLongPress={endLongPress}
            isLongPressTriggered={isLongPressTriggered}
            fetchCnFsGlobal={fetchCnFs}
          />
        );
      case 'bank-section':
        return (
          <Bank
            key={refreshKey}
            onDeleteConfirm={(data) => handleDelete(data.type, data.id, data.isBulk, data.extraData)}
          />
        );
      case 'deposit-section':
        if (!hasPermission(currentUser, 'deposit', 'view')) {
          return (
            <div className="p-8 text-center text-gray-500 font-medium">
              You do not have permission to access Bank Deposit.
            </div>
          );
        }
        return (
          <Deposit
            key={refreshKey}
            currentUser={currentUser}
            isRequestedNotif={pendingModules.deposit || notifIsRequested}
            refreshPendingIndicators={fetchPendingEntries}
            onDeleteConfirm={(data) => handleDelete(data.type, data.id, data.isBulk, data.extraData)}
          />
        );
      case 'withdrawal-section':
        if (!hasPermission(currentUser, 'withdrawal', 'view')) {
          return (
            <div className="p-8 text-center text-gray-500 font-medium">
              You do not have permission to access Bank Withdrawal.
            </div>
          );
        }
        return (
          <Withdrawal
            key={refreshKey}
            currentUser={currentUser}
            isRequestedNotif={pendingModules.withdrawal || notifIsRequested}
            refreshPendingIndicators={fetchPendingEntries}
            onDeleteConfirm={(data) => handleDelete(data.type, data.id, data.isBulk, data.extraData)}
          />
        );
      case 'fund-transfer-section':
        if (!hasPermission(currentUser, 'fundTransfer', 'view')) {
          return (
            <div className="p-8 text-center text-gray-500 font-medium">
              You do not have permission to access Fund Transfer.
            </div>
          );
        }
        return (
          <FundTransfer
            key={refreshKey}
            currentUser={currentUser}
            isRequestedNotif={pendingModules.fundTransfer || notifIsRequested}
            refreshPendingIndicators={fetchPendingEntries}
            onDeleteConfirm={(data) => handleDelete(data.type, data.id, data.isBulk, data.extraData)}
          />
        );
      case 'statement-section':
      case 'bank-statement-section':
        if (!hasPermission(currentUser, 'bankStatement', 'view')) {
          return (
            <div className="p-8 text-center text-gray-500 font-medium">
              You do not have permission to access Bank Statement.
            </div>
          );
        }
        return (
          <Statement
            key={refreshKey}
            currentUser={currentUser}
            onDeleteConfirm={(data) => handleDelete(data.type, data.id, data.isBulk, data.extraData)}
          />
        );
      case 'patty-cash-section':
        if (!hasPermission(currentUser, 'pattyCash', 'view')) {
          return (
            <div className="p-8 text-center text-gray-500 font-medium">
              You do not have permission to access Patty Cash.
            </div>
          );
        }
        return (
          <PattyCash
            key={refreshKey}
            currentUser={currentUser}
            onDeleteConfirm={(data) => handleDelete(data.type, data.id, data.isBulk, data.extraData)}
          />
        );
      case 'port-section':
        return (
          <Port
            key={refreshKey}
            isSelectionMode={isSelectionMode}
            setIsSelectionMode={setIsSelectionMode}
            selectedItems={selectedItems}
            setSelectedItems={setSelectedItems}
            editingId={editingId}
            setEditingId={setEditingId}
            sortConfig={sortConfig}
            setSortConfig={setSortConfig}
            onDeleteConfirm={setDeleteConfirm}
            startLongPress={startLongPress}
            endLongPress={endLongPress}
            isLongPressTriggered={isLongPressTriggered}
            fetchPortsGlobal={fetchPorts}
          />
        );
      case "stock-section":
        return (
          <StockManagement
            stockRecords={stockRecords}
            products={products}
            deleteConfirm={deleteConfirm}
            setDeleteConfirm={setDeleteConfirm}
            onEdit={handleEdit}
            onDelete={handleDelete}
            isLoading={isLoading}
            fetchStockRecords={fetchStockRecords}
            stockFormData={stockFormData}
            setStockFormData={setStockFormData}
            showStockForm={showStockForm}
            setShowStockForm={setShowStockForm}
            editingId={editingId}
            setEditingId={setEditingId}
            isSubmitting={isSubmitting}
            setIsSubmitting={setIsSubmitting}
            submitStatus={submitStatus}
            setSubmitStatus={setSubmitStatus}
            showStockReport={showStockReport}
            setShowStockReport={setShowStockReport}
            stockFilters={stockFilters}
            setStockFilters={setStockFilters}
            warehouseData={warehouseData}
            salesRecords={salesRecords}
            fetchSales={fetchSales}
            damages={damages}
            setShowProductHistoryReport={setShowProductHistoryReport}
            showProductHistoryReport={showProductHistoryReport}
            setProductHistoryReportData={setProductHistoryReportData}
            refreshPendingIndicators={fetchPendingEntries}
            showRate={showRate}
            setShowRate={setShowRate}
            activeBaseline={activeBaseline}
            fetchStockBaseline={fetchStockBaseline}
            returnsList={returnsList}
          />
        );
      case 'products-section':
        return (
          <ProductManagement
            products={products}
            fetchProducts={fetchProducts}
            stockRecords={stockRecords}
            warehouseData={warehouseData}
            salesRecords={salesRecords}
            damages={damages}
            setShowProductHistoryReport={setShowProductHistoryReport}
            setProductHistoryReportData={setProductHistoryReportData}
          />
        );
      case 'customer-section':
        return (
          <Customer
            key={refreshKey}
            currentUser={currentUser}
            salesRecords={salesRecords}
            returnsList={returnsList}
            fetchSalesGlobal={fetchSales}

            isSelectionMode={isSelectionMode}
            setIsSelectionMode={setIsSelectionMode}
            selectedItems={selectedItems}
            setSelectedItems={setSelectedItems}
            editingId={editingId}
            setEditingId={setEditingId}
            sortConfig={sortConfig}
            setSortConfig={setSortConfig}
            onDeleteConfirm={(data) => handleDelete(data.type, data.id, data.isBulk, data.extraData)}
            startLongPress={startLongPress}
            endLongPress={endLongPress}
            isLongPressTriggered={isLongPressTriggered}
          />
        );
      case 'payment-collection-section':
        return (
          <PaymentCollection
            addNotification={addNotification}
            currentUser={currentUser}
            refreshPendingIndicators={fetchPendingEntries}
            highlightId={notifHighlightId}
            isRequestedNotif={notifIsRequested}
            salesRecords={salesRecords}
            returnsList={returnsList}
            fetchSalesGlobal={fetchSales}
          />
        );
      case 'pay-to-customer-section':
        return (
          <PayToCustomer
            addNotification={addNotification}
            currentUser={currentUser}
            refreshPendingIndicators={fetchPendingEntries}
            highlightId={notifHighlightId}
            isRequestedNotif={notifIsRequested}
            salesRecords={salesRecords}
            returnsList={returnsList}
            fetchSalesGlobal={fetchSales}
          />
        );
      case 'warehouse-section':
        return (
          <WarehouseManagement
            currentUser={currentUser}
            damages={damages}
            addNotification={addNotification}
          />
        );
      case 'damage-section':
        return (
          <DamageManagement
            currentUser={currentUser}
            products={products}
            warehouseData={warehouseData}
            salesRecords={salesRecords}
            stockRecords={stockRecords}
            damages={damages}
            fetchDamages={fetchDamages}
            fetchStockRecords={fetchStockRecords}
            addNotification={addNotification}
            refreshPendingIndicators={fetchPendingEntries}
            activeBaseline={activeBaseline}
          />
        );
      case 'transfer-section':
        return (
          <TransferManagement
            highlightId={notifHighlightId} isRequestedNotif={notifIsRequested}
            currentUser={currentUser}
            addNotification={addNotification}
            refreshPendingIndicators={fetchPendingEntries}
          />
        );
      case 'purchase-section':
      case 'purchase-sale-section':
        return (
          <PurchaseManagement
            highlightId={notifHighlightId} isRequestedNotif={notifIsRequested}
            key={refreshKey}
            currentUser={currentUser}
            addNotification={addNotification}
            fetchStockRecords={fetchStockRecords}
            refreshPendingIndicators={fetchPendingEntries}
          />
        );
      case 'lc-purchase-section':
        return (
          <LCPurchaseManagement
            highlightId={notifHighlightId}
            isRequestedNotif={notifIsRequested}
            currentUser={currentUser}
            addNotification={addNotification}
            refreshPendingIndicators={fetchPendingEntries}
          />
        );
      case 'deal-receive-section':
        return (
          <DealReceiveManagement
            highlightId={notifHighlightId}
            isRequestedNotif={notifIsRequested}
            currentUser={currentUser}
            addNotification={addNotification}
            refreshPendingIndicators={fetchPendingEntries}
          />
        );
      case 'purchase-receive-sale-section':
        return (
          <PurchaseReceiveManagement
            highlightId={notifHighlightId} isRequestedNotif={notifIsRequested}
            key={refreshKey}
            currentUser={currentUser}
            addNotification={addNotification}
            fetchStockRecords={fetchStockRecords}
            refreshPendingIndicators={fetchPendingEntries}
          />
        );
      case 'order-sale-section':
        return (
          <OrderManagement
            highlightId={notifHighlightId} isRequestedNotif={notifIsRequested}
            key={refreshKey}
            currentUser={currentUser}
            addNotification={addNotification}
            products={products}
            fetchSalesGlobal={fetchSales}
            refreshPendingIndicators={fetchPendingEntries}
            onDeleteConfirm={(data) => handleDelete(data.type, data.id, data.isBulk, data.extraData)}
            setShowSalesReport={setShowSalesReport}
            setSalesReportData={setFilteredSalesForReport}
            setSalesReportSearchQuery={setSalesReportSearchQuery}
            isSelectionMode={isSelectionMode}
            setIsSelectionMode={setIsSelectionMode}
            selectedItems={selectedItems}
            setSelectedItems={setSelectedItems}
            startLongPress={startLongPress}
            endLongPress={endLongPress}
            toggleSelection={toggleSelection}
            isLongPressTriggered={isLongPressTriggered}
            activeBaseline={activeBaseline}
          />
        );
      case 'general-sale-section':
        return (
          <SaleManagement
            key={refreshKey}
            saleType="General"
            currentUser={currentUser}
            addNotification={addNotification}
            isSelectionMode={isSelectionMode}
            setIsSelectionMode={setIsSelectionMode}
            selectedItems={selectedItems}
            setSelectedItems={setSelectedItems}
            onDeleteConfirm={(data) => handleDelete(data.type, data.id, data.isBulk, data.extraData)}
            startLongPress={startLongPress}
            endLongPress={endLongPress}
            setShowSalesReport={setShowSalesReport}
            setSalesReportData={setFilteredSalesForReport}
            setSalesReportSearchQuery={setSalesReportSearchQuery}
            toggleSelection={toggleSelection}
            isLongPressTriggered={isLongPressTriggered}
            saleFilters={saleFilters}
            setSaleFilters={setSaleFilters}
            refreshPendingIndicators={fetchPendingEntries}
            fetchSalesGlobal={fetchSales}
            highlightId={notifHighlightId} isRequestedNotif={notifIsRequested}
            activeBaseline={activeBaseline}
          />
        );
      case 'border-sale-section':
        return (
          <SaleManagement
            key={refreshKey}
            saleType="Border"
            currentUser={currentUser}
            addNotification={addNotification}
            isSelectionMode={isSelectionMode}
            setIsSelectionMode={setIsSelectionMode}
            selectedItems={selectedItems}
            setSelectedItems={setSelectedItems}
            onDeleteConfirm={(data) => handleDelete(data.type, data.id, data.isBulk, data.extraData)}
            startLongPress={startLongPress}
            endLongPress={endLongPress}
            setShowSalesReport={setShowSalesReport}
            setSalesReportData={setFilteredSalesForReport}
            setSalesReportSearchQuery={setSalesReportSearchQuery}
            toggleSelection={toggleSelection}
            isLongPressTriggered={isLongPressTriggered}
            saleFilters={saleFilters}
            setSaleFilters={setSaleFilters}
            refreshPendingIndicators={fetchPendingEntries}
            fetchSalesGlobal={fetchSales}
            highlightId={notifHighlightId} isRequestedNotif={notifIsRequested}
            activeBaseline={activeBaseline}
          />
        );
      case 'employee-section':
        return (
          <EmployeeManagement
            key={refreshKey}
            isSelectionMode={isSelectionMode}
            setIsSelectionMode={setIsSelectionMode}
            selectedItems={selectedItems}
            setSelectedItems={setSelectedItems}
            editingId={editingId}
            setEditingId={setEditingId}
            sortConfig={sortConfig}
            setSortConfig={setSortConfig}
            onDeleteConfirm={(data) => handleDelete(data.type, data.id, data.isBulk, data.extraData)}
            startLongPress={startLongPress}
            endLongPress={endLongPress}
            isLongPressTriggered={isLongPressTriggered}
          />
        );
      case 'attendance-section':
        return <Attendance currentUser={currentUser} />;

      case 'mdm-section':
        return (
          <div className="w-full max-w-full min-w-0 overflow-x-hidden">
            <MdmManagement currentUser={currentUser} />
          </div>
        );

      case 'role-creation': {
        const isAdminUser = currentUser?.username === 'admin';
        const isAdminRole = (currentUser?.role || '').toLowerCase() === 'admin';
        if (!isAdminUser && !isAdminRole) return null;
        return <RoleCreation setCurrentUser={setCurrentUser} />;
      }
      case 'system-access': {
        const isAdminUser = currentUser?.username === 'admin';
        const isAdminRole = (currentUser?.role || '').toLowerCase() === 'admin';
        if (!isAdminUser && !isAdminRole) return null;
        return <SystemAccess currentUser={currentUser} setCurrentUser={setCurrentUser} />;
      }
      case 'insurance-section':
        return (
          <Insurance
            key={refreshKey}
            onDeleteConfirm={(data) => handleDelete(data.type, data.id, data.isBulk, data.extraData)}
          />
        );
      case 'insurance-payment-section':
        return (
          <InsurancePayment
            highlightId={notifHighlightId} isRequestedNotif={notifIsRequested}
            currentUser={currentUser}
            addNotification={addNotification}
            refreshPendingIndicators={fetchPendingEntries}
          />
        );
      case 'lc-gp-section':
        return (
          <LCGatePass
            currentUser={currentUser}
            addNotification={addNotification}
            highlightId={notifHighlightId}
            isRequestedNotif={notifIsRequested}
          />
        );
      case 'lc-expense-section':
        return (
          <LCExpense
            key={refreshKey}
            currentUser={currentUser}
            addNotification={addNotification}
            onDeleteConfirm={(data) => handleDelete(data.type, data.id, data.isBulk, data.extraData)}
            refreshKey={refreshKey}
            highlightId={notifHighlightId}
            isRequestedNotif={notifIsRequested}
          />
        );
      case 'margin-return-section':
        return (
          <MarginReturn
            key={refreshKey}
            currentUser={currentUser}
            addNotification={addNotification}
            onDeleteConfirm={(data) => handleDelete(data.type, data.id, data.isBulk, data.extraData)}
            refreshKey={refreshKey}
            highlightId={notifHighlightId}
            isRequestedNotif={notifIsRequested}
          />
        );
      case 'lc-management-section':
        return <LCManagement addNotification={addNotification} currentUser={currentUser} highlightId={notifHighlightId} isRequestedNotif={notifIsRequested} />;
      case 'return-product-section':
        return (
          <ReturnProduct
            currentUser={currentUser}
            refreshPendingIndicators={fetchPendingEntries}
            onReturnsUpdated={() => {
              fetchReturns();
              fetchWarehouses();
              fetchSales();
              fetchStockRecords();
            }}
          />
        );
      case 'profit-loss-section':
        return <ProfitLoss salesRecords={salesRecords} products={products} initialLcNo={notifHighlightId} />;
      case 'cost-of-goods-section':
        return (
          <CostOfGoods
            key={refreshKey}
            currentUser={currentUser}
            isSelectionMode={isSelectionMode}
            setIsSelectionMode={setIsSelectionMode}
            selectedItems={selectedItems}
            setSelectedItems={setSelectedItems}
            editingId={editingId}
            setEditingId={setEditingId}
            onDeleteConfirm={setDeleteConfirm}
            addNotification={addNotification}
            onNavigate={handleNavigate}
            highlightId={notifHighlightId}
            isRequestedNotif={notifIsRequested}
          />
        );
      case 'backup-restore-section': {
        const isAdminUser = currentUser?.username === 'admin';
        const isAdminRole = (currentUser?.role || '').toLowerCase() === 'admin';
        if (!isAdminUser && !isAdminRole) return null;
        return <BackupRestore addNotification={addNotification} />;
      }
      case 'token-section': {
        return <Token currentUser={currentUser} addNotification={addNotification} highlightId={notifHighlightId} isRequestedNotif={notifIsRequested} />;
      }
      case 'log-section': {
        const isAdminUser = currentUser?.username === 'admin';
        const isAdminRole = (currentUser?.role || '').toLowerCase().trim() === 'admin';
        const hasLogPerm = hasPermission(currentUser, 'log', 'view');
        if (!isAdminUser && !isAdminRole && !hasLogPerm) return null;
        return <LogManagement currentUser={currentUser} addNotification={addNotification} />;
      }
      default:
        return null;
    }
  };

  const getGlobalStockData = () => {
    return calculateStockData(stockRecords, stockFilters, '', warehouseData, salesRecords, products, damages, activeBaseline, returnsList);
  };

  const stockData = useMemo(() => {
    if (!showStockReport) return null;
    return getGlobalStockData();
  }, [showStockReport, stockRecords, stockFilters, warehouseData, salesRecords, products, damages, activeBaseline, returnsList]);

  if (isCheckingSession || !isCacheReady) {
    return (
      <div className="flex items-center justify-center h-screen bg-slate-50">
        <div className="w-12 h-12 border-4 border-blue-600 border-t-transparent rounded-full animate-spin"></div>
      </div>
    );
  }

  if (!isAuthenticated) {
    return <LoginPage onLogin={handleLogin} />;
  }

  return (
    <div className={`flex h-screen h-[100dvh] bg-gray-50 font-sans text-gray-900 ${(showLcReport || showStockReport || showProductHistoryReport || showSalesReport) ? 'is-printing-report' : ''}`}>

      {/* Sidebar Backdrop for mobile only */}
      {sidebarOpen && windowWidth < 768 && (
        <div
          className="fixed inset-0 z-[1050] animate-in fade-in duration-300 no-print"
          style={{ backgroundColor: 'rgba(17,24,39,0.5)' }}
          onClick={() => setSidebarOpen(false)}
        />
      )}
      {/* Sidebar */}
      {(() => {
        const isExpanded = sidebarOpen || (windowWidth >= 768 && sidebarHovered);
        const isMini = windowWidth >= 768 && !isExpanded;
        return (
          <aside
            onMouseEnter={() => {
              if (windowWidth >= 768) {
                setSidebarHovered(true);
              }
            }}
            onMouseLeave={() => { if (windowWidth >= 768) setSidebarHovered(false); }}
            className={`${windowWidth >= 768 ? `relative ${isExpanded ? 'w-60 shadow-xl z-30' : 'w-16 z-10'}` : `fixed inset-y-0 left-0 z-[1100] w-60 h-full max-h-[100dvh] ${sidebarOpen ? 'translate-x-0' : '-translate-x-full'}`} bg-white text-gray-900 border-r border-gray-200 transition-[width,box-shadow,transform] duration-300 ease-in-out flex-shrink-0 flex flex-col overscroll-contain ${(showLcReport || showStockReport || showProductHistoryReport || showSalesReport) ? 'print:hidden' : ''}`}
            style={{
              ...(isTouchOnlyDevice ? { transform: sidebarOpen ? 'translateX(0)' : 'translateX(-100%)', WebkitTransform: sidebarOpen ? 'translateX(0)' : 'translateX(-100%)' } : {}),
              ...(windowWidth < 768 ? { height: '100dvh', maxHeight: '100dvh' } : {})
            }}
          >
            {/* Sidebar top — must match header height (64px) exactly */}
            <div className="flex items-center px-3.5 border-b border-gray-200 bg-gray-50/50 flex-shrink-0 overflow-hidden" style={{ height: '64px' }}>
              <button
                onClick={() => {
                  if (isMini) {
                    setSidebarOpen(true);
                  } else {
                    setShowProfile(true);
                  }
                }}
                className="relative group focus:outline-none flex-shrink-0"
                title={isMini ? (currentUser?.name || currentUser?.username || 'Profile (Click to expand)') : undefined}
              >
                {(currentUser?.avatarPhoto || currentUser?.profilePhoto) ? (
                  <img
                    src={currentUser.avatarPhoto || currentUser.profilePhoto}
                    alt="Profile"
                    className="w-9 h-9 rounded-full object-cover border-2 border-white shadow-md transition-all group-hover:scale-110 group-hover:border-blue-400"
                  />
                ) : (
                  <img
                    src={`https://ui-avatars.com/api/?name=${currentUser?.name || currentUser?.username || 'User'}&background=3b82f6&color=fff`}
                    alt="Profile"
                    className="w-9 h-9 rounded-full border-2 border-white shadow-md transition-all group-hover:scale-110 group-hover:border-blue-400"
                  />
                )}
              </button>
              <div className={`transition-all duration-300 ease-in-out whitespace-nowrap ${isMini ? 'w-0 opacity-0 max-w-0 ml-0 overflow-hidden pointer-events-none' : 'flex-1 min-w-0 opacity-100 ml-3 pr-1'}`}>
                <p className="text-sm font-bold text-gray-900 leading-tight uppercase tracking-tight truncate">
                  {currentUser?.name || currentUser?.username || 'Admin User'}
                </p>
                <div className="flex items-center justify-between gap-2 mt-0.5 pr-0.5">
                  <button
                    onClick={handleLogout}
                    className="text-[11px] text-red-600 font-medium hover:underline cursor-pointer flex items-center"
                  >
                    <LogOutIcon className="w-3 h-3 mr-1 flex-shrink-0" />
                    Logout
                  </button>
                  <button
                    type="button"
                    onClick={toggleTheme}
                    className="theme-toggle-btn inline-flex items-center justify-center w-6 h-6 rounded-full border border-gray-200 bg-white text-gray-700 hover:bg-gray-100 hover:text-gray-900 shadow-sm transition-all duration-200 cursor-pointer flex-shrink-0"
                    title={darkMode ? 'Switch to Light Mode (Day)' : 'Switch to Dark Mode (Night)'}
                    aria-label={darkMode ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
                    aria-pressed={darkMode}
                  >
                    {darkMode ? (
                      <SunIcon key="sun" className="w-3.5 h-3.5 text-amber-400 flex-shrink-0" />
                    ) : (
                      <MoonIcon key="moon" className="w-3.5 h-3.5 text-indigo-600 flex-shrink-0" />
                    )}
                  </button>
                </div>
              </div>
            </div>

            <nav
              className="flex-1 min-h-0 px-2.5 pt-3 pb-32 md:pb-4 space-y-1 overflow-y-auto overflow-x-hidden overscroll-y-contain hide-scrollbar"
              style={{
                WebkitOverflowScrolling: 'touch',
                overscrollBehaviorY: 'contain',
                ...(windowWidth < 768 ? { paddingBottom: 'calc(env(safe-area-inset-bottom, 0px) + 7rem)' } : {})
              }}
            >
              {/* Dashboard */}
              <button
                onClick={() => { handleViewChange('dashboard'); }}
                title={isMini ? 'Dashboard' : undefined}
                className={`w-full flex items-center px-3 py-2.5 rounded-lg transition-colors duration-200 overflow-hidden ${currentView === 'dashboard' ? 'bg-blue-50 text-blue-600 shadow-sm' : 'text-gray-600 hover:bg-gray-50 hover:text-gray-900'}`}
              >
                <HomeIcon className="w-5 h-5 flex-shrink-0" />
                <span className={`font-medium text-sm whitespace-nowrap transition-all duration-300 ease-in-out overflow-hidden ${isMini ? 'w-0 opacity-0 max-w-0 ml-0 pointer-events-none' : 'ml-3 opacity-100 max-w-[160px]'}`}>
                  Dashboard
                </span>
              </button>

              {/* HRMS */}
              {(hasPermission(currentUser, 'employees', 'view') || hasPermission(currentUser, 'attendance', 'view') || (currentUser?.role || '').toLowerCase() === 'admin' || currentUser?.username === 'admin' || hasPermission(currentUser, 'mdm', 'view')) && (
                <div>
                  <button
                    onClick={() => {
                      if (isMini) {
                        handleViewChange('employee-section');
                      } else {
                        toggleSidebarDropdown('hrms');
                      }
                    }}
                    title={isMini ? 'HRMS' : undefined}
                    className={`w-full flex items-center justify-between px-3 py-2.5 rounded-lg transition-colors duration-200 overflow-hidden ${['employee-section', 'attendance-section', 'role-creation', 'system-access', 'mdm-section'].includes(currentView) ? 'bg-blue-50 text-blue-600 shadow-sm' : 'text-gray-600 hover:bg-gray-50 hover:text-gray-900'}`}
                  >
                    <div className="flex items-center min-w-0">
                      <BriefcaseIcon className="w-5 h-5 flex-shrink-0" />
                      <span className={`font-medium text-sm whitespace-nowrap transition-all duration-300 ease-in-out overflow-hidden ${isMini ? 'w-0 opacity-0 max-w-0 ml-0 pointer-events-none' : 'ml-3 opacity-100 max-w-[160px]'}`}>
                        HRMS
                      </span>
                    </div>
                    <div className={`transition-all duration-300 ease-in-out overflow-hidden flex-shrink-0 ${isMini ? 'w-0 opacity-0 max-w-0' : 'opacity-100 ml-auto'}`}>
                      <ChevronDownIcon className={`w-4 h-4 transition-transform duration-200 ${hrmsDropdownOpen ? 'transform rotate-180' : ''}`} />
                    </div>
                  </button>
                  <div className={`overflow-hidden transition-all duration-300 ease-in-out ${!isMini && hrmsDropdownOpen ? 'max-h-[500px] opacity-100 mt-1' : 'max-h-0 opacity-0'}`}>
                    <div className="pl-7 pr-2 space-y-1">
                      {hasPermission(currentUser, 'employees', 'view') && (
                        <button
                          onClick={() => { handleViewChange('employee-section'); }}
                          className={`w-full flex flex-row items-center py-2 px-3 rounded-md text-sm transition-colors whitespace-nowrap ${currentView === 'employee-section' ? 'text-blue-600 bg-blue-50/50 font-medium' : 'text-gray-500 hover:text-gray-900 hover:bg-gray-50'}`}
                        >
                          <UserIcon className="w-4 h-4 mr-2.5 flex-shrink-0" />
                          <span>Employee</span>
                        </button>
                      )}
                      {hasPermission(currentUser, 'attendance', 'view') && (
                        <button
                          onClick={() => { handleViewChange('attendance-section'); }}
                          className={`w-full flex flex-row items-center py-2 px-3 rounded-md text-sm transition-colors whitespace-nowrap ${currentView === 'attendance-section' ? 'text-blue-600 bg-blue-50/50 font-medium' : 'text-gray-500 hover:text-gray-900 hover:bg-gray-50'}`}
                        >
                          <ClipboardIcon className="w-4 h-4 mr-2.5 flex-shrink-0" />
                          <span>Attendance</span>
                        </button>
                      )}

                      {/* HRMS Items: Employee, Attendance, Role Creation, System Access, MDM & Tracking */}
                      {((currentUser?.role || '').toLowerCase() === 'admin' || currentUser?.username === 'admin') && (
                        <>
                          <button
                            onClick={() => { handleViewChange('role-creation'); }}
                            className={`w-full flex flex-row items-center py-2 px-3 rounded-md text-sm transition-colors whitespace-nowrap ${currentView === 'role-creation' ? 'text-blue-600 bg-blue-50/50 font-medium' : 'text-gray-500 hover:text-gray-900 hover:bg-gray-50'}`}
                          >
                            <ShieldIcon className="w-4 h-4 mr-2.5 flex-shrink-0" />
                            <span>Role Creation</span>
                          </button>
                          <button
                            onClick={() => { handleViewChange('system-access'); }}
                            className={`w-full flex flex-row items-center py-2 px-3 rounded-md text-sm transition-colors whitespace-nowrap ${currentView === 'system-access' ? 'text-blue-600 bg-blue-50/50 font-medium' : 'text-gray-500 hover:text-gray-900 hover:bg-gray-50'}`}
                          >
                            <ShieldIcon className="w-4 h-4 mr-2.5 flex-shrink-0" />
                            <span>System Access</span>
                          </button>
                        </>
                      )}
                      {(hasPermission(currentUser, 'mdm', 'view') || (currentUser?.role || '').toLowerCase() === 'admin' || currentUser?.username === 'admin') && (
                        <button
                          onClick={() => { handleViewChange('mdm-section'); }}
                          className={`w-full flex flex-row items-center py-2 px-3 rounded-md text-sm transition-colors whitespace-nowrap ${currentView === 'mdm-section' ? 'text-blue-600 bg-blue-50/50 font-medium' : 'text-gray-500 hover:text-gray-900 hover:bg-gray-50'}`}
                        >
                          <MapPinIcon className="w-4 h-4 mr-2.5 flex-shrink-0" />
                          <span>MDM & Tracking</span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* Port */}
              {hasPermission(currentUser, 'port', 'view') && (
                <button
                  onClick={() => { handleViewChange('port-section'); }}
                  title={isMini ? 'Port' : undefined}
                  className={`w-full flex items-center px-3 py-2.5 rounded-lg transition-colors duration-200 overflow-hidden ${currentView === 'port-section' ? 'bg-blue-50 text-blue-600 shadow-sm' : 'text-gray-600 hover:bg-gray-50 hover:text-gray-900'}`}
                >
                  <AnchorIcon className="w-5 h-5 flex-shrink-0" />
                  <span className={`font-medium text-sm whitespace-nowrap transition-all duration-300 ease-in-out overflow-hidden ${isMini ? 'w-0 opacity-0 max-w-0 ml-0 pointer-events-none' : 'ml-3 opacity-100 max-w-[160px]'}`}>
                    Port
                  </span>
                </button>
              )}

              {/* Importer / Exporter */}
              {hasPermission(currentUser, 'importerExporter', 'view') && (
                <div>
                  <button
                    onClick={() => {
                      if (isMini) {
                        handleViewChange('importer-section');
                      } else {
                        toggleSidebarDropdown('importer');
                      }
                    }}
                    title={isMini ? 'Importer/Exporter' : undefined}
                    className={`w-full flex items-center justify-between px-3 py-2.5 rounded-lg transition-colors duration-200 overflow-hidden ${currentView === 'importer-section' || currentView === 'exporter-section' || currentView === 'supplier-section' ? 'bg-blue-50 text-blue-600 shadow-sm' : 'text-gray-600 hover:bg-gray-50 hover:text-gray-900'}`}
                  >
                    <div className="flex items-center min-w-0">
                      <GlobeIcon className="w-5 h-5 flex-shrink-0" />
                      <span className={`font-medium text-sm whitespace-nowrap transition-all duration-300 ease-in-out overflow-hidden ${isMini ? 'w-0 opacity-0 max-w-0 ml-0 pointer-events-none' : 'ml-3 opacity-100 max-w-[160px]'}`}>
                        Importer/Exporter
                      </span>
                    </div>
                    <div className={`transition-all duration-300 ease-in-out overflow-hidden flex-shrink-0 ${isMini ? 'w-0 opacity-0 max-w-0' : 'opacity-100 ml-auto'}`}>
                      <ChevronDownIcon className={`w-4 h-4 transition-transform duration-200 ${importerDropdownOpen ? 'transform rotate-180' : ''}`} />
                    </div>
                  </button>
                  <div className={`overflow-hidden transition-all duration-300 ease-in-out ${!isMini && importerDropdownOpen ? 'max-h-60 opacity-100 mt-1' : 'max-h-0 opacity-0'}`}>
                    <div className="pl-7 pr-2 space-y-1">
                      <button
                        onClick={() => { handleViewChange('importer-section'); }}
                        className={`w-full flex flex-row items-center py-2 px-3 rounded-md text-sm transition-colors whitespace-nowrap ${currentView === 'importer-section' ? 'text-blue-600 bg-blue-50/50 font-medium' : 'text-gray-500 hover:text-gray-900 hover:bg-gray-55'}`}
                      >
                        <ArrowDownLeftIcon className="w-4 h-4 mr-2.5 flex-shrink-0" />
                        <span>Importer</span>
                      </button>
                      <button
                        onClick={() => { handleViewChange('exporter-section'); }}
                        className={`w-full flex flex-row items-center py-2 px-3 rounded-md text-sm transition-colors whitespace-nowrap ${currentView === 'exporter-section' ? 'text-blue-600 bg-blue-50/50 font-medium' : 'text-gray-500 hover:text-gray-900 hover:bg-gray-55'}`}
                      >
                        <ArrowUpRightIcon className="w-4 h-4 mr-2.5 flex-shrink-0" />
                        <span>Exporter</span>
                      </button>
                      <button
                        onClick={() => { handleViewChange('supplier-section'); }}
                        className={`w-full flex flex-row items-center py-2 px-3 rounded-md text-sm transition-colors whitespace-nowrap ${currentView === 'supplier-section' ? 'text-blue-600 bg-blue-50/50 font-medium' : 'text-gray-500 hover:text-gray-900 hover:bg-gray-55'}`}
                      >
                        <TruckIcon className="w-4 h-4 mr-2.5 flex-shrink-0" />
                        <span>Supplier</span>
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* Bank */}
              {(hasPermission(currentUser, 'bank', 'view') || hasPermission(currentUser, 'deposit', 'view') || hasPermission(currentUser, 'withdrawal', 'view') || hasPermission(currentUser, 'fundTransfer', 'view') || hasPermission(currentUser, 'bankStatement', 'view')) && (
                <div>
                  <button
                    onClick={() => {
                      if (isMini) {
                        if (hasPermission(currentUser, 'bank', 'view')) {
                          handleViewChange('bank-section');
                        } else if (hasPermission(currentUser, 'deposit', 'view')) {
                          handleViewChange('deposit-section');
                        } else if (hasPermission(currentUser, 'withdrawal', 'view')) {
                          handleViewChange('withdrawal-section');
                        } else if (hasPermission(currentUser, 'fundTransfer', 'view')) {
                          handleViewChange('fund-transfer-section');
                        } else {
                          handleViewChange('statement-section');
                        }
                      } else {
                        toggleSidebarDropdown('bank');
                      }
                    }}
                    title={isMini ? 'Bank' : undefined}
                    className={`w-full flex items-center justify-between px-3 py-2.5 rounded-lg transition-colors duration-200 overflow-hidden ${['bank-section', 'deposit-section', 'withdrawal-section', 'fund-transfer-section', 'statement-section', 'bank-statement-section'].includes(currentView) ? 'bg-blue-50 text-blue-600 shadow-sm' : 'text-gray-600 hover:bg-gray-50 hover:text-gray-900'}`}
                  >
                    <div className="flex items-center min-w-0">
                      <DollarSignIcon className="w-5 h-5 flex-shrink-0" />
                      <span className={`font-medium text-sm whitespace-nowrap transition-all duration-300 ease-in-out overflow-hidden ${isMini ? 'w-0 opacity-0 max-w-0 ml-0 pointer-events-none' : 'ml-3 opacity-100 max-w-[160px]'}`}>
                        Bank
                      </span>
                      {pendingModules?.bank && (
                        <span className="w-1.5 h-1.5 bg-red-500 rounded-full ml-1.5 flex-shrink-0 shadow-[0_0_4px_rgba(239,68,68,0.6)] animate-pulse" />
                      )}
                    </div>
                    <div className={`transition-all duration-300 ease-in-out overflow-hidden flex-shrink-0 ${isMini ? 'w-0 opacity-0 max-w-0' : 'opacity-100 ml-auto'}`}>
                      <ChevronDownIcon className={`w-4 h-4 transition-transform duration-200 ${bankDropdownOpen ? 'transform rotate-180' : ''}`} />
                    </div>
                  </button>
                  <div className={`overflow-hidden transition-all duration-300 ease-in-out ${!isMini && bankDropdownOpen ? 'max-h-80 opacity-100 mt-1' : 'max-h-0 opacity-0'}`}>
                    <div className="pl-7 pr-2 space-y-1">
                      {hasPermission(currentUser, 'bank', 'view') && (
                        <button
                          onClick={() => { handleViewChange('bank-section'); }}
                          className={`w-full flex flex-row items-center py-2 px-3 rounded-md text-sm transition-colors whitespace-nowrap ${currentView === 'bank-section' ? 'text-blue-600 bg-blue-50/50 font-medium' : 'text-gray-500 hover:text-gray-900 hover:bg-gray-50'}`}
                        >
                          <BuildingIcon className="w-4 h-4 mr-2.5 flex-shrink-0" />
                          <span>Bank</span>
                        </button>
                      )}
                      {hasPermission(currentUser, 'deposit', 'view') && (
                        <button
                          onClick={() => { handleViewChange('deposit-section'); }}
                          className={`w-full flex flex-row items-center justify-between py-2 px-3 rounded-md text-sm transition-colors whitespace-nowrap ${currentView === 'deposit-section' ? 'text-blue-600 bg-blue-50/50 font-medium' : 'text-gray-500 hover:text-gray-900 hover:bg-gray-50'}`}
                        >
                          <div className="flex items-center">
                            <ArrowDownLeftIcon className="w-4 h-4 mr-2.5 flex-shrink-0" />
                            <span>Deposit</span>
                          </div>
                          {pendingModules?.deposit && (
                            <span className="w-1.5 h-1.5 bg-red-500 rounded-full flex-shrink-0 shadow-[0_0_4px_rgba(239,68,68,0.6)] animate-pulse" />
                          )}
                        </button>
                      )}
                      {hasPermission(currentUser, 'withdrawal', 'view') && (
                        <button
                          onClick={() => { handleViewChange('withdrawal-section'); }}
                          className={`w-full flex flex-row items-center justify-between py-2 px-3 rounded-md text-sm transition-colors whitespace-nowrap ${currentView === 'withdrawal-section' ? 'text-blue-600 bg-blue-50/50 font-medium' : 'text-gray-500 hover:text-gray-900 hover:bg-gray-50'}`}
                        >
                          <div className="flex items-center">
                            <ArrowUpRightIcon className="w-4 h-4 mr-2.5 flex-shrink-0" />
                            <span>Withdrawal</span>
                          </div>
                          {pendingModules?.withdrawal && (
                            <span className="w-1.5 h-1.5 bg-red-500 rounded-full flex-shrink-0 shadow-[0_0_4px_rgba(239,68,68,0.6)] animate-pulse" />
                          )}
                        </button>
                      )}
                      {hasPermission(currentUser, 'fundTransfer', 'view') && (
                        <button
                          onClick={() => { handleViewChange('fund-transfer-section'); }}
                          className={`w-full flex flex-row items-center justify-between py-2 px-3 rounded-md text-sm transition-colors whitespace-nowrap ${currentView === 'fund-transfer-section' ? 'text-blue-600 bg-blue-50/50 font-medium' : 'text-gray-500 hover:text-gray-900 hover:bg-gray-50'}`}
                        >
                          <div className="flex items-center">
                            <ArrowLeftRightIcon className="w-4 h-4 mr-2.5 flex-shrink-0" />
                            <span>Fund Transfer</span>
                          </div>
                          {pendingModules?.fundTransfer && (
                            <span className="w-1.5 h-1.5 bg-red-500 rounded-full flex-shrink-0 shadow-[0_0_4px_rgba(239,68,68,0.6)] animate-pulse" />
                          )}
                        </button>
                      )}
                      {hasPermission(currentUser, 'bankStatement', 'view') && (
                        <button
                          onClick={() => { handleViewChange('statement-section'); }}
                          className={`w-full flex flex-row items-center py-2 px-3 rounded-md text-sm transition-colors whitespace-nowrap ${currentView === 'statement-section' || currentView === 'bank-statement-section' ? 'text-blue-600 bg-blue-50/50 font-medium' : 'text-gray-500 hover:text-gray-900 hover:bg-gray-50'}`}
                        >
                          <FileTextIcon className="w-4 h-4 mr-2.5 flex-shrink-0" />
                          <span>Statement</span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* Patty Cash */}
              {(currentUser?.username === 'admin' || (currentUser?.role || '').toLowerCase().trim() === 'admin' || hasPermission(currentUser, 'pattyCash', 'view')) && (
                <button
                  onClick={() => { handleViewChange('patty-cash-section'); }}
                  title={isMini ? 'Patty Cash' : undefined}
                  className={`w-full flex items-center px-3 py-2.5 rounded-lg transition-colors duration-200 overflow-hidden ${currentView === 'patty-cash-section' ? 'bg-blue-50 text-blue-600 shadow-sm' : 'text-gray-600 hover:bg-gray-50 hover:text-gray-900'}`}
                >
                  <WalletIcon className="w-5 h-5 flex-shrink-0" />
                  <span className={`font-medium text-sm whitespace-nowrap transition-all duration-300 ease-in-out overflow-hidden ${isMini ? 'w-0 opacity-0 max-w-0 ml-0 pointer-events-none' : 'ml-3 opacity-100 max-w-[160px]'}`}>
                    Patty Cash
                  </span>
                </button>
              )}

              {/* C&F */}
              {(hasPermission(currentUser, 'cnf', 'view') || hasPermission(currentUser, 'cnfPayment', 'view')) && (
                <div>
                  <button
                    onClick={() => {
                      if (isMini) {
                        handleViewChange(hasPermission(currentUser, 'cnf', 'view') ? 'indian-cnf-section' : 'cnf-payment-section');
                      } else {
                        toggleSidebarDropdown('cnf');
                      }
                    }}
                    title={isMini ? 'C&F' : undefined}
                    className={`w-full flex items-center justify-between px-3 py-2.5 rounded-lg transition-colors duration-200 overflow-hidden ${currentView === 'indian-cnf-section' || currentView === 'bd-cnf-section' || currentView === 'cnf-payment-section' ? 'bg-blue-50 text-blue-600 shadow-sm' : 'text-gray-600 hover:bg-gray-50 hover:text-gray-900'}`}
                  >
                    <div className="flex items-center min-w-0">
                      <div className="relative">
                        <LinkIcon className="w-5 h-5 flex-shrink-0" />
                        {(pendingModules?.cnfPayment || pendingModules?.cnf) && (
                          <span className="absolute -top-1 -right-1 w-2.5 h-2.5 bg-red-500 rounded-full animate-pulse border-2 border-white" />
                        )}
                      </div>
                      <span className={`font-medium text-sm whitespace-nowrap transition-all duration-300 ease-in-out overflow-hidden ${isMini ? 'w-0 opacity-0 max-w-0 ml-0 pointer-events-none' : 'ml-3 opacity-100 max-w-[160px]'}`}>
                        C&F
                      </span>
                    </div>
                    <div className={`transition-all duration-300 ease-in-out overflow-hidden flex-shrink-0 ${isMini ? 'w-0 opacity-0 max-w-0' : 'opacity-100 ml-auto'}`}>
                      <ChevronDownIcon className={`w-4 h-4 transition-transform duration-200 ${cnfDropdownOpen ? 'transform rotate-180' : ''}`} />
                    </div>
                  </button>
                  <div className={`overflow-hidden transition-all duration-300 ease-in-out ${!isMini && cnfDropdownOpen ? 'max-h-48 opacity-100 mt-1' : 'max-h-0 opacity-0'}`}>
                    <div className="pl-7 pr-2 space-y-1">
                      {hasPermission(currentUser, 'cnf', 'view') && (
                        <>
                          <button
                            onClick={() => { handleViewChange('indian-cnf-section'); }}
                            className={`w-full flex flex-row items-center py-2 px-3 rounded-md text-sm transition-colors whitespace-nowrap ${currentView === 'indian-cnf-section' ? 'text-blue-600 bg-blue-50/50 font-medium' : 'text-gray-500 hover:text-gray-900 hover:bg-gray-50'}`}
                          >
                            <BuildingIcon className="w-4 h-4 mr-2.5 flex-shrink-0" />
                            <span>Indian C&F</span>
                          </button>
                          <button
                            onClick={() => { handleViewChange('bd-cnf-section'); }}
                            className={`w-full flex flex-row items-center py-2 px-3 rounded-md text-sm transition-colors whitespace-nowrap ${currentView === 'bd-cnf-section' ? 'text-blue-600 bg-blue-50/50 font-medium' : 'text-gray-500 hover:text-gray-900 hover:bg-gray-50'}`}
                          >
                            <BuildingIcon className="w-4 h-4 mr-2.5 flex-shrink-0" />
                            <span>BD C&F</span>
                          </button>
                        </>
                      )}
                      {hasPermission(currentUser, 'cnfPayment', 'view') && (
                        <button
                          onClick={() => { handleViewChange('cnf-payment-section'); }}
                          className={`w-full flex flex-row items-center py-2 px-3 rounded-md text-sm transition-colors whitespace-nowrap ${currentView === 'cnf-payment-section' ? 'text-blue-600 bg-blue-50/50 font-medium' : 'text-gray-500 hover:text-gray-900 hover:bg-gray-50'}`}
                        >
                          <DollarSignIcon className="w-4 h-4 mr-2.5 flex-shrink-0" />
                          <span className="flex-1 text-left">C&F Payment</span>
                          {pendingModules?.cnfPayment && (
                            <span className="w-2 h-2 rounded-full bg-red-500 animate-pulse ml-2" />
                          )}
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* IP Management */}
              {hasPermission(currentUser, 'ipManagement', 'view') && (
                <div>
                  <button
                    onClick={() => {
                      if (isMini) {
                        handleViewChange('ip-section');
                      } else {
                        toggleSidebarDropdown('ip');
                      }
                    }}
                    title={isMini ? 'IP Management' : undefined}
                    className={`w-full flex items-center justify-between px-3 py-2.5 rounded-lg transition-colors duration-200 overflow-hidden ${currentView === 'ip-section' ? 'bg-blue-50 text-blue-600 shadow-sm' : 'text-gray-600 hover:bg-gray-50 hover:text-gray-900'}`}
                  >
                    <div className="flex items-center min-w-0">
                      <BoxIcon className="w-5 h-5 flex-shrink-0" />
                      <span className={`font-medium text-sm whitespace-nowrap transition-all duration-300 ease-in-out overflow-hidden ${isMini ? 'w-0 opacity-0 max-w-0 ml-0 pointer-events-none' : 'ml-3 opacity-100 max-w-[160px]'}`}>
                        IP
                      </span>
                    </div>
                    <div className={`transition-all duration-300 ease-in-out overflow-hidden flex-shrink-0 ${isMini ? 'w-0 opacity-0 max-w-0' : 'opacity-100 ml-auto'}`}>
                      <ChevronDownIcon className={`w-4 h-4 transition-transform duration-200 ${ipDropdownOpen ? 'transform rotate-180' : ''}`} />
                    </div>
                  </button>
                  <div className={`overflow-hidden transition-all duration-300 ease-in-out ${!isMini && ipDropdownOpen ? 'max-h-48 opacity-100 mt-1' : 'max-h-0 opacity-0'}`}>
                    <div className="pl-7 pr-2 space-y-1">
                      <button
                        onClick={() => { handleViewChange('ip-section'); }}
                        className={`w-full flex flex-row items-center py-2 px-3 rounded-md text-sm transition-colors whitespace-nowrap ${currentView === 'ip-section' ? 'text-blue-600 bg-blue-50/50 font-medium' : 'text-gray-500 hover:text-gray-900 hover:bg-gray-55'}`}
                      >
                        <BoxIcon className="w-4 h-4 mr-2.5 flex-shrink-0" />
                        <span>Create IP</span>
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* PI / Packing / TR */}
              {(hasPermission(currentUser, 'pi', 'view') || hasPermission(currentUser, 'packingList', 'view') || hasPermission(currentUser, 'trSetup', 'view')) && (
                <div>
                  <button
                    onClick={() => {
                      if (isMini) {
                        handleViewChange('pi-section');
                      } else {
                        toggleSidebarDropdown('pi');
                      }
                    }}
                    title={isMini ? 'Proforma Invoice' : undefined}
                    className={`w-full flex items-center justify-between px-3 py-2.5 rounded-lg transition-colors duration-200 overflow-hidden ${['pi-section', 'packing-list-section', 'tr-setup-section'].includes(currentView) ? 'bg-blue-50 text-blue-600 shadow-sm' : 'text-gray-600 hover:bg-gray-50 hover:text-gray-900'}`}
                  >
                    <div className="flex items-center min-w-0">
                      <FileTextIcon className="w-5 h-5 flex-shrink-0" />
                      <span className={`font-medium text-sm whitespace-nowrap transition-all duration-300 ease-in-out overflow-hidden ${isMini ? 'w-0 opacity-0 max-w-0 ml-0 pointer-events-none' : 'ml-3 opacity-100 max-w-[160px]'}`}>
                        Proforma Invoice
                      </span>
                    </div>
                    <div className={`transition-all duration-300 ease-in-out overflow-hidden flex-shrink-0 ${isMini ? 'w-0 opacity-0 max-w-0' : 'opacity-100 ml-auto'}`}>
                      <ChevronDownIcon className={`w-4 h-4 transition-transform duration-200 ${piDropdownOpen ? 'transform rotate-180' : ''}`} />
                    </div>
                  </button>
                  <div className={`overflow-hidden transition-all duration-300 ease-in-out ${!isMini && piDropdownOpen ? 'max-h-64 opacity-100 mt-1' : 'max-h-0 opacity-0'}`}>
                    <div className="pl-7 pr-2 space-y-1">
                      {hasPermission(currentUser, 'pi', 'view') && (
                        <button
                          onClick={() => { handleViewChange('pi-section'); }}
                          className={`w-full flex flex-row items-center py-2 px-3 rounded-md text-sm transition-colors whitespace-nowrap ${currentView === 'pi-section' ? 'text-blue-600 bg-blue-50/50 font-medium' : 'text-gray-500 hover:text-gray-900 hover:bg-gray-55'}`}
                        >
                          <FileTextIcon className="w-4 h-4 mr-2.5 flex-shrink-0" />
                          <span>Proforma Invoice</span>
                        </button>
                      )}
                      {hasPermission(currentUser, 'packingList', 'view') && (
                        <button
                          onClick={() => { handleViewChange('packing-list-section'); }}
                          className={`w-full flex flex-row items-center py-2 px-3 rounded-md text-sm transition-colors whitespace-nowrap ${currentView === 'packing-list-section' ? 'text-blue-600 bg-blue-50/50 font-medium' : 'text-gray-500 hover:text-gray-900 hover:bg-gray-55'}`}
                        >
                          <ClipboardIcon className="w-4 h-4 mr-2.5 flex-shrink-0" />
                          <span>Packing List</span>
                        </button>
                      )}
                      {hasPermission(currentUser, 'trSetup', 'view') && (
                        <button
                          onClick={() => { handleViewChange('tr-setup-section'); }}
                          className={`w-full flex flex-row items-center py-2 px-3 rounded-md text-sm transition-colors whitespace-nowrap ${currentView === 'tr-setup-section' ? 'text-blue-600 bg-blue-50/50 font-medium' : 'text-gray-500 hover:text-gray-900 hover:bg-gray-55'}`}
                        >
                          <SettingsIcon className="w-4 h-4 mr-2.5 flex-shrink-0" />
                          <span>TR Setup</span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* Insurance */}
              {(hasPermission(currentUser, 'insurance', 'view') || hasPermission(currentUser, 'insurancePayment', 'view')) && (
                <div>
                  <button
                    onClick={() => {
                      if (isMini) {
                        handleViewChange('insurance-section');
                      } else {
                        toggleSidebarDropdown('insurance');
                      }
                    }}
                    title={isMini ? 'Insurance' : undefined}
                    className={`w-full flex items-center justify-between px-3 py-2.5 rounded-lg transition-colors duration-200 overflow-hidden ${currentView === 'insurance-section' || currentView === 'insurance-payment-section' ? 'bg-blue-50 text-blue-600 shadow-sm' : 'text-gray-600 hover:bg-gray-50 hover:text-gray-900'}`}
                  >
                    <div className="flex items-center min-w-0">
                      <div className="relative flex-shrink-0">
                        <ShieldIcon className="w-5 h-5 flex-shrink-0" />
                        {(pendingModules?.insurancePayment || pendingModules?.insurance) && (
                          <span className="absolute -top-0.5 -right-0.5 w-2 h-2 bg-red-500 rounded-full shadow-[0_0_4px_rgba(239,68,68,0.6)] animate-pulse" />
                        )}
                      </div>
                      <span className={`font-medium text-sm whitespace-nowrap transition-all duration-300 ease-in-out overflow-hidden ${isMini ? 'w-0 opacity-0 max-w-0 ml-0 pointer-events-none' : 'ml-3 opacity-100 max-w-[160px]'}`}>
                        Insurance
                      </span>
                    </div>
                    <div className={`transition-all duration-300 ease-in-out overflow-hidden flex-shrink-0 ${isMini ? 'w-0 opacity-0 max-w-0' : 'opacity-100 ml-auto'}`}>
                      <ChevronDownIcon className={`w-4 h-4 transition-transform duration-200 ${insuranceDropdownOpen ? 'transform rotate-180' : ''}`} />
                    </div>
                  </button>
                  <div className={`overflow-hidden transition-all duration-300 ease-in-out ${!isMini && insuranceDropdownOpen ? 'max-h-48 opacity-100 mt-1' : 'max-h-0 opacity-0'}`}>
                    <div className="pl-7 pr-2 space-y-1">
                      {hasPermission(currentUser, 'insurance', 'view') && (
                        <button
                          onClick={() => { handleViewChange('insurance-section'); }}
                          className={`w-full flex flex-row items-center py-2 px-3 rounded-md text-sm transition-colors whitespace-nowrap ${currentView === 'insurance-section' ? 'text-blue-600 bg-blue-50/50 font-medium' : 'text-gray-500 hover:text-gray-900 hover:bg-gray-55'}`}
                        >
                          <ShieldIcon className="w-4 h-4 mr-2.5 flex-shrink-0" />
                          <span>Insurance</span>
                        </button>
                      )}
                      {hasPermission(currentUser, 'insurancePayment', 'view') && (
                        <button
                          onClick={() => { handleViewChange('insurance-payment-section'); }}
                          className={`w-full flex flex-row items-center justify-between py-2 px-3 rounded-md text-sm transition-colors whitespace-nowrap ${currentView === 'insurance-payment-section' ? 'text-blue-600 bg-blue-50/50 font-medium' : 'text-gray-500 hover:text-gray-900 hover:bg-gray-55'}`}
                        >
                          <div className="flex items-center">
                            <DollarSignIcon className="w-4 h-4 mr-2.5 flex-shrink-0" />
                            <span>Insurance Payment</span>
                          </div>
                          {pendingModules?.insurancePayment && (
                            <span className="w-1.5 h-1.5 bg-red-500 rounded-full flex-shrink-0 shadow-[0_0_4px_rgba(239,68,68,0.6)] animate-pulse" />
                          )}
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* LC Management */}
              {(hasPermission(currentUser, 'lcManagement', 'view') || hasPermission(currentUser, 'lcGp', 'view') || hasPermission(currentUser, 'lcExpense', 'view') || hasPermission(currentUser, 'marginReturn', 'view') || hasPermission(currentUser, 'lcReceive', 'view')) && (
                <div>
                  <button
                    onClick={() => {
                      if (isMini) {
                        handleViewChange('lc-management-section');
                      } else {
                        toggleSidebarDropdown('lc');
                      }
                    }}
                    title={isMini ? 'LC Management' : undefined}
                    className={`w-full flex items-center justify-between px-3 py-2.5 rounded-lg transition-colors duration-200 overflow-hidden ${['lc-management-section', 'lc-gp-section', 'lc-entry-section', 'lc-expense-section', 'margin-return-section'].includes(currentView) ? 'bg-blue-50 text-blue-600 shadow-sm' : 'text-gray-600 hover:bg-gray-50 hover:text-gray-900'}`}
                  >
                    <div className="flex items-center min-w-0">
                      <div className="relative flex-shrink-0">
                        <LCManagerIcon className="w-5 h-5 flex-shrink-0" />
                        {pendingModules.lc && (
                          <span className="absolute -top-0.5 -right-0.5 w-2 h-2 bg-red-500 rounded-full shadow-[0_0_4px_rgba(239,68,68,0.6)] animate-pulse" />
                        )}
                      </div>
                      <span className={`font-medium text-sm whitespace-nowrap transition-all duration-300 ease-in-out overflow-hidden ${isMini ? 'w-0 opacity-0 max-w-0 ml-0 pointer-events-none' : 'ml-3 opacity-100 max-w-[160px]'}`}>
                        LC Management
                      </span>
                    </div>
                    <div className={`transition-all duration-300 ease-in-out overflow-hidden flex-shrink-0 ${isMini ? 'w-0 opacity-0 max-w-0' : 'opacity-100 ml-auto'}`}>
                      <ChevronDownIcon className={`w-4 h-4 transition-transform duration-200 ${lcDropdownOpen ? 'transform rotate-180' : ''}`} />
                    </div>
                  </button>
                  {lcDropdownOpen && !isMini && (
                    <div className="pl-7 pr-2 space-y-1 mt-1 transition-all duration-300">
                      {hasPermission(currentUser, 'lcManagement', 'view') && (
                        <button
                          onClick={() => { handleViewChange('lc-management-section'); }}
                          className={`w-full flex flex-row items-center py-2 px-3 rounded-md text-sm transition-colors whitespace-nowrap ${currentView === 'lc-management-section' ? 'text-blue-600 bg-blue-50/50 font-medium' : 'text-gray-500 hover:text-gray-900 hover:bg-gray-55'}`}
                        >
                          <LCManagerIcon className="w-4 h-4 mr-2.5 flex-shrink-0" />
                          <span>LC Open</span>
                        </button>
                      )}
                      {hasPermission(currentUser, 'lcGp', 'view') && (
                        <button
                          onClick={() => { handleViewChange('lc-gp-section'); }}
                          className={`w-full flex flex-row items-center py-2 px-3 rounded-md text-sm transition-colors whitespace-nowrap ${currentView === 'lc-gp-section' ? 'text-blue-600 bg-blue-50/50 font-medium' : 'text-gray-500 hover:text-gray-900 hover:bg-gray-55'}`}
                        >
                          <LayoutIcon className="w-4 h-4 mr-2.5 flex-shrink-0" />
                          <span>LC G.P</span>
                        </button>
                      )}
                      {hasPermission(currentUser, 'lcExpense', 'view') && (
                        <button
                          onClick={() => { handleViewChange('lc-expense-section'); }}
                          className={`w-full flex flex-row items-center py-2 px-3 rounded-md text-sm transition-colors whitespace-nowrap ${currentView === 'lc-expense-section' ? 'text-blue-600 bg-blue-50/50 font-medium' : 'text-gray-500 hover:text-gray-900 hover:bg-gray-55'}`}
                        >
                          <DollarSignIcon className="w-4 h-4 mr-2.5 flex-shrink-0" />
                          <span>LC Expense</span>
                        </button>
                      )}
                      {hasPermission(currentUser, 'marginReturn', 'view') && (
                        <button
                          onClick={() => { handleViewChange('margin-return-section'); }}
                          className={`w-full flex flex-row items-center py-2 px-3 rounded-md text-sm transition-colors whitespace-nowrap ${currentView === 'margin-return-section' ? 'text-blue-600 bg-blue-50/50 font-medium' : 'text-gray-500 hover:text-gray-900 hover:bg-gray-55'}`}
                        >
                          <RotateCcwIcon className="w-4 h-4 mr-2.5 flex-shrink-0" />
                          <span>Margin Return</span>
                        </button>
                      )}
                      {hasPermission(currentUser, 'lcReceive', 'view') && (
                        <button
                          onClick={() => { handleViewChange('lc-entry-section'); }}
                          className={`w-full flex items-center justify-between py-2 px-3 rounded-md text-sm transition-colors whitespace-nowrap ${currentView === 'lc-entry-section' ? 'text-blue-600 bg-blue-50/50 font-medium' : 'text-gray-500 hover:text-gray-900 hover:bg-gray-55'}`}
                        >
                          <div className="flex items-center">
                            <FileTextIcon className="w-4 h-4 mr-2.5 flex-shrink-0" />
                            <span>LC Receive</span>
                          </div>
                          {pendingModules.lcReceive && <span className="w-1.5 h-1.5 bg-red-500 rounded-full flex-shrink-0 shadow-[0_0_4px_rgba(239,68,68,0.6)] animate-pulse" />}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Stock */}
              {(hasPermission(currentUser, 'stock', 'view') || hasPermission(currentUser, 'product', 'view') || hasPermission(currentUser, 'warehouse', 'view') || hasPermission(currentUser, 'transfer', 'view')) && (
                <div>
                  <button
                    onClick={() => {
                      if (isMini) {
                        handleViewChange('stock-section');
                      } else {
                        toggleSidebarDropdown('stock');
                      }
                    }}
                    title={isMini ? 'Stock' : undefined}
                    className={`w-full flex items-center justify-between px-3 py-2.5 rounded-lg transition-colors duration-200 overflow-hidden ${currentView.includes('stock') || currentView === 'products-section' || currentView === 'warehouse-section' || currentView === 'damage-section' || currentView === 'transfer-section' ? 'bg-blue-50 text-blue-600 shadow-sm' : 'text-gray-600 hover:bg-gray-50 hover:text-gray-900'}`}
                  >
                    <div className="flex items-center min-w-0">
                      <div className="relative flex-shrink-0">
                        <ShoppingCartIcon className="w-5 h-5 flex-shrink-0" />
                        {pendingModules.stock && (
                          <span className="absolute -top-0.5 -right-0.5 w-2 h-2 bg-red-500 rounded-full shadow-[0_0_4px_rgba(239,68,68,0.6)] animate-pulse" />
                        )}
                      </div>
                      <span className={`font-medium text-sm whitespace-nowrap transition-all duration-300 ease-in-out overflow-hidden ${isMini ? 'w-0 opacity-0 max-w-0 ml-0 pointer-events-none' : 'ml-3 opacity-100 max-w-[160px]'}`}>
                        Stock
                      </span>
                    </div>
                    <div className={`transition-all duration-300 ease-in-out overflow-hidden flex-shrink-0 ${isMini ? 'w-0 opacity-0 max-w-0' : 'opacity-100 ml-auto'}`}>
                      <ChevronDownIcon className={`w-4 h-4 transition-transform duration-200 ${stockDropdownOpen ? 'transform rotate-180' : ''}`} />
                    </div>
                  </button>
                  <div className={`overflow-hidden transition-all duration-300 ease-in-out ${!isMini && stockDropdownOpen ? 'max-h-64 opacity-100 mt-1' : 'max-h-0 opacity-0'}`}>
                    <div className="pl-7 pr-2 space-y-1">
                      {hasPermission(currentUser, 'product', 'view') && (
                        <button
                          onClick={() => { handleViewChange('products-section'); }}
                          className={`w-full flex flex-row items-center py-2 px-3 rounded-md text-sm transition-colors whitespace-nowrap ${currentView === 'products-section' ? 'text-blue-600 bg-blue-50/50 font-medium' : 'text-gray-500 hover:text-gray-900 hover:bg-gray-55'}`}
                        >
                          <VegetableIcon className="w-4 h-4 mr-2.5 flex-shrink-0" />
                          <span>Product</span>
                        </button>
                      )}
                      {hasPermission(currentUser, 'stock', 'view') && (
                        <button
                          onClick={() => { handleViewChange('stock-section'); }}
                          className={`w-full flex items-center justify-between py-2 px-3 rounded-md text-sm transition-colors whitespace-nowrap ${currentView === 'stock-section' ? 'text-blue-600 bg-blue-50/50 font-medium' : 'text-gray-500 hover:text-gray-900 hover:bg-gray-55'}`}
                        >
                          <div className="flex items-center">
                            <BarChartIcon className="w-4 h-4 mr-2.5 flex-shrink-0" />
                            <span>Stock Management</span>
                          </div>
                          {pendingModules.stockManagement && <span className="w-1.5 h-1.5 bg-red-500 rounded-full flex-shrink-0 shadow-[0_0_4px_rgba(239,68,68,0.6)] animate-pulse" />}
                        </button>
                      )}
                      {hasPermission(currentUser, 'warehouse', 'view') && (
                        <>
                          <button
                            onClick={() => { handleViewChange('warehouse-section'); }}
                            className={`w-full flex flex-row items-center py-2 px-3 rounded-md text-sm transition-colors whitespace-nowrap ${currentView === 'warehouse-section' ? 'text-blue-600 bg-blue-50/50 font-medium' : 'text-gray-500 hover:text-gray-900 hover:bg-gray-55'}`}
                          >
                            <HomeIcon className="w-4 h-4 mr-2.5 flex-shrink-0" />
                            <span>Warehouse</span>
                          </button>
                          <button
                            onClick={() => { handleViewChange('damage-section'); }}
                            className={`w-full flex flex-row items-center py-2 px-3 rounded-md text-sm transition-colors whitespace-nowrap ${currentView === 'damage-section' ? 'text-blue-600 bg-blue-50/50 font-medium' : 'text-gray-500 hover:text-gray-900 hover:bg-gray-55'}`}
                          >
                            <TrashIcon className="w-4 h-4 mr-2.5 flex-shrink-0" />
                            <span>Damage</span>
                          </button>
                        </>
                      )}
                      {(hasPermission(currentUser, 'transfer', 'view') || hasPermission(currentUser, 'stock', 'view') || hasPermission(currentUser, 'warehouse', 'view')) && (
                        <button
                          onClick={() => { handleViewChange('transfer-section'); }}
                          className={`w-full flex items-center justify-between py-2 px-3 rounded-md text-sm transition-colors whitespace-nowrap ${currentView === 'transfer-section' ? 'text-blue-600 bg-blue-50/50 font-medium' : 'text-gray-500 hover:text-gray-900 hover:bg-gray-55'}`}
                        >
                          <div className="flex items-center">
                            <TransferIcon className="w-4 h-4 mr-2.5 flex-shrink-0" />
                            <span>Transfer</span>
                          </div>
                          {pendingModules.transfer && <span className="w-1.5 h-1.5 bg-red-500 rounded-full flex-shrink-0 shadow-[0_0_4px_rgba(239,68,68,0.6)] animate-pulse" />}
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* CRM */}
              {hasPermission(currentUser, 'customer', 'view') && (
                <div>
                  <button
                    onClick={() => {
                      if (isMini) {
                        handleViewChange('customer-section');
                      } else {
                        toggleSidebarDropdown('crm');
                      }
                    }}
                    title={isMini ? 'CRM' : undefined}
                    className={`w-full flex items-center justify-between px-3 py-2.5 rounded-lg transition-colors duration-200 overflow-hidden ${currentView === 'customer-section' ? 'bg-blue-50 text-blue-600 shadow-sm' : 'text-gray-600 hover:bg-gray-50 hover:text-gray-900'}`}
                  >
                    <div className="flex items-center min-w-0">
                      <div className="relative flex-shrink-0">
                        <UsersIcon className="w-5 h-5 flex-shrink-0" />
                        {pendingModules?.crm && (
                          <span className="absolute -top-0.5 -right-0.5 w-2 h-2 bg-red-500 rounded-full shadow-[0_0_4px_rgba(239,68,68,0.6)] animate-pulse" />
                        )}
                      </div>
                      <span className={`font-medium text-sm whitespace-nowrap transition-all duration-300 ease-in-out overflow-hidden ${isMini ? 'w-0 opacity-0 max-w-0 ml-0 pointer-events-none' : 'ml-3 opacity-100 max-w-[160px]'}`}>
                        CRM
                      </span>
                    </div>
                    <div className={`transition-all duration-300 ease-in-out overflow-hidden flex-shrink-0 ${isMini ? 'w-0 opacity-0 max-w-0' : 'opacity-100 ml-auto'}`}>
                      <ChevronDownIcon className={`w-4 h-4 transition-transform duration-200 ${crmDropdownOpen ? 'transform rotate-180' : ''}`} />
                    </div>
                  </button>
                  {crmDropdownOpen && !isMini && (
                    <div className="pl-7 pr-2 space-y-1 mt-1 transition-all duration-300">
                      <button
                        onClick={() => { handleViewChange('customer-section'); }}
                        className={`w-full flex flex-row items-center py-2 px-3 rounded-md text-sm transition-colors whitespace-nowrap ${currentView === 'customer-section' ? 'text-blue-600 bg-blue-50/50 font-medium' : 'text-gray-500 hover:text-gray-900 hover:bg-gray-55'}`}
                      >
                        <UsersIcon className="w-4 h-4 mr-2.5 flex-shrink-0" />
                        <span>Customer</span>
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Collection & Pay */}
              {(hasPermission(currentUser, 'paymentCollection', 'view') || hasPermission(currentUser, 'payToCustomer', 'view')) && (
                <div>
                  <button
                    onClick={() => {
                      if (isMini) {
                        handleViewChange(hasPermission(currentUser, 'paymentCollection', 'view') ? 'payment-collection-section' : 'pay-to-customer-section');
                      } else {
                        toggleSidebarDropdown('collectionPayment');
                      }
                    }}
                    title={isMini ? 'Collection & Pay' : undefined}
                    className={`w-full flex items-center justify-between px-3 py-2.5 rounded-lg transition-colors duration-200 overflow-hidden ${currentView === 'payment-collection-section' || currentView === 'pay-to-customer-section' ? 'bg-blue-50 text-blue-600 shadow-sm' : 'text-gray-600 hover:bg-gray-50 hover:text-gray-900'}`}
                  >
                    <div className="flex items-center min-w-0">
                      <div className="relative flex-shrink-0">
                        <DollarSignIcon className="w-5 h-5 flex-shrink-0" />
                        {(pendingModules?.paymentCollection || pendingModules?.payToCustomer) && (
                          <span className="absolute -top-0.5 -right-0.5 w-2 h-2 bg-red-500 rounded-full shadow-[0_0_4px_rgba(239,68,68,0.6)] animate-pulse" />
                        )}
                      </div>
                      <span className={`font-medium text-sm whitespace-nowrap transition-all duration-300 ease-in-out overflow-hidden ${isMini ? 'w-0 opacity-0 max-w-0 ml-0 pointer-events-none' : 'ml-3 opacity-100 max-w-[160px]'}`}>
                        Collection & Pay
                      </span>
                    </div>
                    <div className={`transition-all duration-300 ease-in-out overflow-hidden flex-shrink-0 ${isMini ? 'w-0 opacity-0 max-w-0' : 'opacity-100 ml-auto'}`}>
                      <ChevronDownIcon className={`w-4 h-4 transition-transform duration-200 ${collectionPaymentDropdownOpen ? 'transform rotate-180' : ''}`} />
                    </div>
                  </button>
                  <div className={`overflow-hidden transition-all duration-300 ease-in-out ${!isMini && collectionPaymentDropdownOpen ? 'max-h-64 opacity-100 mt-1' : 'max-h-0 opacity-0'}`}>
                    <div className="pl-7 pr-2 space-y-1">
                      {hasPermission(currentUser, 'paymentCollection', 'view') && (
                        <button
                          onClick={() => { handleViewChange('payment-collection-section'); }}
                          className={`w-full flex items-center justify-between py-2 px-3 rounded-md text-sm transition-colors whitespace-nowrap ${currentView === 'payment-collection-section' ? 'text-blue-600 bg-blue-50/50 font-medium' : 'text-gray-500 hover:text-gray-900 hover:bg-gray-55'}`}
                        >
                          <div className="flex items-center">
                            <DollarSignIcon className="w-4 h-4 mr-2.5 flex-shrink-0" />
                            <span>Payment Collection</span>
                          </div>
                          {pendingModules?.paymentCollection && <span className="w-1.5 h-1.5 bg-red-500 rounded-full flex-shrink-0 shadow-[0_0_4px_rgba(239,68,68,0.6)] animate-pulse" />}
                        </button>
                      )}
                      {hasPermission(currentUser, 'payToCustomer', 'view') && (
                        <button
                          onClick={() => { handleViewChange('pay-to-customer-section'); }}
                          className={`w-full flex items-center justify-between py-2 px-3 rounded-md text-sm transition-colors whitespace-nowrap ${currentView === 'pay-to-customer-section' ? 'text-blue-600 bg-blue-50/50 font-medium' : 'text-gray-500 hover:text-gray-900 hover:bg-gray-55'}`}
                        >
                          <div className="flex items-center">
                            <DollarSignIcon className="w-4 h-4 mr-2.5 flex-shrink-0" />
                            <span>Pay To Customer</span>
                          </div>
                          {pendingModules?.payToCustomer && <span className="w-1.5 h-1.5 bg-red-500 rounded-full flex-shrink-0 shadow-[0_0_4px_rgba(239,68,68,0.6)] animate-pulse" />}
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* Purchase */}
              {(hasPermission(currentUser, 'purchase', 'view') || hasPermission(currentUser, 'purchaseReceive', 'view') || (currentUser?.role || '').toLowerCase().trim() === 'admin' || currentUser?.username === 'admin') && (
                <div>
                  <button
                    onClick={() => {
                      if (isMini) {
                        handleViewChange(hasPermission(currentUser, 'purchase', 'view') ? 'purchase-sale-section' : 'purchase-receive-sale-section');
                      } else {
                        toggleSidebarDropdown('purchase');
                      }
                    }}
                    title={isMini ? 'Purchase' : undefined}
                    className={`w-full flex items-center justify-between px-3 py-2.5 rounded-lg transition-colors duration-200 overflow-hidden ${['purchase-section', 'purchase-sale-section', 'purchase-receive-sale-section', 'lc-purchase-section', 'deal-receive-section'].includes(currentView) ? 'bg-blue-50 text-blue-600 shadow-sm' : 'text-gray-600 hover:bg-gray-50 hover:text-gray-900'}`}
                  >
                    <div className="flex items-center min-w-0">
                      <div className="relative flex-shrink-0">
                        <ShoppingBagIcon className="w-5 h-5 flex-shrink-0" />
                        {(pendingModules?.purchase || pendingModules?.purchaseReceive) && (
                          <span className="absolute -top-0.5 -right-0.5 w-2 h-2 bg-red-500 rounded-full shadow-[0_0_4px_rgba(239,68,68,0.6)] animate-pulse" />
                        )}
                      </div>
                      <span className={`font-medium text-sm whitespace-nowrap transition-all duration-300 ease-in-out overflow-hidden ${isMini ? 'w-0 opacity-0 max-w-0 ml-0 pointer-events-none' : 'ml-3 opacity-100 max-w-[160px]'}`}>
                        Purchase
                      </span>
                    </div>
                    <div className={`transition-all duration-300 ease-in-out overflow-hidden flex-shrink-0 ${isMini ? 'w-0 opacity-0 max-w-0' : 'opacity-100 ml-auto'}`}>
                      <ChevronDownIcon className={`w-4 h-4 transition-transform duration-200 ${purchaseDropdownOpen ? 'transform rotate-180' : ''}`} />
                    </div>
                  </button>
                  <div className={`overflow-hidden transition-all duration-300 ease-in-out ${!isMini && purchaseDropdownOpen ? 'max-h-64 opacity-100 mt-1' : 'max-h-0 opacity-0'}`}>
                    <div className="pl-7 pr-2 space-y-1">
                      {hasPermission(currentUser, 'lcPurchase', 'view') && (
                        <button
                          onClick={() => { handleViewChange('lc-purchase-section'); }}
                          className={`w-full flex items-center justify-between py-2 px-3 rounded-md text-sm transition-colors whitespace-nowrap ${currentView === 'lc-purchase-section' ? 'text-blue-600 bg-blue-50/50 font-medium' : 'text-gray-500 hover:text-gray-900 hover:bg-gray-55'}`}
                        >
                          <div className="flex items-center">
                            <BoxIcon className="w-4 h-4 mr-2.5 flex-shrink-0" />
                            <span>Purchase Deal</span>
                          </div>
                        </button>
                      )}
                      {hasPermission(currentUser, 'dealReceive', 'view') && (
                        <button
                          onClick={() => { handleViewChange('deal-receive-section'); }}
                          className={`w-full flex items-center justify-between py-2 px-3 rounded-md text-sm transition-colors whitespace-nowrap ${currentView === 'deal-receive-section' ? 'text-blue-600 bg-blue-50/50 font-medium' : 'text-gray-500 hover:text-gray-900 hover:bg-gray-55'}`}
                        >
                          <div className="flex items-center">
                            <TruckIcon className="w-4 h-4 mr-2.5 flex-shrink-0" />
                            <span>Deal Receive</span>
                          </div>
                        </button>
                      )}
                      {hasPermission(currentUser, 'purchase', 'view') && (
                        <button
                          onClick={() => { handleViewChange('purchase-sale-section'); }}
                          className={`w-full flex items-center justify-between py-2 px-3 rounded-md text-sm transition-colors whitespace-nowrap ${currentView === 'purchase-sale-section' || currentView === 'purchase-section' ? 'text-blue-600 bg-blue-50/50 font-medium' : 'text-gray-500 hover:text-gray-900 hover:bg-gray-55'}`}
                        >
                          <div className="flex items-center">
                            <BoxIcon className="w-4 h-4 mr-2.5 flex-shrink-0" />
                            <span>Local Purchase</span>
                          </div>
                          {pendingModules?.purchase && <span className="w-1.5 h-1.5 bg-red-500 rounded-full flex-shrink-0 shadow-[0_0_4px_rgba(239,68,68,0.6)] animate-pulse" />}
                        </button>
                      )}
                      {(hasPermission(currentUser, 'purchaseReceive', 'view') || hasPermission(currentUser, 'purchase', 'view')) && (
                        <button
                          onClick={() => { handleViewChange('purchase-receive-sale-section'); }}
                          className={`w-full flex items-center justify-between py-2 px-3 rounded-md text-sm transition-colors whitespace-nowrap ${currentView === 'purchase-receive-sale-section' ? 'text-blue-600 bg-blue-50/50 font-medium' : 'text-gray-500 hover:text-gray-900 hover:bg-gray-55'}`}
                        >
                          <div className="flex items-center">
                            <BoxIcon className="w-4 h-4 mr-2.5 flex-shrink-0" />
                            <span>Purchase Receive</span>
                          </div>
                          {pendingModules?.purchaseReceive && <span className="w-1.5 h-1.5 bg-red-500 rounded-full flex-shrink-0 shadow-[0_0_4px_rgba(239,68,68,0.6)] animate-pulse" />}
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* Sale */}
              {(hasPermission(currentUser, 'sales', 'view') || hasPermission(currentUser, 'borderSale', 'view') || hasPermission(currentUser, 'order', 'view') || hasPermission(currentUser, 'returnProduct', 'view')) && (
                <div>
                  <button
                    onClick={() => {
                      if (isMini) {
                        handleViewChange(hasPermission(currentUser, 'sales', 'view') ? 'general-sale-section' : hasPermission(currentUser, 'borderSale', 'view') ? 'border-sale-section' : 'order-sale-section');
                      } else {
                        toggleSidebarDropdown('sale');
                      }
                    }}
                    title={isMini ? 'Sale' : undefined}
                    className={`w-full flex items-center justify-between px-3 py-2.5 rounded-lg transition-colors duration-200 overflow-hidden ${['order-sale-section', 'general-sale-section', 'border-sale-section', 'return-product-section'].includes(currentView) ? 'bg-blue-50 text-blue-600 shadow-sm' : 'text-gray-600 hover:bg-gray-50 hover:text-gray-900'}`}
                  >
                    <div className="flex items-center min-w-0">
                      <div className="relative flex-shrink-0">
                        <ReceiptIcon className="w-5 h-5 flex-shrink-0" />
                        {pendingModules.sale && (
                          <span className="absolute -top-0.5 -right-0.5 w-2 h-2 bg-red-500 rounded-full shadow-[0_0_4px_rgba(239,68,68,0.6)] animate-pulse" />
                        )}
                      </div>
                      <span className={`font-medium text-sm whitespace-nowrap transition-all duration-300 ease-in-out overflow-hidden ${isMini ? 'w-0 opacity-0 max-w-0 ml-0 pointer-events-none' : 'ml-3 opacity-100 max-w-[160px]'}`}>
                        Sale
                      </span>
                    </div>
                    <div className={`transition-all duration-300 ease-in-out overflow-hidden flex-shrink-0 ${isMini ? 'w-0 opacity-0 max-w-0' : 'opacity-100 ml-auto'}`}>
                      <ChevronDownIcon className={`w-4 h-4 transition-transform duration-200 ${saleDropdownOpen ? 'transform rotate-180' : ''}`} />
                    </div>
                  </button>
                  <div className={`overflow-hidden transition-all duration-300 ease-in-out ${!isMini && saleDropdownOpen ? 'max-h-64 opacity-100 mt-1' : 'max-h-0 opacity-0'}`}>
                    <div className="pl-7 pr-2 space-y-1">
                      {hasPermission(currentUser, 'order', 'view') && (
                        <button
                          onClick={() => { handleViewChange('order-sale-section'); }}
                          className={`w-full flex items-center justify-between py-2 px-3 rounded-md text-sm transition-colors whitespace-nowrap ${currentView === 'order-sale-section' ? 'text-blue-600 bg-blue-50/50 font-medium' : 'text-gray-500 hover:text-gray-900 hover:bg-gray-55'}`}
                        >
                          <div className="flex items-center">
                            <ShoppingCartIcon className="w-4 h-4 mr-2.5 flex-shrink-0" />
                            <span>Order</span>
                          </div>
                          {pendingModules.order && <span className="w-1.5 h-1.5 bg-red-500 rounded-full flex-shrink-0 shadow-[0_0_4px_rgba(239,68,68,0.6)] animate-pulse" />}
                        </button>
                      )}
                      {hasPermission(currentUser, 'sales', 'view') && (
                        <button
                          onClick={() => { handleViewChange('general-sale-section'); }}
                          className={`w-full flex items-center justify-between py-2 px-3 rounded-md text-sm transition-colors whitespace-nowrap ${currentView === 'general-sale-section' ? 'text-blue-600 bg-blue-50/50 font-medium' : 'text-gray-500 hover:text-gray-900 hover:bg-gray-55'}`}
                        >
                          <div className="flex items-center">
                            <DollarSignIcon className="w-4 h-4 mr-2.5 flex-shrink-0" />
                            <span>General Sale</span>
                          </div>
                          {pendingModules.generalSale && <span className="w-1.5 h-1.5 bg-red-500 rounded-full flex-shrink-0 shadow-[0_0_4px_rgba(239,68,68,0.6)] animate-pulse" />}
                        </button>
                      )}
                      {hasPermission(currentUser, 'borderSale', 'view') && (
                        <button
                          onClick={() => { handleViewChange('border-sale-section'); }}
                          className={`w-full flex items-center justify-between py-2 px-3 rounded-md text-sm transition-colors whitespace-nowrap ${currentView === 'border-sale-section' ? 'text-blue-600 bg-blue-50/50 font-medium' : 'text-gray-500 hover:text-gray-900 hover:bg-gray-55'}`}
                        >
                          <div className="flex items-center">
                            <TrendingUpIcon className="w-4 h-4 mr-2.5 flex-shrink-0" />
                            <span>Border Sale</span>
                          </div>
                          {pendingModules.borderSale && <span className="w-1.5 h-1.5 bg-red-500 rounded-full flex-shrink-0 shadow-[0_0_4px_rgba(239,68,68,0.6)] animate-pulse" />}
                        </button>
                      )}
                      {hasPermission(currentUser, 'returnProduct', 'view') && (
                        <button
                          onClick={() => { handleViewChange('return-product-section'); }}
                          className={`w-full flex flex-row items-center py-2 px-3 rounded-md text-sm transition-colors whitespace-nowrap ${currentView === 'return-product-section' ? 'text-blue-600 bg-blue-50/50 font-medium' : 'text-gray-500 hover:text-gray-900 hover:bg-gray-55'}`}
                        >
                          <RotateCcwIcon className="w-4 h-4 mr-2.5 flex-shrink-0" />
                          <span>Return Product</span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* Profit & Loss */}
              {hasPermission(currentUser, 'profitLoss', 'view') && (
                <button
                  onClick={() => { handleViewChange('profit-loss-section'); }}
                  title={isMini ? 'Profit & Loss' : undefined}
                  className={`w-full flex items-center px-3 py-2.5 rounded-lg transition-colors duration-200 overflow-hidden ${currentView === 'profit-loss-section' ? 'bg-blue-50 text-blue-600 shadow-sm' : 'text-gray-600 hover:bg-gray-50 hover:text-gray-900'}`}
                >
                  <BarChartIcon className="w-5 h-5 flex-shrink-0" />
                  <span className={`font-medium text-sm whitespace-nowrap transition-all duration-300 ease-in-out overflow-hidden ${isMini ? 'w-0 opacity-0 max-w-0 ml-0 pointer-events-none' : 'ml-3 opacity-100 max-w-[160px]'}`}>
                    Profit & Loss
                  </span>
                </button>
              )}

              {/* Cost of Goods */}
              {hasPermission(currentUser, 'costOfGoods', 'view') && (
                <button
                  onClick={() => { handleViewChange('cost-of-goods-section'); }}
                  title={isMini ? 'Cost of Goods' : undefined}
                  className={`w-full flex items-center px-3 py-2.5 rounded-lg transition-colors duration-200 overflow-hidden ${currentView === 'cost-of-goods-section' ? 'bg-blue-50 text-blue-600 shadow-sm' : 'text-gray-600 hover:bg-gray-50 hover:text-gray-900'}`}
                >
                  <TrendingUpIcon className="w-5 h-5 flex-shrink-0" />
                  <span className={`font-medium text-sm whitespace-nowrap transition-all duration-300 ease-in-out overflow-hidden ${isMini ? 'w-0 opacity-0 max-w-0 ml-0 pointer-events-none' : 'ml-3 opacity-100 max-w-[160px]'}`}>
                    Cost of Goods
                  </span>
                </button>
              )}

              {/* Backup & Restore — Admin Only */}
              {hasPermission(currentUser, 'backupRestore', 'view') && (
                <button
                  onClick={() => { handleViewChange('backup-restore-section'); }}
                  title={isMini ? 'Backup & Restore' : undefined}
                  className={`w-full flex items-center px-3 py-2.5 rounded-lg transition-colors duration-200 overflow-hidden ${currentView === 'backup-restore-section' ? 'bg-blue-50 text-blue-600 shadow-sm' : 'text-gray-600 hover:bg-gray-50 hover:text-gray-900'}`}
                >
                  <DatabaseIcon className="w-5 h-5 flex-shrink-0" />
                  <span className={`font-medium text-sm whitespace-nowrap transition-all duration-300 ease-in-out overflow-hidden ${isMini ? 'w-0 opacity-0 max-w-0 ml-0 pointer-events-none' : 'ml-3 opacity-100 max-w-[160px]'}`}>
                    Backup & Restore
                  </span>
                </button>
              )}

              {/* Token — Service & Support Requests */}
              {(currentUser?.username === 'admin' || (currentUser?.role || '').toLowerCase().trim() === 'admin' || hasPermission(currentUser, 'token', 'view') || Boolean(currentUser?.username)) && (
                <button
                  onClick={() => { handleViewChange('token-section'); }}
                  title={isMini ? 'Token' : undefined}
                  className={`w-full flex items-center px-3 py-2.5 rounded-lg transition-colors duration-200 overflow-hidden ${currentView === 'token-section' ? 'bg-blue-50 text-blue-600 shadow-sm' : 'text-gray-600 hover:bg-gray-50 hover:text-gray-900'}`}
                >
                  <TicketIcon className="w-5 h-5 flex-shrink-0" />
                  <span className={`font-medium text-sm whitespace-nowrap transition-all duration-300 ease-in-out overflow-hidden ${isMini ? 'w-0 opacity-0 max-w-0 ml-0 pointer-events-none' : 'ml-3 opacity-100 max-w-[160px]'}`}>
                    Token
                  </span>
                </button>
              )}

              {/* Log — Admin Only */}
              {(currentUser?.username === 'admin' || (currentUser?.role || '').toLowerCase().trim() === 'admin' || hasPermission(currentUser, 'log', 'view')) && (
                <button
                  onClick={() => { handleViewChange('log-section'); }}
                  title={isMini ? 'Log' : undefined}
                  className={`w-full flex items-center px-3 py-2.5 rounded-lg transition-colors duration-200 overflow-hidden ${currentView === 'log-section' ? 'bg-blue-50 text-blue-600 shadow-sm' : 'text-gray-600 hover:bg-gray-50 hover:text-gray-900'}`}
                >
                  <ActivityLogIcon className="w-5 h-5 flex-shrink-0" />
                  <span className={`font-medium text-sm whitespace-nowrap transition-all duration-300 ease-in-out overflow-hidden ${isMini ? 'w-0 opacity-0 max-w-0 ml-0 pointer-events-none' : 'ml-3 opacity-100 max-w-[160px]'}`}>
                    Log
                  </span>
                </button>
              )}

              {/* Mobile bottom buffer to ensure items like Log are never clipped by browser URL bar or home indicator */}
              <div className="h-8 md:hidden flex-shrink-0 pointer-events-none" aria-hidden="true" />
            </nav>
          </aside>
        );
      })()}

      {/* Main Content */}
      <div
        onClick={() => { if (sidebarOpen && windowWidth < 768) setSidebarOpen(false); }}
        className={`flex-1 flex flex-col min-w-0 overflow-hidden ${(showLcReport || showStockReport || showProductHistoryReport || showSalesReport) ? 'print:hidden' : ''}`}
      >
        {/* Header */}
        <header className="relative z-30 flex items-center justify-between px-6 bg-white border-b border-gray-200 shadow-sm print:hidden" style={{ height: '64px', flexShrink: 0 }}>
          {/* Left side */}
          <div className="flex items-center gap-3">
            {/* Hamburger — mobile only */}
            {windowWidth < 768 && (
              <button
                onClick={() => setSidebarOpen(!sidebarOpen)}
                className="p-2 rounded-md text-gray-600 hover:bg-gray-100 transition-colors"
              >
                <MenuIcon className="w-6 h-6" />
              </button>
            )}
            {/* App title — desktop only */}
            {windowWidth >= 768 && (
              <h1 className="text-2xl font-black bg-gradient-to-r from-blue-600 to-indigo-600 bg-clip-text text-transparent tracking-tight ml-1" style={{ fontFamily: "'Fraunces', serif" }}>
                ANI Enterprise ERP
              </h1>
            )}
          </div>

          {/* Center — mobile title only */}
          {windowWidth < 768 && (
            <h1 className="absolute left-0 right-0 text-center text-xl font-black tracking-tight pointer-events-none" style={{ color: '#2563eb', fontFamily: "'Fraunces', serif" }}>
              ANI Enterprise ERP
            </h1>
          )}

          {/* Right side — Notification bell (Green = Connected / Live, Orange = Connecting) */}
          <div className="flex items-center gap-2.5 relative z-10">
            <div className="relative">
              <button
                onClick={() => setShowNotifications(!showNotifications)}
                className={`relative p-2 rounded-full transition-all duration-300 ${isSocketConnected
                  ? 'text-emerald-500 hover:text-emerald-600 hover:bg-emerald-50'
                  : 'text-orange-500 hover:text-orange-600 hover:bg-orange-50'
                  } ${showNotifications ? 'bg-gray-100 shadow-inner' : ''}`}
                title={isSocketConnected ? `Live real-time connected (${socketId || 'Active'})` : 'Connecting to real-time server...'}
                aria-label="Notifications"
              >
                <BellIcon className="w-6 h-6 transition-transform duration-150 active:scale-95" />
                {unreadCount > 0 && (
                  <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 bg-red-500 text-white text-[10px] font-bold rounded-full border-2 border-white flex items-center justify-center shadow-sm animate-in zoom-in duration-200">
                    {unreadCount > 99 ? '99+' : unreadCount}
                  </span>
                )}
              </button>

              <NotificationMenu
                isOpen={showNotifications}
                onClose={() => setShowNotifications(false)}
                notifications={notifications}
                onMarkAllAsRead={handleMarkAllAsRead}
                onClearAll={handleClearAll}
                onMarkAsRead={handleMarkAsRead}
                currentUser={currentUser}
                onNavigate={handleNavigate}
              />
            </div>
          </div>
        </header>

        {/* Dashboard Content */}
        <main
          className={`flex-1 overflow-x-hidden overflow-y-auto bg-gray-50 ${currentView === 'profit-loss-section' ? 'p-0' : 'p-3 pb-28 sm:p-6 sm:pb-6'} ${(showLcReport || showStockReport || showProductHistoryReport || showSalesReport) ? 'no-print' : ''}`}
          style={{
            WebkitOverflowScrolling: 'touch',
            overscrollBehaviorY: 'contain'
          }}
        >
          <div key={currentView} data-current-view={currentView} className="page-transition-enter min-h-full">
            <ErrorBoundary key={currentView}>
              <React.Suspense fallback={
                <div className="flex flex-col items-center justify-center p-12 min-h-[400px] text-gray-400">
                  <div className="w-8 h-8 border-3 border-emerald-500 border-t-transparent rounded-full animate-spin mb-3" />
                  <span className="text-xs font-medium">Loading module...</span>
                </div>
              }>
                {renderContent()}
              </React.Suspense>
            </ErrorBoundary>
          </div>
        </main>
      </div>

      {/* Custom Deletion Confirmation Modal */}
      {deleteConfirm.show && (
        <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-gray-900/60 backdrop-blur-sm" onClick={() => setDeleteConfirm({ show: false, type: '', id: null, isBulk: false })}></div>
          <div className="relative bg-white/80 backdrop-blur-2xl border border-white/50 rounded-2xl shadow-2xl p-8 max-w-md w-full animate-in zoom-in duration-300">
            <div className="flex items-center justify-center w-16 h-16 bg-red-100/50 rounded-full mx-auto mb-6">
              <TrashIcon className="w-8 h-8 text-red-600" />
            </div>
            <h3 className="text-xl font-bold text-gray-900 text-center mb-2">Delete Confirmation</h3>
            <p className="text-gray-600 text-center mb-8">
              {deleteConfirm.isBulk
                ? `Are you sure you want to delete ${selectedItems.size} items? This action cannot be undone.`
                : "Are you sure you want to delete this record? This action cannot be undone."}
            </p>
            <div className="flex space-x-4">
              <button
                onClick={() => setDeleteConfirm({ show: false, type: '', id: null, isBulk: false })}
                className="flex-1 px-6 py-2 bg-gray-100 hover:bg-gray-200 text-gray-700 font-medium rounded-xl transition-all"
              >
                Cancel
              </button>
              <button
                onClick={confirmDelete}
                className="flex-1 px-6 py-2 bg-red-600 hover:bg-red-700 text-white font-medium rounded-xl shadow-lg shadow-red-500/30 transition-all transform hover:scale-105"
              >
                Confirm Delete
              </button>
            </div>
          </div>
        </div>
      )}

      <React.Suspense fallback={null}>
        {/* LC Receive Report Modal */}
        {showLcReport && (
          <LCReport
            isOpen={showLcReport}
            onClose={() => setShowLcReport(false)}
            stockRecords={lcStockRecords}
            lcFilters={lcFilters}
            setLcFilters={setLcFilters}
            lcReceiveRecords={lcReceiveRecords}
            lcReceiveSummary={lcReceiveSummary}
            fetchSales={fetchSales}
          />
        )}

        {/* Stock Report Modal */}
        {showStockReport && (
          <StockReport
            isOpen={showStockReport}
            onClose={() => setShowStockReport(false)}
            stockRecords={stockRecords}
            warehouseData={warehouseData}
            stockFilters={stockFilters}
            setStockFilters={setStockFilters}
            stockData={stockData}
            salesRecords={salesRecords}
            products={products}
            damages={damages}
            showRate={showRate}
            activeBaseline={activeBaseline}
            returnsList={returnsList}
          />
        )}

        {/* Product History Report Modal */}
        {showProductHistoryReport && (
          <ProductHistoryReport
            isOpen={showProductHistoryReport}
            onClose={() => setShowProductHistoryReport(false)}
            reportData={productHistoryReportData}
            currentUser={currentUser}
          />
        )}

        {/* Sales Report Modal */}
        {showSalesReport && (
          <SalesReport
            isOpen={showSalesReport}
            onClose={() => setShowSalesReport(false)}
            salesRecords={filteredSalesForReport}
            allSalesRecords={salesRecords}
            saleFilters={saleFilters}
            setSaleFilters={setSaleFilters}
            searchQuery={salesReportSearchQuery}
            saleType={currentView === 'order-sale-section' ? 'Order' : currentView === 'border-sale-section' ? 'Border' : 'General'}
            products={products}
            stockRecords={allStockRecords && allStockRecords.length > 0 ? allStockRecords : stockRecords}
            warehouseData={warehouseData}
            damages={damages}
            activeBaseline={activeBaseline}
          />
        )}

        {showProfile && (
          <Profile
            currentUser={currentUser}
            onClose={() => setShowProfile(false)}
            onProfileUpdate={(updatedUser) => {
              setCurrentUser(prev => {
                const merged = { ...prev, ...updatedUser };
                const safe = sanitizeUserForStorage(merged);
                safeStorage.setItem(localStorage, 'currentUser', JSON.stringify(safe));
                return merged;
              });
            }}
            onPhotoUpdate={(newPhoto, newAvatar) => {
              setCurrentUser(prev => {
                if (!prev) return prev;
                const nextPhoto = newPhoto !== undefined ? newPhoto : prev.profilePhoto;
                const nextAvatar = newAvatar !== undefined ? newAvatar : prev.avatarPhoto;
                if (prev.profilePhoto === nextPhoto && prev.avatarPhoto === nextAvatar) {
                  return prev;
                }
                const updated = {
                  ...prev,
                  profilePhoto: nextPhoto,
                  avatarPhoto: nextAvatar
                };
                const safe = sanitizeUserForStorage(updated);
                safeStorage.setItem(localStorage, 'currentUser', JSON.stringify(safe));
                return updated;
              });
              if (currentUser?.username) {
                if (newPhoto) {
                  setSecureItem(`user_photo_${currentUser.username}`, newPhoto).catch(() => { });
                  const dashKey = currentUser._id || currentUser.id || currentUser.username;
                  setSecureItem(`dashboard_profile_photo_${dashKey}`, newPhoto).catch(() => { });
                } else if (newPhoto === null) {
                  removeSecureItem(`user_photo_${currentUser.username}`).catch(() => { });
                  const dashKey = currentUser._id || currentUser.id || currentUser.username;
                  removeSecureItem(`dashboard_profile_photo_${dashKey}`).catch(() => { });
                }
              }
            }}
          />
        )}
      </React.Suspense>
    </div>
  );
}
export default App;
