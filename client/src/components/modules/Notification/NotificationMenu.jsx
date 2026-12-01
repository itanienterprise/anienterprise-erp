import React from 'react';
import { BellIcon, XIcon } from '../../Icons';
import './NotificationMenu.css';

// Fallback: map notification title keywords → view name
// Used for older notifications that don't have a stored `link` field.
const TITLE_TO_VIEW = [
    // Border Sale MUST come before generic SAL- code match (border sales may also use SAL- prefix)
    { pattern: /\bborder\s+sale\b/i, view: 'border-sale-section' },

    // Document Code Matches (Highest Precision)
    { pattern: /\bRC-[0-9]+/i, view: 'payment-collection-section' },
    { pattern: /\bPTC-[0-9]+/i, view: 'pay-to-customer-section' },
    { pattern: /\bPL-[0-9]+/i, view: 'packing-list-section' },
    { pattern: /\bPI-[0-9]+/i, view: 'pi-section' },
    { pattern: /\bORD-?[0-9]+/i, view: 'order-sale-section' },
    { pattern: /\bPR-REC-?[0-9]+/i, view: 'purchase-receive-sale-section' },
    { pattern: /\bPUR-[0-9]+/i, view: 'purchase-sale-section' },
    { pattern: /\bSAL-[0-9]+/i, view: 'general-sale-section' },
    { pattern: /\bTKN-?[0-9]+/i, view: 'token-section' },
    { pattern: /\bDR-?[0-9]+/i, view: 'deal-receive-section' },
    { pattern: /\bLCP-?[0-9]+/i, view: 'lc-purchase-section' },

    // Packing List (place BEFORE general sale to prevent 'Invoice No' from matching sale)
    { pattern: /\bpacking(?:\s+list)?\b/i, view: 'packing-list-section' },

    // Insurance Payment (place BEFORE LC to prevent 'plc' from matching 'lc')
    { pattern: /\b(?:insurance|gross premium|net premium)\b/i, view: 'insurance-payment-section' },

    // C&F Payment
    { pattern: /\b(?:c&f|cnf)\s+payment\b/i, view: 'cnf-payment-section' },
    { pattern: /\b(?:c&f|cnf)\b/i, view: 'cnf-payment-section' },
    { pattern: /\b1st\s+approval\s+completed\b/i, view: 'cnf-payment-section' },
    { pattern: /\bpayment\s+for\s+(?:panna|poritosh|haque|bhola|nurislam|firoz)\b/i, view: 'cnf-payment-section' },
    { pattern: /\bpayment\s+request\s+of\s+.*?\s+for\s+(?:panna|poritosh|haque|bhola|nurislam|firoz)\b/i, view: 'cnf-payment-section' },

    // Proforma Invoice / PI
    { pattern: /\b(?:pi|proforma)\b/i, view: 'pi-section' },

    // IP Record
    { pattern: /\bip\b/i, view: 'ip-section' },

    // Cost of Goods, Deal Receive & Purchase Deal (place BEFORE generic purchase/LC)
    { pattern: /\b(?:cost\s+of\s+goods|cog)\b/i, view: 'cost-of-goods-section' },
    { pattern: /\bdeal\s+receive\b/i, view: 'deal-receive-section' },
    { pattern: /\bpurchase\s+deal\b/i, view: 'lc-purchase-section' },

    // Specific LC submodules (place BEFORE generic LC pattern)
    { pattern: /\b(?:gate\s*pass|lc\s*gp|lc\s*gate\s*pass)\b/i, view: 'lc-gp-section' },
    { pattern: /\b(?:lc\s*expense|lc\s*expenses)\b/i, view: 'lc-expense-section' },
    { pattern: /\b(?:margin\s*return)\b/i, view: 'margin-return-section' },

    // LC Receive / Stock Entry (matches "lc receive", "lc received", "lc receiving", "receive lc", etc.)
    { pattern: /\b(?:new\s+lc\s+received|lc\s*receive\s*entry|requested\s*lc\s*receive|lc\s*receive\s*(?:accepted|rejected|status|request))\b/i, view: 'lc-entry-section' },
    { pattern: /\blc\s*receiv/i, view: 'lc-entry-section' },
    { pattern: /\breceiv.*?lc\b/i, view: 'lc-entry-section' },

    // LC Management / Open / Amendment / Dollar Rate / Status / Expiry
    { pattern: /\blc\b/i, view: 'lc-management-section' },

    // Payout to Customer
    { pattern: /\b(?:payout|pay\s+to\s+customer)\b/i, view: 'pay-to-customer-section' },

    // Payment Collection & Receipt
    { pattern: /\b(?:payment|receipt|collection)\b/i, view: 'payment-collection-section' },

    // Purchase Receive
    { pattern: /\bpurchase\s+receive\b/i, view: 'purchase-receive-sale-section' },

    // Purchase
    { pattern: /\bpurchase\b/i, view: 'purchase-sale-section' },

    // Order
    { pattern: /\border\b/i, view: 'order-sale-section' },

    // General Sale (place LAST so generic 'invoice' doesn't hijack packing lists or PIs)
    { pattern: /\b(?:general\s+sale|sale)\b/i, view: 'general-sale-section' },

    // Stock Transfer
    { pattern: /\btransfer\b/i, view: 'transfer-section' },

    // Token
    { pattern: /\btoken\b/i, view: 'token-section' },

    // Damage
    { pattern: /\bdamage\b/i, view: 'damage-section' },

    // Backup & Restore
    { pattern: /\b(?:backup|restore)\b/i, view: 'backup-restore-section' },
];

