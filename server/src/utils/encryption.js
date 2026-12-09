const crypto = require('crypto');
const CryptoJS = require('crypto-js');

const SECRET_KEY = process.env.SECRET_KEY || 'ani1820'; // Fallback for safety, but should be in .env
const SECRET_KEY_BUF = Buffer.from(SECRET_KEY, 'utf8');
const SALTED_PREFIX = Buffer.from('Salted__', 'utf8');

/**
 * OpenSSL EVP_BytesToKey (MD5, 1 iteration) — exact KDF used by CryptoJS.AES
 * Derives 32-byte AES-256 key + 16-byte IV from passphrase + 8-byte salt.
 */
const evpBytesToKey = (salt) => {
    const d1 = crypto.createHash('md5').update(SECRET_KEY_BUF).update(salt).digest();
    const d2 = crypto.createHash('md5').update(d1).update(SECRET_KEY_BUF).update(salt).digest();
    const d3 = crypto.createHash('md5').update(d2).update(SECRET_KEY_BUF).update(salt).digest();
    return {
        key: Buffer.concat([d1, d2]), // 32 bytes for AES-256-CBC
        iv: d3                         // 16 bytes for IV
    };
};

const encryptData = (data) => {
    if (!data) return data;
    try {
        const plaintext = JSON.stringify(data);
        const salt = crypto.randomBytes(8);
        const { key, iv } = evpBytesToKey(salt);
        const cipher = crypto.createCipheriv('aes-256-cbc', key, iv);
        const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
        return Buffer.concat([SALTED_PREFIX, salt, encrypted]).toString('base64');
    } catch (error) {
        console.error('Encryption error:', error);
        return null;
    }
};

const decryptData = (ciphertext) => {
    if (!ciphertext) return ciphertext;
    if (typeof ciphertext !== 'string') return ciphertext;
    try {
        const raw = Buffer.from(ciphertext, 'base64');
        if (raw.length > 16 && raw.subarray(0, 8).equals(SALTED_PREFIX)) {
            const salt = raw.subarray(8, 16);
            const enc = raw.subarray(16);
            const { key, iv } = evpBytesToKey(salt);
            const decipher = crypto.createDecipheriv('aes-256-cbc', key, iv);
            const decrypted = Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8');
            return JSON.parse(decrypted);
        }
        // Fallback to CryptoJS for any non-standard legacy ciphertext format
        const bytes = CryptoJS.AES.decrypt(ciphertext, SECRET_KEY);
        const decryptedData = JSON.parse(bytes.toString(CryptoJS.enc.Utf8));
        return decryptedData;
    } catch (error) {
        try {
            const bytes = CryptoJS.AES.decrypt(ciphertext, SECRET_KEY);
            const utf8 = bytes.toString(CryptoJS.enc.Utf8);
            if (utf8) return JSON.parse(utf8);
        } catch (_) { /* ignore fallback error */ }
        console.error('Decryption error:', error);
        return null;
    }
};

/**
 * Robustly decrypts a record and unwraps any nested/double-encrypted payload.
 */
const decryptRecordWithUnwrap = (dataOrCiphertext) => {
    let d = typeof dataOrCiphertext === 'string' ? decryptData(dataOrCiphertext) : dataOrCiphertext;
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
                if (sub && typeof sub === 'object') {
                    d = { ...sub, ...d };
                    delete d.data;
                } else {
                    break;
                }
            } catch (e) { break; }
        } else {
            break;
        }
        attempts++;
    }
    return typeof d === 'object' && d !== null ? d : {};
};

/**
 * Verifies an HMAC signature for a payload and timestamp.
 */
const verifySignature = (payload, timestamp, signature) => {
    try {
        const dataToSign = `${JSON.stringify(payload)}|${timestamp}`;
        const expectedSignature = crypto.createHmac('sha256', SECRET_KEY).update(dataToSign).digest('hex');
        return expectedSignature === signature;
    } catch (error) {
        console.error('Signature verification error:', error);
        return false;
    }
};

module.exports = { encryptData, decryptData, decryptRecordWithUnwrap, verifySignature };
