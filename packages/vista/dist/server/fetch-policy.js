"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.__fetchCacheForTests = void 0;
exports.createRequestKey = createRequestKey;
exports.parseCacheControl = parseCacheControl;
exports.getStoragePolicy = getStoragePolicy;
exports.canSnapshot = canSnapshot;
exports.snapshotToResponse = snapshotToResponse;
exports.createVistaFetch = createVistaFetch;
exports.installSegmentFetchPolicyShim = installSegmentFetchPolicyShim;
exports.clearSegmentFetchCache = clearSegmentFetchCache;
const request_context_1 = require("./request-context");
const fetch_cache_store_1 = require("./fetch-cache-store");
/** Bodies larger than this are streamed to a single caller instead of buffered. */
const MAX_SHARED_BODY_BYTES = 5 * 1024 * 1024;
const HTTP_CACHE_MAX_ENTRIES = 500;
const forcedFetchCache = new Map();
const httpCache = new Map();
const inFlight = new Map();
const backgroundRevalidations = new Set();
const renderMemos = new WeakMap();
let installed = false;
let activeDiskStore = null;
let now = Date.now;
// ---------------------------------------------------------------------------
// Request keys
// ---------------------------------------------------------------------------
function requestUrl(input) {
    return typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
}
function requestMethod(input, init) {
    const fromInput = typeof Request !== 'undefined' && input instanceof Request ? input.method : 'GET';
    return String(init?.method || fromInput || 'GET').toUpperCase();
}
/** Lower-cased, sorted header pairs from the Request input merged with init.headers. */
function normalizedHeaders(input, init) {
    const merged = new Headers(typeof Request !== 'undefined' && input instanceof Request ? input.headers : undefined);
    if (init?.headers) {
        new Headers(init.headers).forEach((value, name) => merged.set(name, value));
    }
    const pairs = [];
    merged.forEach((value, name) => pairs.push([name.toLowerCase(), value]));
    pairs.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    return pairs;
}
/**
 * Key for a shareable request, or null when the request must not be shared:
 * non-GET/HEAD methods, requests with a body, or requests carrying an AbortSignal
 * (one caller aborting must not cancel another caller's response).
 */
function createRequestKey(input, init) {
    const method = requestMethod(input, init);
    if (method !== 'GET' && method !== 'HEAD')
        return null;
    if (init?.body !== undefined && init.body !== null)
        return null;
    if (init?.signal)
        return null;
    if (typeof Request !== 'undefined' && input instanceof Request && input.signal?.aborted)
        return null;
    return JSON.stringify({
        method,
        url: requestUrl(input),
        headers: normalizedHeaders(input, init),
    });
}
/** Requests carrying credentials may return per-user data: never store their responses. */
function hasCredentials(key) {
    try {
        const parsed = JSON.parse(key);
        return parsed.headers.some(([name]) => name === 'authorization' || name === 'cookie');
    }
    catch {
        return true;
    }
}
function parseCacheControl(value) {
    const result = {
        maxAge: null,
        sMaxAge: null,
        staleWhileRevalidate: 0,
        noStore: false,
        noCache: false,
        private: false,
    };
    if (!value)
        return result;
    for (const rawPart of value.split(',')) {
        const [rawName, rawArg] = rawPart.split('=');
        const name = rawName.trim().toLowerCase();
        const arg = rawArg === undefined ? undefined : rawArg.trim().replace(/^"|"$/g, '');
        const seconds = arg !== undefined && /^\d+$/.test(arg) ? Number.parseInt(arg, 10) : null;
        if (name === 'max-age')
            result.maxAge = seconds;
        else if (name === 's-maxage')
            result.sMaxAge = seconds;
        else if (name === 'stale-while-revalidate')
            result.staleWhileRevalidate = seconds ?? 0;
        else if (name === 'no-store')
            result.noStore = true;
        else if (name === 'no-cache')
            result.noCache = true;
        else if (name === 'private')
            result.private = true;
    }
    return result;
}
/**
 * How long a response may be reused by Vista's shared server cache, or null when it
 * must not be stored. Follows shared-cache rules: `s-maxage` over `max-age`, never
 * `private` / `no-store` / `no-cache`, never responses that set cookies or `Vary: *`,
 * never requests with `Authorization`.
 */