export function resolveLink(notif) {
    if (notif.link) return notif.link;
    if (typeof notif.targetUsers === 'string' && notif.targetUsers.endsWith('-section')) return notif.targetUsers;

    let text = '';
    if (typeof notif.title === 'string') text += notif.title + ' ';
    else if (notif.title && typeof notif.title === 'object') text += (notif.title.title || notif.title.message || '') + ' ';

    if (typeof notif.message === 'string') text += notif.message + ' ';
    else if (notif.message && typeof notif.message === 'object') text += (notif.message.message || '') + ' ';

    text = text.toLowerCase();

    for (const item of TITLE_TO_VIEW) {
        if (item.pattern.test(text)) return item.view;
    }
    return null;
}

const STOP_TOKENS = new Set([
    'no', 'none', 'na', 'n/a', 'null', 'undefined', 'invoice', 'entry', 'record',
    'the', 'for', 'from', 'was', 'has', 'have', 'been', 'is', 'by', 'of', 'to', 'in', 'on', 'at', 'a', 'an', 'new'
]);

export function extractHighlightId(notif) {
    if (notif.highlightId) return String(notif.highlightId).trim();
    if (notif.entryId) return String(notif.entryId).trim();

    let rawText = '';
    if (typeof notif.message === 'string') rawText += notif.message + ' ';
    else if (notif.message && typeof notif.message === 'object') rawText += (notif.message.message || '') + ' ';

    if (typeof notif.title === 'string') rawText += notif.title;
    else if (notif.title && typeof notif.title === 'object') rawText += (notif.title.title || notif.title.message || '');

    if (!rawText.trim()) return null;

    // Strip leading date/time prefixes like "29/11/2026 | 06:10 PM |" and standalone timestamps/dates
    // so colons in times ("06:10") NEVER falsely match as entry IDs, while preserving codes like "GI/AE/26-27/15".
    const text = rawText
        .replace(/^\s*\d{1,4}[\/\-]\d{1,2}[\/\-]\d{1,4}\s*\|\s*\d{1,2}:\d{2}(?::\d{2})?\s*(?:AM|PM)?\s*\|\s*/i, '')
        .replace(/(^|\s)\d{1,2}:\d{2}(?::\d{2})?\s*(?:AM|PM)?(?=\s|$|[.,|])/gi, ' ')
        .replace(/(^|\s)\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4}(?=\s|$|[.,|])/g, ' ')
        .replace(/(^|\s)\d{4}-\d{2}-\d{2}(?=\s|$|[.,|])/g, ' ');

    // 1. Explicit labeled prefix match (highest precision — handles "LC No: 087326010916", "PI No: GI/AE/26-27/21B",
    //    "Invoice No: GI/AE/26-27/15", "IP No: 2026-27-1078146", "LC (No: 087326010975)" BEFORE generic codes like "NO-01"):
    const prefixMatch = text.match(
        /(?:\b(?:PI|LC|IP|Invoice|Order|Receipt|Payout|Payment|Purchase|Sale|PL|Gate\s*Pass|GP|Token|Deal|Ref|Reference)\s*(?:\(?\s*(?:No\.?|Number|#))?\s*[:#]\s*|\b(?:No\.?|Number)\s*[:#]\s*|#\s*)([A-Za-z0-9][A-Za-z0-9\-_\/.]*)/i
    );
    if (prefixMatch && prefixMatch[1]) {
        const val = prefixMatch[1].replace(/[.,;)]+$/, '').trim();
        if (val.length >= 2 && !STOP_TOKENS.has(val.toLowerCase())) {
            return val;
        }
    }

    // 2. Standard ERP hyphenated document codes (known prefixes only so "NO-01" doesn't hijack):
    //    e.g. PR-REC-0012, RC-0117, SAL-0042, PUR-0015, PTC-0023, PL-005, PI-0012, ORD-0023, TKN-001, LCP-0023, DR-0022
    const codeMatch = text.match(/\b((?:PR-REC|SAL|ORD|RC|PTC|PUR|PL|PI|TKN|DEAL|GP|BS|GS|LCP|DR)-?[0-9]{2,}[A-Za-z0-9\-]*)\b/i);
    if (codeMatch) {
        return codeMatch[1].trim();
    }

    // 3. Parentheses format: inspect ALL parenthesized segments, e.g. "(087326010476)", "(No: 087326010476)", "(PI-0012)"
    //    Skip currency-only "(৳500)", quantity-only "(25 bags)", and "(No Invoice)" placeholders.
    const parenMatches = [...text.matchAll(/\(([^)]+)\)/g)];
    for (const m of parenMatches) {
        const inner = m[1].trim();
        if (!inner || /^no\s+invoice$/i.test(inner) || /^৳/.test(inner)) continue;
        if (/^\d+(?:\.\d+)?\s*(?:bags?|pkt|pkts|kg|mt|pcs|boxes?)$/i.test(inner)) continue;

        if (inner.includes(':')) {
            const afterColon = inner.split(':').slice(1).join(':').trim();
            const firstWord = afterColon.split(/\s+/)[0]?.replace(/[.,;]+$/, '');
            if (firstWord && firstWord.length >= 2 && !STOP_TOKENS.has(firstWord.toLowerCase())) {
                return firstWord.trim();
            }
        }
        const tokens = inner.split(/\s+/);
        for (const rawT of tokens) {
            const t = rawT.replace(/[.,;]+$/, '');
            if (/[0-9]/.test(t) && t.length >= 3 && !t.includes(':') && !/^৳/.test(t)) {
                return t.trim();
            }
        }
        if (inner.length >= 3 && !inner.includes(' ') && /[0-9]/.test(inner)) {
            return inner;
        }
    }

    // 4. Long numeric LC/IP number e.g. 087326010476 or 073926010078
    const numMatch = text.match(/\b([0-9]{6,})\b/);
    if (numMatch) {
        return numMatch[1].trim();
    }

    // 5. Compact alphanumeric codes without hyphen e.g. ORD0012, SAL0042
    const compactCodeMatch = text.match(/\b([A-Za-z]{2,4}[0-9]{3,})\b/);
    if (compactCodeMatch) {
        return compactCodeMatch[1].trim();
    }

    // 6. Party / Agent / Customer Name: e.g. "for PANNA (৳500) approved", "from ALIF TRADERS was created", "for PANNA. Pending"
    const forMatch = text.match(/(?:for|from)\s+([A-Za-z0-9\s\-_\/]+?)(?:\s*\(|\s+(?:was|has|is|been|submitted|created|updated|added|rejected|approved)\b|\s*\.|$)/i);
    if (forMatch) {
        const val = forMatch[1].trim();
        if (val.length >= 2 && !val.toLowerCase().startsWith('a ') && !STOP_TOKENS.has(val.toLowerCase())) {
            return val;
        }
    }

    // 7. Currency Amount figure e.g. ৳35,193.99 or ৳50,000
    const amountMatch = rawText.match(/৳\s*([0-9,]+(?:\.[0-9]+)?)/);
    if (amountMatch) {
        return amountMatch[1].trim();
    }

    return null;
}

const NotificationMenu = ({ isOpen, onClose, notifications, onMarkAllAsRead, onClearAll, onMarkAsRead, currentUser, onNavigate }) => {
    if (!isOpen) return null;

    const isAdmin = currentUser?.role === 'admin' || currentUser?.isAdmin === true;

    const formatTime = (dateString) => {
        if (!dateString) return 'Unknown time';
        const now = new Date();
        const date = new Date(dateString);
        const diffInSeconds = Math.floor((now - date) / 1000);

        if (diffInSeconds < 60) return 'Just now';
        if (diffInSeconds < 3600) return `${Math.floor(diffInSeconds / 60)} mins ago`;
        if (diffInSeconds < 86400) return `${Math.floor(diffInSeconds / 3600)} hours ago`;

        const day = String(date.getDate()).padStart(2, '0');
        const month = String(date.getMonth() + 1).padStart(2, '0');
        const year = date.getFullYear();
        return `${day}/${month}/${year}`;
    };

    const unreadCount = notifications.filter(n => n.isUnread).length;

    const renderTitle = (title) => {
        if (!title) return '';
        if (typeof title === 'object') {
            return title.title || title.message || JSON.stringify(title);
        }
        return title;
    };

    const renderMessage = (message, title) => {
        if (!message) {
            if (typeof title === 'object') {
                return title.message || '';
            }
            return '';
        }
        if (typeof message === 'object') {
            return message.message || JSON.stringify(message);
        }
        return message;
    };

    const handleItemClick = (notif) => {
        onMarkAsRead(notif._id);
        const view = resolveLink(notif);
        if (view && onNavigate) {
            const highlightId = extractHighlightId(notif);
            const titleStr = (typeof notif.title === 'string' ? notif.title : (notif.title?.title || notif.title?.message || '')).trim().toLowerCase();
            const msgStr = (typeof notif.message === 'string' ? notif.message : (notif.message?.message || '')).trim().toLowerCase();
            const combined = titleStr + ' ' + msgStr;

            // 1. If it contains explicit acceptance, approval, completion, in stock, or rejection, it is NOT requested
            const isAcceptedOrApproved = 
                /\b(?:accepted|approved|completed|in stock|closed|delivered|paid|settled|rejected)\b/i.test(titleStr) ||
                /\bhas\s+(?:accepted|approved|completed|rejected)\b/i.test(msgStr) ||
                /\b(?:approved successfully|accepted successfully|in stock)\b/i.test(combined);

            let isRequested = false;
            if (isAcceptedOrApproved) {
                // Exception: only if it explicitly mentions pending further approval like '1st approval' or 'awaiting final approval'
                if (/\b(?:pending|awaiting)\s+(?:2nd|final|approval)\b/i.test(combined) || /\b1st\s+approval\s+completed\b/i.test(combined)) {
                    isRequested = true;
                } else {
                    isRequested = false;
                }
            } else {
                // 2. Check if the notification represents an active request or pending approval
                isRequested = 
                    /\b(?:request|requested|awaiting|pending|needs approval)\b/i.test(titleStr) ||
                    /\b(?:has requested|awaiting approval|pending approval|request submitted|requested\s+.*?\s+entry|edited the requested)\b/i.test(msgStr);
            }

            onNavigate(view, highlightId, isRequested);
        }
    };

    return (
        <>
            <div
                className="notification-overlay"
                onClick={onClose}
                aria-hidden="true"
            />
            <div className="notification-container animate-notification">
                <div className="notification-glass">
                    {/* Header */}
                    <div className="notification-header">
                        <div className="flex items-center space-x-2">
                            <span className="font-semibold text-gray-800">Notifications</span>
                            {unreadCount > 0 && (
                                <span className="notification-badge">
                                    {unreadCount} New
                                </span>
                            )}
                        </div>
                        <div className="flex items-center space-x-2">
                            {isAdmin && notifications.length > 0 && (
                                <button
                                    onClick={onClearAll}
                                    className="text-xs font-medium text-red-500 hover:text-red-600 hover:bg-red-50 px-2 py-1 rounded-md transition-all"
                                >
                                    Clear
                                </button>
                            )}
                            <button
                                onClick={onClose}
                                className="p-1 hover:bg-black/5 rounded-full transition-colors"
                            >
                                <XIcon className="w-4 h-4 text-gray-500" />
                            </button>
                        </div>
                    </div>

                    {/* Body */}
                    <div className="notification-body">
                        {notifications.length > 0 ? (
                            <ul className="notification-list">
                                {notifications.map((notif) => {
                                    const targetView = resolveLink(notif);
                                    const isNavigable = !!targetView;
                                    return (
                                        <li
                                            key={notif._id}
                                            className={`notification-item ${notif.isUnread ? 'unread' : ''} ${isNavigable ? 'notification-item--navigable' : ''}`}
                                            onClick={() => handleItemClick(notif)}
                                            title={isNavigable ? 'Click to go to this entry' : undefined}
                                            style={{ cursor: isNavigable ? 'pointer' : 'default' }}
                                        >
                                            <div className="flex items-start">
                                                {notif.isUnread && <div className="unread-dot" />}
                                                <div className={notif.isUnread ? 'ml-3 flex-1' : 'flex-1'}>
                                                    <p className={`text-sm tracking-tight ${notif.isUnread ? 'font-semibold text-gray-900' : 'font-medium text-gray-700'}`}>
                                                        {renderTitle(notif.title)}
                                                    </p>
                                                    <p className="text-xs text-gray-500 mt-0.5 leading-relaxed">
                                                        {renderMessage(notif.message, notif.title)}
                                                    </p>
                                                    <div className="flex items-center gap-2 mt-1">
                                                        <p className="notification-time">
                                                            {formatTime(notif.createdAt)}
                                                        </p>
                                                        {isNavigable && (
                                                            <span className="text-[10px] font-semibold text-blue-500">
                                                                View entry →
                                                            </span>
                                                        )}
                                                    </div>
                                                </div>
                                            </div>
                                        </li>
                                    );
                                })}
                            </ul>
                        ) : (
                            <div className="flex flex-col items-center justify-center h-32 text-center px-4">
                                <BellIcon className="w-8 h-8 text-gray-300 mb-2" />
                                <p className="text-sm font-medium text-gray-500">No new notifications</p>
                                <p className="text-xs text-gray-400 mt-1">You're all caught up!</p>
                            </div>
                        )}
                    </div>

                    {/* Footer */}
                    <div className="notification-footer">
                        <button
                            className="notification-btn-all"
                            onClick={onMarkAllAsRead}
                            disabled={unreadCount === 0}
                            style={{ opacity: unreadCount === 0 ? 0.5 : 1, cursor: unreadCount === 0 ? 'default' : 'pointer' }}
                        >
                            Mark all as read
                        </button>
                    </div>
                </div>
            </div>
        </>
    );
};

export default NotificationMenu;


