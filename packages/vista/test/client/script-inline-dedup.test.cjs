#!/usr/bin/env node
/**
 * Regression tests for Mantitup-Org/vista#270
 * "vista/script runs an inline initializer twice when the same id remounts"
 *
 * These tests drive the compiled dist/client/script.js with a minimal
 * window/document stub plus a tiny React 19 hook runner (one useEffect per
 * render, cleanup on unmount). No DOM library is required.
 */

const assert = require('node:assert/strict');
const path = require('node:path');
const { test } = require('node:test');

const React = require('react');

// ---------------------------------------------------------------------------
// Minimal window / document stub
// ---------------------------------------------------------------------------

function createDom() {
  const appended = [];
  const doc = {
    body: {
      appendChild(node) {
        appended.push(node);
        return node;
      },
    },
    createElement(tag) {
      assert.equal(tag, 'script', 'only <script> elements are created');
      const attrs = {};
      return {
        tagName: 'SCRIPT',
        id: undefined,
        src: undefined,
        async: false,
        innerHTML: undefined,
        onload: null,
        onerror: null,
        attrs,
        setAttribute(key, value) {
          attrs[key] = value;
        },
      };
    },
  };
  return { doc, appended };
}

// ---------------------------------------------------------------------------
// Tiny React 19 hook runner: capture the single useEffect the component
// registers, run it, and return its cleanup for unmount.
// ---------------------------------------------------------------------------

let capturedEffect;

React.useEffect = (fn) => {
  capturedEffect = fn;
};

const { default: Script } = require(path.join(__dirname, '..', '..', 'dist', 'client', 'script.js'));

function mount(props) {
  capturedEffect = undefined;
  Script(props);
  const fn = capturedEffect;
  capturedEffect = undefined;
  assert.equal(typeof fn, 'function', 'Script must register a useEffect');
  return fn() || null;
}

function unmount(cleanup) {
  if (typeof cleanup === 'function') cleanup();
}

function withBrowser(dom, fn) {
  const previousWindow = globalThis.window;
  const previousDocument = globalThis.document;
  globalThis.document = dom.doc;
  if (!globalThis.window) globalThis.window = {};
  const result = fn(globalThis.window);
  globalThis.window = previousWindow;
  globalThis.document = previousDocument;
  return result;
}

// ---------------------------------------------------------------------------
// #270 exact repro
// ---------------------------------------------------------------------------

test('#270: inline script with id executes once across unmount/remount', () => {
  const dom = createDom();
  let readyCount = 0;
  let loadCount = 0;

  withBrowser(dom, () => {
    const props = {
      id: 'visit-init',
      dangerouslySetInnerHTML: { __html: 'window.__visits = (window.__visits || 0) + 1;' },
      onReady: () => { readyCount += 1; },
      onLoad: () => { loadCount += 1; },
    };

    const cleanup = mount(props);
    unmount(cleanup);

    // Keyed remount with the same id.
    const cleanup2 = mount(props);
    unmount(cleanup2);
  });

  assert.equal(dom.appended.length, 1, 'inline initializer must be appended exactly once');
  assert.equal(
    dom.appended[0].innerHTML,
    'window.__visits = (window.__visits || 0) + 1;'
  );
  assert.equal(dom.appended[0].id, 'visit-init', 'id must be set on the element');
  assert.equal(readyCount, 2, 'onReady fires on first mount and again on the deduped remount');
  assert.equal(loadCount, 0, 'inline scripts must not report through onLoad');
});

// ---------------------------------------------------------------------------
// Distinct ids stay independent
// ---------------------------------------------------------------------------

test('distinct ids execute independently', () => {
  const dom = createDom();
  const ready = [];

  withBrowser(dom, () => {
    for (const id of ['init-a', 'init-b']) {
      const cleanup = mount({
        id,
        dangerouslySetInnerHTML: { __html: `/* ${id} */` },
        onReady: () => ready.push(id),
      });
      unmount(cleanup);
    }
  });

  assert.equal(dom.appended.length, 2, 'different ids must each append');
  assert.deepEqual(
    dom.appended.map((s) => s.id),
    ['init-a', 'init-b']
  );
  assert.deepEqual(ready, ['init-a', 'init-b']);
});

