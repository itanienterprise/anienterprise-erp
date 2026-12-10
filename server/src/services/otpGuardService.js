const OtpRateLimit = require('../models/OtpRateLimit');
const { normalizeEmail } = require('./mfaService');

const OTP_LIMITS = {
    cooldownMs: 60 * 1000,               // 60 seconds between OTP emails per user / per recipient email
    failureBackoffMs: 10 * 1000,         // 10-second backoff if SMTP temporarily fails
    window15mMs: 15 * 60 * 1000,         // 15-minute window
    window1hMs: 60 * 60 * 1000,          // 1-hour window
    maxPerUser15m: 5,                    // Max 5 OTP emails per user per 15 minutes
    maxPerUser1h: 15,                    // Max 15 OTP emails per user per hour
    maxPerEmail15m: 5,                   // Max 5 OTP emails per destination email per 15 minutes
    maxPerEmail1h: 15,                   // Max 15 OTP emails per destination email per hour
    maxPerIp15m: 30,                     // Max 30 OTP emails per IP per 15 minutes (safe for shared office NAT)
    maxGlobal15m: 60,                    // Global SMTP circuit breaker: max 60 OTP emails / 15 minutes server-wide
    mfaVerifyLockoutWindowMs: 15 * 60 * 1000, // 15-minute account-level MFA lockout window
    maxMfaVerifyFailures15m: 10          // Max 10 failed MFA verifications per account across ALL challenges & IPs
};

function formatWaitTime(seconds) {
    const secs = Math.max(1, Math.ceil(seconds));
    if (secs < 60) return `${secs}s`;
    const mins = Math.ceil(secs / 60);
    return `${mins} minute${mins === 1 ? '' : 's'}`;
}

/**
 * Atomically acquire a single-use cooldown lock using MongoDB's unique index on `key`.
 * Even under 100 simultaneous parallel requests, at most ONE request can win the lock.
 */
async function acquireCooldownLock(key, cooldownMs) {
    const now = new Date();
    const nextExpiry = new Date(now.getTime() + cooldownMs);

    // 1. Try reusing an already-expired lock atomically
    const renewed = await OtpRateLimit.findOneAndUpdate(
        { key, expiresAt: { $lte: now } },
        { $set: { count: 1, lastSentAt: now, windowStart: now, expiresAt: nextExpiry } },
        { returnDocument: 'after' }
    );
    if (renewed) {
        return { acquired: true, key };
    }

    // 2. Otherwise try inserting a fresh lock document
    try {
        await OtpRateLimit.create({
            key,
            count: 1,
            lastSentAt: now,
            windowStart: now,
            expiresAt: nextExpiry
        });
        return { acquired: true, key };
    } catch (err) {
        if (err && err.code === 11000) {
            const existing = await OtpRateLimit.findOne({ key }).lean();
            const remainingMs = existing?.expiresAt
                ? Math.max(1000, new Date(existing.expiresAt).getTime() - Date.now())
                : cooldownMs;
            return {
                acquired: false,
                retryAfterSeconds: Math.ceil(remainingMs / 1000)
            };
        }
        throw err;
    }
}

/**
 * Atomically increment a windowed rate counter if below `maxCount`.
 * Automatically resets expired windows before MongoDB's background TTL thread runs.
 */
