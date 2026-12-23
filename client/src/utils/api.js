import axios from 'axios';
import { encryptData, decryptData, decryptDataAsync, generateSignature } from './encryption';

export const sanitizeServerUrl = (url) => {
    if (!url) return '';
    let clean = url.trim().replace(/\/+$/, '');
    if (!/^https?:\/\//i.test(clean)) {
        clean = 'http://' + clean;
    }
    const withoutProto = clean.replace(/^https?:\/\//i, '');
    if (!withoutProto.includes(':') && /^(\d{1,3}\.){3}\d{1,3}$/.test(withoutProto)) {
        clean = clean + ':5000';
    }
    return clean;
};

export const isNativePlatform = () => {
    if (typeof window === 'undefined') return false;
    if (window.AndroidBridge) return true;
    if (window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function') {
        return window.Capacitor.isNativePlatform();
    }
    return false;
};

export const isDevMode = () => {
    if (typeof window === 'undefined') return false;
    // Check if Android native bridge reports dev build
    if (window.AndroidBridge && typeof window.AndroidBridge.isDevBuild === 'function') {
        try {
            if (window.AndroidBridge.isDevBuild()) return true;
        } catch (_) {}
    }
    // Environment variables from build time
    if (import.meta.env?.VITE_DEV_MODE === 'true') return true;
    if (import.meta.env?.DEV) return true;
    // URL param override for developer testing (?dev=1)
    if (typeof window.location !== 'undefined' && window.location.search && window.location.search.includes('dev=1')) {
        return true;
    }
    return false;
};

export const getBaseServerUrl = () => {
    if (typeof window !== 'undefined') {
        // Standard Web Browser: Always use empty string (relative /api to current origin)
        if (!isNativePlatform()) {
            // Clean up any stale dev server URL from web browser localStorage
            try {
                if (localStorage.getItem('erp_server_url')) {
                    localStorage.removeItem('erp_server_url');
                }
            } catch (_) {}
            return '';
        }

        // Native Mobile APK:
        const customUrl = localStorage.getItem('erp_server_url');
        if (
            customUrl &&
            !customUrl.includes('192.168.0.27') &&
            !(!isDevMode() && customUrl.includes('189.31.39.166'))
        ) {
            return sanitizeServerUrl(customUrl);
        }
        if (import.meta.env.VITE_API_URL) {
            return sanitizeServerUrl(import.meta.env.VITE_API_URL);
        }
        return 'https://erp.anienterprises.com.bd';
    }
    return '';
};

const API_BASE_URL = getBaseServerUrl();

// Configure Axios defaults
axios.defaults.withCredentials = true;
if (API_BASE_URL) {
    axios.defaults.baseURL = API_BASE_URL;
}

/**
 * Request Interceptor: Automatically encrypts the body and adds security headers.
 */
axios.interceptors.request.use((config) => {
    const currentBase = getBaseServerUrl();
    if (currentBase) {
        config.baseURL = currentBase;
    }

    // Attach anti-hijacking session token & session ID if available
    const sessionToken = (typeof window !== 'undefined')
        ? (sessionStorage.getItem('erp_session_token') || localStorage.getItem('erp_session_token'))
        : null;
    if (sessionToken && config.headers) {
        config.headers['X-Session-Token'] = sessionToken;
    }

    const sessionId = (typeof window !== 'undefined')
        ? (sessionStorage.getItem('erp_session_id') || localStorage.getItem('erp_session_id'))
        : null;
    if (sessionId && config.headers) {
        config.headers['X-Session-Id'] = sessionId;
    }

    // skip non-api requests or health checks
    if (!config.url.includes('/api') || config.url.includes('/health')) {
        return config;
    }

    // Skip gateway encryption for FormData (file uploads) and database backup/restore routes
    if (
        config.data instanceof FormData ||
        config.url.includes('/restore-database') ||
        config.url.includes('/backup-database') ||
        config.url.includes('/backup-files')
    ) {
        return config;
    }

    const timestamp = Date.now().toString();
    config.headers['X-Timestamp'] = timestamp;

    // Serialize params into URL if config.params is provided
    let fullUrl = config.url;
    if (config.params) {
        let qs = '';
        if (config.params instanceof URLSearchParams) {
            qs = config.params.toString();
        } else if (typeof config.params === 'object') {
            const queryParams = new URLSearchParams();
            Object.entries(config.params).forEach(([key, val]) => {
                if (val !== undefined && val !== null && val !== '') {
                    queryParams.append(key, val);
                }
            });
            qs = queryParams.toString();
        }
        if (qs) {
            fullUrl += (fullUrl.includes('?') ? '&' : '?') + qs;
        }
        // Remove params from config so axios doesn't append them to '/v'
        delete config.params;
    }

    // Strip protocol and host so p is always a relative path
    let cleanPath = fullUrl;
    if (/^https?:\/\//i.test(cleanPath)) {
        try {
            const u = new URL(cleanPath);
            cleanPath = u.pathname + u.search;
        } catch (_) {}
    }

    // Strip volatile _t cache-busting timestamps from GET queries so TanStack Query, IndexedDB, and server memoryCache work across all modules
    if ((config.method || 'get').toLowerCase() === 'get' && cleanPath.includes('_t=')) {
        cleanPath = cleanPath.replace(/([?&])_t=\d+(&|$)/, (m, p1, p2) => (p2 === '&' ? p1 : '')).replace(/[?&]$/, '');
    }

    config._originalUrl = cleanPath;

    // Capture original details for the gateway
    const originalUrl = cleanPath;
    const originalMethod = config.method.toUpperCase();
    const originalData = config.data || {};

    // Transform to Gateway Request
    config.url = '/v';
    config.method = 'post';
    const gatewayPayload = {
        p: originalUrl,
        m: originalMethod,
        d: originalData
    };

    // Generate signature for the gateway payload
    const signature = generateSignature(gatewayPayload, timestamp);
    config.headers['X-Signature'] = signature;

    // Encrypt the full gateway payload
    config.data = { payload: encryptData(gatewayPayload) };

    return config;
}, (error) => {
    return Promise.reject(error);
});

/**
 * Response Interceptor: Automatically decrypts the payload (large payloads offloaded to Web Worker).
 */
axios.interceptors.response.use(async (response) => {
    if (typeof response.data === 'string' && response.data.trim().startsWith('<')) {
        return Promise.reject(new Error('Server returned an invalid HTML response instead of JSON. Please check backend server status.'));
    }
    if (response.data && response.data.payload) {
        const decrypted = await decryptDataAsync(response.data.payload);
        response.data = decrypted;
    }
    return response;
}, (error) => {
    // If response body is HTML string (e.g. 404 fallback)
    if (error.response && typeof error.response.data === 'string' && error.response.data.trim().startsWith('<')) {
        error.message = 'Server returned an invalid HTML response instead of JSON. Please check backend server status.';
    }
    if (error.response && error.response.status === 403) {
        console.error('Security verification failed:', error.response.data?.message || error.response.data);
    }
    if (error.response && error.response.status === 401) {
        const reqUrl = error.config?._originalUrl || error.config?.url || '';
        if (!reqUrl.includes('/api/auth/login') && !reqUrl.includes('/api/auth/check') && !reqUrl.includes('/api/auth/mfa/')) {
            if (typeof window !== 'undefined') {
                window.dispatchEvent(new CustomEvent('erp:auth_unauthorized'));
            }
        }
    }
    return Promise.reject(error);
});

const originalFetch = window.fetch;

// Original fetch wrapper for cases where axios isn't used
const secureFetch = async (url, options = {}) => {
    // skip non-api requests or health checks
    if (!url.includes('/api') || url.includes('/health')) {
        return originalFetch(url, options);
    }

    const timestamp = Date.now().toString();
    
    // Capture original details for the gateway
    const originalMethod = (options.method || 'GET').toUpperCase();
    const originalData = options.body ? (typeof options.body === 'string' ? JSON.parse(options.body) : options.body) : {};

    // Strip protocol and host so p is always a relative path
    let cleanPath = url;
    if (/^https?:\/\//i.test(cleanPath)) {
        try {
            const u = new URL(cleanPath);
            cleanPath = u.pathname + u.search;
        } catch (_) {}
    }

    // Transform to Gateway Request
    const gatewayPayload = {
        p: cleanPath,
        m: originalMethod,
        d: originalData
    };

    const sessionToken = (typeof window !== 'undefined')
        ? (sessionStorage.getItem('erp_session_token') || localStorage.getItem('erp_session_token'))
        : null;

    const sessionId = (typeof window !== 'undefined')
        ? (sessionStorage.getItem('erp_session_id') || localStorage.getItem('erp_session_id'))
        : null;

    const headers = {
        ...options.headers,
        'Content-Type': 'application/json',
        'X-Timestamp': timestamp,
        'X-Signature': generateSignature(gatewayPayload, timestamp),
        ...(sessionToken ? { 'X-Session-Token': sessionToken } : {}),
        ...(sessionId ? { 'X-Session-Id': sessionId } : {})
    };

    const body = JSON.stringify({ payload: encryptData(gatewayPayload) });

    const base = getBaseServerUrl() || '';
    const gatewayEndpoint = base ? (base + '/v') : '/v';
    const response = await originalFetch(gatewayEndpoint, { ...options, method: 'POST', headers, body });
    
    // We need to return something that looks like a Response object
    // because components call .json(), .ok, etc. on it.
    const originalJson = response.json.bind(response);
    
    // Override json() to automatically decrypt if a payload is present
    response.json = async () => {
        try {
            const data = await originalJson();
            if (data && data.payload) {
                return await decryptDataAsync(data.payload);
            }
            return data;
        } catch (err) {
            throw new Error('Server returned invalid non-JSON response. Please check backend server status.');
        }
    };

    return response;
};

// Global Shadowing: This ensures all native fetch() calls are secured
window.fetch = secureFetch;

export const api = {
    get: (url, options) => axios.get(url, options).then(res => res.data),
    post: (url, data, options) => axios.post(url, data, options).then(res => res.data),
    put: (url, data, options) => axios.put(url, data, options).then(res => res.data),
    delete: (url, options) => axios.delete(url, options).then(res => res.data),
    fetch: secureFetch
};

export default axios;