// ---------------------------------------------------------------------------
// Inline without id: no dedupe key, so it appends normally
// ---------------------------------------------------------------------------

test('inline script without id still appends normally', () => {
  const dom = createDom();
  let readyCount = 0;

  withBrowser(dom, () => {
    const props = {
      dangerouslySetInnerHTML: { __html: 'window.__noid = true;' },
      onReady: () => { readyCount += 1; },
    };
    unmount(mount(props));
    unmount(mount(props));
  });

  assert.equal(dom.appended.length, 2, 'without an id there is no dedupe key');
  assert.equal(readyCount, 2);
});

// ---------------------------------------------------------------------------
// External src: marked loaded on onload, remount skips append and calls onLoad
// ---------------------------------------------------------------------------

test('external src marks loadedScripts on onload and skips duplicate append', () => {
  const dom = createDom();
  let loadCount = 0;
  let readyCount = 0;

  withBrowser(dom, () => {
    const props = {
      id: 'ext-analytics',
      src: 'https://cdn.example.com/analytics.js',
      onLoad: () => { loadCount += 1; },
      onReady: () => { readyCount += 1; },
    };

    const cleanup = mount(props);
    assert.equal(dom.appended.length, 1);
    const el = dom.appended[0];
    assert.equal(el.src, 'https://cdn.example.com/analytics.js');
    assert.equal(el.async, true);
    assert.equal(el.id, 'ext-analytics');

    // Simulate the browser finishing the load.
    el.onload();
    assert.equal(loadCount, 1, 'onLoad fires from the script.onload handler');

    unmount(cleanup);

    // Remount: already loaded, so nothing is appended and onLoad is replayed.
    unmount(mount(props));
  });

  assert.equal(dom.appended.length, 1, 'external script must not be appended twice');
  assert.equal(loadCount, 2, 'onLoad replayed on the deduped remount');
  assert.equal(readyCount, 0, 'external scripts must not report through onReady');
});

// ---------------------------------------------------------------------------
// lazyOnload cleanup
// ---------------------------------------------------------------------------

test('lazyOnload cancels a pending idle callback on unmount', () => {
  const dom = createDom();
  let idleHandleSeq = 0;
  const pending = new Map();
  const cancelled = [];
  let readyCount = 0;

  withBrowser(dom, (win) => {
    win.requestIdleCallback = (cb) => {
      idleHandleSeq += 1;
      pending.set(idleHandleSeq, cb);
      return idleHandleSeq;
    };
    win.cancelIdleCallback = (handle) => {
      cancelled.push(handle);
      pending.delete(handle);
    };

    unmount(mount({
      id: 'lazy-idle',
      dangerouslySetInnerHTML: { __html: '/* idle */' },
      strategy: 'lazyOnload',
      onReady: () => { readyCount += 1; },
    }));

    assert.equal(dom.appended.length, 0, 'nothing appended before idle time');
    assert.deepEqual(cancelled, [1], 'the idle handle must be cancelled');

    // Drain anything that survived cancellation.
    for (const cb of [...pending.values()]) cb();
    delete win.requestIdleCallback;
    delete win.cancelIdleCallback;
  });

  assert.equal(dom.appended.length, 0, 'cancelled idle callback must never append');
  assert.equal(readyCount, 0);
});

test('lazyOnload cancels the setTimeout fallback on unmount', () => {
  const dom = createDom();
  const realSetTimeout = globalThis.setTimeout;
  const realClearTimeout = globalThis.clearTimeout;
  const scheduled = new Map();
  const scheduledMs = [];
  const cleared = [];
  let seq = 0;

  globalThis.setTimeout = (cb, ms) => {
    seq += 1;
    scheduled.set(seq, { cb, ms });
    scheduledMs.push(ms);
    return seq;
  };
  globalThis.clearTimeout = (handle) => {
    cleared.push(handle);
    scheduled.delete(handle);
  };

  try {
    withBrowser(dom, (win) => {
      delete win.requestIdleCallback; // force the fallback path

      unmount(mount({
        id: 'lazy-timeout',
        dangerouslySetInnerHTML: { __html: '/* timeout */' },
        strategy: 'lazyOnload',
        onReady: () => {},
      }));

      assert.deepEqual(scheduledMs, [200], 'one 200ms timer scheduled');
      assert.deepEqual(cleared, [1], 'the timeout handle must be cleared');
      assert.equal(scheduled.size, 0, 'cleared timer removed from pending queue');
      for (const { cb } of [...scheduled.values()]) cb();
    });
  } finally {
    globalThis.setTimeout = realSetTimeout;
    globalThis.clearTimeout = realClearTimeout;
  }

  assert.equal(dom.appended.length, 0, 'cleared lazy load must never append');
});