async function incrementWindowCounter(key, windowMs, maxCount) {
    const now = new Date();
    const nextExpiry = new Date(now.getTime() + windowMs);

    // 1. Try incrementing an active window that is still strictly below maxCount
    const incremented = await OtpRateLimit.findOneAndUpdate(
        { key, expiresAt: { $gt: now }, count: { $lt: maxCount } },
        { $inc: { count: 1 }, $set: { lastSentAt: now } },
        { returnDocument: 'after' }
    );
    if (incremented) {
        return { allowed: true, key, count: incremented.count };
    }

    // 2. Try resetting an expired window atomically
    const reset = await OtpRateLimit.findOneAndUpdate(
        { key, expiresAt: { $lte: now } },
        { $set: { count: 1, lastSentAt: now, windowStart: now, expiresAt: nextExpiry } },
        { returnDocument: 'after' }
    );
    if (reset) {
        return { allowed: true, key, count: 1 };
    }

    // 3. Try creating a brand-new window document
    try {
        await OtpRateLimit.create({
            key,
            count: 1,
            lastSentAt: now,
            windowStart: now,
            expiresAt: nextExpiry
        });
        return { allowed: true, key, count: 1 };
    } catch (err) {
        if (err && err.code === 11000) {
            // Re-check once in case a peer just created it and we're still below maxCount
            const retryInc = await OtpRateLimit.findOneAndUpdate(
                { key, expiresAt: { $gt: now }, count: { $lt: maxCount } },
                { $inc: { count: 1 }, $set: { lastSentAt: now } },
                { returnDocument: 'after' }
            );
            if (retryInc) {
                return { allowed: true, key, count: retryInc.count };
            }
            const existing = await OtpRateLimit.findOne({ key }).lean();
            const remainingMs = existing?.expiresAt
                ? Math.max(1000, new Date(existing.expiresAt).getTime() - Date.now())
                : windowMs;
            return {
                allowed: false,
                retryAfterSeconds: Math.ceil(remainingMs / 1000)
            };
        }
        throw err;
    }
}

async function rollbackAcquired(locks, counters, keepShortCooldown = false) {
    const shortExpiry = new Date(Date.now() + OTP_LIMITS.failureBackoffMs);
    for (const lockKey of locks) {
        if (keepShortCooldown) {
            await OtpRateLimit.updateOne({ key: lockKey }, { $set: { expiresAt: shortExpiry } }).catch(() => { });
        } else {
            await OtpRateLimit.deleteOne({ key: lockKey }).catch(() => { });
        }
    }
    for (const counterKey of counters) {
        await OtpRateLimit.updateOne({ key: counterKey, count: { $gt: 0 } }, { $inc: { count: -1 } }).catch(() => { });
    }
}

/**
 * Acquire atomic permission to send an OTP email.
 * Enforces:
 *  - Atomic 60s cooldown per user & per email (eliminates parallel burst race conditions & login loops)
 *  - 5 OTP emails / 15 min & 15 / hour per user
 *  - 5 OTP emails / 15 min & 15 / hour per destination email
 *  - 30 OTP emails / 15 min per client IP
 *  - 60 OTP emails / 15 min global server-wide SMTP circuit breaker
 *
 * Returns { allowed, reason, code, retryAfterSeconds, releaseOnFailure }
 */
