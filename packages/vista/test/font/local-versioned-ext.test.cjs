#!/usr/bin/env node
'use strict';

/**
 * Regression tests for Mantitup-Org/vista#222:
 * versioned / fragmented / uppercase font URLs must still report the real
 * `@font-face` format, preload `<link type="...">` MIME, and WOFF2-first
 * preload selection while keeping the exact original URL verbatim.
 */

const assert = require('node:assert/strict');
const path = require('node:path');
const { test } = require('node:test');

const distFont = path.join(__dirname, '..', '..', 'dist', 'font');
const localFont = require(path.join(distFont, 'local.js')).default;
const reg = require(path.join(distFont, 'registry.js'));

function setup() {
  reg.clearRegistry();
}

test('#222 repro: versioned TTF reports truetype / font/ttf and WOFF2#frag wins preload', () => {
  setup();
  localFont({ src: '/fonts/Brand.ttf?v=7' });
  localFont({ src: [{ path: '/fonts/Fallback.woff' }, { path: '/fonts/Brand.WOFF2#regular' }] });

  const entries = reg.getRegisteredFonts();
  assert.equal(entries.length, 2);

  assert.match(entries[0].fontFaceCSS, /url\('\/fonts\/Brand\.ttf\?v=7'\) format\('truetype'\)/);
  assert.deepEqual(entries[0].preloadUrls, ['/fonts/Brand.ttf?v=7']);

  assert.match(entries[1].fontFaceCSS, /url\('\/fonts\/Fallback\.woff'\) format\('woff'\)/);
  assert.match(entries[1].fontFaceCSS, /url\('\/fonts\/Brand\.WOFF2#regular'\) format\('woff2'\)/);
  assert.deepEqual(entries[1].preloadUrls, ['/fonts/Brand.WOFF2#regular']);

  const html = reg.getFontLinkHTML();
  assert.match(html, /href="\/fonts\/Brand\.ttf\?v=7" as="font" type="font\/ttf"/);
  assert.match(html, /href="\/fonts\/Brand\.WOFF2#regular" as="font" type="font\/woff2"/);
  assert.doesNotMatch(html, /href="\/fonts\/Fallback\.woff"/);
});

test('plain unversioned .ttf and versioned .otf / .woff / .woff2?v=2#subset', () => {
  setup();
  localFont({ src: '/fonts/Plain.ttf' });
  localFont({ src: '/fonts/Display.otf?v=1' });
  localFont({ src: '/fonts/Text.woff?v=1' });
  localFont({ src: '/fonts/Modern.woff2?v=2#subset' });

  const html = reg.getFontLinkHTML();
  assert.match(html, /href="\/fonts\/Plain\.ttf" as="font" type="font\/ttf"/);
  assert.match(html, /href="\/fonts\/Display\.otf\?v=1" as="font" type="font\/otf"/);
  assert.match(html, /href="\/fonts\/Text\.woff\?v=1" as="font" type="font\/woff"/);
  assert.match(html, /href="\/fonts\/Modern\.woff2\?v=2#subset" as="font" type="font\/woff2"/);

  const entries = reg.getRegisteredFonts();
  assert.match(entries[0].fontFaceCSS, /format\('truetype'\)/);
  assert.match(entries[1].fontFaceCSS, /format\('opentype'\)/);
  assert.match(entries[2].fontFaceCSS, /format\('woff'\)/);
  assert.match(entries[3].fontFaceCSS, /format\('woff2'\)/);
});

test('anti-spoof query: .woff?v=1.woff2 is treated as woff, not woff2', () => {
  setup();
  localFont({ src: '/fonts/Fake.woff?v=1.woff2' });
  const entries = reg.getRegisteredFonts();
  assert.match(entries[0].fontFaceCSS, /url\('\/fonts\/Fake\.woff\?v=1\.woff2'\) format\('woff'\)/);
  const html = reg.getFontLinkHTML();
  assert.match(html, /href="\/fonts\/Fake\.woff\?v=1\.woff2" as="font" type="font\/woff"/);
  assert.doesNotMatch(html, /type="font\/woff2"/);
});

test('uppercase .TTF?v=1 and extensionless path behave cleanly', () => {
  setup();
  assert.equal(reg.getFontExtension('/fonts/BRAND.TTF?v=1'), 'ttf');
  assert.equal(reg.getFontExtension('/fonts/noext'), '');
  assert.equal(reg.getFontExtension('/fonts/.hidden'), '');
  assert.equal(reg.getFontMimeType('/fonts/BRAND.TTF?v=1'), 'font/ttf');
  localFont({ src: '/fonts/BRAND.TTF?v=1' });
  assert.match(reg.getRegisteredFonts()[0].fontFaceCSS, /format\('truetype'\)/);
});

test('preferred WOFF2 preload skips earlier .ttf?v=1 and picks later .WOFF2#regular', () => {
  setup();
  localFont({
    src: [{ path: '/fonts/A.ttf?v=1' }, { path: '/fonts/B.WOFF2#regular' }],
  });
  assert.deepEqual(reg.getRegisteredFonts()[0].preloadUrls, ['/fonts/B.WOFF2#regular']);
});
