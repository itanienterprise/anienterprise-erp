import { QueryClient } from '@tanstack/react-query';
import { setSecureItem, getSecureItem, removeSecureItem, clearSecureStorage, getAllSecureItems, getAllSecureItemsWithMeta } from './secureStorage';

export const queryClient = new QueryClient({
    defaultOptions: {
        queries: {
            staleTime: 1000 * 60 * 5,     // 5 minutes fresh: instant navigation & instant reload without refetch lag
            gcTime: 1000 * 60 * 60 * 24,  // 24 hours in cache
            refetchOnWindowFocus: false,  // Avoid jarring refetches on window switch
            retry: 1,
        },
    },
});

// Enhance queryClient.fetchQuery to respect the 5-minute staleTime across all modules.
// In TanStack Query v5, fetchQuery defaults internal staleTime to 0, which previously caused
// modules to bypass caching and re-download megabytes of data on every view switch.
const originalFetchQuery = queryClient.fetchQuery.bind(queryClient);
queryClient.fetchQuery = function (options) {
    if (options && typeof options === 'object' && options.staleTime === undefined) {
        options = { ...options, staleTime: 1000 * 60 * 5 };
    }
    return originalFetchQuery(options);
};

const QUERY_PREFIX = 'query:';

const serializeKey = (queryKey) => {
    return QUERY_PREFIX + JSON.stringify(queryKey);
};

const deserializeKey = (storageKey) => {
    if (!storageKey.startsWith(QUERY_PREFIX)) return null;
    try {
        return JSON.parse(storageKey.slice(QUERY_PREFIX.length));
    } catch {
        return null;
    }
};

// Debounce map for persisting query data to prevent disk write thrashing and main-thread JSON.stringify jank
const persistTimers = new Map();

const scheduleIdlePersist = (storageKey, data) => {
    const run = () => {
        setSecureItem(storageKey, data).catch(err => {
            console.warn('[QueryClient] Secure persist error:', err);
        });
    };
    if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
        window.requestIdleCallback(run, { timeout: 3000 });
    } else {
        setTimeout(run, 0);
    }
};

const persistQueryDataDebounced = (storageKey, data) => {
    if (persistTimers.has(storageKey)) {
        clearTimeout(persistTimers.get(storageKey));
    }
    const timer = setTimeout(() => {
        persistTimers.delete(storageKey);
        scheduleIdlePersist(storageKey, data);
    }, 1200);
    persistTimers.set(storageKey, timer);
};

// Automatically subscribe to TanStack Query Cache updates to persist data encrypted in IndexedDB
let isHydrating = false;

queryClient.getQueryCache().subscribe((event) => {
    if (isHydrating) return;
    if (event.type === 'updated') {
        const query = event.query;
        if (query && query.queryKey && query.state.status === 'success' && query.state.data !== undefined) {
            const storageKey = serializeKey(query.queryKey);
            persistQueryDataDebounced(storageKey, query.state.data);
        }
    } else if (event.type === 'removed') {
        const query = event.query;
        if (query && query.queryKey) {
            const storageKey = serializeKey(query.queryKey);
            removeSecureItem(storageKey);
        }
    }
});

let hydrationPromise = null;
let cacheHydrated = false;

export const isCacheHydrated = () => cacheHydrated;

export const waitForHydration = () => hydrateQueryCache();

/**
 * Rehydrates all cached queries from encrypted IndexedDB into QueryClient memory.
 * Runs instantly on page load/refresh and preserves original timestamps so fresh
 * entries skip redundant network refetches while older entries refresh in background.
 */
export const hydrateQueryCache = () => {
    if (hydrationPromise) return hydrationPromise;

    hydrationPromise = (async () => {
        try {
            const allItems = await getAllSecureItemsWithMeta();
            let count = 0;
            isHydrating = true;
            try {
                for (const [sKey, entry] of Object.entries(allItems)) {
                    const data = entry?.data;
                    const timestamp = entry?.timestamp;
                    if (sKey.startsWith(QUERY_PREFIX) && data !== undefined && data !== null) {
                        const qKey = deserializeKey(sKey);
                        if (qKey) {
                            // Do not overwrite fresher data that may already be in memory
                            const existingState = queryClient.getQueryState(qKey);
                            if (!existingState?.dataUpdatedAt || (timestamp && timestamp > existingState.dataUpdatedAt)) {
                                queryClient.setQueryData(qKey, data, timestamp ? { updatedAt: timestamp } : undefined);
                                count++;
                            }
                        }
                    }
                }
            } finally {
                isHydrating = false;
            }
            if (count > 0) {
                console.log(`[QueryClient] Successfully rehydrated ${count} cached datasets instantly from secure storage.`);
            }
            cacheHydrated = true;
            return count;
        } catch (err) {
            console.error('[QueryClient] Hydration error:', err);
            cacheHydrated = true;
            return 0;
        }
    })();

    return hydrationPromise;
};

// Start hydration immediately upon module evaluation
hydrateQueryCache();

/**
 * Invalidate query and trigger background refetch
 */
export const invalidateQueries = (queryKey) => {
    return queryClient.invalidateQueries({ queryKey });
};

/**
 * Update query data both in memory and persistent secure storage
 */
export const setQueryData = (queryKey, updater) => {
    const result = queryClient.setQueryData(queryKey, updater);
    if (result !== undefined) {
        const storageKey = serializeKey(queryKey);
        persistQueryDataDebounced(storageKey, result);
    }
    return result;
};

/**
 * Get query data from in-memory cache
 */
export const getQueryData = (queryKey) => {
    return queryClient.getQueryData(queryKey);
};

/**
 * Purges all persistent queries from IndexedDB and clears QueryClient in memory.
 * Must be executed upon user logout or session termination.
 */
export const clearPersistentQueryCache = async () => {
    persistTimers.forEach(timer => clearTimeout(timer));
    persistTimers.clear();
    queryClient.clear();
    await clearSecureStorage();
    hydrationPromise = null;
    cacheHydrated = false;
    console.log('[QueryClient] Secure cache completely cleared.');
};
