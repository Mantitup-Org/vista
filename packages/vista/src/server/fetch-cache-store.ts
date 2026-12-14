import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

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

const MAGIC = 'vista-fetch-cache:1';
const ENTRY_SUFFIX = '.entry';
const DEFAULT_MAX_ENTRIES = 1000;
const DEFAULT_MAX_BYTES = 256 * 1024 * 1024;
const DEFAULT_PRUNE_EVERY = 50;

interface EntryMetadata {
  key: string;
  storedAt: number;
  maxAgeMs: number;
  staleWhileRevalidateMs: number;
  status: number;
  statusText: string;
  url: string;
  headers: Array<[string, string]>;
}

function fileNameForKey(key: string): string {
  return createHash('sha256').update(key).digest('hex') + ENTRY_SUFFIX;
}

export function encodeEntry(key: string, entry: StoredFetchEntry): Buffer {
  const meta: EntryMetadata = {
    key,
    storedAt: entry.storedAt,
    maxAgeMs: entry.maxAgeMs,
    staleWhileRevalidateMs: entry.staleWhileRevalidateMs,
    status: entry.snapshot.status,
    statusText: entry.snapshot.statusText,
    url: entry.snapshot.url,
    headers: entry.snapshot.headers,
  };
  return Buffer.concat([
    Buffer.from(`${MAGIC}\n${JSON.stringify(meta)}\n`, 'utf8'),
    Buffer.from(entry.snapshot.body.buffer, entry.snapshot.body.byteOffset, entry.snapshot.body.byteLength),
  ]);
}

export function decodeEntry(raw: Buffer, expectedKey: string): StoredFetchEntry | null {
  const firstBreak = raw.indexOf(0x0a);
  if (firstBreak < 0 || raw.subarray(0, firstBreak).toString('utf8') !== MAGIC) return null;
  const secondBreak = raw.indexOf(0x0a, firstBreak + 1);
  if (secondBreak < 0) return null;

  let meta: EntryMetadata;
  try {
    meta = JSON.parse(raw.subarray(firstBreak + 1, secondBreak).toString('utf8')) as EntryMetadata;
  } catch {
    return null;
  }
  // Hash collisions are practically impossible, but never serve another request's body.
  if (meta.key !== expectedKey) return null;

  return {
    storedAt: meta.storedAt,
    maxAgeMs: meta.maxAgeMs,
    staleWhileRevalidateMs: meta.staleWhileRevalidateMs,
    snapshot: {
      body: new Uint8Array(raw.subarray(secondBreak + 1)),
      headers: meta.headers,
      status: meta.status,
      statusText: meta.statusText,
      url: meta.url,
    },
  };
}

function isDisablingError(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  return code === 'EROFS' || code === 'EACCES' || code === 'EPERM' || code === 'ENOSPC';
}

export function createDiskStore(dir: string, options: DiskStoreOptions = {}): FetchCacheDiskStore {
  const maxEntries = options.maxEntries ?? DEFAULT_MAX_ENTRIES;
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  const pruneEvery = options.pruneEvery ?? DEFAULT_PRUNE_EVERY;

  let enabled = true;
  let dirReady: Promise<boolean> | null = null;
  let writesSincePrune = 0;
  const pending = new Set<Promise<unknown>>();

  const track = <T>(promise: Promise<T>): Promise<T> => {
    pending.add(promise);
    promise.finally(() => pending.delete(promise)).catch(() => undefined);
    return promise;
  };

  const disable = (error: unknown) => {
    if (!enabled) return;
    enabled = false;
    if (process.env.VISTA_DEBUG) {
      console.warn(
        `[vista:fetch-cache] disk cache disabled (${(error as Error)?.message || error}); caching in memory only`
      );
    }
  };

  const ensureDir = (): Promise<boolean> => {
    if (!dirReady) {
      dirReady = fs.promises
        .mkdir(dir, { recursive: true })
        .then(() => true)
        .catch((error) => {
          disable(error);
          return false;
        });
    }
    return dirReady;
  };

  const prune = async () => {
    let names: string[];
    try {
      names = (await fs.promises.readdir(dir)).filter((name) => name.endsWith(ENTRY_SUFFIX));
    } catch {
      return;
    }
    const files: Array<{ file: string; size: number; mtimeMs: number }> = [];
    for (const name of names) {
      const file = path.join(dir, name);
      try {
        const stat = await fs.promises.stat(file);
        files.push({ file, size: stat.size, mtimeMs: stat.mtimeMs });
      } catch {
        // Removed by another process meanwhile.
      }
    }
    files.sort((a, b) => a.mtimeMs - b.mtimeMs);
    let totalBytes = files.reduce((sum, entry) => sum + entry.size, 0);
    let count = files.length;
    for (const entry of files) {
      if (count <= maxEntries && totalBytes <= maxBytes) break;
      await fs.promises.unlink(entry.file).catch(() => undefined);
      count -= 1;
      totalBytes -= entry.size;
    }
  };

  return {
    dir,
    get enabled() {
      return enabled;
    },

    async read(key, now) {
      if (!enabled) return null;
      const file = path.join(dir, fileNameForKey(key));
      let raw: Buffer;
      try {
        raw = await fs.promises.readFile(file);
      } catch {
        return null;
      }
      const entry = decodeEntry(raw, key);
      if (!entry) {
        track(fs.promises.unlink(file).catch(() => undefined));
        return null;
      }
      if (now - entry.storedAt >= entry.maxAgeMs + entry.staleWhileRevalidateMs) {
        // Too old to serve, even stale.
        track(fs.promises.unlink(file).catch(() => undefined));
        return null;
      }
      return entry;
    },

    write(key, entry) {
      if (!enabled) return;
      const file = path.join(dir, fileNameForKey(key));
      const temp = `${file}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
      track(
        (async () => {
          if (!(await ensureDir())) return;
          try {
            await fs.promises.writeFile(temp, encodeEntry(key, entry));
            await fs.promises.rename(temp, file);
          } catch (error) {
            await fs.promises.unlink(temp).catch(() => undefined);
            if (isDisablingError(error)) disable(error);
            return;
          }
          writesSincePrune += 1;
          if (writesSincePrune >= pruneEvery) {
            writesSincePrune = 0;
            await prune();
          }
        })()
      );
    },

    clear() {
      try {
        for (const name of fs.readdirSync(dir)) {
          if (name.endsWith(ENTRY_SUFFIX) || name.endsWith('.tmp')) {
            fs.rmSync(path.join(dir, name), { force: true });
          }
        }
      } catch {
        // Nothing stored yet.
      }
    },

    async flush() {
      while (pending.size > 0) {
        await Promise.allSettled(Array.from(pending));
      }
    },
  };
}

/**
 * The store used by the running server: `.vista/.cache/fetch` under the app root
 * (`.cache` folders are skipped when deploy adapters copy `.vista`, so cached API
 * responses are never shipped inside a deploy).
 * `VISTA_FETCH_CACHE=memory` turns disk caching off; `VISTA_FETCH_CACHE_DIR` moves it.
 */
export function resolveDefaultDiskStore(cwd: string = process.cwd()): FetchCacheDiskStore | null {
  if ((process.env.VISTA_FETCH_CACHE || '').toLowerCase() === 'memory') return null;
  const dir = process.env.VISTA_FETCH_CACHE_DIR
    ? path.resolve(process.env.VISTA_FETCH_CACHE_DIR)
    : path.join(cwd, '.vista', '.cache', 'fetch');
  return createDiskStore(dir);
}
