/**
 * Shared utilities for reliable notification-to-entry navigation.
 *
 * Solves three recurring issues across ERP modules:
 * 1. Mobile/desktop dual-render ref clobbering (hidden elements overwriting visible refs).
 * 2. Async data loading / pagination / filter state updates delaying DOM appearance.
 * 3. Inconsistent page calculation when jumping to an entry on a non-first page.
 */

/**
 * Checks whether a DOM element is actually visible in the layout
 * (not `display: none` or inside a `hidden` / `md:hidden` container).
 */
export function isElementVisible(el) {
    if (!el || typeof el.getBoundingClientRect !== 'function') return false;
    if (el.offsetParent === null && getComputedStyle(el).position !== 'fixed') return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
}

/**
 * Finds the first visible element matching `.notif-row-highlight`, or falls back
 * to a visible element inside `rowRefs.current` matching `highlightId`.
 */
export function findVisibleHighlightedElement(rowRefs, highlightId) {
    // 1. Prefer the actual visible element with `.notif-row-highlight`
    //    (automatically picks desktop <tr> on desktop and mobile card on mobile!)
    const highlightedNodes = document.querySelectorAll('.notif-row-highlight');
    for (let i = 0; i < highlightedNodes.length; i++) {
        if (isElementVisible(highlightedNodes[i])) {
            return highlightedNodes[i];
        }
    }

    // 2. Fallback to rowRefs.current if provided, checking visibility
    if (rowRefs && rowRefs.current && highlightId) {
        const target = String(highlightId).trim().toLowerCase();
        const targetDigits = target.replace(/\D/g, '');
        const direct = rowRefs.current[highlightId];
        if (isElementVisible(direct)) return direct;

        const entries = Object.entries(rowRefs.current);
        // Exact match first
        for (const [k, el] of entries) {
            if (!isElementVisible(el)) continue;
            if (k.trim().toLowerCase() === target) return el;
        }
        // Digit / substring match fallback
        for (const [k, el] of entries) {
            if (!isElementVisible(el)) continue;
            const cleanK = k.trim().toLowerCase();
            const cleanKDigits = cleanK.replace(/\D/g, '');
            if (targetDigits && targetDigits.length >= 4 && cleanKDigits === targetDigits) return el;
            if (cleanK.length >= 4 && target.length >= 4 && (cleanK.includes(target) || target.includes(cleanK))) {
                return el;
            }
        }
    }

    return null;
}

/**
 * Scrolls the visible highlighted element smoothly into the center of the viewport.
 * Retries with progressive delays and a MutationObserver until found or timeout.
 * Returns a cleanup function suitable for React `useEffect`.
 */
export function watchAndScrollToHighlight(rowRefs, highlightId, { maxWaitMs = 4500 } = {}) {
    if (!highlightId) return () => {};

    let scrolled = false;
    let observer = null;
    const timers = [];

    const attemptScroll = () => {
        if (scrolled) return true;
        const el = findVisibleHighlightedElement(rowRefs, highlightId);
        if (el) {
            scrolled = true;
            try {
                el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
            } catch {
                el.scrollIntoView(true);
            }
            if (observer) {
                observer.disconnect();
                observer = null;
            }
            return true;
        }
        return false;
    };

    // Immediate & staggered attempts
    if (!attemptScroll()) {
        const delays = [60, 180, 400, 800, 1400, 2200, 3200];
        delays.forEach((delay) => {
            if (delay <= maxWaitMs) {
                timers.push(setTimeout(attemptScroll, delay));
            }
        });

        // Also watch DOM mutations so as soon as data/page renders we scroll immediately
        if (typeof MutationObserver !== 'undefined' && document.body) {
            observer = new MutationObserver(() => {
                attemptScroll();
            });
            observer.observe(document.body, {
                childList: true,
                subtree: true,
                attributes: true,
                attributeFilter: ['class']
            });
            timers.push(
                setTimeout(() => {
                    if (observer) {
                        observer.disconnect();
                        observer = null;
                    }
                }, maxWaitMs)
            );
        }
    }

    return () => {
        scrolled = true;
        timers.forEach(clearTimeout);
        if (observer) {
            observer.disconnect();
            observer = null;
        }
    };
}

/**
 * Computes the 1-indexed page number for a matching item in `items`.
 * Returns `null` if not found or if `pageSize` is `'all'` / non-numeric.
 */
export function computePageForMatch(items, matcher, pageSize) {
    if (!Array.isArray(items) || items.length === 0) return null;
    const numericPageSize = Number(pageSize);
    if (!Number.isFinite(numericPageSize) || numericPageSize <= 0) return 1;
    const idx = items.findIndex(matcher);
    if (idx === -1) return null;
    return Math.floor(idx / numericPageSize) + 1;
}

/**
 * Helper to only store a DOM ref if the element is visible (or null on unmount),
 * preventing hidden mobile cards from overwriting visible desktop rows and vice versa.
 */
export function setVisibleRowRef(rowRefs, keys, el) {
    if (!rowRefs || !rowRefs.current) return;
    const keyList = Array.isArray(keys) ? keys : [keys];
    if (!el) return; // Don't clobber with null during dual-render unmount
    if (isElementVisible(el)) {
        keyList.forEach((k) => {
            if (k !== undefined && k !== null && String(k).trim() !== '') {
                rowRefs.current[String(k)] = el;
            }
        });
    }
}
