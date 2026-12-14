import { type FetchCacheDiskStore, type FetchSnapshot } from './fetch-cache-store';
export type { FetchSnapshot } from './fetch-cache-store';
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
export interface VistaFetchOptions {
    /**
     * Persistent store shared across processes and restarts. Omit (tests, edge) for
     * memory-only caching; installSegmentFetchPolicyShim() passes `.vista/.cache/fetch`.
     */
    diskStore?: FetchCacheDiskStore | null;
}
/** Build Vista's server fetch around a base fetch implementation. */
export declare function createVistaFetch(baseFetch: FetchFn, options?: VistaFetchOptions): FetchFn;
export declare function installSegmentFetchPolicyShim(): void;
export declare function clearSegmentFetchCache(): void;
/** @internal Test-only hooks. */
export declare const __fetchCacheForTests: {
    reset: () => void;
    setNow: (fn: (() => number) | null) => void;
    httpCacheSize: () => number;
};
