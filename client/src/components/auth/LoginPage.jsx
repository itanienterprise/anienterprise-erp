import React, { useState, useEffect, useRef } from 'react';
import { getBaseServerUrl, sanitizeServerUrl, isNativePlatform, isDevMode } from '../../utils/api';
import { safeStorage } from '../../utils/storageHelper';
import './LoginPage.css';

const LoginPage = ({ onLogin }) => {
    const [username, setUsername] = useState(() => {
        return localStorage.getItem('savedUsername') || '';
    });
    const [password, setPassword] = useState('');
    const [showPassword, setShowPassword] = useState(false);
    const [rememberMe, setRememberMe] = useState(() => {
        return localStorage.getItem('rememberMe') === 'true';
    });
    const [error, setError] = useState('');
    const [infoMsg, setInfoMsg] = useState('');
    const [loading, setLoading] = useState(false);

    // MFA flow state
    // step: 'credentials' | 'mfa-verify' | 'mfa-enroll' | 'mfa-recovery-codes'
    const [step, setStep] = useState('credentials');
    const [mfaToken, setMfaToken] = useState('');
    const [mfaMethod, setMfaMethod] = useState('totp'); // 'totp' | 'email' | 'recovery'
    const [availableMethods, setAvailableMethods] = useState([]);
    const [maskedEmail, setMaskedEmail] = useState('');
    const [userPreview, setUserPreview] = useState(null);
    const [smtpConfigured, setSmtpConfigured] = useState(true);
    const [otpCode, setOtpCode] = useState('');
    const [resendCooldown, setResendCooldown] = useState(0);
    const [sendingEmail, setSendingEmail] = useState(false);

    // Mandatory first-login enrollment state
    const [enrollMethod, setEnrollMethod] = useState('totp'); // 'totp' | 'email'
    const [totpSetup, setTotpSetup] = useState(null); // { qrCodeDataUrl, manualSecret, otpauthUrl, issuer }
    const [totpLoading, setTotpLoading] = useState(false);
    const [copiedSecret, setCopiedSecret] = useState(false);
    const [enrollEmailInput, setEnrollEmailInput] = useState('');
    const [enrollEmailSent, setEnrollEmailSent] = useState(false);

    // Recovery codes handoff state (shown once after mandatory enrollment)
    const [recoveryCodes, setRecoveryCodes] = useState([]);
    const [savedCodesConfirmed, setSavedCodesConfirmed] = useState(false);
    const [copiedCodes, setCopiedCodes] = useState(false);
    const [pendingLoginData, setPendingLoginData] = useState(null);

    const activeBaseRef = useRef('');

    // Dynamic Server Connection Settings - ONLY visible in Dev Mode on mobile APK
    const showDevServerConfig = isNativePlatform() && isDevMode();
    const [showServerConfig, setShowServerConfig] = useState(false);
    const [serverUrlInput, setServerUrlInput] = useState(() => {
        if (!isNativePlatform()) return '';
        return localStorage.getItem('erp_server_url') || getBaseServerUrl() || '';
    });
    const [testStatus, setTestStatus] = useState(null);
    const [isTesting, setIsTesting] = useState(false);

    // Countdown timer for Email OTP resend cooldown
    useEffect(() => {
        if (resendCooldown <= 0) return;
        const timer = setInterval(() => {
            setResendCooldown((prev) => (prev > 1 ? prev - 1 : 0));
        }, 1000);
        return () => clearInterval(timer);
    }, [resendCooldown]);

    const getApiBase = () => {
        if (activeBaseRef.current) return activeBaseRef.current;
        if (isNativePlatform()) {
            return getBaseServerUrl() || (typeof window !== 'undefined' ? localStorage.getItem('erp_server_url') : '') || '';
        }
        return '';
    };

    const handleTestServer = async (testUrl) => {
        const raw = testUrl || serverUrlInput;
        const target = sanitizeServerUrl(raw);
        if (!target) return;
        setIsTesting(true);
        setTestStatus({ type: 'info', text: `Testing connection to ${target}...` });
        try {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 4000);
            const res = await fetch(`${target}/api/health`, { method: 'GET', signal: controller.signal });
            clearTimeout(timer);
            if (res && (res.ok || res.status === 200 || res.status === 401)) {
                setTestStatus({ type: 'success', text: `Connected successfully to ${target}!` });
            } else {
                setTestStatus({ type: 'error', text: `Server returned HTTP status ${res ? res.status : 'offline'}.` });
            }
        } catch (err) {
            setTestStatus({ type: 'error', text: `Cannot reach ${target}. Ensure phone is on the same Wi-Fi and server is active.` });
        } finally {
            setIsTesting(false);
        }
    };

    const handleApplyServer = (urlToSave) => {
        const raw = urlToSave || serverUrlInput;
        const clean = sanitizeServerUrl(raw);
        if (clean) {
            localStorage.setItem('erp_server_url', clean);
        } else {
            localStorage.removeItem('erp_server_url');
        }
        window.location.reload();
    };

    const handleResetServer = () => {
        localStorage.removeItem('erp_server_url');
        window.location.reload();
    };

    // Prompt for required permissions on mobile APK launch
    useEffect(() => {
        const isNative = typeof window !== 'undefined' && (
            !!window.AndroidBridge ||
            (window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform())
        );
        if (isNative) {
            import('@capacitor/geolocation').then(({ Geolocation }) => {
                Geolocation.requestPermissions().catch(() => { });
            }).catch(() => { });
        }
    }, []);

    const resetMfaState = () => {
        setStep('credentials');
        setMfaToken('');
        setOtpCode('');
        setError('');
        setInfoMsg('');
        setTotpSetup(null);
        setEnrollEmailSent(false);
        setResendCooldown(0);
        setRecoveryCodes([]);
        setSavedCodesConfirmed(false);
        setPendingLoginData(null);
    };

    const completeLoginSession = (data) => {
        const userRole = (data.user?.role || '').toLowerCase();
        if (userRole === 'general staff') {
            setError('Access denied. General staff are not allowed to log in to this system.');
            setStep('credentials');
            return;
        }
        const isRemember = data.rememberMe ?? rememberMe;
        if (data.sessionToken) {
            safeStorage.setItem(sessionStorage, 'erp_session_token', data.sessionToken);
            if (isRemember) {
                safeStorage.setItem(localStorage, 'erp_session_token', data.sessionToken);
            } else {
                safeStorage.removeItem(localStorage, 'erp_session_token');
            }
        }
        if (data.sessionId) {
            safeStorage.setItem(sessionStorage, 'erp_session_id', data.sessionId);
            if (isRemember) {
                safeStorage.setItem(localStorage, 'erp_session_id', data.sessionId);
            } else {
                safeStorage.removeItem(localStorage, 'erp_session_id');
            }
        }
        if (isRemember) {
            safeStorage.setItem(localStorage, 'savedUsername', username);
            safeStorage.setItem(localStorage, 'rememberMe', 'true');
        } else {
            safeStorage.removeItem(localStorage, 'savedUsername');
            safeStorage.removeItem(localStorage, 'rememberMe');
        }
        onLogin(data.user, isRemember, data.sessionToken, data.sessionId);
    };

    const initEnrollTotp = async (tokenToUse) => {
        setTotpLoading(true);
        setError('');
        try {
            const base = getApiBase();
            const res = await fetch(`${base}/api/auth/mfa/enroll/totp/init`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'include',
                body: JSON.stringify({ mfaToken: tokenToUse })
            });
            const data = await res.json();
            if (res.ok && data.success) {
                setTotpSetup(data);
            } else {
                setError(data.message || 'Could not initialize Google Authenticator setup.');
                if (data.code === 'MFA_SESSION_EXPIRED' || data.code === 'MFA_MAX_ATTEMPTS') {
                    setStep('credentials');
                }
            }
        } catch (err) {
            setError('Network error while generating Google Authenticator QR code.');
        } finally {
            setTotpLoading(false);
        }
    };

    // Step 1: Username & Password submission
    const handleSubmit = async (e) => {
        e.preventDefault();
        setLoading(true);
        setError('');
        setInfoMsg('');

        let activeBase = '';
        if (isNativePlatform()) {
            activeBase = getBaseServerUrl() || (typeof window !== 'undefined' ? localStorage.getItem('erp_server_url') : '') || '';
        }
        try {
            let response;
            try {
                response = await fetch(`${activeBase}/api/auth/login`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    credentials: 'include',
                    body: JSON.stringify({ username, password, rememberMe })
                });
            } catch (initialErr) {
                if (showDevServerConfig && activeBase.includes(':3000') && (activeBase.includes('192.168.') || activeBase.includes('127.0.0.1') || activeBase.includes('localhost'))) {
                    const fallbackBase = activeBase.replace(':3000', ':5000');
                    console.warn(`[Login] ${activeBase} unreachable, automatically falling back to ${fallbackBase}...`);
                    activeBase = fallbackBase;
                    response = await fetch(`${fallbackBase}/api/auth/login`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        credentials: 'include',
                        body: JSON.stringify({ username, password, rememberMe })
                    });
                    localStorage.setItem('erp_server_url', fallbackBase);
                } else {
                    throw initialErr;
                }
            }

            activeBaseRef.current = activeBase;
            const data = await response.json();

            if (response.ok && data.success) {
                if (data.mfaRequired) {
                    setMfaToken(data.mfaToken || '');
                    setSmtpConfigured(data.smtpConfigured !== false);
                    setUserPreview(data.userPreview || null);
                    setOtpCode('');

                    if (data.mfaMode === 'verify') {
                        const methods = Array.isArray(data.availableMethods) ? data.availableMethods : ['totp'];
                        const pref = data.preferredMethod || methods[0] || 'totp';
                        setAvailableMethods(methods);
                        setMfaMethod(pref);
                        setMaskedEmail(data.maskedEmail || '');
                        setResendCooldown(data.resendCooldownSeconds || 0);
                        if (data.emailError) {
                            setError(data.emailError);
                        } else if (data.emailSent && data.maskedEmail) {
                            setInfoMsg(`A 6-digit verification code was sent to ${data.maskedEmail}.`);
                        }
                        setStep('mfa-verify');
                    } else {
                        // Mandatory first-login MFA enrollment
                        setEnrollMethod('totp');
                        setEnrollEmailInput(data.userPreview?.email || '');
                        setEnrollEmailSent(false);
                        setTotpSetup(null);
                        setStep('mfa-enroll');
                        initEnrollTotp(data.mfaToken);
                    }
                } else {
                    completeLoginSession(data);
                }
            } else {
                setError(data.message || 'Invalid username or password');
            }
        } catch (err) {
            console.error('Login error:', err);
            const targetHost = activeBase || window.location.origin;
            const detail = err && err.message ? `: ${err.message}` : '';
            setError(`Cannot reach backend server (${targetHost})${detail}. Please check your connection or server status.`);
        } finally {
            setLoading(false);
        }
    };

    // Send/resend Email OTP during verify step
    const handleSendVerifyEmail = async () => {
        if (!mfaToken || sendingEmail || resendCooldown > 0) return;
        setSendingEmail(true);
        setError('');
        setInfoMsg('');
        try {
            const base = getApiBase();
            const res = await fetch(`${base}/api/auth/mfa/send-email`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'include',
                body: JSON.stringify({ mfaToken })
            });
            const data = await res.json();
            if (res.ok && data.success) {
                if (data.maskedEmail) setMaskedEmail(data.maskedEmail);
                setResendCooldown(data.resendCooldownSeconds || 60);
                setInfoMsg(data.message || `Verification code sent to ${data.maskedEmail || maskedEmail}.`);
            } else {
                if (data.resendCooldownSeconds) setResendCooldown(data.resendCooldownSeconds);
                setError(data.message || 'Could not send email verification code.');
                if (data.code === 'MFA_SESSION_EXPIRED' || data.code === 'MFA_MAX_ATTEMPTS' || data.code === 'MFA_MAX_RESENDS') {
                    setStep('credentials');
                }
            }
        } catch (err) {
            setError('Network error while sending email verification code.');
        } finally {
            setSendingEmail(false);
        }
    };

    const handleSwitchVerifyMethod = (nextMethod) => {
        setMfaMethod(nextMethod);
        setOtpCode('');
        setError('');
        setInfoMsg('');
        if (nextMethod === 'email' && resendCooldown === 0) {
            handleSendVerifyEmail();
        }
    };

    // Step 2a: Submit MFA verification code
    const handleVerifyMfa = async (e) => {
        e.preventDefault();
        if (!otpCode.trim()) return;
        setLoading(true);
        setError('');
        setInfoMsg('');
        try {
            const base = getApiBase();
            const res = await fetch(`${base}/api/auth/mfa/verify`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'include',
                body: JSON.stringify({
                    mfaToken,
                    code: otpCode.trim(),
                    method: mfaMethod
                })
            });
            const data = await res.json();
            if (res.ok && data.success) {
                completeLoginSession(data);
            } else {
                setError(data.message || 'Invalid verification code.');
                if (data.code === 'MFA_SESSION_EXPIRED' || data.code === 'MFA_MAX_ATTEMPTS') {
                    setTimeout(() => {
                        setStep('credentials');
                        setMfaToken('');
                        setOtpCode('');
                    }, 1800);
                }
            }
        } catch (err) {
            setError('Network error during verification. Please try again.');
        } finally {
            setLoading(false);
        }
    };

    // Step 2b (Enroll): Switch between Google Authenticator and Email OTP tabs
    const handleSwitchEnrollMethod = (nextMethod) => {
        setEnrollMethod(nextMethod);
        setOtpCode('');
        setError('');
        setInfoMsg('');
        if (nextMethod === 'totp' && !totpSetup && !totpLoading && mfaToken) {
            initEnrollTotp(mfaToken);
        }
    };

    // Step 2b (Enroll): Confirm Google Authenticator code
    const handleConfirmEnrollTotp = async (e) => {
        e.preventDefault();
        if (!otpCode.trim()) return;
        setLoading(true);
        setError('');
        setInfoMsg('');
        try {
            const base = getApiBase();
            const res = await fetch(`${base}/api/auth/mfa/enroll/totp/confirm`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'include',
                body: JSON.stringify({ mfaToken, code: otpCode.trim() })
            });
            const data = await res.json();
            if (res.ok && data.success) {
                if (Array.isArray(data.recoveryCodes) && data.recoveryCodes.length > 0) {
                    setRecoveryCodes(data.recoveryCodes);
                    setPendingLoginData(data);
                    setSavedCodesConfirmed(false);
                    setStep('mfa-recovery-codes');
                } else {
                    completeLoginSession(data);
                }
            } else {
                setError(data.message || 'Invalid 6-digit code from Google Authenticator.');
                if (data.code === 'MFA_SESSION_EXPIRED' || data.code === 'MFA_MAX_ATTEMPTS') {
                    setTimeout(() => resetMfaState(), 1800);
                }
            }
        } catch (err) {
            setError('Network error while activating Google Authenticator.');
        } finally {
            setLoading(false);
        }
    };

    // Step 2b (Enroll): Send Email OTP during first-login setup
    const handleSendEnrollEmail = async () => {
        if (!mfaToken || sendingEmail || resendCooldown > 0) return;
        setSendingEmail(true);
        setError('');
        setInfoMsg('');
        try {
            const base = getApiBase();
            const res = await fetch(`${base}/api/auth/mfa/enroll/email/send`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'include',
                body: JSON.stringify({
                    mfaToken,
                    email: userPreview?.hasEmail ? undefined : enrollEmailInput.trim()
                })
            });
            const data = await res.json();
            if (res.ok && data.success) {
                setEnrollEmailSent(true);
                if (data.maskedEmail) setMaskedEmail(data.maskedEmail);
                setResendCooldown(data.resendCooldownSeconds || 60);
                setInfoMsg(data.message || `Verification code sent to ${data.maskedEmail}.`);
            } else {
                if (data.resendCooldownSeconds) setResendCooldown(data.resendCooldownSeconds);
                setError(data.message || 'Failed to send verification email.');
                if (data.code === 'MFA_SESSION_EXPIRED' || data.code === 'MFA_MAX_ATTEMPTS') {
                    setTimeout(() => resetMfaState(), 1800);
                }
            }
        } catch (err) {
            setError('Network error while sending email verification code.');
        } finally {
            setSendingEmail(false);
        }
    };

    // Step 2b (Enroll): Confirm Email OTP during first-login setup
    const handleConfirmEnrollEmail = async (e) => {
        e.preventDefault();
        if (!otpCode.trim()) return;
        setLoading(true);
        setError('');
        setInfoMsg('');
        try {
            const base = getApiBase();
            const res = await fetch(`${base}/api/auth/mfa/enroll/email/confirm`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'include',
                body: JSON.stringify({ mfaToken, code: otpCode.trim() })
            });
            const data = await res.json();
            if (res.ok && data.success) {
                if (Array.isArray(data.recoveryCodes) && data.recoveryCodes.length > 0) {
                    setRecoveryCodes(data.recoveryCodes);
                    setPendingLoginData(data);
                    setSavedCodesConfirmed(false);
                    setStep('mfa-recovery-codes');
                } else {
                    completeLoginSession(data);
                }
            } else {
                setError(data.message || 'Invalid email verification code.');
                if (data.code === 'MFA_SESSION_EXPIRED' || data.code === 'MFA_MAX_ATTEMPTS') {
                    setTimeout(() => resetMfaState(), 1800);
                }
            }
        } catch (err) {
            setError('Network error while confirming email verification code.');
        } finally {
            setLoading(false);
        }
    };

    const handleCopyText = async (text, onDone) => {
        try {
            await navigator.clipboard.writeText(text);
            onDone(true);
            setTimeout(() => onDone(false), 2000);
        } catch (_) {
            // Fallback for older webviews
            const el = document.createElement('textarea');
            el.value = text;
            document.body.appendChild(el);
            el.select();
            document.execCommand('copy');
            document.body.removeChild(el);
            onDone(true);
            setTimeout(() => onDone(false), 2000);
        }
    };

    const handleDownloadRecoveryCodes = () => {
        const content = [
            'ANI Enterprise ERP — MFA Recovery Codes',
            `Account: ${userPreview?.username || username}`,
            `Generated: ${new Date().toLocaleString()}`,
            '',
            'Each code can be used ONCE if you lose access to Google Authenticator or Email.',
            'Keep this file in a safe, private location.',
            '',
            ...recoveryCodes.map((c, idx) => `${idx + 1}. ${c}`)
        ].join('\n');

        const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `ANI-ERP-Recovery-Codes-${userPreview?.username || username || 'account'}.txt`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
    };

    const isMfaStep = step !== 'credentials';

    return (
        <div className="lp-bg">
            {/* Animated logistics background scene */}
            <div className="lp-scene" aria-hidden="true">
                <div className="lp-scene-canvas">
                    <img src="/login-bg-scenery.jpg" alt="" className="lp-scene-bg" />
                    <img src="/plane.png" alt="" className="lp-anim-plane" />
                    <img src="/ship.png" alt="" className="lp-anim-ship" />
                    <img src="/truck.png" alt="" className="lp-anim-truck" />
                </div>
            </div>

            <div className={`lp-card${isMfaStep ? ' lp-card-mfa' : ''}`}>
                {/* Logo section */}
                <div className={`lp-logo-section${isMfaStep ? ' lp-logo-section-compact' : ''}`}>
                    <img src="/logo.png" alt="ANI Enterprise Logo" className={`lp-logo${isMfaStep ? ' lp-logo-compact' : ''}`} />
                    <p className="lp-tagline">Enterprise Resource Planning</p>
                </div>

                <div className={`lp-divider${isMfaStep ? ' lp-divider-compact' : ''}`} />

                {/* ─── STEP 1: CREDENTIALS ─────────────────────────────────────── */}
                {step === 'credentials' && (
                    <div className="lp-form-section">
                        <h2 className="lp-title">Welcome back</h2>
                        <p className="lp-subtitle">Sign in to your account to continue</p>

                        <form onSubmit={handleSubmit} className="lp-form">
                            <div className="lp-field">
                                <span className="lp-field-icon">
                                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                        <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
                                        <circle cx="12" cy="7" r="4" />
                                    </svg>
                                </span>
                                <input
                                    id="login-username"
                                    name="username"
                                    type="text"
                                    placeholder="Username"
                                    autoComplete="username"
                                    value={username}
                                    onChange={(e) => { setUsername(e.target.value); setError(''); }}
                                    required
                                    className="lp-input"
                                />
                            </div>

                            <div className="lp-field">
                                <span className="lp-field-icon">
                                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                        <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
                                        <path d="M7 11V7a5 5 0 0 1 10 0v4" />
                                    </svg>
                                </span>
                                <input
                                    id="login-password"
                                    name="password"
                                    type={showPassword ? 'text' : 'password'}
                                    placeholder="Password"
                                    autoComplete="current-password"
                                    value={password}
                                    onChange={(e) => { setPassword(e.target.value); setError(''); }}
                                    required
                                    className="lp-input"
                                />
                                <button
                                    type="button"
                                    className="lp-password-toggle"
                                    onClick={() => setShowPassword(!showPassword)}
                                    tabIndex="-1"
                                >
                                    {showPassword ? (
                                        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                            <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24" />
                                            <line x1="1" y1="1" x2="23" y2="23" />
                                        </svg>
                                    ) : (
                                        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                            <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                                            <circle cx="12" cy="12" r="3" />
                                        </svg>
                                    )}
                                </button>
                            </div>

                            <div className="lp-options">
                                <label className="lp-checkbox-label" htmlFor="login-rememberMe">
                                    <input
                                        id="login-rememberMe"
                                        name="rememberMe"
                                        type="checkbox"
                                        checked={rememberMe}
                                        onChange={(e) => setRememberMe(e.target.checked)}
                                        className="lp-checkbox"
                                    />
                                    <span className="lp-checkmark"></span>
                                    Remember me
                                </label>
                                <span className="lp-mfa-pill" title="Two-Factor Authentication is required for all accounts">
                                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                                        <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
                                    </svg>
                                    2FA Protected
                                </span>
                            </div>

                            {error && (
                                <div className="lp-error">
                                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                        <circle cx="12" cy="12" r="10" />
                                        <line x1="12" y1="8" x2="12" y2="12" />
                                        <line x1="12" y1="16" x2="12.01" y2="16" />
                                    </svg>
                                    <div style={{ flex: 1 }}>
                                        <div>{error}</div>
                                        {showDevServerConfig && (
                                            <button
                                                type="button"
                                                onClick={() => setShowServerConfig(!showServerConfig)}
                                                style={{ marginTop: '6px', fontSize: '11px', color: '#dc2626', textDecoration: 'underline', background: 'none', border: 'none', padding: 0, cursor: 'pointer', fontWeight: 600, display: 'block' }}
                                            >
                                                {showServerConfig ? '▲ Hide Server Settings' : '⚙ Change / Test Server URL'}
                                            </button>
                                        )}
                                    </div>
                                </div>
                            )}

                            {showDevServerConfig && showServerConfig && (
                                <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '12px', padding: '14px', marginBottom: '16px', fontSize: '12px', textAlign: 'left' }}>
                                    <div style={{ fontWeight: '600', color: '#1e293b', marginBottom: '6px' }}>Backend Server Connection</div>
                                    <div style={{ display: 'flex', gap: '6px', marginBottom: '8px' }}>
                                        <input
                                            type="text"
                                            value={serverUrlInput}
                                            onChange={(e) => { setServerUrlInput(e.target.value); setTestStatus(null); }}
                                            placeholder="http://192.168.0.243:3000"
                                            style={{ flex: 1, padding: '7px 10px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '12px', background: 'white' }}
                                        />
                                    </div>

                                    <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap', marginBottom: '10px' }}>
                                        <button
                                            type="button"
                                            onClick={() => { setServerUrlInput('http://192.168.0.243:3000'); handleTestServer('http://192.168.0.243:3000'); }}
                                            style={{ fontSize: '10px', padding: '4px 8px', borderRadius: '6px', background: '#e2e8f0', border: 'none', cursor: 'pointer' }}
                                        >
                                            Dev (:3000)
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => { setServerUrlInput('http://192.168.0.243:5000'); handleTestServer('http://192.168.0.243:5000'); }}
                                            style={{ fontSize: '10px', padding: '4px 8px', borderRadius: '6px', background: '#e2e8f0', border: 'none', cursor: 'pointer' }}
                                        >
                                            Dev Direct (:5000)
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => { setServerUrlInput('http://189.31.39.166:3000'); handleTestServer('http://189.31.39.166:3000'); }}
                                            style={{ fontSize: '10px', padding: '4px 8px', borderRadius: '6px', background: '#e2e8f0', border: 'none', cursor: 'pointer' }}
                                        >
                                            Main Cloud
                                        </button>
                                    </div>

                                    {testStatus && (
                                        <div style={{
                                            padding: '6px 10px',
                                            borderRadius: '6px',
                                            fontSize: '11px',
                                            marginBottom: '10px',
                                            fontWeight: 500,
                                            color: testStatus.type === 'success' ? '#15803d' : testStatus.type === 'error' ? '#b91c1c' : '#1d4ed8',
                                            background: testStatus.type === 'success' ? '#f0fdf4' : testStatus.type === 'error' ? '#fef2f2' : '#eff6ff'
                                        }}>
                                            {testStatus.text}
                                        </div>
                                    )}

                                    <div style={{ display: 'flex', gap: '6px' }}>
                                        <button
                                            type="button"
                                            onClick={() => handleTestServer()}
                                            disabled={isTesting}
                                            style={{ flex: 1, padding: '6px 10px', borderRadius: '8px', background: '#f1f5f9', border: '1px solid #cbd5e1', cursor: 'pointer', fontSize: '11px', fontWeight: 600 }}
                                        >
                                            {isTesting ? 'Testing...' : 'Test Connection'}
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => handleApplyServer()}
                                            style={{ flex: 1, padding: '6px 10px', borderRadius: '8px', background: '#2563eb', color: 'white', border: 'none', cursor: 'pointer', fontSize: '11px', fontWeight: 600 }}
                                        >
                                            Save & Apply
                                        </button>
                                        {localStorage.getItem('erp_server_url') && (
                                            <button
                                                type="button"
                                                onClick={handleResetServer}
                                                style={{ padding: '6px 10px', borderRadius: '8px', background: '#fee2e2', color: '#991b1b', border: 'none', cursor: 'pointer', fontSize: '11px', fontWeight: 600 }}
                                            >
                                                Reset
                                            </button>
                                        )}
                                    </div>
                                </div>
                            )}

                            <button type="submit" className={`lp-btn${loading ? ' lp-btn-loading' : ''}`} disabled={loading}>
                                {loading ? <span className="lp-spinner" /> : 'Continue'}
                            </button>

                            {showDevServerConfig && (
                                <div style={{ textAlign: 'center', marginTop: '14px' }}>
                                    <button
                                        type="button"
                                        onClick={() => setShowServerConfig(!showServerConfig)}
                                        style={{ background: 'none', border: 'none', color: '#94a3b8', fontSize: '11px', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                                    >
                                        <span>⚙</span> Server: {(localStorage.getItem('erp_server_url') || getBaseServerUrl() || serverUrlInput).replace(/^https?:\/\//i, '')}
                                    </button>
                                </div>
                            )}
                        </form>
                    </div>
                )}

                {/* ─── STEP 2A: MFA VERIFICATION (RETURNING USER) ─────────────── */}
                {step === 'mfa-verify' && (
                    <div className="lp-form-section">
                        <div className="lp-mfa-header">
                            <span className="lp-mfa-badge">Two-Factor Verification</span>
                            <h2 className="lp-title">Verify your identity</h2>
                            <p className="lp-subtitle lp-subtitle-tight">
                                {mfaMethod === 'totp' && 'Open Google Authenticator and enter the 6-digit code.'}
                                {mfaMethod === 'email' && (
                                    <>Enter the 6-digit code sent to <strong>{maskedEmail || 'your email'}</strong>.</>
                                )}
                                {mfaMethod === 'recovery' && 'Enter one of your 8-character single-use recovery codes (XXXX-XXXX).'}
                            </p>
                        </div>

                        {/* Method Switcher (shown when both Google Authenticator & Email OTP are active) */}
                        {availableMethods.length > 1 && mfaMethod !== 'recovery' && (
                            <div className="lp-mfa-tabs">
                                {availableMethods.includes('totp') && (
                                    <button
                                        type="button"
                                        className={`lp-mfa-tab${mfaMethod === 'totp' ? ' active' : ''}`}
                                        onClick={() => handleSwitchVerifyMethod('totp')}
                                    >
                                        Google Authenticator
                                    </button>
                                )}
                                {availableMethods.includes('email') && (
                                    <button
                                        type="button"
                                        className={`lp-mfa-tab${mfaMethod === 'email' ? ' active' : ''}`}
                                        onClick={() => handleSwitchVerifyMethod('email')}
                                    >
                                        Email OTP
                                    </button>
                                )}
                            </div>
                        )}

                        <form onSubmit={handleVerifyMfa} className="lp-form">
                            <div className="lp-field lp-otp-field">
                                <input
                                    id="mfa-code-input"
                                    type="text"
                                    inputMode={mfaMethod === 'recovery' ? 'text' : 'numeric'}
                                    autoComplete="one-time-code"
                                    autoFocus
                                    placeholder={mfaMethod === 'recovery' ? 'XXXX-XXXX' : '000000'}
                                    maxLength={mfaMethod === 'recovery' ? 9 : 6}
                                    value={otpCode}
                                    onChange={(e) => {
                                        const val = mfaMethod === 'recovery'
                                            ? e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, '')
                                            : e.target.value.replace(/\D/g, '').slice(0, 6);
                                        setOtpCode(val);
                                        setError('');
                                    }}
                                    required
                                    className="lp-input lp-otp-input"
                                />
                            </div>

                            {mfaMethod === 'email' && (
                                <div className="lp-mfa-resend-row">
                                    <span className="lp-mfa-hint">Didn&apos;t receive the email?</span>
                                    <button
                                        type="button"
                                        className="lp-link-btn"
                                        onClick={handleSendVerifyEmail}
                                        disabled={sendingEmail || resendCooldown > 0}
                                    >
                                        {sendingEmail
                                            ? 'Sending...'
                                            : resendCooldown > 0
                                                ? `Resend in ${resendCooldown}s`
                                                : 'Send / Resend Code'}
                                    </button>
                                </div>
                            )}

                            {infoMsg && <div className="lp-info">{infoMsg}</div>}
                            {error && (
                                <div className="lp-error">
                                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                        <circle cx="12" cy="12" r="10" />
                                        <line x1="12" y1="8" x2="12" y2="12" />
                                        <line x1="12" y1="16" x2="12.01" y2="16" />
                                    </svg>
                                    <div style={{ flex: 1 }}>{error}</div>
                                </div>
                            )}

                            <button
                                type="submit"
                                className={`lp-btn${loading ? ' lp-btn-loading' : ''}`}
                                disabled={loading || (mfaMethod === 'recovery' ? otpCode.replace(/-/g, '').length < 8 : otpCode.length < 6)}
                            >
                                {loading ? <span className="lp-spinner" /> : 'Verify & Sign In'}
                            </button>

                            <div className="lp-mfa-footer-links">
                                <button
                                    type="button"
                                    className="lp-link-btn"
                                    onClick={() => {
                                        if (mfaMethod === 'recovery') {
                                            setMfaMethod(availableMethods[0] || 'totp');
                                        } else {
                                            setMfaMethod('recovery');
                                        }
                                        setOtpCode('');
                                        setError('');
                                        setInfoMsg('');
                                    }}
                                >
                                    {mfaMethod === 'recovery' ? 'Use Authenticator / Email code' : 'Use a recovery code'}
                                </button>
                                <button type="button" className="lp-link-btn lp-link-muted" onClick={resetMfaState}>
                                    ← Back to Login
                                </button>
                            </div>
                        </form>
                    </div>
                )}

                {/* ─── STEP 2B: MANDATORY FIRST-LOGIN MFA ENROLLMENT ──────────── */}
                {step === 'mfa-enroll' && (
                    <div className="lp-form-section">
                        <div className="lp-mfa-header">
                            <span className="lp-mfa-badge lp-mfa-badge-warn">Required Security Setup</span>
                            <h2 className="lp-title">Set up Two-Factor Auth</h2>
                            <p className="lp-subtitle lp-subtitle-tight">
                                MFA is mandatory for all accounts. Choose Google Authenticator or Email OTP to protect <strong>{userPreview?.name || username}</strong>.
                            </p>
                        </div>

                        <div className="lp-mfa-tabs">
                            <button
                                type="button"
                                className={`lp-mfa-tab${enrollMethod === 'totp' ? ' active' : ''}`}
                                onClick={() => handleSwitchEnrollMethod('totp')}
                            >
                                Google Authenticator
                            </button>
                            <button
                                type="button"
                                className={`lp-mfa-tab${enrollMethod === 'email' ? ' active' : ''}`}
                                onClick={() => handleSwitchEnrollMethod('email')}
                            >
                                Email OTP
                            </button>
                        </div>

                        {/* Google Authenticator Setup Flow */}
                        {enrollMethod === 'totp' && (
                            <form onSubmit={handleConfirmEnrollTotp} className="lp-form">
                                {totpLoading ? (
                                    <div className="lp-mfa-loading-box">Generating Google Authenticator QR code...</div>
                                ) : totpSetup ? (
                                    <div className="lp-qr-box">
                                        <img src={totpSetup.qrCodeDataUrl} alt="Google Authenticator QR Code" className="lp-qr-img" />
                                        <div className="lp-qr-steps">
                                            <div>1. Open <strong>Google Authenticator</strong> and tap <strong>+</strong>.</div>
                                            <div>2. Scan this QR code (or copy the setup key below).</div>
                                            <div>3. Enter the 6-digit code shown in the app.</div>
                                        </div>
                                        <div className="lp-secret-row">
                                            <code className="lp-secret-code">{totpSetup.manualSecret}</code>
                                            <button
                                                type="button"
                                                className="lp-mini-btn"
                                                onClick={() => handleCopyText(totpSetup.manualSecret, setCopiedSecret)}
                                            >
                                                {copiedSecret ? 'Copied!' : 'Copy Key'}
                                            </button>
                                        </div>
                                        {totpSetup.otpauthUrl && (
                                            <a href={totpSetup.otpauthUrl} className="lp-open-auth-link">
                                                Open directly in Authenticator App →
                                            </a>
                                        )}
                                    </div>
                                ) : (
                                    <button type="button" className="lp-mini-btn" onClick={() => initEnrollTotp(mfaToken)}>
                                        Retry QR Generation
                                    </button>
                                )}

                                <div className="lp-field lp-otp-field">
                                    <input
                                        type="text"
                                        inputMode="numeric"
                                        autoComplete="one-time-code"
                                        placeholder="Enter 6-digit app code"
                                        maxLength={6}
                                        value={otpCode}
                                        onChange={(e) => { setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6)); setError(''); }}
                                        required
                                        className="lp-input lp-otp-input"
                                    />
                                </div>

                                {error && (
                                    <div className="lp-error">
                                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                            <circle cx="12" cy="12" r="10" />
                                            <line x1="12" y1="8" x2="12" y2="12" />
                                            <line x1="12" y1="16" x2="12.01" y2="16" />
                                        </svg>
                                        <div style={{ flex: 1 }}>{error}</div>
                                    </div>
                                )}

                                <button type="submit" className="lp-btn" disabled={loading || otpCode.length < 6}>
                                    {loading ? <span className="lp-spinner" /> : 'Verify & Enable Authenticator'}
                                </button>
                            </form>
                        )}

                        {/* Email OTP Setup Flow */}
                        {enrollMethod === 'email' && (
                            <form onSubmit={handleConfirmEnrollEmail} className="lp-form">
                                {!smtpConfigured && (
                                    <div className="lp-warn-box">
                                        Email SMTP service is not configured on the server yet. You can set up <strong>Google Authenticator</strong> immediately, or ask IT to configure <code>SMTP_USER</code> / <code>SMTP_PASS</code>.
                                    </div>
                                )}

                                {userPreview?.hasEmail ? (
                                    <div className="lp-email-display">
                                        <span className="lp-email-label">Account Email</span>
                                        <strong className="lp-email-val">{userPreview.email}</strong>
                                    </div>
                                ) : (
                                    <div className="lp-field">
                                        <span className="lp-field-icon">
                                            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                                <path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z" />
                                                <polyline points="22,6 12,13 2,6" />
                                            </svg>
                                        </span>
                                        <input
                                            type="email"
                                            placeholder="Enter your email address"
                                            value={enrollEmailInput}
                                            onChange={(e) => { setEnrollEmailInput(e.target.value); setError(''); }}
                                            required
                                            disabled={enrollEmailSent}
                                            className="lp-input"
                                        />
                                    </div>
                                )}

                                <button
                                    type="button"
                                    className="lp-secondary-btn"
                                    onClick={handleSendEnrollEmail}
                                    disabled={sendingEmail || resendCooldown > 0 || (!userPreview?.hasEmail && !enrollEmailInput.trim())}
                                >
                                    {sendingEmail
                                        ? 'Sending verification email...'
                                        : resendCooldown > 0
                                            ? `Resend Code in ${resendCooldown}s`
                                            : enrollEmailSent
                                                ? 'Resend 6-Digit Email Code'
                                                : 'Send 6-Digit Verification Code'}
                                </button>

                                {infoMsg && <div className="lp-info">{infoMsg}</div>}

                                {enrollEmailSent && (
                                    <div className="lp-field lp-otp-field">
                                        <input
                                            type="text"
                                            inputMode="numeric"
                                            autoComplete="one-time-code"
                                            placeholder="Enter 6-digit email code"
                                            maxLength={6}
                                            value={otpCode}
                                            onChange={(e) => { setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6)); setError(''); }}
                                            required
                                            className="lp-input lp-otp-input"
                                        />
                                    </div>
                                )}

                                {error && (
                                    <div className="lp-error">
                                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                            <circle cx="12" cy="12" r="10" />
                                            <line x1="12" y1="8" x2="12" y2="12" />
                                            <line x1="12" y1="16" x2="12.01" y2="16" />
                                        </svg>
                                        <div style={{ flex: 1 }}>{error}</div>
                                    </div>
                                )}

                                {enrollEmailSent && (
                                    <button type="submit" className="lp-btn" disabled={loading || otpCode.length < 6}>
                                        {loading ? <span className="lp-spinner" /> : 'Verify & Enable Email OTP'}
                                    </button>
                                )}
                            </form>
                        )}

                        <div className="lp-mfa-footer-links lp-mfa-footer-center">
                            <button type="button" className="lp-link-btn lp-link-muted" onClick={resetMfaState}>
                                ← Back to Login
                            </button>
                        </div>
                    </div>
                )}

                {/* ─── STEP 3: RECOVERY CODES DISPLAY AFTER ENROLLMENT ────────── */}
                {step === 'mfa-recovery-codes' && (
                    <div className="lp-form-section">
                        <div className="lp-mfa-header">
                            <span className="lp-mfa-badge lp-mfa-badge-success">MFA Activated!</span>
                            <h2 className="lp-title">Save your recovery codes</h2>
                            <p className="lp-subtitle lp-subtitle-tight">
                                Store these 8 single-use codes safely. You can use them to sign in if you lose your phone or email access. They are shown only once.
                            </p>
                        </div>

                        <div className="lp-recovery-grid">
                            {recoveryCodes.map((code, idx) => (
                                <div key={idx} className="lp-recovery-code">{code}</div>
                            ))}
                        </div>

                        <div className="lp-recovery-actions">
                            <button
                                type="button"
                                className="lp-mini-btn"
                                onClick={() => handleCopyText(recoveryCodes.join('\n'), setCopiedCodes)}
                            >
                                {copiedCodes ? '✓ Copied All' : 'Copy All Codes'}
                            </button>
                            <button
                                type="button"
                                className="lp-mini-btn"
                                onClick={handleDownloadRecoveryCodes}
                            >
                                Download .txt
                            </button>
                        </div>

                        <label className="lp-checkbox-label lp-recovery-confirm">
                            <input
                                type="checkbox"
                                checked={savedCodesConfirmed}
                                onChange={(e) => setSavedCodesConfirmed(e.target.checked)}
                                className="lp-checkbox"
                            />
                            <span className="lp-checkmark"></span>
                            I have saved these recovery codes in a safe place
                        </label>

                        <button
                            type="button"
                            className="lp-btn"
                            disabled={!savedCodesConfirmed || !pendingLoginData}
                            onClick={() => completeLoginSession(pendingLoginData)}
                        >
                            Continue to Dashboard →
                        </button>
                    </div>
                )}
            </div>
        </div>
    );
};

export default LoginPage;
