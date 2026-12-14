import { getCurrentSegmentConfig, getRequestContext, type RequestContext } from './request-context';
import type { SegmentFetchCache } from './segment-config';
import {
  resolveDefaultDiskStore,
  type FetchCacheDiskStore,
  type FetchSnapshot,
  type StoredFetchEntry,
} from './fetch-cache-store';

export type { FetchSnapshot } from './fetch-cache-store';

/**
 * Vista server `fetch` layer.
 *
 * Wraps `globalThis.fetch` on the server to make data loading fast by default:
 *
 *  1. Segment fetch policy (`export const fetchCache`) — unchanged behaviour.
 *  2. Per-render deduplication — identical GET requests made while rendering one
 *     request run once; every caller gets its own copy of the response.
 *  3. Request coalescing — identical GET requests in flight at the same moment
 *     (for example many visitors opening the same page) share one upstream call.
 *  4. HTTP caching — responses the API marks cacheable with `Cache-Control`
 *     (`max-age` / `s-maxage`, `stale-while-revalidate`) are reused, and served
 *     stale while a fresh copy loads in the background.
 *
 * Only plain GET/HEAD requests without a body or AbortSignal are shared. The cache
 * key includes every request header, so different credentials never share a
 * response, and responses to requests with `Authorization` are never stored.
 * `cache: 'no-store'` opts a fetch out of everything except per-render dedupe.
 */

type HttpCacheEntry = StoredFetchEntry;

/** Bodies larger than this are streamed to a single caller instead of buffered. */
const MAX_SHARED_BODY_BYTES = 5 * 1024 * 1024;
const HTTP_CACHE_MAX_ENTRIES = 500;

const forcedFetchCache = new Map<string, FetchSnapshot>();
const httpCache = new Map<string, HttpCacheEntry>();
const inFlight = new Map<string, Promise<FetchSnapshot | null>>();
const backgroundRevalidations = new Set<string>();
const renderMemos = new WeakMap<RequestContext, Map<string, Promise<FetchSnapshot | null>>>();

let installed = false;
let activeDiskStore: FetchCacheDiskStore | null = null;
let now: () => number = Date.now;

// ---------------------------------------------------------------------------
// Request keys
// ---------------------------------------------------------------------------

function requestUrl(input: RequestInfo | URL): string {
  return typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
}

function requestMethod(input: RequestInfo | URL, init: RequestInit | undefined): string {
  const fromInput = typeof Request !== 'undefined' && input instanceof Request ? input.method : 'GET';
  return String(init?.method || fromInput || 'GET').toUpperCase();
}

/** Lower-cased, sorted header pairs from the Request input merged with init.headers. */
function normalizedHeaders(input: RequestInfo | URL, init: RequestInit | undefined): Array<[string, string]> {
  const merged = new Headers(
    typeof Request !== 'undefined' && input instanceof Request ? input.headers : undefined
  );
  if (init?.headers) {
    new Headers(init.headers).forEach((value, name) => merged.set(name, value));
  }
  const pairs: Array<[string, string]> = [];
  merged.forEach((value, name) => pairs.push([name.toLowerCase(), value]));
  pairs.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  return pairs;
}

/**
 * Key for a shareable request, or null when the request must not be shared:
 * non-GET/HEAD methods, requests with a body, or requests carrying an AbortSignal
 * (one caller aborting must not cancel another caller's response).
 */
export function createRequestKey(input: RequestInfo | URL, init: RequestInit | undefined): string | null {
  const method = requestMethod(input, init);
  if (method !== 'GET' && method !== 'HEAD') return null;
  if (init?.body !== undefined && init.body !== null) return null;
  if (init?.signal) return null;
  if (typeof Request !== 'undefined' && input instanceof Request && input.signal?.aborted) return null;

  return JSON.stringify({
    method,
    url: requestUrl(input),
    headers: normalizedHeaders(input, init),
  });
}

/** Requests carrying credentials may return per-user data: never store their responses. */
function hasCredentials(key: string): boolean {
  try {
    const parsed = JSON.parse(key) as { headers: Array<[string, string]> };
    return parsed.headers.some(([name]) => name === 'authorization' || name === 'cookie');
  } catch {
    return true;
  }
}

