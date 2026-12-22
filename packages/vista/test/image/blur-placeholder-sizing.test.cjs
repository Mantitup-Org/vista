#!/usr/bin/env node

/**
 * Regression tests for Mantitup-Org/vista#282:
 * a blur placeholder forced the intrinsic `width`/`height` onto the wrapper, so a
 * responsive image (`style={{ width: '100%', height: 'auto' }}` with width={1200})
 * overflowed a 320px container by 880px before the real image loaded.
 */

const assert = require('node:assert/strict');
const path = require('node:path');
const { test } = require('node:test');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

const distImage = path.join(__dirname, '..', '..', 'dist', 'image');
const { Image } = require(path.join(distImage, 'index.js'));

const BLUR = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8AAAwAB/wD/8gAAAABJRU5ErkJggg==';

const STATIC_ENV_KEYS = [
  'VISTA_DEPLOY_OUTPUT',
  'VISTA_IMAGES_UNOPTIMIZED',
  'CF_PAGES',
  'NETLIFY',
  'VERCEL',
  'VERCEL_URL',
];

/** Render one <Image> in a browser-like environment (no optimizer, no process leaks). */
function render(props) {
  const saved = {};
  for (const key of STATIC_ENV_KEYS) {
    saved[key] = process.env[key];
    process.env[key] = '1'; // force the unoptimized path so srcSet never matters here
  }
  try {
    return renderToStaticMarkup(React.createElement(Image, props));
  } finally {
    for (const key of STATIC_ENV_KEYS) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  }
}

/** Parse `style="a: 1; b: 2"` into a lowercase-keyed map of trimmed values. */
function styleMap(styleAttr) {
  const map = {};
  if (!styleAttr) return map;
  for (const decl of styleAttr.split(';')) {
    const idx = decl.indexOf(':');
    if (idx === -1) continue;
    const key = decl.slice(0, idx).trim().toLowerCase();
    const value = decl.slice(idx + 1).trim();
    if (key) map[key] = value;
  }
  return map;
}

/** Extract the style attribute of the outermost `<span>`. */
function outerSpanStyle(html) {
  const match = /^<span style="([^"]*)"/.exec(html);
  assert.ok(match, `expected markup to start with a wrapper <span style="…">, got: ${html.slice(0, 160)}`);
  return styleMap(match[1]);
}

/** Split the markup into the wrapper, the blur layer and the <img>. */
function parseMarkup(html) {
  const imgMatch = /<img\b([^>]*?)\/?>/.exec(html);
  assert.ok(imgMatch, 'expected an <img> in the markup');
  const imgAttrs = {};
  const attrRe = /([a-zA-Z-]+)="([^"]*)"/g;
  let m;
  while ((m = attrRe.exec(imgMatch[1]))) imgAttrs[m[1]] = m[2];
  return {
    wrapper: outerSpanStyle(html),
    blur: styleMap(/<span style="([^"]*)" aria-hidden="true"/.exec(html)?.[1]),
    img: { attrs: imgAttrs, style: styleMap(imgAttrs.style) },
  };
}

test('#282: responsive blur wrapper follows style.width/height and reserves the aspect ratio', () => {
  const html = render({
    src: '/hero.png',
    alt: 'Hero',
    width: 1200,
    height: 800,
    placeholder: 'blur',
    blurDataURL: BLUR,
    style: { display: 'block', width: '100%', height: 'auto' },
  });

  const { wrapper, img } = parseMarkup(html);

  assert.equal(wrapper.width, '100%', `wrapper width: ${JSON.stringify(wrapper)}`);
  assert.equal(wrapper.height, 'auto', `wrapper height: ${JSON.stringify(wrapper)}`);
  assert.equal(wrapper.display, 'block');
  assert.equal(wrapper['aspect-ratio'], '1200 / 800');

  // The regression itself: the intrinsic 1200px box must not land on the wrapper.
  assert.notEqual(wrapper.width, '1200px');
  assert.notEqual(wrapper.height, '800px');

  // The inner image fills the wrapper instead of re-declaring the outer box.
  assert.equal(img.style.width, '100%');
  assert.equal(img.style.height, 'auto');
  assert.equal(img.style.display, 'block');
  assert.equal(img.attrs.width, '1200');
  assert.equal(img.attrs.height, '800');

  // Overflow guard for the reported 320px container.
  assert.equal(wrapper['max-width'], undefined);
  assert.equal(wrapper.overflow, 'hidden');
  assert.ok(!/width:\s*1200px/.test(html), 'no intrinsic pixel width may leak into the markup');
});

