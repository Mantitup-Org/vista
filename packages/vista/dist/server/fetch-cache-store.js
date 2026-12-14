"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.encodeEntry = encodeEntry;
exports.decodeEntry = decodeEntry;
exports.createDiskStore = createDiskStore;
exports.resolveDefaultDiskStore = resolveDefaultDiskStore;
const node_crypto_1 = require("node:crypto");
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const MAGIC = 'vista-fetch-cache:1';
const ENTRY_SUFFIX = '.entry';
const DEFAULT_MAX_ENTRIES = 1000;
const DEFAULT_MAX_BYTES = 256 * 1024 * 1024;
const DEFAULT_PRUNE_EVERY = 50;
function fileNameForKey(key) {
    return (0, node_crypto_1.createHash)('sha256').update(key).digest('hex') + ENTRY_SUFFIX;
}
function encodeEntry(key, entry) {
    const meta = {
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
function decodeEntry(raw, expectedKey) {
    const firstBreak = raw.indexOf(0x0a);
    if (firstBreak < 0 || raw.subarray(0, firstBreak).toString('utf8') !== MAGIC)
        return null;
    const secondBreak = raw.indexOf(0x0a, firstBreak + 1);
    if (secondBreak < 0)
        return null;
    let meta;
    try {
        meta = JSON.parse(raw.subarray(firstBreak + 1, secondBreak).toString('utf8'));
    }
    catch {
        return null;
    }
    // Hash collisions are practically impossible, but never serve another request's body.
    if (meta.key !== expectedKey)
        return null;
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
function isDisablingError(error) {
    const code = error?.code;
    return code === 'EROFS' || code === 'EACCES' || code === 'EPERM' || code === 'ENOSPC';
}
function createDiskStore(dir, options = {}) {
    const maxEntries = options.maxEntries ?? DEFAULT_MAX_ENTRIES;
    const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
    const pruneEvery = options.pruneEvery ?? DEFAULT_PRUNE_EVERY;
    let enabled = true;
    let dirReady = null;
    let writesSincePrune = 0;
    const pending = new Set();
    const track = (promise) => {
        pending.add(promise);
        promise.finally(() => pending.delete(promise)).catch(() => undefined);
        return promise;
    };
    const disable = (error) => {
        if (!enabled)
            return;
        enabled = false;
        if (process.env.VISTA_DEBUG) {
            console.warn(`[vista:fetch-cache] disk cache disabled (${error?.message || error}); caching in memory only`);
        }
    };
    const ensureDir = () => {
        if (!dirReady) {
            dirReady = node_fs_1.default.promises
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
        let names;
        try {
            names = (await node_fs_1.default.promises.readdir(dir)).filter((name) => name.endsWith(ENTRY_SUFFIX));
        }
        catch {
            return;
        }
        const files = [];
        for (const name of names) {
            const file = node_path_1.default.join(dir, name);
            try {
                const stat = await node_fs_1.default.promises.stat(file);
                files.push({ file, size: stat.size, mtimeMs: stat.mtimeMs });
            }
            catch {
                // Removed by another process meanwhile.
            }
        }
        files.sort((a, b) => a.mtimeMs - b.mtimeMs);
        let totalBytes = files.reduce((sum, entry) => sum + entry.size, 0);
        let count = files.length;
        for (const entry of files) {
            if (count <= maxEntries && totalBytes <= maxBytes)
                break;
            await node_fs_1.default.promises.unlink(entry.file).catch(() => undefined);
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
            if (!enabled)
                return null;
            const file = node_path_1.default.join(dir, fileNameForKey(key));
            let raw;
            try {
                raw = await node_fs_1.default.promises.readFile(file);
            }
            catch {
                return null;
            }
            const entry = decodeEntry(raw, key);
            if (!entry) {
                track(node_fs_1.default.promises.unlink(file).catch(() => undefined));
                return null;
            }
            if (now - entry.storedAt >= entry.maxAgeMs + entry.staleWhileRevalidateMs) {
                // Too old to serve, even stale.
                track(node_fs_1.default.promises.unlink(file).catch(() => undefined));
                return null;
            }
            return entry;
        },
        write(key, entry) {
            if (!enabled)
                return;
            const file = node_path_1.default.join(dir, fileNameForKey(key));
            const temp = `${file}.${process.pid}.${(0, node_crypto_1.randomBytes)(4).toString('hex')}.tmp`;
            track((async () => {
                if (!(await ensureDir()))
                    return;
                try {
                    await node_fs_1.default.promises.writeFile(temp, encodeEntry(key, entry));
                    await node_fs_1.default.promises.rename(temp, file);
                }
                catch (error) {
                    await node_fs_1.default.promises.unlink(temp).catch(() => undefined);
                    if (isDisablingError(error))
                        disable(error);
                    return;
                }
                writesSincePrune += 1;
                if (writesSincePrune >= pruneEvery) {
                    writesSincePrune = 0;
                    await prune();
                }
            })());
        },
        clear() {
            try {
                for (const name of node_fs_1.default.readdirSync(dir)) {
                    if (name.endsWith(ENTRY_SUFFIX) || name.endsWith('.tmp')) {
                        node_fs_1.default.rmSync(node_path_1.default.join(dir, name), { force: true });
                    }
                }
            }
            catch {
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
function resolveDefaultDiskStore(cwd = process.cwd()) {
    if ((process.env.VISTA_FETCH_CACHE || '').toLowerCase() === 'memory')
        return null;
    const dir = process.env.VISTA_FETCH_CACHE_DIR
        ? node_path_1.default.resolve(process.env.VISTA_FETCH_CACHE_DIR)
        : node_path_1.default.join(cwd, '.vista', '.cache', 'fetch');
    return createDiskStore(dir);
}
