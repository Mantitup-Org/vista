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
