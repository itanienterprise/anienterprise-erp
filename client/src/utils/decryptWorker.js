import CryptoJS from 'crypto-js';

self.onmessage = (event) => {
    const { id, ciphertext, secretKey } = event.data || {};
    try {
        const bytes = CryptoJS.AES.decrypt(ciphertext, secretKey);
        const utf8Str = bytes.toString(CryptoJS.enc.Utf8);
        if (!utf8Str) {
            self.postMessage({ id, data: null });
            return;
        }
        const data = JSON.parse(utf8Str);
        self.postMessage({ id, data });
    } catch (err) {
        self.postMessage({ id, error: err?.message || 'Decryption failed' });
    }
};