// ---------------------------------------------------------------------------
// Cache-Control
// ---------------------------------------------------------------------------

export interface ParsedCacheControl {
  maxAge: number | null;
  sMaxAge: number | null;
  staleWhileRevalidate: number;
  noStore: boolean;
  noCache: boolean;
  private: boolean;
}

export function parseCacheControl(value: string | null | undefined): ParsedCacheControl {
  const result: ParsedCacheControl = {
    maxAge: null,
    sMaxAge: null,
    staleWhileRevalidate: 0,
    noStore: false,
    noCache: false,
    private: false,
  };
  if (!value) return result;

  for (const rawPart of value.split(',')) {
    const [rawName, rawArg] = rawPart.split('=');
    const name = rawName.trim().toLowerCase();
    const arg = rawArg === undefined ? undefined : rawArg.trim().replace(/^"|"$/g, '');
    const seconds = arg !== undefined && /^\d+$/.test(arg) ? Number.parseInt(arg, 10) : null;

    if (name === 'max-age') result.maxAge = seconds;
    else if (name === 's-maxage') result.sMaxAge = seconds;
    else if (name === 'stale-while-revalidate') result.staleWhileRevalidate = seconds ?? 0;
    else if (name === 'no-store') result.noStore = true;
    else if (name === 'no-cache') result.noCache = true;
    else if (name === 'private') result.private = true;
  }
  return result;
}

/**
 * How long a response may be reused by Vista's shared server cache, or null when it
 * must not be stored. Follows shared-cache rules: `s-maxage` over `max-age`, never
 * `private` / `no-store` / `no-cache`, never responses that set cookies or `Vary: *`,
 * never requests with `Authorization`.
 */
