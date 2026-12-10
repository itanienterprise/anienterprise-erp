const crypto = require('crypto');
const OTPAuth = require('otpauth');
const QRCode = require('qrcode');
const { encryptData, decryptData } = require('../utils/encryption');
const { safeCompare } = require('../middleware/sessionSecurity');

const MFA_ISSUER = process.env.MFA_ISSUER || 'ANI Enterprise ERP';
const TOTP_PERIOD = 30;
const TOTP_DIGITS = 6;
const TOTP_WINDOW = 1; // +/- 30 seconds clock skew tolerance
const EMAIL_OTP_TTL_MS = 5 * 60 * 1000; // 5 minutes
const EMAIL_RESEND_COOLDOWN_MS = 60 * 1000; // 60 seconds
const CHALLENGE_VERIFY_TTL_MS = 10 * 60 * 1000; // 10 minutes
const CHALLENGE_ENROLL_TTL_MS = 15 * 60 * 1000; // 15 minutes
const MAX_CHALLENGE_ATTEMPTS = 5;
const MAX_RESENDS_PER_CHALLENGE = 4;

function hashSecretValue(value) {
    const pepper = process.env.SESSION_SECRET || 'ani_enterprise_erp_secret_key';
    return crypto.createHash('sha256').update(`${pepper}|${String(value)}`).digest('hex');
}

function generateMfaToken() {
    const token = crypto.randomBytes(32).toString('hex');
    const tokenHash = hashSecretValue(token);
    return { token, tokenHash };
}

function generateNumericOtp(digits = 6) {
    const min = Math.pow(10, digits - 1);
    const max = Math.pow(10, digits);
    return String(crypto.randomInt(min, max));
}

function normalizeEmail(email) {
    return String(email || '').trim().toLowerCase();
}

function isValidEmail(email) {
    const clean = normalizeEmail(email);
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean);
}

function maskEmail(email) {
    const clean = normalizeEmail(email);
    if (!clean || !clean.includes('@')) return '';
    const [local, domain] = clean.split('@');
    if (local.length <= 2) {
        return `${local[0] || '*'}***@${domain}`;
    }
    return `${local.slice(0, 2)}***${local.slice(-1)}@${domain}`;
}

/**
 * Generate a new Google Authenticator compatible TOTP secret & QR code Data URL.
 */
async function createTotpSetupPayload(accountLabel) {
    const secret = new OTPAuth.Secret({ size: 20 }); // 160-bit Base32 secret
    const totp = new OTPAuth.TOTP({
        issuer: MFA_ISSUER,
        label: String(accountLabel || 'user'),
        algorithm: 'SHA1',
        digits: TOTP_DIGITS,
        period: TOTP_PERIOD,
        secret
    });

    const otpauthUrl = totp.toString();
    const qrCodeDataUrl = await QRCode.toDataURL(otpauthUrl, {
        width: 240,
        margin: 2,
        color: {
            dark: '#0f172a',
            light: '#ffffff'
        }
    });

    const manualSecret = secret.base32;
    const encryptedSecret = encryptData({ secret: manualSecret });

    return {
        issuer: MFA_ISSUER,
        manualSecret,
        encryptedSecret,
        otpauthUrl,
        qrCodeDataUrl
    };
}

function decryptTotpSecret(encryptedSecret) {
    if (!encryptedSecret) return null;
    const decrypted = decryptData(encryptedSecret);
    if (decrypted && typeof decrypted === 'object' && decrypted.secret) {
        return decrypted.secret;
    }
    if (typeof decrypted === 'string') {
        return decrypted;
    }
    return null;
}

/**
 * Verify a 6-digit Google Authenticator TOTP code.
 * Returns { valid, step } where `step` is the matched 30-second counter (used for replay protection).
 */
function verifyTotpCode(encryptedSecret, code, lastUsedStep = null) {
    const base32Secret = decryptTotpSecret(encryptedSecret);
    if (!base32Secret) {
        return { valid: false, reason: 'Authenticator is not configured.' };
    }

    const cleanCode = String(code || '').replace(/\s+/g, '').trim();
    if (!/^\d{6}$/.test(cleanCode)) {
        return { valid: false, reason: 'Please enter a valid 6-digit code from Google Authenticator.' };
    }

    const totp = new OTPAuth.TOTP({
        issuer: MFA_ISSUER,
        algorithm: 'SHA1',
        digits: TOTP_DIGITS,
        period: TOTP_PERIOD,
        secret: OTPAuth.Secret.fromBase32(base32Secret)
    });

    const nowMs = Date.now();
    const delta = totp.validate({ token: cleanCode, window: TOTP_WINDOW, timestamp: nowMs });
    if (delta === null) {
        return { valid: false, reason: 'Invalid or expired authenticator code.' };
    }

    const currentStep = Math.floor(nowMs / 1000 / TOTP_PERIOD);
    const matchedStep = currentStep + delta;

    if (lastUsedStep !== null && lastUsedStep !== undefined && matchedStep <= lastUsedStep) {
        return { valid: false, reason: 'This code was already used. Wait for the next code in Google Authenticator.' };
    }

    return { valid: true, step: matchedStep };
}

