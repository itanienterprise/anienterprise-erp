import CryptoJS from 'crypto-js';

const SECRET_KEY = import.meta.env.VITE_SECRET_KEY || 'ani1820'; // Fallback for safety, but should be in .env

export const encryptData = (data) => {
    if (!data) return data;
    try {
        const ciphertext = CryptoJS.AES.encrypt(JSON.stringify(data), SECRET_KEY).toString();
        return ciphertext;
    } catch (error) {
        console.error('Encryption error:', error);
        return null;
    }
};

// High-performance bounded in-memory cache for decrypted payloads
// Eliminates repetitive synchronous CryptoJS.AES.decrypt execution across thousands of records
const decryptionCache = new Map();
const MAX_DECRYPTION_CACHE_SIZE = 6000;

export const clearDecryptionCache = () => {
    decryptionCache.clear();
};

export const decryptData = (ciphertext) => {
    if (!ciphertext) return ciphertext;
    if (typeof ciphertext !== 'string') return ciphertext;

    // Check high-speed in-memory cache
    if (decryptionCache.has(ciphertext)) {
        const cached = decryptionCache.get(ciphertext);
        if (cached && typeof cached === 'object') {
            return Array.isArray(cached) ? cached.slice() : { ...cached };
        }
        return cached;
    }

    try {
        const bytes = CryptoJS.AES.decrypt(ciphertext, SECRET_KEY);
        const utf8Str = bytes.toString(CryptoJS.enc.Utf8);
        if (!utf8Str) return null;
        const decryptedData = JSON.parse(utf8Str);

        // Bounded cache maintenance (FIFO pruning of oldest entries)
        // Only cache small-to-medium strings (< 50KB) to prevent multi-megabyte ciphertext memory leaks
        if (ciphertext.length < 50000) {
            if (decryptionCache.size >= MAX_DECRYPTION_CACHE_SIZE) {
                const keysToDelete = [];
                let pruned = 0;
                for (const key of decryptionCache.keys()) {
                    keysToDelete.push(key);
                    pruned++;
                    if (pruned >= 600) break;
                }
                for (const k of keysToDelete) {
                    decryptionCache.delete(k);
                }
            }

            decryptionCache.set(ciphertext, decryptedData);
        }
        if (decryptedData && typeof decryptedData === 'object') {
            return Array.isArray(decryptedData) ? decryptedData.slice() : { ...decryptedData };
        }
        return decryptedData;
    } catch (error) {
        console.error('Decryption error:', error);
        return null;
    }
};

/**
 * Generates an HMAC signature for a payload and timestamp.
 * This ensures request integrity and prevents tampering in Burp Suite.
 */
export const generateSignature = (payload, timestamp) => {
    try {
        const dataToSign = `${JSON.stringify(payload)}|${timestamp}`;
        return CryptoJS.HmacSHA256(dataToSign, SECRET_KEY).toString();
    } catch (error) {
        console.error('Signature generation error:', error);
        return null;
    }
};

// Offload large AES payload decryption (>= 40KB) to a Web Worker so the UI thread never freezes
let decryptWorkerInstance = null;
let decryptWorkerFailed = false;
let workerJobId = 1;
const pendingWorkerJobs = new Map();

const getDecryptWorker = () => {
    if (decryptWorkerFailed || typeof window === 'undefined' || typeof Worker === 'undefined') {
        return null;
    }
    if (!decryptWorkerInstance) {
        try {
            decryptWorkerInstance = new Worker(new URL('./decryptWorker.js', import.meta.url), { type: 'module' });
            decryptWorkerInstance.onmessage = (event) => {
                const { id, data, error } = event.data || {};
                const job = pendingWorkerJobs.get(id);
                if (!job) return;
                pendingWorkerJobs.delete(id);
                if (error) {
                    job.reject(new Error(error));
                } else {
                    job.resolve(data);
                }
            };
            decryptWorkerInstance.onerror = () => {
                decryptWorkerFailed = true;
                decryptWorkerInstance = null;
                pendingWorkerJobs.forEach(job => job.reject(new Error('Worker unavailable')));
                pendingWorkerJobs.clear();
            };
        } catch (_) {
            decryptWorkerFailed = true;
            return null;
        }
    }
    return decryptWorkerInstance;
};

export const decryptDataAsync = async (ciphertext) => {
    if (!ciphertext || typeof ciphertext !== 'string') return ciphertext;
    // Small payloads decrypt in <1ms and hit the in-memory cache; keep them synchronous
    if (ciphertext.length < 40000 || decryptionCache.has(ciphertext)) {
        return decryptData(ciphertext);
    }
    const worker = getDecryptWorker();
    if (!worker) {
        return decryptData(ciphertext);
    }
    try {
        return await new Promise((resolve, reject) => {
            const id = workerJobId++;
            pendingWorkerJobs.set(id, { resolve, reject });
            worker.postMessage({ id, ciphertext, secretKey: SECRET_KEY });
        });
    } catch (_) {
        return decryptData(ciphertext);
    }
};