async function acquireOtpSendSlot({ username = '', email = '', ip = '' }) {
    const cleanUser = String(username || '').trim().toLowerCase();
    const cleanEmail = normalizeEmail(email);
    const cleanIp = String(ip || '').trim().toLowerCase();

    const acquiredLocks = [];
    const acquiredCounters = [];

    const fail = async (code, message, retryAfterSeconds) => {
        await rollbackAcquired(acquiredLocks, acquiredCounters, false);
        return {
            allowed: false,
            code,
            message,
            retryAfterSeconds: Math.max(1, Math.ceil(retryAfterSeconds || 60))
        };
    };

    // 1. Atomic 60s cooldown locks (blocks double-clicks, parallel bursts, and rapid /api/auth/login loops)
    if (cleanUser) {
        const userLock = await acquireCooldownLock(`cd:user:${cleanUser}`, OTP_LIMITS.cooldownMs);
        if (!userLock.acquired) {
            return fail(
                'OTP_COOLDOWN',
                `A verification code was recently sent. Please wait ${formatWaitTime(userLock.retryAfterSeconds)} before requesting another email.`,
                userLock.retryAfterSeconds
            );
        }
        acquiredLocks.push(userLock.key);
    }

    if (cleanEmail) {
        const emailLock = await acquireCooldownLock(`cd:email:${cleanEmail}`, OTP_LIMITS.cooldownMs);
        if (!emailLock.acquired) {
            return fail(
                'OTP_COOLDOWN',
                `A verification code was recently sent to this email. Please wait ${formatWaitTime(emailLock.retryAfterSeconds)} before requesting another.`,
                emailLock.retryAfterSeconds
            );
        }
        acquiredLocks.push(emailLock.key);
    }

    // 2. Per-user 5 / 15 min and 15 / hour caps
    if (cleanUser) {
        const u15 = await incrementWindowCounter(`w15:user:${cleanUser}`, OTP_LIMITS.window15mMs, OTP_LIMITS.maxPerUser15m);
        if (!u15.allowed) {
            return fail(
                'OTP_RATE_LIMIT',
                `Maximum ${OTP_LIMITS.maxPerUser15m} verification emails per 15 minutes reached for this account. Please try again in ${formatWaitTime(u15.retryAfterSeconds)} or use Google Authenticator.`,
                u15.retryAfterSeconds
            );
        }
        acquiredCounters.push(u15.key);

        const u1h = await incrementWindowCounter(`w1h:user:${cleanUser}`, OTP_LIMITS.window1hMs, OTP_LIMITS.maxPerUser1h);
        if (!u1h.allowed) {
            return fail(
                'OTP_RATE_LIMIT',
                `Hourly email verification limit reached for this account. Please try again in ${formatWaitTime(u1h.retryAfterSeconds)} or use Google Authenticator.`,
                u1h.retryAfterSeconds
            );
        }
        acquiredCounters.push(u1h.key);
    }

    // 3. Per-destination-email 5 / 15 min and 15 / hour caps
    if (cleanEmail) {
        const e15 = await incrementWindowCounter(`w15:email:${cleanEmail}`, OTP_LIMITS.window15mMs, OTP_LIMITS.maxPerEmail15m);
        if (!e15.allowed) {
            return fail(
                'OTP_RATE_LIMIT',
                `Maximum ${OTP_LIMITS.maxPerEmail15m} verification emails per 15 minutes reached for this email address. Please wait ${formatWaitTime(e15.retryAfterSeconds)} or use Google Authenticator.`,
                e15.retryAfterSeconds
            );
        }
        acquiredCounters.push(e15.key);

        const e1h = await incrementWindowCounter(`w1h:email:${cleanEmail}`, OTP_LIMITS.window1hMs, OTP_LIMITS.maxPerEmail1h);
        if (!e1h.allowed) {
            return fail(
                'OTP_RATE_LIMIT',
                `Hourly verification email limit reached for this email address. Please wait ${formatWaitTime(e1h.retryAfterSeconds)} or use Google Authenticator.`,
                e1h.retryAfterSeconds
            );
        }
        acquiredCounters.push(e1h.key);
    }

    // 4. Per-IP 15-minute cap (stops single-IP multi-account OTP spraying)
    if (cleanIp && cleanIp !== 'unknown') {
        const ip15 = await incrementWindowCounter(`w15:ip:${cleanIp}`, OTP_LIMITS.window15mMs, OTP_LIMITS.maxPerIp15m);
        if (!ip15.allowed) {
            return fail(
                'OTP_IP_RATE_LIMIT',
                `Too many verification emails requested from this network. Please wait ${formatWaitTime(ip15.retryAfterSeconds)} or use Google Authenticator.`,
                ip15.retryAfterSeconds
            );
        }
        acquiredCounters.push(ip15.key);
    }

    // 5. Global server-wide SMTP circuit breaker (protects mail.anienterprises.com.bd from distributed DDoS)
    const g15 = await incrementWindowCounter('w15:global:otp', OTP_LIMITS.window15mMs, OTP_LIMITS.maxGlobal15m);
    if (!g15.allowed) {
        return fail(
            'OTP_GLOBAL_CIRCUIT_BREAKER',
            `Email verification service is temporarily busy due to high traffic. Please try again in ${formatWaitTime(g15.retryAfterSeconds)} or use Google Authenticator.`,
            g15.retryAfterSeconds
        );
    }
    acquiredCounters.push(g15.key);

    return {
        allowed: true,
        cooldownSeconds: Math.ceil(OTP_LIMITS.cooldownMs / 1000),
        releaseOnFailure: async () => {
            // Keep a short 10s backoff on SMTP failure so a down mail server isn't hammered,
            // while restoring the user's 15m/1h quota.
            await rollbackAcquired(acquiredLocks, acquiredCounters, true);
        }
    };
}

