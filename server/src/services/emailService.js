const fs = require('fs');
const path = require('path');
const dotenv = require('dotenv');
const nodemailer = require('nodemailer');

let cachedTransporter = null;
let cachedConfigFingerprint = '';

function readFallbackServerEnv() {
    try {
        const envPath = path.resolve(__dirname, '../../.env');
        if (fs.existsSync(envPath)) {
            return dotenv.parse(fs.readFileSync(envPath, 'utf8')) || {};
        }
    } catch (_) { /* ignore */ }
    return {};
}

function getSmtpConfig() {
    let fallbackEnv = null;
    const readVal = (key, defaultVal = '') => {
        const current = process.env[key];
        if (current !== undefined && String(current).trim() !== '') {
            return String(current);
        }
        if (fallbackEnv === null) {
            fallbackEnv = readFallbackServerEnv();
        }
        if (fallbackEnv[key] !== undefined && String(fallbackEnv[key]).trim() !== '') {
            return String(fallbackEnv[key]);
        }
        return defaultVal;
    };

    const user = readVal('SMTP_USER', '').trim();
    const host = readVal('SMTP_HOST', 'mail.anienterprises.com.bd').trim();
    const rawPass = readVal('SMTP_PASS', '').trim();
    // Gmail App Passwords are often pasted with spaces (e.g. "abcd efgh ijkl mnop")
    const pass = host.toLowerCase().includes('gmail.com')
        ? rawPass.replace(/\s+/g, '')
        : rawPass;
    const port = parseInt(readVal('SMTP_PORT', '465'), 10);
    const secureVal = readVal('SMTP_SECURE', '');
    const secure = secureVal !== ''
        ? secureVal.toLowerCase() === 'true'
        : port === 465;
    const from = readVal('SMTP_FROM', user ? `ANI Enterprise ERP <${user}>` : '').trim();
    const rejectUnauthorized = readVal('SMTP_TLS_REJECT_UNAUTHORIZED', 'true').toLowerCase() !== 'false';
    const tlsServername = readVal('SMTP_TLS_SERVERNAME', '').trim();

    return { host, port, secure, user, pass, from, rejectUnauthorized, tlsServername };
}

function isSmtpConfigured() {
    const cfg = getSmtpConfig();
    return Boolean(cfg.host && cfg.user && cfg.pass);
}

function getTransporter() {
    const cfg = getSmtpConfig();
    if (!cfg.user || !cfg.pass) {
        return null;
    }

    const fingerprint = `${cfg.host}|${cfg.port}|${cfg.secure}|${cfg.user}|${cfg.pass.length}|${cfg.tlsServername}|${cfg.rejectUnauthorized}`;
    if (cachedTransporter && cachedConfigFingerprint === fingerprint) {
        return cachedTransporter;
    }

    const tlsOptions = {
        rejectUnauthorized: cfg.rejectUnauthorized
    };
    if (cfg.tlsServername) {
        tlsOptions.servername = cfg.tlsServername;
    }

    cachedTransporter = nodemailer.createTransport({
        pool: true,
        maxConnections: 5,
        maxMessages: 50,
        rateDelta: 1000,
        rateLimit: 5,
        host: cfg.host,
        port: cfg.port,
        secure: cfg.secure,
        auth: {
            user: cfg.user,
            pass: cfg.pass
        },
        tls: tlsOptions,
        connectionTimeout: 10000,
        greetingTimeout: 10000,
        socketTimeout: 15000
    });
    cachedConfigFingerprint = fingerprint;
    return cachedTransporter;
}