test('fixed-size blur images keep the intrinsic pixel box on the wrapper', () => {
  const html = render({
    src: '/hero.png',
    alt: 'Hero',
    width: 1200,
    height: 800,
    placeholder: 'blur',
    blurDataURL: BLUR,
  });

  const { wrapper, img } = parseMarkup(html);

  assert.equal(wrapper.width, '1200px');
  assert.equal(wrapper.height, '800px');
  assert.equal(wrapper.display, 'inline-block');
  assert.equal(wrapper['aspect-ratio'], undefined, 'fixed sizes need no derived aspect-ratio');

  // Behaviour for fixed-size images is untouched: the image keeps its intrinsic attrs
  // and no responsive override is injected.
  assert.equal(img.attrs.width, '1200');
  assert.equal(img.attrs.height, '800');
  assert.notEqual(img.style.width, '100%');
});

test('fill blur images still cover the caller container', () => {
  const html = render({
    src: '/hero.png',
    alt: 'Hero',
    fill: true,
    placeholder: 'blur',
    blurDataURL: BLUR,
  });

  const { wrapper, img } = parseMarkup(html);

  assert.equal(wrapper.position, 'absolute');
  assert.equal(wrapper.overflow, 'hidden');
  assert.equal(wrapper.inset, '0');
  assert.equal(wrapper.display, 'block');
  assert.equal(wrapper['aspect-ratio'], undefined);

  // The <img> itself keeps the Next-style fill box.
  assert.equal(img.style.position, 'absolute');
  assert.equal(img.style.inset, '0');
  assert.equal(img.style.width, '100%');
  assert.equal(img.style.height, '100%');
});

test('explicit maxWidth and aspectRatio in style are preserved on the wrapper', () => {
  const html = render({
    src: '/hero.png',
    alt: 'Hero',
    width: 1200,
    height: 800,
    placeholder: 'blur',
    blurDataURL: BLUR,
    style: { display: 'block', width: '100%', height: 'auto', maxWidth: '320px', aspectRatio: '4 / 3' },
  });

  const { wrapper } = parseMarkup(html);

  assert.equal(wrapper.width, '100%');
  assert.equal(wrapper['max-width'], '320px');
  assert.equal(wrapper['aspect-ratio'], '4 / 3', 'an explicit aspectRatio must not be overwritten');
  assert.notEqual(wrapper.width, '1200px');
});

test('responsive width with a fixed style.height fills the wrapper box', () => {
  const html = render({
    src: '/hero.png',
    alt: 'Hero',
    width: 1200,
    height: 800,
    placeholder: 'blur',
    blurDataURL: BLUR,
    style: { width: '100%', height: '400px' },
  });

  const { wrapper, img } = parseMarkup(html);

  assert.equal(wrapper.width, '100%');
  assert.equal(wrapper.height, '400px');
  assert.equal(wrapper['aspect-ratio'], '1200 / 800');
  assert.equal(img.style.height, '100%');
});

test('width-only responsive style falls back height to auto so aspectRatio sizes wrapper', () => {
  const html = render({
    src: '/hero.png',
    alt: 'Hero',
    width: 1200,
    height: 800,
    placeholder: 'blur',
    blurDataURL: BLUR,
    style: { width: '100%' },
  });

  const { wrapper, img } = parseMarkup(html);

  assert.equal(wrapper.width, '100%');
  assert.equal(wrapper.height, 'auto');
  assert.equal(wrapper['aspect-ratio'], '1200 / 800');
  assert.equal(img.style.width, '100%');
  assert.equal(img.style.height, 'auto');
});

test('height-only responsive style falls back width to auto so aspectRatio sizes wrapper', () => {
  const html = render({
    src: '/hero.png',
    alt: 'Hero',
    width: 1200,
    height: 800,
    placeholder: 'blur',
    blurDataURL: BLUR,
    style: { height: 240 },
  });

  const { wrapper, img } = parseMarkup(html);

  assert.equal(wrapper.width, 'auto');
  assert.equal(wrapper.height, '240px');
  assert.equal(wrapper['aspect-ratio'], '1200 / 800');
  assert.equal(img.style.height, '100%');
});

test('non-responsive blur image does not duplicate margin or maxWidth onto wrapper', () => {
  const html = render({
    src: '/hero.png',
    alt: 'Hero',
    width: 1200,
    height: 800,
    placeholder: 'blur',
    blurDataURL: BLUR,
    style: { marginTop: 16, maxWidth: '100%' },
  });

  const { wrapper, img } = parseMarkup(html);

  assert.equal(wrapper.width, '1200px');
  assert.equal(wrapper.height, '800px');
  assert.equal(wrapper['margin-top'], undefined);
  assert.equal(wrapper['max-width'], undefined);
  assert.equal(wrapper['aspect-ratio'], undefined);
  assert.equal(img.style['margin-top'], '16px');
  assert.equal(img.style['max-width'], '100%');
});