/**
 * Verify a 6-digit Email OTP against stored hash + expiration.
 */
function verifyHashedOtp(code, storedHash, expiresAt) {
    if (!storedHash || !expiresAt) {
        return { valid: false, reason: 'No active email verification code. Please request a new code.' };
    }
    if (new Date(expiresAt).getTime() < Date.now()) {
        return { valid: false, reason: 'Verification code has expired. Please request a new code.' };
    }
    const cleanCode = String(code || '').replace(/\s+/g, '').trim();
    if (!/^\d{6}$/.test(cleanCode)) {
        return { valid: false, reason: 'Please enter a valid 6-digit email verification code.' };
    }
    const incomingHash = hashSecretValue(cleanCode);
    if (!safeCompare(incomingHash, storedHash)) {
        return { valid: false, reason: 'Invalid email verification code.' };
    }
    return { valid: true };
}

/**
 * Generate 8 single-use recovery codes (format: XXXX-XXXX).
 * Returns { plainCodes, hashedEntries }.
 */
function generateRecoveryCodes(count = 8) {
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const plainCodes = [];
    const hashedEntries = [];

    for (let i = 0; i < count; i++) {
        let raw = '';
        for (let j = 0; j < 8; j++) {
            raw += alphabet[crypto.randomInt(0, alphabet.length)];
        }
        const formatted = `${raw.slice(0, 4)}-${raw.slice(4)}`;
        plainCodes.push(formatted);
        hashedEntries.push({
            codeHash: hashSecretValue(raw),
            usedAt: null
        });
    }

    return { plainCodes, hashedEntries };
}

/**
 * Match a user-entered recovery code against unused stored recovery codes.
 * Returns index of matched entry or -1.
 */
function findMatchingRecoveryCodeIndex(inputCode, recoveryCodes = []) {
    const normalized = String(inputCode || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (normalized.length !== 8) return -1;
    const incomingHash = hashSecretValue(normalized);
    for (let i = 0; i < recoveryCodes.length; i++) {
        const entry = recoveryCodes[i];
        if (!entry || entry.usedAt || !entry.codeHash) continue;
        if (safeCompare(incomingHash, entry.codeHash)) {
            return i;
        }
    }
    return -1;
}

function getAvailableMfaMethods(user) {
    const methods = [];
    if (user?.mfa?.methods?.totp && user?.mfa?.totpSecretEncrypted) {
        methods.push('totp');
    }
    if (user?.mfa?.methods?.email) {
        methods.push('email');
    }
    return methods;
}

function getSafeMfaStatus(user, resolvedEmail = '') {
    const availableMethods = getAvailableMfaMethods(user);
    const enabled = Boolean(user?.mfa?.enabled && availableMethods.length > 0);
    const preferredMethod = availableMethods.includes(user?.mfa?.preferredMethod)
        ? user.mfa.preferredMethod
        : (availableMethods[0] || 'totp');
    const recoveryCodes = Array.isArray(user?.mfa?.recoveryCodes) ? user.mfa.recoveryCodes : [];
    const recoveryCodesRemaining = recoveryCodes.filter(c => c && !c.usedAt).length;
    const email = normalizeEmail(resolvedEmail || user?.email || '');

    return {
        enabled,
        mandatory: true,
        methods: {
            totp: availableMethods.includes('totp'),
            email: availableMethods.includes('email')
        },
        availableMethods,
        preferredMethod,
        email,
        maskedEmail: maskEmail(email),
        hasEmail: isValidEmail(email),
        totpVerifiedAt: user?.mfa?.totpVerifiedAt || null,
        recoveryCodesRemaining,
        recoveryCodesTotal: recoveryCodes.length
    };
}

module.exports = {
    MFA_ISSUER,
    EMAIL_OTP_TTL_MS,
    EMAIL_RESEND_COOLDOWN_MS,
    CHALLENGE_VERIFY_TTL_MS,
    CHALLENGE_ENROLL_TTL_MS,
    MAX_CHALLENGE_ATTEMPTS,
    MAX_RESENDS_PER_CHALLENGE,
    hashSecretValue,
    generateMfaToken,
    generateNumericOtp,
    normalizeEmail,
    isValidEmail,
    maskEmail,
    createTotpSetupPayload,
    verifyTotpCode,
    verifyHashedOtp,
    generateRecoveryCodes,
    findMatchingRecoveryCodeIndex,
    getAvailableMfaMethods,
    getSafeMfaStatus
};