function escapeHtml(str) {
    return String(str || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function parseDeviceSummary(userAgent = '') {
    const ua = String(userAgent || '');
    if (!ua) return 'Unknown device';
    let os = 'Unknown OS';
    if (/Android/i.test(ua)) os = 'Android';
    else if (/iPhone|iPad|iPod/i.test(ua)) os = 'iOS';
    else if (/Windows/i.test(ua)) os = 'Windows';
    else if (/Mac OS X|Macintosh/i.test(ua)) os = 'macOS';
    else if (/Linux/i.test(ua)) os = 'Linux';

    let browser = 'Browser';
    if (/wv|Capacitor/i.test(ua)) browser = 'Mobile App';
    else if (/Edg\//i.test(ua)) browser = 'Microsoft Edge';
    else if (/Chrome\//i.test(ua)) browser = 'Google Chrome';
    else if (/Firefox\//i.test(ua)) browser = 'Firefox';
    else if (/Safari\//i.test(ua)) browser = 'Safari';

    return `${browser} on ${os}`;
}

/**
 * Send a 6-digit MFA verification OTP via Gmail App Password / SMTP.
 */
async function sendMfaOtpEmail({
    to,
    name = 'User',
    otp,
    ipAddress = '',
    userAgent = '',
    purpose = 'login', // 'login' | 'setup'
    expiryMinutes = 5
}) {
    const cleanTo = String(to || '').trim();
    if (!cleanTo || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanTo)) {
        throw new Error('A valid destination email address is required.');
    }

    const cfg = getSmtpConfig();
    const transporter = getTransporter();

    if (!transporter) {
        const err = new Error(
            'Email SMTP service is not configured on the server yet. Please set SMTP_USER and SMTP_PASS in server/.env or use Google Authenticator.'
        );
        err.code = 'SMTP_NOT_CONFIGURED';
        throw err;
    }

    const isSetup = purpose === 'setup';
    const subject = isSetup
        ? `ANI Enterprise ERP — Email Verification Code (${otp})`
        : `ANI Enterprise ERP — Login Verification Code (${otp})`;

    const title = isSetup
        ? 'Confirm Email for Two-Factor Authentication'
        : 'Login Verification Code';

    const subtitle = isSetup
        ? 'Use the verification code below to enable Email OTP two-factor authentication for your ANI Enterprise ERP account.'
        : 'A sign-in attempt was made to your ANI Enterprise ERP account. Enter the code below to complete login.';

    const deviceInfo = parseDeviceSummary(userAgent);
    const formattedCode = String(otp).replace(/(\d{3})(\d{3})/, '$1 $2');
    const safeName = escapeHtml(name || 'User');
    const safeIp = escapeHtml(ipAddress || 'Unavailable');
    const safeDevice = escapeHtml(deviceInfo);

    const text = [
        `Hello ${name || 'User'},`,
        '',
        subtitle,
        '',
        `Your verification code: ${otp}`,
        `This code expires in ${expiryMinutes} minutes.`,
        '',
        `Device: ${deviceInfo}`,
        `IP Address: ${ipAddress || 'Unavailable'}`,
        '',
        'If you did not request this code, please ignore this email and change your password immediately.',
        '',
        '— ANI Enterprise ERP Security'
    ].join('\n');

    const html = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
</head>
<body style="margin:0;padding:0;background-color:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="padding:32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:480px;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #e2e8f0;box-shadow:0 4px 16px rgba(15,23,42,0.06);">
          <tr>
            <td style="background:linear-gradient(135deg,#1e3a8a 0%,#2563eb 100%);padding:24px 28px;text-align:center;">
              <div style="font-size:19px;font-weight:700;color:#ffffff;letter-spacing:0.3px;">ANI Enterprise ERP</div>
              <div style="font-size:12px;color:#bfdbfe;margin-top:4px;">Two-Factor Security Verification</div>
            </td>
          </tr>
          <tr>
            <td style="padding:28px;">
              <h2 style="margin:0 0 10px 0;font-size:18px;color:#0f172a;">${escapeHtml(title)}</h2>
              <p style="margin:0 0 18px 0;font-size:14px;line-height:1.6;color:#475569;">
                Hello <strong>${safeName}</strong>,<br/>${escapeHtml(subtitle)}
              </p>
              <div style="background:#f8fafc;border:1.5px dashed #93c5fd;border-radius:12px;padding:20px;text-align:center;margin:20px 0;">
                <div style="font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:1.2px;color:#64748b;margin-bottom:8px;">One-Time Verification Code</div>
                <div style="font-size:34px;font-weight:800;letter-spacing:8px;color:#1d4ed8;font-family:'Courier New',Courier,monospace;">${escapeHtml(formattedCode)}</div>
                <div style="font-size:12px;color:#64748b;margin-top:10px;">Expires in <strong>${expiryMinutes} minutes</strong></div>
              </div>
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f8fafc;border-radius:10px;padding:12px 14px;margin-top:16px;font-size:12px;color:#475569;">
                <tr>
                  <td style="padding:3px 0;"><strong>Device:</strong> ${safeDevice}</td>
                </tr>
                <tr>
                  <td style="padding:3px 0;"><strong>IP Address:</strong> ${safeIp}</td>
                </tr>
              </table>
              <p style="margin:18px 0 0 0;font-size:12px;line-height:1.5;color:#94a3b8;">
                If you did not initiate this request, someone may have your password. Please do not share this code and contact your system administrator immediately.
              </p>
            </td>
          </tr>
          <tr>
            <td style="background:#f8fafc;border-top:1px solid #e2e8f0;padding:14px 28px;text-align:center;font-size:11px;color:#94a3b8;">
              ANI Enterprise ERP &bull; Automated Security Notification
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

    await transporter.sendMail({
        from: cfg.from || cfg.user,
        to: cleanTo,
        subject,
        text,
        html
    });

    return { sent: true, to: cleanTo };
}

async function verifySmtpConnection() {
    const transporter = getTransporter();
    if (!transporter) {
        return { configured: false, ok: false, message: 'SMTP_USER or SMTP_PASS not set' };
    }
    try {
        await transporter.verify();
        return { configured: true, ok: true, message: 'SMTP connection verified' };
    } catch (err) {
        return { configured: true, ok: false, message: err.message };
    }
}

module.exports = {
    getSmtpConfig,
    isSmtpConfigured,
    sendMfaOtpEmail,
    verifySmtpConnection
};
