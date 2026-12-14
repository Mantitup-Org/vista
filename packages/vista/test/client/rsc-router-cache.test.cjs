#!/usr/bin/env node

const assert = require('node:assert/strict');
const { test, beforeEach, afterEach } = require('node:test');

const { __flightCacheForTests: cache, scrollAfterNavigation } = require('../../dist/client/rsc-router.js');

let assigned;
let savedFetch;
let savedWindow;

beforeEach(() => {
  assigned = [];
  savedFetch = global.fetch;
  savedWindow = global.window;
  global.window = {
    location: { origin: 'http://localhost', assign: (url) => assigned.push(url) },
  };
  cache.reset();
  // Stand-in for react-server-dom-webpack's createFromFetch: resolves with the response.
  cache.setCreateFromFetch((fetchPromise) => fetchPromise.then(() => 'flight-tree'));
});

afterEach(() => {
  global.fetch = savedFetch;
  if (savedWindow === undefined) delete global.window;
  else global.window = savedWindow;
  cache.setCreateFromFetch(null);
  cache.reset();
});

function htmlResponse() {
  return { ok: true, status: 200, headers: new Map([['content-type', 'text/html; charset=utf-8']]) };
}

function flightResponse() {
  return { ok: true, status: 200, headers: new Map([['content-type', 'text/x-component']]) };
}

const settle = (thenable) => Promise.resolve(thenable).catch(() => undefined);

test('a failed prefetch is evicted so the next click retries instead of reloading', async () => {
  global.fetch = async () => {
    throw new Error('network blip');
  };
  cache.prefetch('/docs', '');
  await settle(cache.fetch('/docs', '', { hardFallback: false }));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(cache.has('/docs', ''), false, 'failed Flight payload must not stay cached');

  global.fetch = async () => flightResponse();
  const tree = await cache.fetch('/docs', '');
  assert.equal(tree, 'flight-tree');
  assert.equal(cache.has('/docs', ''), true);
});

test('a slow failure for an abandoned navigation does not force a document load', async () => {
  global.fetch = async () => htmlResponse();

  cache.markNavigation('/b', '');
  await settle(cache.fetch('/a', ''));
  assert.deepEqual(assigned, [], 'navigating away from /a must not be overridden');

  cache.markNavigation('/c', '');
  await settle(cache.fetch('/c', ''));
  assert.deepEqual(assigned, ['/c'], 'the current navigation still falls back to a document load');
});

test('scrollAfterNavigation scrolls to the #hash target, else to the top', () => {
  const scrolled = [];
  const target = { scrollIntoView: () => scrolled.push('target') };
  global.window.scrollTo = (x, y) => scrolled.push(`top:${x},${y}`);
  const savedDocument = global.document;
  global.document = {
    getElementById: (id) => (id === 'install step' ? target : null),
    getElementsByName: () => [],
  };
  try {
    scrollAfterNavigation('#install%20step', true);
    scrollAfterNavigation('#missing', true);
    scrollAfterNavigation('', false);
    assert.deepEqual(scrolled, ['target', 'top:0,0']);
  } finally {
    if (savedDocument === undefined) delete global.document;
    else global.document = savedDocument;
  }
});

// ---------------------------------------------------------------------------
// Freshness / stale-while-revalidate
// ---------------------------------------------------------------------------

function freshnessHarness(staleTimeHeader) {
  let clock = 1_000_000;
  let requests = 0;
  cache.setNow(() => clock);
  // Each request resolves to a distinct payload so swaps are observable.
  cache.setCreateFromFetch((fetchPromise) => fetchPromise.then(() => `tree-${requests}`));
  global.fetch = async () => {
    requests += 1;
    const headers = new Map([['content-type', 'text/x-component']]);
    if (staleTimeHeader !== undefined) headers.set('x-vista-stale-time', staleTimeHeader);
    return { ok: true, status: 200, headers };
  };
  return {
    advance: (ms) => {
      clock += ms;
    },
    requests: () => requests,
  };
}

const flush = () => new Promise((resolve) => setImmediate(resolve));

test('a fresh cached page is reused without a new request', async () => {
  const h = freshnessHarness();
  await cache.fetch('/dash', '');
  await flush();
  h.advance(10_000);
  const nav = cache.navigate('/dash', '');
  assert.equal(nav.revalidation, null);
  assert.equal(await nav.response, 'tree-1');
  assert.equal(h.requests(), 1);
});

test('a stale page is shown instantly and refreshed in the background', async () => {
  const h = freshnessHarness();
  await cache.fetch('/dash', '');
  await flush();
  h.advance(31_000);

  const nav = cache.navigate('/dash', '');
  assert.equal(await nav.response, 'tree-1', 'the cached copy is shown immediately');
  assert.ok(nav.revalidation, 'a background refresh is started');
  assert.equal(await nav.revalidation, 'tree-2');
  await flush();

  const next = cache.navigate('/dash', '');
  assert.equal(next.revalidation, null, 'the refreshed copy is fresh again');
  assert.equal(await next.response, 'tree-2');
  assert.equal(h.requests(), 2);
});

test('repeated navigations to a stale page share one background refresh', async () => {
  const h = freshnessHarness();
  await cache.fetch('/dash', '');
  await flush();
  h.advance(31_000);
  const a = cache.navigate('/dash', '');
  const b = cache.navigate('/dash', '');
  assert.equal(a.revalidation, b.revalidation);
  await a.revalidation;
  assert.equal(h.requests(), 2);
});

test('a failed background refresh keeps the cached page', async () => {
  const h = freshnessHarness();
  await cache.fetch('/dash', '');
  await flush();
  h.advance(31_000);
  global.fetch = async () => {
    throw new Error('offline');
  };
  const nav = cache.navigate('/dash', '');
  await settle(nav.revalidation);
  await flush();
  assert.equal(cache.has('/dash', ''), true);
  assert.equal(await cache.entry('/dash', '').response, 'tree-1');
});

test('pages older than the max age are fetched normally, not shown stale', async () => {
  const h = freshnessHarness();
  await cache.fetch('/dash', '');
  await flush();
  h.advance(6 * 60_000);
  const nav = cache.navigate('/dash', '');
  assert.equal(nav.revalidation, null);
  assert.equal(await nav.response, 'tree-2');
});

test('staleTime 0 never shows a cached page', async () => {
  const h = freshnessHarness('0');
  await cache.fetch('/live', '');
  await flush();
  h.advance(1);
  const nav = cache.navigate('/live', '');
  assert.equal(nav.revalidation, null, 'no stale copy is shown');
  assert.equal(await nav.response, 'tree-2');
});

test('the route staleTime header extends freshness', async () => {
  const h = freshnessHarness('120');
  await cache.fetch('/docs', '');
  await flush();
  h.advance(90_000);
  const nav = cache.navigate('/docs', '');
  assert.equal(nav.revalidation, null);
  assert.equal(h.requests(), 1);
});

test('prefetching a stale page refreshes it but keeps the old copy until ready', async () => {
  const h = freshnessHarness();
  await cache.fetch('/dash', '');
  await flush();
  h.advance(31_000);
  cache.prefetch('/dash', '');
  assert.equal(await cache.entry('/dash', '').response, 'tree-1');
  await cache.entry('/dash', '').revalidation;
  await flush();
  assert.equal(await cache.entry('/dash', '').response, 'tree-2');
});

test('clear drops every cached page', async () => {
  freshnessHarness();
  await cache.fetch('/a', '');
  await cache.fetch('/b', '');
  cache.clear();
  assert.equal(cache.has('/a', ''), false);
  assert.equal(cache.has('/b', ''), false);
});
