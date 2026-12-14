#!/usr/bin/env node

const assert = require('node:assert/strict');
const { test, beforeEach } = require('node:test');

const {
  createVistaFetch,
  createRequestKey,
  parseCacheControl,
  getStoragePolicy,
  canSnapshot,
  __fetchCacheForTests: cache,
} = require('../../dist/server/fetch-policy.js');
const { runWithRequestContext } = require('../../dist/server/request-context.js');

let clock;

beforeEach(() => {
  cache.reset();
  clock = 1_000_000;
  cache.setNow(() => clock);
});

/** A fake upstream that counts calls and can hold responses until released. */
function upstream({ cacheControl, contentType = 'application/json', status = 200, extraHeaders = {} } = {}) {
  const calls = [];
  let gate = null;
  const fetchImpl = async (input, init) => {
    calls.push({ input, init });
    if (gate) await gate.promise;
    const headers = { 'content-type': contentType, ...extraHeaders };
    if (cacheControl) headers['cache-control'] = cacheControl;
    return new Response(JSON.stringify({ n: calls.length }), { status, headers });
  };
  return {
    fetch: fetchImpl,
    calls,
    hold() {
      let release;
      gate = { promise: new Promise((resolve) => (release = resolve)) };
      return () => {
        gate = null;
        release();
      };
    },
  };
}

const json = async (response) => (await response).json();
const flush = () => new Promise((resolve) => setImmediate(resolve));

// ---------------------------------------------------------------------------
// Request keys
// ---------------------------------------------------------------------------

test('Headers objects with different credentials get different keys', () => {
  const a = createRequestKey('https://api.test/me', { headers: new Headers({ Authorization: 'Bearer a' }) });
  const b = createRequestKey('https://api.test/me', { headers: new Headers({ Authorization: 'Bearer b' }) });
  assert.notEqual(a, b, 'regression: Headers used to serialize to {} and collide');
});

test('header order and case do not change the key', () => {
  const a = createRequestKey('https://api.test/x', { headers: { 'X-A': '1', Accept: 'json' } });
  const b = createRequestKey('https://api.test/x', { headers: { accept: 'json', 'x-a': '1' } });
  assert.equal(a, b);
});

test('mutations, bodies and abort signals are never shared', () => {
  assert.equal(createRequestKey('https://api.test/x', { method: 'POST' }), null);
  assert.equal(createRequestKey('https://api.test/x', { body: 'x' }), null);
  assert.equal(createRequestKey('https://api.test/x', { signal: new AbortController().signal }), null);
});

// ---------------------------------------------------------------------------
// Cache-Control parsing and storage rules
// ---------------------------------------------------------------------------

test('parseCacheControl reads the directives Vista uses', () => {
  assert.deepEqual(parseCacheControl('public, max-age=60, s-maxage=120, stale-while-revalidate=600'), {
    maxAge: 60,
    sMaxAge: 120,
    staleWhileRevalidate: 600,
    noStore: false,
    noCache: false,
    private: false,
  });
});

test('storage policy follows shared-cache rules', () => {
  const ok = (cc, extra = []) => ({ status: 200, headers: [['cache-control', cc], ...extra] });
  assert.deepEqual(getStoragePolicy(ok('max-age=30, stale-while-revalidate=60'), false), {
    maxAgeMs: 30_000,
    staleWhileRevalidateMs: 60_000,
  });
  assert.equal(getStoragePolicy(ok('s-maxage=10, max-age=0'), false).maxAgeMs, 10_000);
  assert.equal(getStoragePolicy(ok('private, max-age=60'), false), null);
  assert.equal(getStoragePolicy(ok('no-store'), false), null);
  assert.equal(getStoragePolicy(ok('no-cache, max-age=60'), false), null);
  assert.equal(getStoragePolicy(ok('max-age=60'), true), null, 'requests with credentials');
  assert.equal(getStoragePolicy(ok('max-age=60', [['set-cookie', 'a=1']]), false), null);
  assert.equal(getStoragePolicy(ok('max-age=60', [['vary', '*']]), false), null);
  assert.equal(getStoragePolicy({ status: 404, headers: [['cache-control', 'max-age=60']] }, false), null);
  assert.equal(getStoragePolicy(ok(''), false), null, 'no freshness info: not stored');
});

test('streams stay streamed; documents are buffered', () => {
  const h = (entries) => new Headers(entries);
  assert.equal(canSnapshot(h({ 'content-type': 'application/json' })), true);
  assert.equal(canSnapshot(h({ 'content-type': 'application/problem+json' })), true);
  assert.equal(canSnapshot(h({ 'content-type': 'text/event-stream' })), false);
  assert.equal(canSnapshot(h({ 'content-type': 'application/x-ndjson' })), false);
  assert.equal(canSnapshot(h({ 'content-type': 'application/octet-stream' })), false);
  assert.equal(canSnapshot(h({ 'content-type': 'image/png', 'content-length': '2048' })), true);
  assert.equal(canSnapshot(h({ 'content-type': 'application/json', 'content-length': String(6 * 1024 * 1024) })), false);
});

// ---------------------------------------------------------------------------
// Dedupe, coalescing, HTTP cache
// ---------------------------------------------------------------------------

test('identical concurrent GETs share one upstream call', async () => {
  const api = upstream();
  const vistaFetch = createVistaFetch(api.fetch);
  const release = api.hold();
  const pending = [1, 2, 3].map(() => vistaFetch('https://api.test/products'));
  await flush();
  release();
  const bodies = await Promise.all(pending.map(json));
  assert.equal(api.calls.length, 1);
  assert.deepEqual(bodies, [{ n: 1 }, { n: 1 }, { n: 1 }]);
});

