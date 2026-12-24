import { registerBlobFileName, isApkEnvironment } from './apkDownloadBridge';

/**
 * Sanitizes a string to make it safe for PDF titles and filenames.
 * Keeps letters, numbers, spaces, dots, dashes, and underscores.
 * Replaces slashes and other unsafe characters with dashes.
 */
export const sanitizePdfFileName = (rawName) => {
    if (!rawName) return 'Document';
    return String(rawName)
        .replace(/[\/\\?%*:|"<>]/g, '-')   // Replace slashes and forbidden characters with dashes
        .replace(/[\(\)]/g, '')            // Remove brackets
        .replace(/\s+/g, '_')              // Replace spaces with underscores
        .replace(/-+/g, '-')               // Replace multiple dashes with single dash
        .replace(/_+/g, '_')               // Replace multiple underscores with single underscore
        .replace(/^[-_.]+|[-_.]+$/g, '')   // Trim leading/trailing separators
        || 'Document';
};

/**
 * Detects mobile devices or mobile viewport mode (excluding native Android APK,
 * which is handled separately by apkDownloadBridge).
 */
export const isMobileMode = () => {
    if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
    const ua = navigator.userAgent || '';
    const isMobileUA = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini|Mobile/i.test(ua)
        || (navigator.maxTouchPoints > 1 && /Macintosh/i.test(ua));
    const isSmallScreen = window.innerWidth <= 768;
    return isMobileUA || isSmallScreen;
};

/**
 * Triggers a direct binary PDF file download from a Blob with an explicit application/pdf MIME type.
 */
const triggerDirectPdfDownload = (pdfBlob, pdfFileName) => {
    const typedBlob = pdfBlob.type === 'application/pdf'
        ? pdfBlob
        : new Blob([pdfBlob], { type: 'application/pdf' });
    const blobURL = URL.createObjectURL(typedBlob);
    registerBlobFileName(blobURL, pdfFileName);

    const link = document.createElement('a');
    link.href = blobURL;
    link.download = pdfFileName;
    link.rel = 'noopener';
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);

    setTimeout(() => {
        try { URL.revokeObjectURL(blobURL); } catch (_) {}
    }, 60000);
    return blobURL;
};

/**
 * On mobile browsers (iOS Safari, Android Chrome), uses the native Web Share API
 * with an actual File object so the share sheet attaches ONLY the real .pdf file
 * (never a blob: URL link). Falls back to direct binary PDF download if unsupported.
 */
const shareOrDownloadPdfOnMobile = (pdfBlob, pdfFileName, cleanName) => {
    const typedBlob = pdfBlob.type === 'application/pdf'
        ? pdfBlob
        : new Blob([pdfBlob], { type: 'application/pdf' });

    try {
        if (typeof navigator !== 'undefined' && typeof navigator.share === 'function' && typeof File !== 'undefined') {
            const pdfFile = new File([typedBlob], pdfFileName, { type: 'application/pdf' });
            const shareData = { files: [pdfFile], title: cleanName };
            const canShareFiles = typeof navigator.canShare === 'function'
                ? navigator.canShare(shareData)
                : false;

            if (canShareFiles) {
                navigator.share(shareData).catch((err) => {
                    if (err && err.name === 'AbortError') return;
                    console.warn('[PDF] Mobile Web Share failed, falling back to direct download:', err);
                    triggerDirectPdfDownload(typedBlob, pdfFileName);
                });
                return null;
            }
        }
    } catch (err) {
        console.warn('[PDF] Mobile Web Share check failed, falling back to direct download:', err);
    }

    return triggerDirectPdfDownload(typedBlob, pdfFileName);
};

/**
 * Previews or opens a PDF document with clean metadata and filename:
 * 1. Sets doc.setProperties({ title: cleanName, subject: cleanName, author: 'ANI Enterprise ERP' })
 *    so Chrome, Edge, Firefox, and Safari display the title in the viewer toolbar and tab title.
 * 2. In Android APK (via apkDownloadBridge), registers cleanName.pdf so native download saves it correctly.
 * 3. In mobile browser / mobile mode, downloads the PDF file directly as application/pdf.
 * 4. On desktop, registers with /api/pdf-preview/register BEFORE navigating so the browser's
 *    Download button always receives application/pdf (never an HTML fallback), falling back to
 *    a direct application/pdf Blob URL if backend registration is unavailable.
 */
export const openPdfDocument = (doc, rawFileName = 'Document') => {
    if (!doc) return;
    const cleanName = sanitizePdfFileName(rawFileName);
    const pdfFileName = `${cleanName}.pdf`;

    try {
        doc.setProperties({
            title: cleanName,
            subject: cleanName,
            author: 'ANI Enterprise ERP',
            creator: 'ANI Enterprise ERP'
        });
    } catch (e) {
        console.warn('Failed to set PDF document properties:', e);
    }

    const rawBlob = doc.output('blob');
    const pdfBlob = rawBlob.type === 'application/pdf'
        ? rawBlob
        : new Blob([rawBlob], { type: 'application/pdf' });

    // 1. Native Android APK: use AndroidBridge
    if (isApkEnvironment()) {
        const blobURL = URL.createObjectURL(pdfBlob);
        registerBlobFileName(blobURL, pdfFileName);
        window.open(blobURL, '_blank');
        return blobURL;
    }

    // 2. Mobile mode (mobile browser or mobile viewport): share real PDF file (or direct download fallback)
    if (isMobileMode()) {
        return shareOrDownloadPdfOnMobile(pdfBlob, pdfFileName, cleanName);
    }

    // 3. Desktop browser: preview in a new tab with guaranteed PDF download support
    const randomToken = Math.random().toString(36).substring(2, 10);
    const previewUrl = `/api/pdf-preview/${randomToken}/${encodeURIComponent(pdfFileName)}`;

    // Open popup tab synchronously to prevent browser popup blockers
    let newTab = null;
    try {
        newTab = window.open('about:blank', '_blank');
        if (newTab) {
            newTab.document.title = cleanName;
        }
    } catch (_) {}

    // If popup was blocked, download the PDF directly instead of failing
    if (!newTab) {
        return triggerDirectPdfDownload(pdfBlob, pdfFileName);
    }

    const openBlobFallback = () => {
        const blobURL = URL.createObjectURL(pdfBlob);
        registerBlobFileName(blobURL, pdfFileName);
        if (newTab && !newTab.closed) {
            newTab.location.replace(blobURL);
        } else {
            triggerDirectPdfDownload(pdfBlob, pdfFileName);
        }
        return blobURL;
    };

    (async () => {
        // Skip backend registration if PDF is too large for JSON upload; use instant Blob URL
        const MAX_BACKEND_BYTES = 20 * 1024 * 1024;
        if (pdfBlob.size <= MAX_BACKEND_BYTES) {
            try {
                const reader = new FileReader();
                const base64Promise = new Promise((resolve, reject) => {
                    reader.onloadend = () => {
                        const res = reader.result || '';
                        const base64 = res.includes(',') ? res.split(',')[1] : res;
                        resolve(base64);
                    };
                    reader.onerror = reject;
                    reader.readAsDataURL(pdfBlob);
                });
                const pdfBase64 = await base64Promise;

                const sessionToken = sessionStorage.getItem('erp_session_token') || localStorage.getItem('erp_session_token');
                const sessionId = sessionStorage.getItem('erp_session_id') || localStorage.getItem('erp_session_id');
                const headers = { 'Content-Type': 'application/json' };
                if (sessionToken) headers['X-Session-Token'] = sessionToken;
                if (sessionId) headers['X-Session-Id'] = sessionId;

                const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
                const timeoutId = controller ? setTimeout(() => controller.abort(), 5000) : null;

                let regRes;
                try {
                    regRes = await fetch('/api/pdf-preview/register', {
                        method: 'POST',
                        credentials: 'include',
                        headers,
                        signal: controller?.signal,
                        body: JSON.stringify({ fileName: pdfFileName, pdfBase64, token: randomToken })
                    });
                } finally {
                    if (timeoutId) clearTimeout(timeoutId);
                }

                if (regRes && regRes.ok) {
                    const data = await regRes.json().catch(() => ({}));
                    const serverToken = data?.token || randomToken;
                    const serverUrl = `/api/pdf-preview/${serverToken}/${encodeURIComponent(pdfFileName)}`;

                    // Also warm SW cache if available (non-blocking)
                    if (typeof window !== 'undefined' && 'caches' in window && typeof navigator !== 'undefined' && 'serviceWorker' in navigator && navigator.serviceWorker.controller) {
                        caches.open('pdf-preview-cache').then((cache) => {
                            const swResponse = new Response(pdfBlob, {
                                headers: {
                                    'Content-Type': 'application/pdf',
                                    'Content-Disposition': `inline; filename="${pdfFileName}"`,
                                    'Cache-Control': 'no-cache'
                                }
                            });
                            return cache.put(serverUrl, swResponse).then(() => cache.keys()).then((keys) => {
                                if (keys.length > 15) {
                                    keys.slice(0, keys.length - 15).forEach((k) => cache.delete(k).catch(() => {}));
                                }
                            });
                        }).catch(() => {});
                    }

                    if (newTab && !newTab.closed) {
                        newTab.location.replace(serverUrl);
                    }
                    return;
                }
            } catch (err) {
                console.warn('[PDF] Backend preview register failed, falling back to Blob URL:', err);
            }
        }

        // Guaranteed PDF fallback: Blob URL always downloads as application/pdf (never HTML)
        openBlobFallback();
    })();

    return previewUrl;
};
