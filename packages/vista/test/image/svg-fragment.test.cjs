#!/usr/bin/env node

/**
 * Regression tests for #227: `vista/image` sent `/icons.svg#search` to `/_vista/image`
 * and dropped the browser-visible fragment, because extension detection stripped the
 * `?query` but not the `#fragment`.
 *
 * The fix strips BOTH before the `.endsWith('.svg')` check (case-insensitive), while the
 * original `src` — query and fragment included — is kept verbatim in the output.
 */

const assert = require('node:assert/strict');
const path = require('node:path');
const { test } = require('node:test');

const distImage = path.join(__dirname, '..', '..', 'dist', 'image');
const { getImgProps, getImageProps } = require(path.join(distImage, 'get-img-props.js'));

const STATIC_ENV_KEYS = [
  'VISTA_DEPLOY_OUTPUT',
  'VISTA_IMAGES_UNOPTIMIZED',
  'CF_PAGES',
  'NETLIFY',
  'VERCEL',
  'VERCEL_URL',
];

/** Run `fn` with every static-host / unoptimized flag unset. */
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

/** An SVG (by path extension) must bypass the optimizer and keep its exact src. */
function assertPassthrough(src) {
  withCleanEnv(() => {
    const props = getImgProps({ src, alt: 'Icon', width: 24, height: 24 });
    assert.equal(props.src, src, `expected verbatim src for ${src}`);
    assert.equal(props.srcSet, undefined, `expected no srcSet for ${src}`);
    assert.doesNotMatch(String(props.src), /\/_vista\/image/, `expected no optimizer URL for ${src}`);
  });
}

/** A non-SVG asset must still be optimized (srcSet present, src through the loader). */
function assertOptimized(src) {
  withCleanEnv(() => {
    const props = getImgProps({ src, alt: 'Photo', width: 400, height: 200 });
    assert.ok(props.srcSet, `expected an optimized srcSet for ${src}`);
    assert.match(String(props.src), /^\/_vista\/image\?url=/, `expected optimizer src for ${src}`);
  });
}

test('#227: a bare /icons.svg is passed through untouched', () => {
  assertPassthrough('/icons.svg');
});

test('#227: /icons.svg#search keeps its fragment instead of hitting /_vista/image', () => {
  assertPassthrough('/icons.svg#search');
});

test('#227: /icons.svg?v=1#search keeps both query and fragment', () => {
  assertPassthrough('/icons.svg?v=1#search');
});

test('#227: absolute SVG URLs keep their fragment', () => {
  assertPassthrough('https://cdn.example.com/icons.svg#icon');
});

test('#227: uppercase /ICONS.SVG#search is detected case-insensitively', () => {
  assertPassthrough('/ICONS.SVG#search');
});

test('#227: SVG with query but no fragment is passed through', () => {
  assertPassthrough('/icons.svg?v=1');
});

test('#227 negative control: /photo.png#icons.svg is still optimized', () => {
  assertOptimized('/photo.png#icons.svg');
});

test('#227 negative control: /photo.png?from=icons.svg is still optimized', () => {
  assertOptimized('/photo.png?from=icons.svg');
});

test('#227 negative control: gif/ico passthrough still works with fragments', () => {
  assertPassthrough('/pixel.gif#frame');
  assertPassthrough('/favicon.ico?v=2#x');
});

test('#227: data:image/svg+xml still bypasses the optimizer', () => {
  const dataUrl = 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=';
  withCleanEnv(() => {
    const props = getImgProps({ src: dataUrl, alt: 'Inline', width: 24, height: 24 });
    assert.equal(props.src, dataUrl);
    assert.equal(props.srcSet, undefined);
  });
});

test('#227: getImageProps keeps the fragment for SVG art direction', () => {
  withCleanEnv(() => {
    const { props } = getImageProps({ src: '/icons.svg#search', alt: 'Icon', width: 24, height: 24 });
    assert.equal(props.src, '/icons.svg#search');
    assert.equal(props.srcSet, undefined);
  });
});

test('#227: explicit unoptimized still wins for raster assets', () => {
  withCleanEnv(() => {
    const props = getImgProps({ src: '/photo.png#icons.svg', alt: '', unoptimized: true });
    assert.equal(props.src, '/photo.png#icons.svg');
    assert.equal(props.srcSet, undefined);
  });
});