function getStoragePolicy(snapshot, requestHasCredentials) {
    if (snapshot.status !== 200)
        return null;
    if (requestHasCredentials)
        return null;
    if (snapshot.body && snapshot.body.byteLength > MAX_SHARED_BODY_BYTES)
        return null;
    const header = (name) => snapshot.headers.find(([headerName]) => headerName.toLowerCase() === name)?.[1] ?? null;
    if (header('set-cookie') !== null)
        return null;
    if ((header('vary') || '').split(',').some((part) => part.trim() === '*'))
        return null;
    const cc = parseCacheControl(header('cache-control'));
    if (cc.noStore || cc.noCache || cc.private)
        return null;
    const freshSeconds = cc.sMaxAge ?? cc.maxAge;
    if (freshSeconds === null || freshSeconds <= 0)
        return null;
    return {
        maxAgeMs: freshSeconds * 1000,
        staleWhileRevalidateMs: cc.staleWhileRevalidate * 1000,
    };
}
// ---------------------------------------------------------------------------
// Snapshots
// ---------------------------------------------------------------------------
const NULL_BODY_STATUSES = new Set([204, 205, 304]);
/** Content types that are complete documents, safe to buffer and share. */
const BUFFERABLE_CONTENT_TYPE = /^(application\/(json|[\w.+-]+\+json|xml|[\w.+-]+\+xml|javascript|graphql-response\+json)|text\/(html|plain|xml|csv|css|javascript|markdown))\b/i;
/**
 * Whether a response can be read fully and shared. Event streams, NDJSON, binary
 * downloads without a declared size, and anything over 5 MB stay streamed.
 */
function canSnapshot(headers) {
    const contentType = (headers.get('content-type') || '').trim();
    const lengthHeader = headers.get('content-length');
    const declaredLength = lengthHeader === null ? NaN : Number(lengthHeader);
    if (Number.isFinite(declaredLength) && declaredLength > MAX_SHARED_BODY_BYTES)
        return false;
    if (/text\/event-stream|ndjson|x-ndjson|jsonl/i.test(contentType))
        return false;
    if (BUFFERABLE_CONTENT_TYPE.test(contentType))
        return true;
    // Unknown or binary type: only when its size is declared and small.
    return Number.isFinite(declaredLength);
}
function snapshotToResponse(snapshot) {
    const response = new Response(NULL_BODY_STATUSES.has(snapshot.status) ? null : snapshot.body.slice(), {
        status: snapshot.status,
        statusText: snapshot.statusText,
        headers: snapshot.headers,
    });
    if (snapshot.url) {
        try {
            Object.defineProperty(response, 'url', { value: snapshot.url });
        }
        catch {
            // Some runtimes freeze Response.url; the body is what matters.
        }
    }
    return response;
}
/**
 * Read a response fully into a snapshot so several callers can share it. Returns null
 * for responses that must stay streamed (event streams, very large bodies).
 */
