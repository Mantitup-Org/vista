#!/usr/bin/env node

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test, beforeEach, afterEach } = require('node:test');

const {
  createDiskStore,
  encodeEntry,
  decodeEntry,
  resolveDefaultDiskStore,
} = require('../../dist/server/fetch-cache-store.js');
const { createVistaFetch, __fetchCacheForTests: cache } = require('../../dist/server/fetch-policy.js');

let dir;
let clock;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vista-fetch-cache-'));
  cache.reset();
  clock = 1_000_000;
  cache.setNow(() => clock);
});

afterEach(() => {
  cache.reset();
  fs.rmSync(dir, { recursive: true, force: true });
});

const entry = (body, overrides = {}) => ({
  storedAt: clock,
  maxAgeMs: 60_000,
  staleWhileRevalidateMs: 0,
  snapshot: {
    body: new Uint8Array(Buffer.from(body)),
    headers: [['content-type', 'application/json']],
    status: 200,
    statusText: 'OK',
    url: 'https://api.test/x',
  },
  ...overrides,
});

function api(cacheControl = 'max-age=60') {
  const calls = [];
  return {
    calls,
    fetch: async (input) => {
      calls.push(String(input));
      return new Response(JSON.stringify({ n: calls.length }), {
        status: 200,
        headers: { 'content-type': 'application/json', 'cache-control': cacheControl },
      });
    },
  };
}

// ---------------------------------------------------------------------------
// Encoding
// ---------------------------------------------------------------------------

test('entries round-trip through the file format, body bytes intact', () => {
  const original = entry('{"ok":true}');
  const decoded = decodeEntry(encodeEntry('k1', original), 'k1');
  assert.equal(Buffer.from(decoded.snapshot.body).toString(), '{"ok":true}');
  assert.deepEqual(decoded.snapshot.headers, original.snapshot.headers);
  assert.equal(decoded.maxAgeMs, 60_000);
});

test('an entry is never served for a different key', () => {
  assert.equal(decodeEntry(encodeEntry('k1', entry('x')), 'k2'), null);
});

test('corrupt files are rejected', () => {
  assert.equal(decodeEntry(Buffer.from('garbage'), 'k1'), null);
  assert.equal(decodeEntry(Buffer.from('vista-fetch-cache:1\n{not json\nbody'), 'k1'), null);
});

// ---------------------------------------------------------------------------
// Disk store
// ---------------------------------------------------------------------------

test('written entries can be read back by another store on the same folder', async () => {
  const writer = createDiskStore(dir);
  writer.write('k1', entry('hello'));
  await writer.flush();

  const reader = createDiskStore(dir);
  const read = await reader.read('k1', clock + 1000);
  assert.equal(Buffer.from(read.snapshot.body).toString(), 'hello');
});

test('entries too old to serve are deleted on read', async () => {
  const store = createDiskStore(dir);
  store.write('k1', entry('old', { maxAgeMs: 1000, staleWhileRevalidateMs: 1000 }));
  await store.flush();
  assert.equal(await store.read('k1', clock + 5000), null);
  await store.flush();
  assert.equal(fs.readdirSync(dir).filter((f) => f.endsWith('.entry')).length, 0);
});

test('the store prunes the oldest entries beyond its limit', async () => {
  const store = createDiskStore(dir, { maxEntries: 3, pruneEvery: 1 });
  for (let i = 0; i < 6; i += 1) {
    store.write(`k${i}`, entry(`v${i}`));
    await store.flush();
  }
  assert.ok(fs.readdirSync(dir).filter((f) => f.endsWith('.entry')).length <= 3);
});

test('an unusable folder switches the store off instead of failing', async () => {
  const blocker = path.join(dir, 'not-a-folder');
  fs.writeFileSync(blocker, 'x');
  const store = createDiskStore(path.join(blocker, 'fetch'));
  store.write('k1', entry('x'));
  await store.flush();
  assert.equal(store.enabled, false);
  assert.equal(await store.read('k1', clock), null);
});

test('VISTA_FETCH_CACHE=memory turns the disk store off', () => {
  const saved = process.env.VISTA_FETCH_CACHE;
  process.env.VISTA_FETCH_CACHE = 'memory';
  try {
    assert.equal(resolveDefaultDiskStore(dir), null);
  } finally {
    if (saved === undefined) delete process.env.VISTA_FETCH_CACHE;
    else process.env.VISTA_FETCH_CACHE = saved;
  }
});

test('the default store lives in .vista/.cache so deploys never copy it', () => {
  const store = resolveDefaultDiskStore(dir);
  assert.equal(store.dir, path.join(dir, '.vista', '.cache', 'fetch'));
});

// ---------------------------------------------------------------------------
// Through Vista's fetch
// ---------------------------------------------------------------------------

test('a restart starts with a warm cache', async () => {
  const upstream = api('max-age=60');
  const firstStore = createDiskStore(dir);
  const before = createVistaFetch(upstream.fetch, { diskStore: firstStore });
  assert.deepEqual(await (await before('https://api.test/products')).json(), { n: 1 });
  await firstStore.flush();

  // "Restart": memory is gone, a new store opens the same folder.
  cache.reset();
  cache.setNow(() => clock + 10_000);
  const store = createDiskStore(dir);
  const after = createVistaFetch(upstream.fetch, { diskStore: store });
  assert.deepEqual(await (await after('https://api.test/products')).json(), { n: 1 });
  assert.equal(upstream.calls.length, 1, 'served from disk, no API call');
});

test('a process picks up a fresher copy another process wrote', async () => {
  const upstream = api('max-age=10');
  const storeA = createDiskStore(dir);
  const processA = createVistaFetch(upstream.fetch, { diskStore: storeA });
  await (await processA('https://api.test/x')).json();
  await storeA.flush();

  // 20s later the memory copy is stale; "process B" refreshed it and wrote to disk.
  clock += 20_000;
  const storeB = createDiskStore(dir);
  storeB.write(
    JSON.stringify({ method: 'GET', url: 'https://api.test/x', headers: [] }),
    {
      storedAt: clock,
      maxAgeMs: 10_000,
      staleWhileRevalidateMs: 0,
      snapshot: {
        body: new Uint8Array(Buffer.from('{"n":"from-b"}')),
        headers: [['content-type', 'application/json']],
        status: 200,
        statusText: 'OK',
        url: 'https://api.test/x',
      },
    }
  );
  await storeB.flush();

  assert.deepEqual(await (await processA('https://api.test/x')).json(), { n: 'from-b' });
  assert.equal(upstream.calls.length, 1, 'process A reused B\'s fetch instead of calling the API');
});

test('responses to requests with credentials are never written to disk', async () => {
  const upstream = api('max-age=60');
  const store = createDiskStore(dir);
  const vistaFetch = createVistaFetch(upstream.fetch, { diskStore: store });
  await (await vistaFetch('https://api.test/me', { headers: { Authorization: 'Bearer secret' } })).json();
  await store.flush();
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.entry')) : [];
  assert.equal(files.length, 0);
});