test('lazyOnload skips appending when another instance already loaded the id', () => {
  const dom = createDom();
  let idleCb;
  let readyCount = 0;

  withBrowser(dom, (win) => {
    win.requestIdleCallback = (cb) => {
      idleCb = cb;
      return 1;
    };
    win.cancelIdleCallback = () => {};

    // First instance queues a lazy load but has not run yet.
    const lazyCleanup = mount({
      id: 'race-id',
      dangerouslySetInnerHTML: { __html: '/* lazy */' },
      strategy: 'lazyOnload',
      onReady: () => { readyCount += 1; },
    });
    assert.equal(typeof idleCb, 'function', 'lazy load must be queued');
    assert.equal(dom.appended.length, 0);

    // Second instance loads eagerly under the same id first.
    unmount(mount({
      id: 'race-id',
      dangerouslySetInnerHTML: { __html: '/* eager */' },
      onReady: () => { readyCount += 1; },
    }));
    assert.equal(dom.appended.length, 1);

    idleCb(); // queued callback fires after the id is already loaded
    unmount(lazyCleanup);

    delete win.requestIdleCallback;
    delete win.cancelIdleCallback;
  });

  assert.equal(dom.appended.length, 1, 'queued lazy callback must not double-append');
  assert.equal(readyCount, 2, 'queued lazy callback replays onReady instead of re-executing');
});

test('external src deduplicates while pending and clears pending on error for retry', () => {
  const dom = createDom();
  let loadCount = 0;
  let errorCount = 0;

  withBrowser(dom, () => {
    const first = mount({
      id: 'ext-pending-id',
      src: 'https://cdn.example.test/sdk.js',
      onLoad: () => { loadCount += 1; },
      onError: () => { errorCount += 1; },
    });
    assert.equal(dom.appended.length, 1);

    // Second mount before onload fires must NOT append a duplicate element.
    const second = mount({
      id: 'ext-pending-id',
      src: 'https://cdn.example.test/sdk.js',
      onLoad: () => { loadCount += 1; },
    });
    assert.equal(dom.appended.length, 1, 'in-flight external script must not double-append');

    // Error clears pending state so a later retry can append again.
    dom.appended[0].onerror();
    assert.equal(errorCount, 1);
    unmount(first);
    unmount(second);

    const retry = mount({
      id: 'ext-pending-id',
      src: 'https://cdn.example.test/sdk.js',
      onLoad: () => { loadCount += 1; },
    });
    assert.equal(dom.appended.length, 2, 'retry after onerror must append a new element');
    dom.appended[1].onload();
    assert.equal(loadCount, 1);
    unmount(retry);
  });
});

test('inline beforeInteractive does not falsely fire onReady when id is already loaded', () => {
  const dom = createDom();
  let readyCount = 0;

  withBrowser(dom, () => {
    unmount(mount({
      id: 'bi-inline-id',
      dangerouslySetInnerHTML: { __html: '/* init */' },
      onReady: () => { readyCount += 1; },
    }));
    assert.equal(readyCount, 1);

    unmount(mount({
      id: 'bi-inline-id',
      strategy: 'beforeInteractive',
      dangerouslySetInnerHTML: { __html: '/* beforeInteractive */' },
      onReady: () => { readyCount += 1; },
    }));
  });

  assert.equal(dom.appended.length, 1, 'inline beforeInteractive must not append a duplicate tag');
  assert.equal(readyCount, 1, 'inline beforeInteractive must not falsely fire onReady');
});