test('each caller gets its own readable response', async () => {
  const api = upstream();
  const vistaFetch = createVistaFetch(api.fetch);
  const [a, b] = await Promise.all([vistaFetch('https://api.test/x'), vistaFetch('https://api.test/x')]);
  assert.deepEqual(await a.json(), await b.json());
});

test('different credentials are never coalesced', async () => {
  const api = upstream();
  const vistaFetch = createVistaFetch(api.fetch);
  await Promise.all([
    vistaFetch('https://api.test/me', { headers: new Headers({ Authorization: 'Bearer a' }) }),
    vistaFetch('https://api.test/me', { headers: new Headers({ Authorization: 'Bearer b' }) }),
  ]);
  assert.equal(api.calls.length, 2);
});

test('without Cache-Control, sequential requests always hit the API', async () => {
  const api = upstream();
  const vistaFetch = createVistaFetch(api.fetch);
  await json(vistaFetch('https://api.test/x'));
  await json(vistaFetch('https://api.test/x'));
  assert.equal(api.calls.length, 2);
});

test('max-age responses are reused until they expire', async () => {
  const api = upstream({ cacheControl: 'max-age=60' });
  const vistaFetch = createVistaFetch(api.fetch);
  assert.deepEqual(await json(vistaFetch('https://api.test/x')), { n: 1 });
  clock += 30_000;
  assert.deepEqual(await json(vistaFetch('https://api.test/x')), { n: 1 });
  clock += 31_000;
  assert.deepEqual(await json(vistaFetch('https://api.test/x')), { n: 2 });
  assert.equal(api.calls.length, 2);
});

test('stale-while-revalidate serves the cached copy and refreshes in the background', async () => {
  const api = upstream({ cacheControl: 'max-age=10, stale-while-revalidate=60' });
  const vistaFetch = createVistaFetch(api.fetch);
  await json(vistaFetch('https://api.test/x'));
  clock += 20_000;
  assert.deepEqual(await json(vistaFetch('https://api.test/x')), { n: 1 }, 'stale copy served instantly');
  await flush();
  await flush();
  assert.equal(api.calls.length, 2, 'a background refresh ran');
  assert.deepEqual(await json(vistaFetch('https://api.test/x')), { n: 2 }, 'fresh copy afterwards');
});

test("cache: 'no-store' always reaches the API", async () => {
  const api = upstream({ cacheControl: 'max-age=60' });
  const vistaFetch = createVistaFetch(api.fetch);
  await json(vistaFetch('https://api.test/x'));
  await json(vistaFetch('https://api.test/x', { cache: 'no-store' }));
  assert.equal(api.calls.length, 2);
});

test('responses to requests with credentials are not stored', async () => {
  const api = upstream({ cacheControl: 'max-age=60' });
  const vistaFetch = createVistaFetch(api.fetch);
  const init = { headers: { Authorization: 'Bearer a' } };
  await json(vistaFetch('https://api.test/me', init));
  await json(vistaFetch('https://api.test/me', init));
  assert.equal(api.calls.length, 2);
  assert.equal(cache.httpCacheSize(), 0);
});

test('identical fetches within one render run once, even with no-store', async () => {
  const api = upstream();
  const vistaFetch = createVistaFetch(api.fetch);
  await runWithRequestContext({ urlPath: '/dash' }, async () => {
    await json(vistaFetch('https://api.test/x', { cache: 'no-store' }));
    await json(vistaFetch('https://api.test/x', { cache: 'no-store' }));
  });
  assert.equal(api.calls.length, 1);

  await runWithRequestContext({ urlPath: '/dash' }, async () => {
    await json(vistaFetch('https://api.test/x', { cache: 'no-store' }));
  });
  assert.equal(api.calls.length, 2, 'a new request renders with fresh data');
});

test('event streams are not buffered or shared', async () => {
  const api = upstream({ contentType: 'text/event-stream' });
  const vistaFetch = createVistaFetch(api.fetch);
  const [a, b] = await Promise.all([vistaFetch('https://api.test/s'), vistaFetch('https://api.test/s')]);
  assert.equal(a.headers.get('content-type'), 'text/event-stream');
  assert.equal(b.headers.get('content-type'), 'text/event-stream');
  assert.equal(api.calls.length, 2, 'each caller gets its own stream');
});

test('POST requests pass straight through', async () => {
  const api = upstream({ cacheControl: 'max-age=60' });
  const vistaFetch = createVistaFetch(api.fetch);
  await vistaFetch('https://api.test/x', { method: 'POST', body: '{}' });
  await vistaFetch('https://api.test/x', { method: 'POST', body: '{}' });
  assert.equal(api.calls.length, 2);
});

test('an upstream error reaches every waiting caller and is not cached', async () => {
  let calls = 0;
  const vistaFetch = createVistaFetch(async () => {
    calls += 1;
    throw new Error('ECONNREFUSED');
  });
  const results = await Promise.allSettled([vistaFetch('https://api.test/x'), vistaFetch('https://api.test/x')]);
  assert.deepEqual(results.map((r) => r.status), ['rejected', 'rejected']);
  await assert.rejects(vistaFetch('https://api.test/x'));
  assert.equal(calls, 2, 'the failed request was not kept in flight');
});