async function toSnapshot(response) {
    if (!canSnapshot(response.headers))
        return null;
    // Bodies that turn out larger than declared are still returned to the callers
    // already waiting, but getStoragePolicy() keeps them out of the cache.
    const body = new Uint8Array(await response.arrayBuffer());
    return {
        body,
        headers: Array.from(response.headers.entries()),
        status: response.status,
        statusText: response.statusText,
        url: response.url,
    };
}
function storeHttpCache(key, entry) {
    httpCache.delete(key);
    if (httpCache.size >= HTTP_CACHE_MAX_ENTRIES) {
        const oldest = httpCache.keys().next().value;
        if (oldest !== undefined)
            httpCache.delete(oldest);
    }
    httpCache.set(key, entry);
}
// ---------------------------------------------------------------------------
// Segment fetch policy (export const fetchCache)
// ---------------------------------------------------------------------------
function shouldForceCache(policy, init) {
    if (policy === 'force-no-store' || policy === 'only-no-store' || policy === 'default-no-store') {
        return false;
    }
    if (init?.cache === 'no-store') {
        return false;
    }
    return policy === 'force-cache' || policy === 'only-cache' || policy === 'default-cache';
}
function applyFetchPolicy(policy, init, input) {
    const nextInit = {
        ...(init || {}),
        headers: init?.headers,
    };
    if (policy === 'force-no-store') {
        nextInit.cache = 'no-store';
        return nextInit;
    }
    if (policy === 'default-no-store' && !nextInit.cache) {
        nextInit.cache = 'no-store';
        return nextInit;
    }
    if (policy === 'only-no-store') {
        if (nextInit.cache && nextInit.cache !== 'no-store') {
            throw new Error(`cache: '${nextInit.cache}' used on fetch for ${requestUrl(input)} with export const fetchCache = 'only-no-store'`);
        }
        nextInit.cache = 'no-store';
        return nextInit;
    }
    if (policy === 'force-cache') {
        nextInit.cache = 'force-cache';
        return nextInit;
    }
    if (policy === 'default-cache' && !nextInit.cache) {
        nextInit.cache = 'force-cache';
        return nextInit;
    }
    if (policy === 'only-cache') {
        if (nextInit.cache === 'no-store') {
            throw new Error(`cache: 'no-store' used on fetch for ${requestUrl(input)} with export const fetchCache = 'only-cache'`);
        }
        if (!nextInit.cache) {
            nextInit.cache = 'force-cache';
        }
    }
    return nextInit;
}
/** Build Vista's server fetch around a base fetch implementation. */
function createVistaFetch(baseFetch, options = {}) {
    const diskStore = options.diskStore ?? null;
    /**
     * The HTTP-cache entry for a key. Memory first; on a miss, or when the memory copy
     * is no longer fresh, the disk store may hold a newer copy written by another
     * process or before a restart.
     */
    const readHttpCache = async (key) => {
        let entry = httpCache.get(key);
        if (diskStore && (!entry || now() - entry.storedAt >= entry.maxAgeMs)) {
            const fromDisk = await diskStore.read(key, now());
            if (fromDisk && (!entry || fromDisk.storedAt > entry.storedAt)) {
                entry = fromDisk;
                storeHttpCache(key, fromDisk);
            }
        }
        return entry;
    };
    /**
     * Fetch over the network, sharing the request with identical in-flight calls.
     * Resolves to a snapshot, or to null when the response had to stay streamed; the
     * leader then hands its live response back through `ownResponse`.
     */
    const coalescedFetch = (key, input, init, storeInHttpCache) => {
        const existing = inFlight.get(key);
        if (existing) {
            return { shared: existing, ownResponse: Promise.resolve(null) };
        }
        let resolveOwn = () => undefined;
        const ownResponse = new Promise((resolve) => {
            resolveOwn = resolve;
        });
        const shared = (async () => {
            const startedAt = now();
            const response = await baseFetch(input, init);
            const snapshot = await toSnapshot(response);
            if (!snapshot) {
                resolveOwn(response);
                return null;
            }
            resolveOwn(null);
            if (storeInHttpCache) {
                const policy = getStoragePolicy(snapshot, hasCredentials(key));
                if (policy) {
                    const entry = { snapshot, storedAt: startedAt, ...policy };
                    storeHttpCache(key, entry);
                    diskStore?.write(key, entry);
                }
            }
            return snapshot;
        })();
        inFlight.set(key, shared);
        const cleanup = () => {
            if (inFlight.get(key) === shared)
                inFlight.delete(key);
        };
        shared.then(cleanup, (error) => {
            cleanup();
            resolveOwn(null);
            throw error;
        }).catch(() => undefined);
        return { shared, ownResponse };
    };
    const revalidateInBackground = (key, input, init) => {
        if (backgroundRevalidations.has(key))
            return;
        backgroundRevalidations.add(key);
        const { shared, ownResponse } = coalescedFetch(key, input, init, true);
        // Nobody reads a streamed response from a background refresh: release it.
        ownResponse.then((response) => response?.body?.cancel().catch(() => undefined));
        shared
            .catch(() => undefined)
            .finally(() => backgroundRevalidations.delete(key));
    };
    /** Network path shared by memoized and coalesced callers. */
    const networkFetch = async (key, input, init, coalesce) => {
        if (!coalesce) {
            const response = await baseFetch(input, init);
            if (!canSnapshot(response.headers))
                return response;
            return (await toSnapshot(response)) ?? response;
        }
        const useHttpCache = init.cache === undefined || init.cache === 'default';
        const { shared, ownResponse } = coalescedFetch(key, input, init, useHttpCache);
        const snapshot = await shared;
        if (snapshot)
            return snapshot;
        // Streamed response: the leader keeps it; followers make their own request.
        const own = await ownResponse;
        if (own)
            return own;
        return baseFetch(input, init);
    };
    return async (input, init) => {
        const policy = (0, request_context_1.getCurrentSegmentConfig)()?.fetchCache ?? 'auto';
        const normalizedInit = applyFetchPolicy(policy, init, input);
        const key = createRequestKey(input, normalizedInit);
        // Not shareable (mutation, body, abort signal): plain fetch.
        if (!key) {
            return baseFetch(input, normalizedInit);
        }
        // 1. Segment-forced cache (fetchCache = 'force-cache' etc.): reuse indefinitely.
        if (shouldForceCache(policy, normalizedInit)) {
            const cached = forcedFetchCache.get(key);
            if (cached)
                return snapshotToResponse(cached);
        }
        const noStore = normalizedInit.cache === 'no-store' || normalizedInit.cache === 'reload';
        const useHttpCache = normalizedInit.cache === undefined || normalizedInit.cache === 'default';
        // 2. HTTP cache from the API's Cache-Control.
        if (useHttpCache && !shouldForceCache(policy, normalizedInit)) {
            const entry = await readHttpCache(key);
            if (entry) {
                const age = now() - entry.storedAt;
                if (age < entry.maxAgeMs) {
                    return snapshotToResponse(entry.snapshot);
                }
                if (age < entry.maxAgeMs + entry.staleWhileRevalidateMs) {
                    revalidateInBackground(key, input, normalizedInit);
                    return snapshotToResponse(entry.snapshot);
                }
                httpCache.delete(key);
            }
        }
        // 3. Per-render dedupe: identical requests within one server render run once.
        const context = (0, request_context_1.getRequestContext)();
        let memo = context ? renderMemos.get(context) : undefined;
        if (context && !memo) {
            memo = new Map();
            renderMemos.set(context, memo);
        }
        const memoized = memo?.get(key);
        if (memoized) {
            const snapshot = await memoized;
            if (snapshot)
                return snapshotToResponse(snapshot);
            return baseFetch(input, normalizedInit);
        }
        // 4. Network, coalesced across concurrent requests unless the caller asked for no-store.
        const pending = networkFetch(key, input, normalizedInit, !noStore);
        if (memo) {
            // Later callers in this render share the result; a failure makes them retry on
            // their own. The handler is attached here so a rejection is never unhandled.
            memo.set(key, pending.then((result) => (result instanceof Response ? null : result), () => null));
        }
        const result = await pending;
        if (result instanceof Response)
            return result;
        if (shouldForceCache(policy, normalizedInit)) {
            forcedFetchCache.set(key, result);
        }
        return snapshotToResponse(result);
    };
}
function installSegmentFetchPolicyShim() {
    if (installed || typeof globalThis.fetch !== 'function') {
        return;
    }
    activeDiskStore = (0, fetch_cache_store_1.resolveDefaultDiskStore)();
    globalThis.fetch = createVistaFetch(globalThis.fetch.bind(globalThis), {
        diskStore: activeDiskStore,
    });
    installed = true;
}
function clearSegmentFetchCache() {
    forcedFetchCache.clear();
    httpCache.clear();
    activeDiskStore?.clear();
}
/** @internal Test-only hooks. */
exports.__fetchCacheForTests = {
    reset: () => {
        forcedFetchCache.clear();
        httpCache.clear();
        inFlight.clear();
        backgroundRevalidations.clear();
        now = Date.now;
    },
    setNow: (fn) => {
        now = fn ?? Date.now;
    },
    httpCacheSize: () => httpCache.size,
};
