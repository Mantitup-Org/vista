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
export interface FetchSnapshot {
    body: Uint8Array;
    headers: Array<[string, string]>;
    status: number;
    statusText: string;
    url: string;
}
/**
 * Key for a shareable request, or null when the request must not be shared:
 * non-GET/HEAD methods, requests with a body, or requests carrying an AbortSignal
 * (one caller aborting must not cancel another caller's response).
 */
export declare function createRequestKey(input: RequestInfo | URL, init: RequestInit | undefined): string | null;
export interface ParsedCacheControl {
    maxAge: number | null;
    sMaxAge: number | null;
    staleWhileRevalidate: number;
    noStore: boolean;
    noCache: boolean;
    private: boolean;
}
export declare function parseCacheControl(value: string | null | undefined): ParsedCacheControl;
/**
 * How long a response may be reused by Vista's shared server cache, or null when it
 * must not be stored. Follows shared-cache rules: `s-maxage` over `max-age`, never
 * `private` / `no-store` / `no-cache`, never responses that set cookies or `Vary: *`,
 * never requests with `Authorization`.
 */
export declare function getStoragePolicy(snapshot: Pick<FetchSnapshot, 'status' | 'headers'> & {
    body?: Uint8Array;
}, requestHasCredentials: boolean): {
    maxAgeMs: number;
    staleWhileRevalidateMs: number;
} | null;
/**
 * Whether a response can be read fully and shared. Event streams, NDJSON, binary
 * downloads without a declared size, and anything over 5 MB stay streamed.
 */
export declare function canSnapshot(headers: Pick<Headers, 'get'>): boolean;
export declare function snapshotToResponse(snapshot: FetchSnapshot): Response;
type FetchFn = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
/** Build Vista's server fetch around a base fetch implementation. */
export declare function createVistaFetch(baseFetch: FetchFn): FetchFn;
export declare function installSegmentFetchPolicyShim(): void;
export declare function clearSegmentFetchCache(): void;
/** @internal Test-only hooks. */
export declare const __fetchCacheForTests: {
    reset: () => void;
    setNow: (fn: (() => number) | null) => void;
    httpCacheSize: () => number;
};
export {};