/**
 * Check if an account is temporarily locked out due to repeated failed MFA verification attempts
 * across multiple challenges/IPs (blocks challenge-cycling brute-force attacks).
 */
async function checkMfaVerifyLockout(username) {
    const cleanUser = String(username || '').trim().toLowerCase();
    if (!cleanUser) return { locked: false, failedCount: 0, remainingBeforeLockout: OTP_LIMITS.maxMfaVerifyFailures15m };

    const key = `mfafail:user:${cleanUser}`;
    const now = new Date();
    const doc = await OtpRateLimit.findOne({ key, expiresAt: { $gt: now } }).lean();
    const failedCount = doc?.count || 0;

    if (failedCount >= OTP_LIMITS.maxMfaVerifyFailures15m) {
        const remainingMs = Math.max(1000, new Date(doc.expiresAt).getTime() - Date.now());
        const retryAfterSeconds = Math.ceil(remainingMs / 1000);
        return {
            locked: true,
            failedCount,
            remainingBeforeLockout: 0,
            retryAfterSeconds,
            message: `Too many failed MFA verification attempts on this account. Please wait ${formatWaitTime(retryAfterSeconds)} and try again.`
        };
    }

    return {
        locked: false,
        failedCount,
        remainingBeforeLockout: Math.max(0, OTP_LIMITS.maxMfaVerifyFailures15m - failedCount)
    };
}

/**
 * Atomically record a failed MFA verification attempt for an account across all challenges.
 */
async function recordMfaVerifyFailure(username) {
    const cleanUser = String(username || '').trim().toLowerCase();
    if (!cleanUser) return { count: 0, locked: false, retryAfterSeconds: 0 };

    const key = `mfafail:user:${cleanUser}`;
    const now = new Date();
    const windowMs = OTP_LIMITS.mfaVerifyLockoutWindowMs;
    const nextExpiry = new Date(now.getTime() + windowMs);

    let doc = await OtpRateLimit.findOneAndUpdate(
        { key, expiresAt: { $gt: now } },
        { $inc: { count: 1 }, $set: { lastSentAt: now } },
        { returnDocument: 'after' }
    );

    if (!doc) {
        doc = await OtpRateLimit.findOneAndUpdate(
            { key, expiresAt: { $lte: now } },
            { $set: { count: 1, lastSentAt: now, windowStart: now, expiresAt: nextExpiry } },
            { returnDocument: 'after' }
        );
    }

    if (!doc) {
        try {
            doc = await OtpRateLimit.create({
                key,
                count: 1,
                lastSentAt: now,
                windowStart: now,
                expiresAt: nextExpiry
            });
        } catch (err) {
            if (err && err.code === 11000) {
                doc = await OtpRateLimit.findOneAndUpdate(
                    { key },
                    { $inc: { count: 1 }, $set: { lastSentAt: now } },
                    { returnDocument: 'after' }
                );
            } else {
                throw err;
            }
        }
    }

    const count = doc?.count || 1;
    const locked = count >= OTP_LIMITS.maxMfaVerifyFailures15m;
    const remainingMs = doc?.expiresAt
        ? Math.max(1000, new Date(doc.expiresAt).getTime() - Date.now())
        : windowMs;
    const retryAfterSeconds = Math.ceil(remainingMs / 1000);

    return {
        count,
        locked,
        retryAfterSeconds,
        message: locked
            ? `Too many failed MFA verification attempts on this account. Verification is temporarily locked for ${formatWaitTime(retryAfterSeconds)}.`
            : ''
    };
}

/**
 * Clear account-level MFA failure counter upon successful MFA verification.
 */
async function clearMfaVerifyFailures(username) {
    const cleanUser = String(username || '').trim().toLowerCase();
    if (!cleanUser) return;
    await OtpRateLimit.deleteOne({ key: `mfafail:user:${cleanUser}` }).catch(() => { });
}

module.exports = {
    OTP_LIMITS,
    acquireOtpSendSlot,
    checkMfaVerifyLockout,
    recordMfaVerifyFailure,
    clearMfaVerifyFailures
};