export function getStoragePolicy(
  snapshot: Pick<FetchSnapshot, 'status' | 'headers'> & { body?: Uint8Array },
  requestHasCredentials: boolean
): { maxAgeMs: number; staleWhileRevalidateMs: number } | null {
  if (snapshot.status !== 200) return null;
  if (requestHasCredentials) return null;
  if (snapshot.body && snapshot.body.byteLength > MAX_SHARED_BODY_BYTES) return null;

  const header = (name: string) =>
    snapshot.headers.find(([headerName]) => headerName.toLowerCase() === name)?.[1] ?? null;

  if (header('set-cookie') !== null) return null;
  if ((header('vary') || '').split(',').some((part) => part.trim() === '*')) return null;

  const cc = parseCacheControl(header('cache-control'));
  if (cc.noStore || cc.noCache || cc.private) return null;

  const freshSeconds = cc.sMaxAge ?? cc.maxAge;
  if (freshSeconds === null || freshSeconds <= 0) return null;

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
const BUFFERABLE_CONTENT_TYPE =
  /^(application\/(json|[\w.+-]+\+json|xml|[\w.+-]+\+xml|javascript|graphql-response\+json)|text\/(html|plain|xml|csv|css|javascript|markdown))\b/i;

/**
 * Whether a response can be read fully and shared. Event streams, NDJSON, binary
 * downloads without a declared size, and anything over 5 MB stay streamed.
 */
export function canSnapshot(headers: Pick<Headers, 'get'>): boolean {
  const contentType = (headers.get('content-type') || '').trim();
  const lengthHeader = headers.get('content-length');
  const declaredLength = lengthHeader === null ? NaN : Number(lengthHeader);

  if (Number.isFinite(declaredLength) && declaredLength > MAX_SHARED_BODY_BYTES) return false;
  if (/text\/event-stream|ndjson|x-ndjson|jsonl/i.test(contentType)) return false;
  if (BUFFERABLE_CONTENT_TYPE.test(contentType)) return true;
  // Unknown or binary type: only when its size is declared and small.
  return Number.isFinite(declaredLength);
}

export function snapshotToResponse(snapshot: FetchSnapshot): Response {
  const response = new Response(
    NULL_BODY_STATUSES.has(snapshot.status) ? null : snapshot.body.slice(),
    {
      status: snapshot.status,
      statusText: snapshot.statusText,
      headers: snapshot.headers,
    }
  );
  if (snapshot.url) {
    try {
      Object.defineProperty(response, 'url', { value: snapshot.url });
    } catch {
      // Some runtimes freeze Response.url; the body is what matters.
    }
  }
  return response;
}

/**
 * Read a response fully into a snapshot so several callers can share it. Returns null
 * for responses that must stay streamed (event streams, very large bodies).
 */
async function toSnapshot(response: Response): Promise<FetchSnapshot | null> {
  if (!canSnapshot(response.headers)) return null;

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

function storeHttpCache(key: string, entry: HttpCacheEntry): void {
  httpCache.delete(key);
  if (httpCache.size >= HTTP_CACHE_MAX_ENTRIES) {
    const oldest = httpCache.keys().next().value;
    if (oldest !== undefined) httpCache.delete(oldest);
  }
  httpCache.set(key, entry);
}

// ---------------------------------------------------------------------------
// Segment fetch policy (export const fetchCache)
// ---------------------------------------------------------------------------

function shouldForceCache(policy: SegmentFetchCache, init: RequestInit | undefined): boolean {
  if (policy === 'force-no-store' || policy === 'only-no-store' || policy === 'default-no-store') {
    return false;
  }

  if (init?.cache === 'no-store') {
    return false;
  }

  return policy === 'force-cache' || policy === 'only-cache' || policy === 'default-cache';
}

function applyFetchPolicy(
  policy: SegmentFetchCache,
  init: RequestInit | undefined,
  input: RequestInfo | URL
): RequestInit {
  const nextInit: RequestInit = {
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
      throw new Error(
        `cache: '${nextInit.cache}' used on fetch for ${requestUrl(input)} with export const fetchCache = 'only-no-store'`
      );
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
      throw new Error(
        `cache: 'no-store' used on fetch for ${requestUrl(input)} with export const fetchCache = 'only-cache'`
      );
    }
    if (!nextInit.cache) {
      nextInit.cache = 'force-cache';
    }
  }

  return nextInit;
}

// ---------------------------------------------------------------------------
// The wrapped fetch
// ---------------------------------------------------------------------------

type FetchFn = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export interface VistaFetchOptions {
  /**
   * Persistent store shared across processes and restarts. Omit (tests, edge) for
   * memory-only caching; installSegmentFetchPolicyShim() passes `.vista/.cache/fetch`.
   */
  diskStore?: FetchCacheDiskStore | null;
}

/** Build Vista's server fetch around a base fetch implementation. */
export function createVistaFetch(baseFetch: FetchFn, options: VistaFetchOptions = {}): FetchFn {
  const diskStore = options.diskStore ?? null;

  /**
   * The HTTP-cache entry for a key. Memory first; on a miss, or when the memory copy
   * is no longer fresh, the disk store may hold a newer copy written by another
   * process or before a restart.
   */
  const readHttpCache = async (key: string): Promise<HttpCacheEntry | undefined> => {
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
  const coalescedFetch = (
    key: string,
    input: RequestInfo | URL,
    init: RequestInit,
    storeInHttpCache: boolean
  ): { shared: Promise<FetchSnapshot | null>; ownResponse: Promise<Response | null> } => {
    const existing = inFlight.get(key);
    if (existing) {
      return { shared: existing, ownResponse: Promise.resolve(null) };
    }

    let resolveOwn: (response: Response | null) => void = () => undefined;
    const ownResponse = new Promise<Response | null>((resolve) => {
      resolveOwn = resolve;
    });

    const shared = (async () => {
      const startedAt = now();
      const response = await baseFetch(input as any, init as any);
      const snapshot = await toSnapshot(response);
      if (!snapshot) {
        resolveOwn(response);
        return null;
      }
      resolveOwn(null);
      if (storeInHttpCache) {
        const policy = getStoragePolicy(snapshot, hasCredentials(key));
        if (policy) {
          const entry: HttpCacheEntry = { snapshot, storedAt: startedAt, ...policy };
          storeHttpCache(key, entry);
          diskStore?.write(key, entry);
        }
      }
      return snapshot;
    })();

    inFlight.set(key, shared);
    const cleanup = () => {
      if (inFlight.get(key) === shared) inFlight.delete(key);
    };
    shared.then(cleanup, (error) => {
      cleanup();
      resolveOwn(null);
      throw error;
    }).catch(() => undefined);

    return { shared, ownResponse };
  };

  const revalidateInBackground = (key: string, input: RequestInfo | URL, init: RequestInit) => {
    if (backgroundRevalidations.has(key)) return;
    backgroundRevalidations.add(key);
    const { shared, ownResponse } = coalescedFetch(key, input, init, true);
    // Nobody reads a streamed response from a background refresh: release it.
    ownResponse.then((response) => response?.body?.cancel().catch(() => undefined));
    shared
      .catch(() => undefined)
      .finally(() => backgroundRevalidations.delete(key));
  };

  /** Network path shared by memoized and coalesced callers. */
  const networkFetch = async (
    key: string,
    input: RequestInfo | URL,
    init: RequestInit,
    coalesce: boolean
  ): Promise<FetchSnapshot | Response> => {
    if (!coalesce) {
      const response = await baseFetch(input as any, init as any);
      if (!canSnapshot(response.headers)) return response;
      return (await toSnapshot(response)) ?? response;
    }

    const useHttpCache = init.cache === undefined || init.cache === 'default';
    const { shared, ownResponse } = coalescedFetch(key, input, init, useHttpCache);
    const snapshot = await shared;
    if (snapshot) return snapshot;
    // Streamed response: the leader keeps it; followers make their own request.
    const own = await ownResponse;
    if (own) return own;
    return baseFetch(input as any, init as any);
  };

  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const policy = getCurrentSegmentConfig()?.fetchCache ?? 'auto';
    const normalizedInit = applyFetchPolicy(policy, init, input);
    const key = createRequestKey(input, normalizedInit);

    // Not shareable (mutation, body, abort signal): plain fetch.
    if (!key) {
      return baseFetch(input as any, normalizedInit as any);
    }

    // 1. Segment-forced cache (fetchCache = 'force-cache' etc.): reuse indefinitely.
    if (shouldForceCache(policy, normalizedInit)) {
      const cached = forcedFetchCache.get(key);
      if (cached) return snapshotToResponse(cached);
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
    const context = getRequestContext();
    let memo = context ? renderMemos.get(context) : undefined;
    if (context && !memo) {
      memo = new Map();
      renderMemos.set(context, memo);
    }
    const memoized = memo?.get(key);
    if (memoized) {
      const snapshot = await memoized;
      if (snapshot) return snapshotToResponse(snapshot);
      return baseFetch(input as any, normalizedInit as any);
    }

    // 4. Network, coalesced across concurrent requests unless the caller asked for no-store.
    const pending = networkFetch(key, input, normalizedInit, !noStore);
    if (memo) {
      // Later callers in this render share the result; a failure makes them retry on
      // their own. The handler is attached here so a rejection is never unhandled.
      memo.set(
        key,
        pending.then(
          (result) => (result instanceof Response ? null : result),
          () => null
        )
      );
    }

    const result = await pending;
    if (result instanceof Response) return result;

    if (shouldForceCache(policy, normalizedInit)) {
      forcedFetchCache.set(key, result);
    }
    return snapshotToResponse(result);
  };
}

export function installSegmentFetchPolicyShim(): void {
  if (installed || typeof globalThis.fetch !== 'function') {
    return;
  }

  activeDiskStore = resolveDefaultDiskStore();
  globalThis.fetch = createVistaFetch(globalThis.fetch.bind(globalThis), {
    diskStore: activeDiskStore,
  }) as typeof globalThis.fetch;
  installed = true;
}

export function clearSegmentFetchCache(): void {
  forcedFetchCache.clear();
  httpCache.clear();
  activeDiskStore?.clear();
}

/** @internal Test-only hooks. */
export const __fetchCacheForTests = {
  reset: () => {
    forcedFetchCache.clear();
    httpCache.clear();
    inFlight.clear();
    backgroundRevalidations.clear();
    now = Date.now;
  },
  setNow: (fn: (() => number) | null) => {
    now = fn ?? Date.now;
  },
  httpCacheSize: () => httpCache.size,
};
