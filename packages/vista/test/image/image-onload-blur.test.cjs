#!/usr/bin/env node
'use strict';

/**
 * Regression tests for Mantitup-Org/vista#224:
 * - Caller `onLoad` must be forwarded alongside `onLoadingComplete` (not silently replaced).
 * - With `placeholder="blur"` + `blurDataURL`, flipping `isLoaded` from false to true
 *   must keep the wrapper `<span>`, blur overlay `<span>`, and `<img>` in the exact same
 *   element slots so React does not unmount/remount the `<img>` and double-fire callbacks.
 */

const assert = require('node:assert/strict');
const path = require('node:path');
const { test } = require('node:test');

const React = require('react');
const { Image } = require(path.join(__dirname, '..', '..', 'dist', 'image', 'index.js'));

const BLUR_DATA_URL = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==';

function getDispatcherHolder() {
  const r19 = React.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
  if (r19 && 'H' in r19) return { obj: r19, key: 'H' };
  const r18 = React.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED;
  if (r18 && r18.ReactCurrentDispatcher) {
    return { obj: r18.ReactCurrentDispatcher, key: 'current' };
  }
  throw new Error('Could not locate React hook dispatcher internals');
}

function createHarness() {
  const state = [];
  let cursor = 0;
  const holder = getDispatcherHolder();

  const dispatcher = {
    useState(initial) {
      const idx = cursor++;
      if (!(idx in state)) {
        state[idx] = typeof initial === 'function' ? initial() : initial;
      }
      const setState = (next) => {
        state[idx] = typeof next === 'function' ? next(state[idx]) : next;
      };
      return [state[idx], setState];
    },
    useRef(initial) {
      const idx = cursor++;
      if (!(idx in state)) {
        state[idx] = { current: initial };
      }
      return state[idx];
    },
    useCallback(fn) {
      cursor++;
      return fn;
    },
  };

  return {
    render(props, ref = null) {
      cursor = 0;
      const prev = holder.obj[holder.key];
      holder.obj[holder.key] = dispatcher;
      try {
        return Image.render(props, ref);
      } finally {
        holder.obj[holder.key] = prev;
      }
    },
  };
}

test('#224: plain Image renders bare <img> and forwards both onLoad and onLoadingComplete once', () => {
  const h = createHarness();
  const loadEvents = [];
  const completeEvents = [];
  const props = {
    src: '/plain.png',
    alt: 'plain',
    width: 16,
    height: 16,
    onLoad: (e) => loadEvents.push(e),
    onLoadingComplete: (info) => completeEvents.push(info),
  };

  const el1 = h.render(props);
  assert.equal(el1.type, 'img', 'plain Image must render a bare <img>');

  const fakeEvent = { currentTarget: { naturalWidth: 16, naturalHeight: 16 } };
  el1.props.onLoad(fakeEvent);

  assert.equal(loadEvents.length, 1);
  assert.equal(loadEvents[0], fakeEvent);
  assert.deepEqual(completeEvents, [{ naturalWidth: 16, naturalHeight: 16 }]);

  const el2 = h.render(props);
  assert.equal(el2.type, 'img');
});

test('#224: blur Image keeps wrapper and <img> slot stable across load and fires callbacks once', () => {
  const h = createHarness();
  const loadEvents = [];
  const completeEvents = [];
  const forwardedNodes = [];
  const props = {
    src: '/blur.png',
    alt: 'blur',
    width: 16,
    height: 16,
    placeholder: 'blur',
    blurDataURL: BLUR_DATA_URL,
    onLoad: (e) => loadEvents.push(e),
    onLoadingComplete: (info) => completeEvents.push(info),
  };
  const ref = (node) => forwardedNodes.push(node);

  const before = h.render(props, ref);
  assert.equal(before.type, 'span');
  const [overlayBefore, imgBefore] = before.props.children;
  assert.equal(overlayBefore.type, 'span');
  assert.equal(overlayBefore.props.style.opacity, 1);
  assert.equal(overlayBefore.props.style.pointerEvents, 'none');
  assert.equal(imgBefore.type, 'img');
  assert.equal(imgBefore.props.style.opacity, 0);

  const fakeNode = { complete: false, naturalWidth: 16, naturalHeight: 16 };
  imgBefore.props.ref(fakeNode);
  assert.deepEqual(forwardedNodes, [fakeNode]);

  const fakeEvent = { currentTarget: fakeNode };
  imgBefore.props.onLoad(fakeEvent);

  assert.equal(loadEvents.length, 1);
  assert.equal(loadEvents[0], fakeEvent);
  assert.deepEqual(completeEvents, [{ naturalWidth: 16, naturalHeight: 16 }]);

  const after = h.render(props, ref);
  assert.equal(after.type, 'span', 'wrapper <span> must stay mounted after load to avoid <img> remount');
  const [overlayAfter, imgAfter] = after.props.children;
  assert.equal(overlayAfter.type, 'span');
  assert.equal(overlayAfter.props.style.opacity, 0);
  assert.equal(overlayAfter.props.style.pointerEvents, 'none');
  assert.equal(overlayAfter.props.style.backgroundImage, 'none');
  assert.equal(imgAfter.type, 'img', '<img> must remain at child index 1 after load');
  assert.equal(imgAfter.props.style.opacity, 1);
});

test('#224: cached complete image fires onLoad and onLoadingComplete once without double-firing', () => {
  const h = createHarness();
  const loadEvents = [];
  const completeEvents = [];
  const props = {
    src: '/cached.png',
    alt: 'cached',
    width: 16,
    height: 16,
    onLoad: (e) => loadEvents.push(e),
    onLoadingComplete: (info) => completeEvents.push(info),
  };

  const el = h.render(props);
  const cachedNode = { complete: true, naturalWidth: 32, naturalHeight: 24 };
  el.props.ref(cachedNode);
  el.props.onLoad({ type: 'load', target: cachedNode, currentTarget: cachedNode });

  assert.equal(loadEvents.length, 1);
  assert.equal(loadEvents[0].currentTarget, cachedNode);
  assert.deepEqual(completeEvents, [{ naturalWidth: 32, naturalHeight: 24 }]);
});

test('#224: blur placeholder without blurDataURL stays unwrapped and still forwards onLoad', () => {
  const h = createHarness();
  let calls = 0;
  const el = h.render({
    src: '/no-data.png',
    alt: 'no-data',
    width: 16,
    height: 16,
    placeholder: 'blur',
    onLoad: () => { calls += 1; },
  });
  assert.equal(el.type, 'img');
  el.props.onLoad({ currentTarget: { naturalWidth: 16, naturalHeight: 16 } });
  assert.equal(calls, 1);
});
