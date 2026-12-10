const {
    EMAIL_OTP_TTL_MS,
    EMAIL_RESEND_COOLDOWN_MS,
    MAX_CHALLENGE_ATTEMPTS,
    MAX_RESENDS_PER_CHALLENGE,
    hashSecretValue,
    generateNumericOtp,
    normalizeEmail,
    isValidEmail,
    maskEmail,
    createTotpSetupPayload,
    verifyTotpCode,
    verifyHashedOtp,
    generateRecoveryCodes,
    findMatchingRecoveryCodeIndex,
    getSafeMfaStatus
} = require('../services/mfaService');
const {
    isSmtpConfigured,
    sendMfaOtpEmail,
    verifySmtpConnection
} = require('../services/emailService');
const {
    acquireOtpSendSlot,
    checkMfaVerifyLockout,
    recordMfaVerifyFailure,
    clearMfaVerifyFailures
} = require('../services/otpGuardService');

const PRE_AUTH_MFA_PATHS = [
    '/api/auth/mfa/verify',
    '/api/auth/mfa/send-email',
    '/api/auth/mfa/enroll/totp/init',
    '/api/auth/mfa/enroll/totp/confirm',
    '/api/auth/mfa/enroll/email/send',
    '/api/auth/mfa/enroll/email/confirm'
];

function ensureMfaSubdoc(user) {
    if (!user.mfa) {
        user.mfa = {
            enabled: false,
            methods: { email: false, totp: false },
            preferredMethod: 'totp',
            recoveryCodes: []
        };
    }
    if (!user.mfa.methods) {
        user.mfa.methods = { email: false, totp: false };
    }
    if (!Array.isArray(user.mfa.recoveryCodes)) {
        user.mfa.recoveryCodes = [];
    }
}

