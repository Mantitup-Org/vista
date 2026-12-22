#!/usr/bin/env node

/**
 * Regression tests for #248: an explicit caller-supplied `srcSet` must not be dropped.
 *
 * `getImgProps` returns a `srcSet` field that used to be unconditionally `undefined`
 * whenever Vista generated no candidates (unoptimized, passthrough formats, static
 * hosts), which silently clobbered the caller's own `srcSet` (it arrives inside `rest`).
 */

const assert = require('node:assert/strict');
const path = require('node:path');
const { test } = require('node:test');

const React = require('react');
const ReactDOMServer = require('react-dom/server');

const distImage = path.join(__dirname, '..', '..', 'dist', 'image');
const { getImageProps, getImgProps } = require(path.join(distImage, 'get-img-props.js'));

const CUSTOM_SRC_SET = '/small.jpg 1x, /large.jpg 2x';

const STATIC_ENV_KEYS = ['VISTA_DEPLOY_OUTPUT', 'VISTA_IMAGES_UNOPTIMIZED', 'CF_PAGES', 'NETLIFY', 'VERCEL', 'VERCEL_URL'];

function withCleanEnv(fn) {
  const saved = {};
  for (const key of STATIC_ENV_KEYS) {
    saved[key] = process.env[key];
    delete process.env[key];
  }
  try {
    return fn();
  } finally {
    for (const key of STATIC_ENV_KEYS) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  }
}

test('#248: unoptimized + explicit srcSet keeps src and the caller srcSet', () => {
  withCleanEnv(() => {
    const { props } = getImageProps({
      src: '/small.jpg',
      alt: 'sample',
      width: 32,
      unoptimized: true,
      srcSet: CUSTOM_SRC_SET,
    });
    assert.equal(props.src, '/small.jpg');
    assert.equal(props.srcSet, CUSTOM_SRC_SET);
  });
});

test('unoptimized without an explicit srcSet stays undefined', () => {
  withCleanEnv(() => {
    const props = getImgProps({ src: '/small.jpg', alt: 'sample', width: 32, unoptimized: true });
    assert.equal(props.src, '/small.jpg');
    assert.equal(props.srcSet, undefined);
  });
});

test('passthrough SVG keeps the caller supplied srcSet', () => {
  withCleanEnv(() => {
    const props = getImgProps({ src: '/logo.svg', alt: 'logo', width: 32, srcSet: CUSTOM_SRC_SET });
    assert.equal(props.src, '/logo.svg');
    assert.equal(props.srcSet, CUSTOM_SRC_SET);
  });
});

test('static host (VERCEL=1) keeps the caller supplied srcSet', () => {
  withCleanEnv(() => {
    process.env.VERCEL = '1';
    const props = getImgProps({ src: '/hero.png', alt: 'hero', width: 400, height: 200, srcSet: CUSTOM_SRC_SET });
    assert.equal(props.src, '/hero.png');
    assert.equal(props.srcSet, CUSTOM_SRC_SET);
  });
});

test('optimized default mode still generates the Vista srcSet (overrides nothing)', () => {
  withCleanEnv(() => {
    const props = getImgProps({ src: '/hero.png', alt: 'hero', width: 400, height: 200 });
    assert.match(props.src, /^\/_vista\/image\?url=%2Fhero\.png&w=\d+&q=75$/);
    assert.ok(props.srcSet, 'expected a generated srcSet');
    assert.match(props.srcSet, /^\/_vista\/image\?url=%2Fhero\.png&w=\d+&q=75 1x/);
    assert.notEqual(props.srcSet, CUSTOM_SRC_SET);
  });
});

test('optimized mode generates candidates even when the caller passes a srcSet', () => {
  withCleanEnv(() => {
    // Vista's generated candidates win; the caller's srcSet is only a fallback.
    const props = getImgProps({ src: '/hero.png', alt: 'hero', width: 400, height: 200, srcSet: CUSTOM_SRC_SET });
    assert.match(props.srcSet, /^\/_vista\/image\?url=%2Fhero\.png&w=\d+&q=75 1x/);
  });
});

test('<Image unoptimized /> SSR markup preserves the explicit srcSet', () => {
  withCleanEnv(() => {
    const { Image } = require(path.join(distImage, 'index.js'));
    const markup = ReactDOMServer.renderToStaticMarkup(
      React.createElement(Image, {
        src: '/small.jpg',
        alt: 'sample',
        width: 32,
        height: 32,
        unoptimized: true,
        srcSet: CUSTOM_SRC_SET,
      })
    );
    assert.match(markup, /src="\/small\.jpg"/);
    assert.match(markup, /srcSet="\/small\.jpg 1x, \/large\.jpg 2x"/i);
  });
});
