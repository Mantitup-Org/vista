/**
 * Disk store for Vista's server fetch cache.
 *
 * The in-memory cache in fetch-policy.ts is per process and lost on restart. This
 * store writes each cacheable response to `.vista/.cache/fetch/<sha256>.entry`, so:
 *   - a restart (deploy, crash, dev reload) starts with a warm cache, and
 *   - every server process on the machine (the Flight renderer, cluster workers,
 *     several instances) reads what the others fetched.
 *
 * Writes are atomic (temp file + rename), so readers never see half an entry.
 * Errors never fail a request: a read-only filesystem (serverless functions)
 * switches the store off and Vista keeps caching in memory.
 *
 * File format: "vista-fetch-cache:1\n" + JSON metadata + "\n" + raw body bytes.
 */
export interface FetchSnapshot {
    body: Uint8Array;
    headers: Array<[string, string]>;
    status: number;
    statusText: string;
    url: string;
}
export interface StoredFetchEntry {
    snapshot: FetchSnapshot;
    storedAt: number;
    maxAgeMs: number;
    staleWhileRevalidateMs: number;
}
export interface FetchCacheDiskStore {
    /** The entry for a key, or null when missing, expired, corrupt or unreadable. */
    read(key: string, now: number): Promise<StoredFetchEntry | null>;
    /** Persist an entry in the background. Never throws. */
    write(key: string, entry: StoredFetchEntry): void;
    /** Remove every stored entry. */
    clear(): void;
    /** Wait for background writes and pruning (tests, graceful shutdown). */
    flush(): Promise<void>;
    readonly dir: string;
    readonly enabled: boolean;
}
export interface DiskStoreOptions {
    maxEntries?: number;
    maxBytes?: number;
    /** Prune after this many writes. */
    pruneEvery?: number;
}
export declare function encodeEntry(key: string, entry: StoredFetchEntry): Buffer;
export declare function decodeEntry(raw: Buffer, expectedKey: string): StoredFetchEntry | null;
export declare function createDiskStore(dir: string, options?: DiskStoreOptions): FetchCacheDiskStore;
/**
 * The store used by the running server: `.vista/.cache/fetch` under the app root
 * (`.cache` folders are skipped when deploy adapters copy `.vista`, so cached API
 * responses are never shipped inside a deploy).
 * `VISTA_FETCH_CACHE=memory` turns disk caching off; `VISTA_FETCH_CACHE_DIR` moves it.
 */
export declare function resolveDefaultDiskStore(cwd?: string): FetchCacheDiskStore | null;