function registerMfaRoutes(apiRouter, deps) {
    const {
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
    } = deps;

    const loadChallenge = async (req, res, expectedMode) => {
        const mfaToken = req.body?.mfaToken;
        if (!mfaToken || typeof mfaToken !== 'string') {
            res.status(400).json({ message: 'Missing verification session token. Please log in again.', code: 'MFA_SESSION_EXPIRED' });
            return null;
        }

        const tokenHash = hashSecretValue(mfaToken);
        const challenge = await MfaChallenge.findOne({ tokenHash });
        if (!challenge) {
            res.status(401).json({ message: 'Verification session expired or invalid. Please log in again.', code: 'MFA_SESSION_EXPIRED' });
            return null;
        }

        if (new Date(challenge.expiresAt).getTime() < Date.now()) {
            await MfaChallenge.deleteOne({ _id: challenge._id }).catch(() => { });
            res.status(401).json({ message: 'Verification session expired. Please log in again.', code: 'MFA_SESSION_EXPIRED' });
            return null;
        }

        if (expectedMode && challenge.mode !== expectedMode) {
            res.status(400).json({ message: 'Invalid verification step. Please log in again.', code: 'MFA_INVALID_MODE' });
            return null;
        }

        const currentUa = req.headers['user-agent'] || 'unknown';
        if (challenge.userAgent && challenge.userAgent !== currentUa) {
            await MfaChallenge.deleteOne({ _id: challenge._id }).catch(() => { });
            res.status(401).json({ message: 'Device signature mismatch. Please log in again.', code: 'MFA_SESSION_EXPIRED' });
            return null;
        }

        if ((challenge.attempts || 0) >= MAX_CHALLENGE_ATTEMPTS) {
            await MfaChallenge.deleteMany({ userId: challenge.userId }).catch(() => { });
            res.status(429).json({ message: 'Too many failed verification attempts. Please log in again.', code: 'MFA_MAX_ATTEMPTS' });
            return null;
        }

        const user = await User.findById(challenge.userId);
        if (!user) {
            await MfaChallenge.deleteOne({ _id: challenge._id }).catch(() => { });
            res.status(401).json({ message: 'User account no longer exists.', code: 'MFA_SESSION_EXPIRED' });
            return null;
        }

        ensureMfaSubdoc(user);

        // Defense-in-depth: an already-enrolled account must NEVER be allowed to access /enroll/* routes
        if (expectedMode === 'enroll' && user.mfa.enabled) {
            await MfaChallenge.deleteOne({ _id: challenge._id }).catch(() => { });
            res.status(403).json({
                message: 'Two-factor authentication is already active on this account. Please log in normally.',
                code: 'MFA_ALREADY_ENROLLED'
            });
            return null;
        }

        const lockout = await checkMfaVerifyLockout(user.username);
        if (lockout.locked) {
            await MfaChallenge.deleteMany({ userId: user._id }).catch(() => { });
            res.status(429).json({
                message: lockout.message,
                code: 'MFA_ACCOUNT_LOCKED',
                retryAfterSeconds: lockout.retryAfterSeconds
            });
            return null;
        }

        return { challenge, user };
    };

    /**
     * Atomically reserve 1 verification attempt BEFORE evaluating the OTP/TOTP/Recovery code.
     * Prevents parallel single-packet bursts from exceeding MAX_CHALLENGE_ATTEMPTS.
     */
    const reserveVerificationAttempt = async (req, res, expectedMode) => {
        const mfaToken = req.body?.mfaToken;
        const code = req.body?.code;
        if (!mfaToken || typeof mfaToken !== 'string') {
            res.status(400).json({ message: 'Missing verification session token. Please log in again.', code: 'MFA_SESSION_EXPIRED' });
            return null;
        }
        if (typeof code !== 'string' || !code.trim()) {
            res.status(400).json({ message: 'Please enter a valid verification code.' });
            return null;
        }

        const tokenHash = hashSecretValue(mfaToken);
        const now = new Date();
        const challenge = await MfaChallenge.findOneAndUpdate(
            {
                tokenHash,
                mode: expectedMode,
                expiresAt: { $gt: now },
                attempts: { $lt: MAX_CHALLENGE_ATTEMPTS }
            },
            { $inc: { attempts: 1 } },
            { returnDocument: 'after' }
        );

        if (!challenge) {
            const existing = await MfaChallenge.findOne({ tokenHash }).lean();
            if (!existing || new Date(existing.expiresAt).getTime() <= Date.now()) {
                if (existing) await MfaChallenge.deleteOne({ _id: existing._id }).catch(() => { });
                res.status(401).json({ message: 'Verification session expired or invalid. Please log in again.', code: 'MFA_SESSION_EXPIRED' });
                return null;
            }
            if (existing.mode !== expectedMode) {
                res.status(400).json({ message: 'Invalid verification step. Please log in again.', code: 'MFA_INVALID_MODE' });
                return null;
            }
            // Exhausted all challenge attempts -> burn all active challenges for this user so OTP cannot be carried over
            await MfaChallenge.deleteMany({ userId: existing.userId }).catch(() => { });
            res.status(429).json({
                message: 'Too many failed attempts. Your verification session has been reset—please log in again.',
                code: 'MFA_MAX_ATTEMPTS',
                remainingAttempts: 0
            });
            return null;
        }

        const currentUa = req.headers['user-agent'] || 'unknown';
        if (challenge.userAgent && challenge.userAgent !== currentUa) {
            await MfaChallenge.deleteOne({ _id: challenge._id }).catch(() => { });
            res.status(401).json({ message: 'Device signature mismatch. Please log in again.', code: 'MFA_SESSION_EXPIRED' });
            return null;
        }

        const user = await User.findById(challenge.userId);
        if (!user) {
            await MfaChallenge.deleteOne({ _id: challenge._id }).catch(() => { });
            res.status(401).json({ message: 'User account no longer exists.', code: 'MFA_SESSION_EXPIRED' });
            return null;
        }

        ensureMfaSubdoc(user);

        if (expectedMode === 'enroll' && user.mfa.enabled) {
            await MfaChallenge.deleteOne({ _id: challenge._id }).catch(() => { });
            res.status(403).json({
                message: 'Two-factor authentication is already active on this account. Please log in normally.',
                code: 'MFA_ALREADY_ENROLLED'
            });
            return null;
        }

        const lockout = await checkMfaVerifyLockout(user.username);
        if (lockout.locked) {
            await MfaChallenge.deleteMany({ userId: user._id }).catch(() => { });
            res.status(429).json({
                message: lockout.message,
                code: 'MFA_ACCOUNT_LOCKED',
                retryAfterSeconds: lockout.retryAfterSeconds
            });
            return null;
        }

        return { challenge, user };
    };

    const handleFailedVerification = async (req, user, challenge, res, reason) => {
        const acctFailure = await recordMfaVerifyFailure(user.username);
        const remainingAttempts = Math.max(0, MAX_CHALLENGE_ATTEMPTS - (challenge.attempts || 0));

        if (acctFailure.locked) {
            await MfaChallenge.deleteMany({ userId: user._id }).catch(() => { });
            await recordMfaAudit(req, user, 'MFA_ACCOUNT_LOCKED', `Account MFA locked for 15m after ${acctFailure.count} failed attempts`);
            return res.status(429).json({
                message: acctFailure.message,
                code: 'MFA_ACCOUNT_LOCKED',
                remainingAttempts: 0,
                retryAfterSeconds: acctFailure.retryAfterSeconds
            });
        }

        if (remainingAttempts <= 0) {
            // Burn ALL pending challenges for this user so an exhausted Email OTP cannot be carried over
            await MfaChallenge.deleteMany({ userId: user._id }).catch(() => { });
            return res.status(429).json({
                message: 'Too many failed attempts. Your verification session has been reset—please log in again.',
                code: 'MFA_MAX_ATTEMPTS',
                remainingAttempts: 0
            });
        }

        return res.status(401).json({
            message: `${reason} (${remainingAttempts} attempt${remainingAttempts === 1 ? '' : 's'} remaining)`,
            remainingAttempts
        });
    };

    const recordMfaAudit = async (req, user, action, description) => {
        try {
            if (typeof logActivity === 'function') {
                await logActivity({
                    username: user.username,
                    name: user.name || user.username,
                    role: user.role || '',
                    action,
                    module: 'Auth / MFA',
                    description,
                    ipAddress: getClientIp(req),
                    userAgent: req.headers['user-agent'] || ''
                });
            }
        } catch (_) { /* non-blocking audit log */ }
    };

    // =========================================================================
    // 1. PRE-AUTH LOGIN VERIFICATION ROUTES
    // =========================================================================

    // Send or resend Email OTP during login verification (or switch from TOTP to Email)
    apiRouter.post('/api/auth/mfa/send-email', mfaLimiter, async (req, res) => {
        try {
            const ctx = await loadChallenge(req, res, 'verify');
            if (!ctx) return;
            const { challenge, user } = ctx;

            if (!user.mfa.methods.email) {
                return res.status(400).json({ message: 'Email OTP is not enabled on this account.' });
            }

            const targetEmail = await resolveUserEmail(user);
            if (!isValidEmail(targetEmail)) {
                return res.status(400).json({
                    message: 'No valid email address is registered on your account. Please use Google Authenticator, a recovery code, or contact your administrator.'
                });
            }

            if (challenge.lastEmailSentAt) {
                const elapsed = Date.now() - new Date(challenge.lastEmailSentAt).getTime();
                if (elapsed < EMAIL_RESEND_COOLDOWN_MS) {
                    const waitSeconds = Math.ceil((EMAIL_RESEND_COOLDOWN_MS - elapsed) / 1000);
                    return res.status(429).json({
                        message: `Please wait ${waitSeconds}s before requesting another code.`,
                        resendCooldownSeconds: waitSeconds
                    });
                }
            }

            if ((challenge.resendCount || 0) >= MAX_RESENDS_PER_CHALLENGE) {
                return res.status(429).json({
                    message: 'Maximum email resend limit reached for this login session. Please log in again.',
                    code: 'MFA_MAX_RESENDS'
                });
            }

            const clientIp = getClientIp(req);
            const slot = await acquireOtpSendSlot({
                username: user.username,
                email: targetEmail,
                ip: clientIp
            });
            if (!slot.allowed) {
                return res.status(429).json({
                    message: slot.message,
                    code: slot.code,
                    resendCooldownSeconds: slot.retryAfterSeconds
                });
            }

            const otp = generateNumericOtp(6);
            try {
                await sendMfaOtpEmail({
                    to: targetEmail,
                    name: user.name || user.username,
                    otp,
                    ipAddress: clientIp,
                    userAgent: req.headers['user-agent'] || '',
                    purpose: 'login'
                });
            } catch (mailErr) {
                await slot.releaseOnFailure();
                throw mailErr;
            }

            challenge.emailTarget = targetEmail;
            challenge.emailOtpHash = hashSecretValue(otp);
            challenge.emailOtpExpiresAt = new Date(Date.now() + EMAIL_OTP_TTL_MS);
            challenge.lastEmailSentAt = new Date();
            challenge.resendCount = (challenge.resendCount || 0) + 1;
            await challenge.save();

            return res.json({
                success: true,
                maskedEmail: maskEmail(targetEmail),
                resendCooldownSeconds: slot.cooldownSeconds,
                message: `Verification code sent to ${maskEmail(targetEmail)}.`
            });
        } catch (err) {
            console.error('[MFA send-email] Error:', err);
            return res.status(500).json({
                message: err.code === 'SMTP_NOT_CONFIGURED'
                    ? err.message
                    : 'Failed to send verification email. Please check server email settings or use Google Authenticator.'
            });
        }
    });

    // Verify 2nd factor (Google Authenticator TOTP, Email OTP, or Recovery Code) to complete login
    apiRouter.post('/api/auth/mfa/verify', mfaLimiter, async (req, res) => {
        try {
            const ctx = await reserveVerificationAttempt(req, res, 'verify');
            if (!ctx) return;
            const { challenge, user } = ctx;

            const { code, method } = req.body || {};
            const selectedMethod = String(method || user.mfa.preferredMethod || 'totp').toLowerCase();

            let usedRecoveryCode = false;
            let updatedUser = user;

            if (selectedMethod === 'totp') {
                if (!user.mfa.methods.totp || !user.mfa.totpSecretEncrypted) {
                    return res.status(400).json({ message: 'Google Authenticator is not enabled for this account.' });
                }
                const check = verifyTotpCode(user.mfa.totpSecretEncrypted, code, user.mfa.lastTotpStep);
                if (!check.valid) {
                    return handleFailedVerification(req, user, challenge, res, check.reason);
                }

                // Atomically consume this challenge first (prevents same-challenge parallel replay)
                const consumed = await MfaChallenge.findOneAndDelete({ _id: challenge._id });
                if (!consumed) {
                    return res.status(401).json({ message: 'Verification session already used. Please log in again.', code: 'MFA_SESSION_EXPIRED' });
                }

                // Atomically claim the TOTP 30s time step (prevents cross-challenge parallel TOTP replay)
                const claimed = await User.findOneAndUpdate(
                    {
                        _id: user._id,
                        'mfa.methods.totp': true,
                        $or: [
                            { 'mfa.lastTotpStep': null },
                            { 'mfa.lastTotpStep': { $exists: false } },
                            { 'mfa.lastTotpStep': { $lt: check.step } }
                        ]
                    },
                    { $set: { 'mfa.lastTotpStep': check.step } },
                    { returnDocument: 'after' }
                );
                if (!claimed) {
                    return res.status(401).json({ message: 'This code was already used. Wait for the next code in Google Authenticator.' });
                }
                updatedUser = claimed;
            } else if (selectedMethod === 'email') {
                if (!user.mfa.methods.email) {
                    return res.status(400).json({ message: 'Email OTP is not enabled for this account.' });
                }
                const check = verifyHashedOtp(code, challenge.emailOtpHash, challenge.emailOtpExpiresAt);
                if (!check.valid) {
                    return handleFailedVerification(req, user, challenge, res, check.reason);
                }

                // Atomically consume this challenge (single-use Email OTP guarantee even under parallel burst)
                const consumed = await MfaChallenge.findOneAndDelete({ _id: challenge._id });
                if (!consumed) {
                    return res.status(401).json({ message: 'Verification code already used. Please log in again.', code: 'MFA_SESSION_EXPIRED' });
                }
            } else if (selectedMethod === 'recovery') {
                const idx = findMatchingRecoveryCodeIndex(code, user.mfa.recoveryCodes);
                if (idx === -1) {
                    return handleFailedVerification(req, user, challenge, res, 'Invalid or already used recovery code.');
                }

                // Atomically consume the challenge first
                const consumed = await MfaChallenge.findOneAndDelete({ _id: challenge._id });
                if (!consumed) {
                    return res.status(401).json({ message: 'Verification session already used. Please log in again.', code: 'MFA_SESSION_EXPIRED' });
                }

                // Atomically mark this exact single-use recovery code as used (blocks parallel double-spend)
                const normalizedRec = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
                const recHash = hashSecretValue(normalizedRec);
                const claimed = await User.findOneAndUpdate(
                    {
                        _id: user._id,
                        'mfa.recoveryCodes': { $elemMatch: { codeHash: recHash, usedAt: null } }
                    },
                    { $set: { 'mfa.recoveryCodes.$.usedAt': new Date() } },
                    { returnDocument: 'after' }
                );
                if (!claimed) {
                    return res.status(401).json({ message: 'Invalid or already used recovery code.' });
                }
                updatedUser = claimed;
                usedRecoveryCode = true;
            } else {
                return res.status(400).json({ message: 'Unsupported MFA verification method.' });
            }

            // Burn any other pending challenges for this user and clear MFA failure counter
            await MfaChallenge.deleteMany({ userId: user._id }).catch(() => { });
            await clearMfaVerifyFailures(user.username);

            // Re-validate active status & build user login context
            const loginCtx = await buildUserLoginContext(updatedUser);
            if (loginCtx.blocked) {
                return res.status(loginCtx.status || 403).json({ message: loginCtx.message });
            }

            const sessionPayload = await finalizeAuthenticatedSession(req, updatedUser, loginCtx.userData, challenge.rememberMe);
            await recordMfaAudit(req, updatedUser, 'LOGIN_MFA_VERIFIED', `Logged in with MFA (${selectedMethod})`);

            const recoveryCodesRemaining = (updatedUser.mfa?.recoveryCodes || []).filter(c => c && !c.usedAt).length;

            return res.json({
                ...sessionPayload,
                usedRecoveryCode,
                recoveryCodesRemaining
            });
        } catch (err) {
            console.error('[MFA verify] Error:', err);
            return res.status(500).json({ message: 'Server error during MFA verification.' });
        }
    });

    // =========================================================================
    // 2. PRE-AUTH MANDATORY FIRST-LOGIN ENROLLMENT ROUTES
    // =========================================================================

    // Start Google Authenticator enrollment during mandatory first login
    apiRouter.post('/api/auth/mfa/enroll/totp/init', mfaLimiter, async (req, res) => {
        try {
            const ctx = await loadChallenge(req, res, 'enroll');
            if (!ctx) return;
            const { challenge, user } = ctx;

            const resolvedEmail = await resolveUserEmail(user);
            const accountLabel = resolvedEmail ? `${user.username} (${resolvedEmail})` : user.username;
            const setup = await createTotpSetupPayload(accountLabel);

            challenge.totpTempSecretEncrypted = setup.encryptedSecret;
            await challenge.save();

            return res.json({
                success: true,
                issuer: setup.issuer,
                manualSecret: setup.manualSecret,
                otpauthUrl: setup.otpauthUrl,
                qrCodeDataUrl: setup.qrCodeDataUrl
            });
        } catch (err) {
            console.error('[MFA enroll totp init] Error:', err);
            return res.status(500).json({ message: 'Failed to generate Google Authenticator setup QR code.' });
        }
    });

    // Confirm Google Authenticator code during mandatory first login -> activate & sign in
    apiRouter.post('/api/auth/mfa/enroll/totp/confirm', mfaLimiter, async (req, res) => {
        try {
            const ctx = await reserveVerificationAttempt(req, res, 'enroll');
            if (!ctx) return;
            const { challenge, user } = ctx;

            if (!challenge.totpTempSecretEncrypted) {
                return res.status(400).json({ message: 'Please generate the Google Authenticator QR code first.' });
            }

            const check = verifyTotpCode(challenge.totpTempSecretEncrypted, req.body?.code, null);
            if (!check.valid) {
                return handleFailedVerification(req, user, challenge, res, check.reason);
            }

            // Atomically consume this enrollment challenge first
            const consumed = await MfaChallenge.findOneAndDelete({ _id: challenge._id });
            if (!consumed) {
                return res.status(401).json({ message: 'Setup session already used. Please log in again.', code: 'MFA_SESSION_EXPIRED' });
            }

            const loginCtx = await buildUserLoginContext(user);
            if (loginCtx.blocked) {
                await MfaChallenge.deleteMany({ userId: user._id }).catch(() => { });
                return res.status(loginCtx.status || 403).json({ message: loginCtx.message });
            }

            const { plainCodes, hashedEntries } = generateRecoveryCodes(8);
            // Atomically activate MFA only if not already enabled (blocks race overwriting an enrolled account)
            const activatedUser = await User.findOneAndUpdate(
                { _id: user._id, 'mfa.enabled': { $ne: true } },
                {
                    $set: {
                        'mfa.enabled': true,
                        'mfa.methods.totp': true,
                        'mfa.preferredMethod': 'totp',
                        'mfa.totpSecretEncrypted': challenge.totpTempSecretEncrypted,
                        'mfa.totpTempSecretEncrypted': null,
                        'mfa.totpVerifiedAt': new Date(),
                        'mfa.lastTotpStep': check.step,
                        'mfa.recoveryCodes': hashedEntries
                    }
                },
                { returnDocument: 'after' }
            );
            if (!activatedUser) {
                return res.status(403).json({ message: 'MFA is already enabled on this account. Please log in normally.' });
            }

            await MfaChallenge.deleteMany({ userId: user._id }).catch(() => { });
            await clearMfaVerifyFailures(user.username);

            const sessionPayload = await finalizeAuthenticatedSession(req, activatedUser, loginCtx.userData, challenge.rememberMe);
            await recordMfaAudit(req, activatedUser, 'MFA_ENROLLED', 'Enrolled mandatory Google Authenticator MFA on login');

            return res.json({
                ...sessionPayload,
                enrolledMethod: 'totp',
                recoveryCodes: plainCodes
            });
        } catch (err) {
            console.error('[MFA enroll totp confirm] Error:', err);
            return res.status(500).json({ message: 'Failed to complete Google Authenticator setup.' });
        }
    });

    // Send Email OTP during mandatory first-login enrollment
    apiRouter.post('/api/auth/mfa/enroll/email/send', mfaLimiter, async (req, res) => {
        try {
            const ctx = await loadChallenge(req, res, 'enroll');
            if (!ctx) return;
            const { challenge, user } = ctx;

            const existingEmail = await resolveUserEmail(user);
            let targetEmail = existingEmail;

            // Only accept a user-supplied email if no email is currently on file (prevents hijacking an existing email)
            if (!isValidEmail(targetEmail)) {
                const supplied = normalizeEmail(req.body?.email || '');
                if (!isValidEmail(supplied)) {
                    return res.status(400).json({
                        message: 'Please enter a valid email address to receive your verification code.'
                    });
                }
                targetEmail = supplied;
            }

            if (challenge.lastEmailSentAt) {
                const elapsed = Date.now() - new Date(challenge.lastEmailSentAt).getTime();
                if (elapsed < EMAIL_RESEND_COOLDOWN_MS) {
                    const waitSeconds = Math.ceil((EMAIL_RESEND_COOLDOWN_MS - elapsed) / 1000);
                    return res.status(429).json({
                        message: `Please wait ${waitSeconds}s before requesting another code.`,
                        resendCooldownSeconds: waitSeconds
                    });
                }
            }

            if ((challenge.resendCount || 0) >= MAX_RESENDS_PER_CHALLENGE) {
                return res.status(429).json({
                    message: 'Maximum email resend limit reached for this setup session. Please log in again.',
                    code: 'MFA_MAX_RESENDS'
                });
            }

            const clientIp = getClientIp(req);
            const slot = await acquireOtpSendSlot({
                username: user.username,
                email: targetEmail,
                ip: clientIp
            });
            if (!slot.allowed) {
                return res.status(429).json({
                    message: slot.message,
                    code: slot.code,
                    resendCooldownSeconds: slot.retryAfterSeconds
                });
            }

            const otp = generateNumericOtp(6);
            try {
                await sendMfaOtpEmail({
                    to: targetEmail,
                    name: user.name || user.username,
                    otp,
                    ipAddress: clientIp,
                    userAgent: req.headers['user-agent'] || '',
                    purpose: 'setup'
                });
            } catch (mailErr) {
                await slot.releaseOnFailure();
                throw mailErr;
            }

            challenge.emailTarget = targetEmail;
            challenge.emailOtpHash = hashSecretValue(otp);
            challenge.emailOtpExpiresAt = new Date(Date.now() + EMAIL_OTP_TTL_MS);
            challenge.lastEmailSentAt = new Date();
            challenge.resendCount = (challenge.resendCount || 0) + 1;
            await challenge.save();

            return res.json({
                success: true,
                email: targetEmail,
                maskedEmail: maskEmail(targetEmail),
                resendCooldownSeconds: slot.cooldownSeconds,
                message: `Verification code sent to ${maskEmail(targetEmail)}.`
            });
        } catch (err) {
            console.error('[MFA enroll email send] Error:', err);
            return res.status(500).json({
                message: err.code === 'SMTP_NOT_CONFIGURED'
                    ? err.message
                    : 'Failed to send verification email. Please verify server SMTP settings or set up Google Authenticator instead.'
            });
        }
    });

    // Confirm Email OTP during mandatory first-login enrollment -> activate & sign in
    apiRouter.post('/api/auth/mfa/enroll/email/confirm', mfaLimiter, async (req, res) => {
        try {
            const ctx = await reserveVerificationAttempt(req, res, 'enroll');
            if (!ctx) return;
            const { challenge, user } = ctx;

            const check = verifyHashedOtp(req.body?.code, challenge.emailOtpHash, challenge.emailOtpExpiresAt);
            if (!check.valid) {
                return handleFailedVerification(req, user, challenge, res, check.reason);
            }

            // Atomically consume enrollment challenge first
            const consumed = await MfaChallenge.findOneAndDelete({ _id: challenge._id });
            if (!consumed) {
                return res.status(401).json({ message: 'Setup session already used. Please log in again.', code: 'MFA_SESSION_EXPIRED' });
            }

            const loginCtx = await buildUserLoginContext(user);
            if (loginCtx.blocked) {
                await MfaChallenge.deleteMany({ userId: user._id }).catch(() => { });
                return res.status(loginCtx.status || 403).json({ message: loginCtx.message });
            }

            const { plainCodes, hashedEntries } = generateRecoveryCodes(8);
            const setFields = {
                'mfa.enabled': true,
                'mfa.methods.email': true,
                'mfa.preferredMethod': 'email',
                'mfa.recoveryCodes': hashedEntries
            };
            if (challenge.emailTarget && !isValidEmail(user.email)) {
                setFields.email = challenge.emailTarget;
            }

            const activatedUser = await User.findOneAndUpdate(
                { _id: user._id, 'mfa.enabled': { $ne: true } },
                { $set: setFields },
                { returnDocument: 'after' }
            );
            if (!activatedUser) {
                return res.status(403).json({ message: 'MFA is already enabled on this account. Please log in normally.' });
            }

            if (setFields.email) {
                await syncUserEmailToEmployee(user.username, setFields.email);
            }

            await MfaChallenge.deleteMany({ userId: user._id }).catch(() => { });
            await clearMfaVerifyFailures(user.username);

            const sessionPayload = await finalizeAuthenticatedSession(req, activatedUser, loginCtx.userData, challenge.rememberMe);
            await recordMfaAudit(req, activatedUser, 'MFA_ENROLLED', 'Enrolled mandatory Email OTP MFA on login');

            return res.json({
                ...sessionPayload,
                enrolledMethod: 'email',
                recoveryCodes: plainCodes
            });
        } catch (err) {
            console.error('[MFA enroll email confirm] Error:', err);
            return res.status(500).json({ message: 'Failed to complete Email OTP setup.' });
        }
    });

    // =========================================================================
    // 3. AUTHENTICATED USER PROFILE MFA MANAGEMENT ROUTES
    // =========================================================================

    apiRouter.get('/api/auth/mfa/status', async (req, res) => {
        try {
            const sessionUser = req.session?.user;
            if (!sessionUser) return res.status(401).json({ message: 'Unauthorized' });

            const user = await User.findOne({ username: sessionUser.username });
            if (!user) return res.status(404).json({ message: 'User not found' });
            ensureMfaSubdoc(user);

            const resolvedEmail = await resolveUserEmail(user);
            return res.json({
                ...getSafeMfaStatus(user, resolvedEmail),
                smtpConfigured: isSmtpConfigured()
            });
        } catch (err) {
            console.error('[MFA status] Error:', err);
            return res.status(500).json({ message: 'Failed to load MFA status.' });
        }
    });

    // Generate Google Authenticator QR code from Profile -> Security
    apiRouter.post('/api/auth/mfa/totp/setup', async (req, res) => {
        try {
            const sessionUser = req.session?.user;
            if (!sessionUser) return res.status(401).json({ message: 'Unauthorized' });

            const user = await User.findOne({ username: sessionUser.username });
            if (!user) return res.status(404).json({ message: 'User not found' });
            ensureMfaSubdoc(user);

            const resolvedEmail = await resolveUserEmail(user);
            const accountLabel = resolvedEmail ? `${user.username} (${resolvedEmail})` : user.username;
            const setup = await createTotpSetupPayload(accountLabel);

            user.mfa.totpTempSecretEncrypted = setup.encryptedSecret;
            user.markModified('mfa');
            await user.save();

            return res.json({
                success: true,
                issuer: setup.issuer,
                manualSecret: setup.manualSecret,
                otpauthUrl: setup.otpauthUrl,
                qrCodeDataUrl: setup.qrCodeDataUrl
            });
        } catch (err) {
            console.error('[MFA totp setup] Error:', err);
            return res.status(500).json({ message: 'Failed to start Google Authenticator setup.' });
        }
    });

    // Confirm Google Authenticator code from Profile -> Security
    apiRouter.post('/api/auth/mfa/totp/verify-setup', async (req, res) => {
        try {
            const sessionUser = req.session?.user;
            if (!sessionUser) return res.status(401).json({ message: 'Unauthorized' });

            const user = await User.findOne({ username: sessionUser.username });
            if (!user) return res.status(404).json({ message: 'User not found' });
            ensureMfaSubdoc(user);

            if (!user.mfa.totpTempSecretEncrypted) {
                return res.status(400).json({ message: 'Please start Google Authenticator setup first.' });
            }

            const check = verifyTotpCode(user.mfa.totpTempSecretEncrypted, req.body?.code, null);
            if (!check.valid) {
                return res.status(400).json({ message: check.reason });
            }

            let generatedRecoveryCodes = null;
            const unusedCount = (user.mfa.recoveryCodes || []).filter(c => c && !c.usedAt).length;
            if (unusedCount === 0) {
                const { plainCodes, hashedEntries } = generateRecoveryCodes(8);
                user.mfa.recoveryCodes = hashedEntries;
                generatedRecoveryCodes = plainCodes;
            }

            user.mfa.enabled = true;
            user.mfa.methods.totp = true;
            if (!user.mfa.methods.email) {
                user.mfa.preferredMethod = 'totp';
            }
            user.mfa.totpSecretEncrypted = user.mfa.totpTempSecretEncrypted;
            user.mfa.totpTempSecretEncrypted = null;
            user.mfa.totpVerifiedAt = new Date();
            user.mfa.lastTotpStep = check.step;
            user.markModified('mfa');
            await user.save();

            await recordMfaAudit(req, user, 'MFA_TOTP_ENABLED', 'Enabled Google Authenticator MFA');
            const resolvedEmail = await resolveUserEmail(user);

            return res.json({
                success: true,
                message: 'Google Authenticator enabled successfully!',
                mfa: getSafeMfaStatus(user, resolvedEmail),
                recoveryCodes: generatedRecoveryCodes
            });
        } catch (err) {
            console.error('[MFA totp verify-setup] Error:', err);
            return res.status(500).json({ message: 'Failed to verify Google Authenticator code.' });
        }
    });

    // Send Email OTP setup confirmation code from Profile -> Security
    apiRouter.post('/api/auth/mfa/email/send-setup-code', mfaLimiter, async (req, res) => {
        try {
            const sessionUser = req.session?.user;
            if (!sessionUser) return res.status(401).json({ message: 'Unauthorized' });

            const user = await User.findOne({ username: sessionUser.username });
            if (!user) return res.status(404).json({ message: 'User not found' });
            ensureMfaSubdoc(user);

            const suppliedEmail = normalizeEmail(req.body?.email || '');
            const resolvedEmail = await resolveUserEmail(user);
            const targetEmail = isValidEmail(suppliedEmail) ? suppliedEmail : resolvedEmail;

            if (!isValidEmail(targetEmail)) {
                return res.status(400).json({
                    message: 'Please save a valid email address in your Personal Info tab first.'
                });
            }

            const clientIp = getClientIp(req);
            const slot = await acquireOtpSendSlot({
                username: user.username,
                email: targetEmail,
                ip: clientIp
            });
            if (!slot.allowed) {
                return res.status(429).json({
                    message: slot.message,
                    code: slot.code,
                    resendCooldownSeconds: slot.retryAfterSeconds
                });
            }

            const otp = generateNumericOtp(6);
            try {
                await sendMfaOtpEmail({
                    to: targetEmail,
                    name: user.name || user.username,
                    otp,
                    ipAddress: clientIp,
                    userAgent: req.headers['user-agent'] || '',
                    purpose: 'setup'
                });
            } catch (mailErr) {
                await slot.releaseOnFailure();
                throw mailErr;
            }

            user.mfa.emailSetupTarget = targetEmail;
            user.mfa.emailSetupOtpHash = hashSecretValue(otp);
            user.mfa.emailSetupOtpExpiresAt = new Date(Date.now() + EMAIL_OTP_TTL_MS);
            user.mfa.emailSetupLastSentAt = new Date();
            user.markModified('mfa');
            await user.save();

            return res.json({
                success: true,
                email: targetEmail,
                maskedEmail: maskEmail(targetEmail),
                resendCooldownSeconds: slot.cooldownSeconds,
                message: `Verification code sent to ${maskEmail(targetEmail)}.`
            });
        } catch (err) {
            console.error('[MFA email send-setup-code] Error:', err);
            return res.status(500).json({
                message: err.code === 'SMTP_NOT_CONFIGURED'
                    ? err.message
                    : 'Failed to send verification email. Please verify SMTP email settings on the server.'
            });
        }
    });

    // Confirm Email OTP setup from Profile -> Security
    apiRouter.post('/api/auth/mfa/email/verify-setup', async (req, res) => {
        try {
            const sessionUser = req.session?.user;
            if (!sessionUser) return res.status(401).json({ message: 'Unauthorized' });

            const user = await User.findOne({ username: sessionUser.username });
            if (!user) return res.status(404).json({ message: 'User not found' });
            ensureMfaSubdoc(user);

            const check = verifyHashedOtp(
                req.body?.code,
                user.mfa.emailSetupOtpHash,
                user.mfa.emailSetupOtpExpiresAt
            );
            if (!check.valid) {
                return res.status(400).json({ message: check.reason });
            }

            if (user.mfa.emailSetupTarget && isValidEmail(user.mfa.emailSetupTarget)) {
                user.email = user.mfa.emailSetupTarget;
                await syncUserEmailToEmployee(user.username, user.mfa.emailSetupTarget);
            }

            let generatedRecoveryCodes = null;
            const unusedCount = (user.mfa.recoveryCodes || []).filter(c => c && !c.usedAt).length;
            if (unusedCount === 0) {
                const { plainCodes, hashedEntries } = generateRecoveryCodes(8);
                user.mfa.recoveryCodes = hashedEntries;
                generatedRecoveryCodes = plainCodes;
            }

            user.mfa.enabled = true;
            user.mfa.methods.email = true;
            if (!user.mfa.methods.totp) {
                user.mfa.preferredMethod = 'email';
            }
            user.mfa.emailSetupTarget = null;
            user.mfa.emailSetupOtpHash = null;
            user.mfa.emailSetupOtpExpiresAt = null;
            user.markModified('mfa');
            await user.save();

            await recordMfaAudit(req, user, 'MFA_EMAIL_ENABLED', 'Enabled Email OTP MFA');
            const resolvedEmail = await resolveUserEmail(user);

            return res.json({
                success: true,
                message: 'Email OTP verification enabled successfully!',
                mfa: getSafeMfaStatus(user, resolvedEmail),
                recoveryCodes: generatedRecoveryCodes
            });
        } catch (err) {
            console.error('[MFA email verify-setup] Error:', err);
            return res.status(500).json({ message: 'Failed to confirm Email OTP setup.' });
        }
    });

    // Update default/preferred MFA method when both Google Authenticator & Email OTP are active
    apiRouter.put('/api/auth/mfa/preferred', async (req, res) => {
        try {
            const sessionUser = req.session?.user;
            if (!sessionUser) return res.status(401).json({ message: 'Unauthorized' });

            const method = String(req.body?.method || '').toLowerCase();
            if (!['totp', 'email'].includes(method)) {
                return res.status(400).json({ message: 'Preferred method must be "totp" or "email".' });
            }

            const user = await User.findOne({ username: sessionUser.username });
            if (!user) return res.status(404).json({ message: 'User not found' });
            ensureMfaSubdoc(user);

            if (!user.mfa.methods[method]) {
                return res.status(400).json({ message: 'Selected method must be enabled before setting it as default.' });
            }

            user.mfa.preferredMethod = method;
            user.markModified('mfa');
            await user.save();

            const resolvedEmail = await resolveUserEmail(user);
            return res.json({
                success: true,
                message: `Default verification method updated to ${method === 'totp' ? 'Google Authenticator' : 'Email OTP'}.`,
                mfa: getSafeMfaStatus(user, resolvedEmail)
            });
        } catch (err) {
            console.error('[MFA preferred] Error:', err);
            return res.status(500).json({ message: 'Failed to update default MFA method.' });
        }
    });

    // Disable one MFA method (mandatory policy: user must keep at least 1 active method)
    apiRouter.post('/api/auth/mfa/disable', async (req, res) => {
        try {
            const sessionUser = req.session?.user;
            if (!sessionUser) return res.status(401).json({ message: 'Unauthorized' });

            const { currentPassword, method } = req.body || {};
            if (!currentPassword) {
                return res.status(400).json({ message: 'Current password is required to change MFA settings.' });
            }
            if (!['totp', 'email'].includes(method)) {
                return res.status(400).json({ message: 'Please specify which method to disable ("totp" or "email").' });
            }

            const user = await User.findOne({ username: sessionUser.username });
            if (!user) return res.status(404).json({ message: 'User not found' });
            ensureMfaSubdoc(user);

            const isPasswordOk = await verifyPassword(currentPassword, user.password);
            if (!isPasswordOk) {
                return res.status(401).json({ message: 'Current password is incorrect.' });
            }

            const otherMethod = method === 'totp' ? 'email' : 'totp';
            const hasOtherActive = otherMethod === 'totp'
                ? Boolean(user.mfa.methods.totp && user.mfa.totpSecretEncrypted)
                : Boolean(user.mfa.methods.email);

            if (!hasOtherActive) {
                return res.status(400).json({
                    message: 'Two-factor authentication is mandatory for all users. Please enable the other method first before disabling this one.'
                });
            }

            if (method === 'totp') {
                user.mfa.methods.totp = false;
                user.mfa.totpSecretEncrypted = null;
                user.mfa.totpTempSecretEncrypted = null;
                user.mfa.totpVerifiedAt = null;
                user.mfa.lastTotpStep = null;
            } else {
                user.mfa.methods.email = false;
                user.mfa.emailSetupTarget = null;
                user.mfa.emailSetupOtpHash = null;
                user.mfa.emailSetupOtpExpiresAt = null;
            }

            user.mfa.preferredMethod = otherMethod;
            user.markModified('mfa');
            await user.save();

            await recordMfaAudit(req, user, 'MFA_METHOD_DISABLED', `Disabled ${method === 'totp' ? 'Google Authenticator' : 'Email OTP'} MFA`);
            const resolvedEmail = await resolveUserEmail(user);

            return res.json({
                success: true,
                message: `${method === 'totp' ? 'Google Authenticator' : 'Email OTP'} has been disabled.`,
                mfa: getSafeMfaStatus(user, resolvedEmail)
            });
        } catch (err) {
            console.error('[MFA disable] Error:', err);
            return res.status(500).json({ message: 'Failed to disable MFA method.' });
        }
    });

    // Regenerate 8 single-use recovery codes (requires current password)
    apiRouter.post('/api/auth/mfa/recovery-codes/regenerate', async (req, res) => {
        try {
            const sessionUser = req.session?.user;
            if (!sessionUser) return res.status(401).json({ message: 'Unauthorized' });

            const { currentPassword } = req.body || {};
            if (!currentPassword) {
                return res.status(400).json({ message: 'Current password is required to regenerate recovery codes.' });
            }

            const user = await User.findOne({ username: sessionUser.username });
            if (!user) return res.status(404).json({ message: 'User not found' });
            ensureMfaSubdoc(user);

            const isPasswordOk = await verifyPassword(currentPassword, user.password);
            if (!isPasswordOk) {
                return res.status(401).json({ message: 'Current password is incorrect.' });
            }

            const { plainCodes, hashedEntries } = generateRecoveryCodes(8);
            user.mfa.recoveryCodes = hashedEntries;
            user.markModified('mfa');
            await user.save();

            await recordMfaAudit(req, user, 'MFA_RECOVERY_REGENERATED', 'Regenerated 8 MFA recovery codes');
            const resolvedEmail = await resolveUserEmail(user);

            return res.json({
                success: true,
                message: 'New recovery codes generated. Previous codes are now invalid.',
                recoveryCodes: plainCodes,
                mfa: getSafeMfaStatus(user, resolvedEmail)
            });
        } catch (err) {
            console.error('[MFA regenerate recovery codes] Error:', err);
            return res.status(500).json({ message: 'Failed to regenerate recovery codes.' });
        }
    });

    // =========================================================================
    // 4. ADMIN MFA CONTROLS (SMTP HEALTH + EMPLOYEE MFA RESET)
    // =========================================================================

    apiRouter.get('/api/auth/mfa/smtp-status', async (req, res) => {
        try {
            const sessionUser = req.session?.user;
            if (!sessionUser) return res.status(401).json({ message: 'Unauthorized' });
            const isAdmin = sessionUser.username === 'admin' || (sessionUser.role || '').toLowerCase() === 'admin';
            if (!isAdmin) return res.status(403).json({ message: 'Forbidden: Admin access required' });

            if (req.query.verify === 'true') {
                const result = await verifySmtpConnection();
                return res.json(result);
            }
            return res.json({ configured: isSmtpConfigured() });
        } catch (err) {
            return res.status(500).json({ message: err.message });
        }
    });

    apiRouter.post('/api/employees/:id/reset-mfa', async (req, res) => {
        try {
            const sessionUser = req.session?.user;
            if (!sessionUser) return res.status(401).json({ message: 'Unauthorized' });

            const isAdmin = sessionUser.username === 'admin' || (sessionUser.role || '').toLowerCase() === 'admin';
            if (!isAdmin) {
                return res.status(403).json({ message: 'Forbidden: Only admins can reset employee MFA.' });
            }

            const employee = await Employee.findById(req.params.id);
            if (!employee) return res.status(404).json({ message: 'Employee not found' });

            let d = decryptData(employee.data);
            if (d && d.data && typeof d.data === 'string' && !d.employeeId) {
                try { d = decryptData(d.data); } catch (_) { }
            }
            const { employeeId } = d || {};
            if (!employeeId) {
                return res.status(404).json({ message: 'Employee ID not found.' });
            }

            const user = await User.findOne({ username: employeeId });
            if (!user) return res.status(404).json({ message: 'User account not found.' });

            user.mfa = {
                enabled: false,
                methods: { email: false, totp: false },
                preferredMethod: 'totp',
                totpSecretEncrypted: null,
                totpTempSecretEncrypted: null,
                totpVerifiedAt: null,
                lastTotpStep: null,
                emailSetupTarget: null,
                emailSetupOtpHash: null,
                emailSetupOtpExpiresAt: null,
                emailSetupLastSentAt: null,
                recoveryCodes: []
            };
            user.markModified('mfa');
            await user.save();

            // Clear pending MFA challenges and active sessions for this user
            await MfaChallenge.deleteMany({ userId: user._id }).catch(() => { });
            try {
                await mongoose.connection.db.collection('sessions').deleteMany({
                    session: { $regex: `"username":"${employeeId}"` }
                });
            } catch (e) {
                console.error('Error clearing employee sessions on MFA reset:', e);
            }

            await recordMfaAudit(
                req,
                sessionUser,
                'ADMIN_MFA_RESET',
                `Admin ${sessionUser.username} reset MFA for ${employeeId}`
            );

            return res.json({
                success: true,
                message: `MFA reset for ${d.name || employeeId}. They will be required to set up Google Authenticator or Email OTP on their next login.`
            });
        } catch (err) {
            console.error('[Admin Reset MFA] Error:', err);
            return res.status(500).json({ message: 'Server error while resetting MFA.' });
        }
    });
}

module.exports = {
    PRE_AUTH_MFA_PATHS,
    registerMfaRoutes
};
