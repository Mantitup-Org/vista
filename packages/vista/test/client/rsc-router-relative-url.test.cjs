#!/usr/bin/env node

// Regression tests for Mantitup-Org/vista#289:
// RSCRouter resolved navigation/prefetch/resume URLs against
// `window.location.origin` instead of `window.location.href`, so relative links
// like `?page=2` or `reviews?item=4` kept the nested URL in the address bar but
// fetched `/rsc?page=2` (the root route) or `/rsc/reviews?item=4`.

const assert = require('node:assert/strict');
const { test, beforeEach, afterEach } = require('node:test');
const React = require('react');

const {
  resolveNavigationUrl,
  RSCRouter,
  __flightCacheForTests: cache,
} = require('../../dist/client/rsc-router.js');

let savedFetch;
let savedWindow;
let savedDocument;
let requestedUrls;
let historyCalls;

function flightResponse() {
  return { ok: true, status: 200, headers: new Map([['content-type', 'text/x-component']]) };
}

function setLocation(href) {
  const u = new URL(href);
  global.window = {
    location: {
      href: u.href,
      origin: u.origin,
      pathname: u.pathname,
      search: u.search,
      assign: () => {},
    },
    history: {
      pushState: (_state, _title, url) => {
        historyCalls.push(['pushState', url]);
        const next = resolveNavigationUrl(url);
        global.window.location.href = next.href;
        global.window.location.pathname = next.pathname;
        global.window.location.search = next.search;
      },
      replaceState: (_state, _title, url) => {
        historyCalls.push(['replaceState', url]);
        const next = resolveNavigationUrl(url);
        global.window.location.href = next.href;
        global.window.location.pathname = next.pathname;
        global.window.location.search = next.search;
      },
      back: () => {},
      forward: () => {},
    },
    addEventListener: () => {},
    removeEventListener: () => {},
    scrollTo: () => {},
  };
  global.document = {
    documentElement: { setAttribute: () => {} },
    dispatchEvent: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    getElementById: () => null,
    getElementsByName: () => [],
  };
}

/** Minimal React 19 hook runner that mounts RSCRouter and returns its nav API. */
function mountRSCRouter(initialPathname) {
  const internals = React.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
  const previous = internals.H;
  const hooks = [];
  let index = 0;

  internals.H = {
    useState(init) {
      const i = index++;
      if (!hooks[i]) hooks[i] = { value: typeof init === 'function' ? init() : init };
      return [hooks[i].value, (next) => { hooks[i].value = typeof next === 'function' ? next(hooks[i].value) : next; }];
    },
    useRef(init) {
      const i = index++;
      if (!hooks[i]) hooks[i] = { current: init };
      return hooks[i];
    },
    useMemo(fn) {
      index++;
      return fn();
    },
    useCallback(fn) {
      index++;
      return fn;
    },
    useEffect() {
      index++;
    },
    useTransition() {
      index++;
      return [false, (fn) => fn()];
    },
  };

  try {
    const initial = Promise.resolve('initial-tree');
    const el = RSCRouter({ initialResponse: initial, initialPathname });
    // RSCRouter renders <RSCRouterContext.Provider value={contextValue}>.
    return el.props.value;
  } finally {
    internals.H = previous;
  }
}

beforeEach(() => {
  savedFetch = global.fetch;
  savedWindow = global.window;
  savedDocument = global.document;
  requestedUrls = [];
  historyCalls = [];
  cache.reset();
  cache.setCreateFromFetch((fetchPromise) => fetchPromise.then(() => 'flight-tree'));
  global.fetch = async (url) => {
    requestedUrls.push(String(url));
    return flightResponse();
  };
});

afterEach(() => {
  global.fetch = savedFetch;
  if (savedWindow === undefined) delete global.window;
  else global.window = savedWindow;
  if (savedDocument === undefined) delete global.document;
  else global.document = savedDocument;
  cache.setCreateFromFetch(null);
  cache.reset();
});

test('#289: resolveNavigationUrl resolves query, sibling, parent, and absolute paths against href', () => {
  setLocation('https://example.test/store/items?page=1');

  const query = resolveNavigationUrl('?page=2');
  assert.equal(query.pathname, '/store/items');
  assert.equal(query.search, '?page=2');

  const sibling = resolveNavigationUrl('reviews?item=4');
  assert.equal(sibling.pathname, '/store/reviews');
  assert.equal(sibling.search, '?item=4');

  const parent = resolveNavigationUrl('../about');
  assert.equal(parent.pathname, '/about');
  assert.equal(parent.search, '');

  const absolute = resolveNavigationUrl('/pricing?plan=pro');
  assert.equal(absolute.pathname, '/pricing');
  assert.equal(absolute.search, '?plan=pro');
});

test('#289: resolveNavigationUrl falls back cleanly when href is missing or malformed', () => {
  global.window = { location: { origin: 'https://example.test', href: '' } };
  const fromOrigin = resolveNavigationUrl('/docs?v=2');
  assert.equal(fromOrigin.pathname, '/docs');
  assert.equal(fromOrigin.search, '?v=2');

  global.window = { location: { origin: 'https://example.test', href: 'not a valid base' } };
  const fallbackOrigin = resolveNavigationUrl('/docs?v=3');
  assert.equal(fallbackOrigin.pathname, '/docs');
  assert.equal(fallbackOrigin.search, '?v=3');
});

test('#289: RSCRouter push(?page=2) fetches /rsc/store/items?page=2 instead of /rsc?page=2', async () => {
  setLocation('https://example.test/store/items?page=1');
  const router = mountRSCRouter('/store/items');

  router.push('?page=2');
  await new Promise((resolve) => setImmediate(resolve));

  assert.deepEqual(requestedUrls, ['/rsc/store/items?page=2']);
  assert.deepEqual(historyCalls, [['pushState', '?page=2']]);
  assert.equal(global.window.location.pathname, '/store/items');
  assert.equal(global.window.location.search, '?page=2');
});

test('#289: RSCRouter push/prefetch/resume resolve sibling and parent relative URLs', async () => {
  setLocation('https://example.test/store/items?page=1');
  const router = mountRSCRouter('/store/items');

  router.prefetch('reviews?item=4');
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(requestedUrls, ['/rsc/store/reviews?item=4']);

  requestedUrls = [];
  router.replace('../about');
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(requestedUrls, ['/rsc/about']);

  requestedUrls = [];
  setLocation('https://example.test/store/items?page=1');
  mountRSCRouter('/store/items');
  global.window.__VISTA_RSC_ROUTER__.resume('?page=3');
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(requestedUrls, ['/rsc/store/items?page=3']);
});
