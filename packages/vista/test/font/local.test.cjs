#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const { describe, it, beforeEach } = require('node:test');

const localPath = path.join(__dirname, '../../dist/font/local.js');
const registryPath = path.join(__dirname, '../../dist/font/registry.js');

const localFont = require(localPath).default;
const { clearRegistry, getFontLinkHTML, getFontStyleHTML } = require(registryPath);

function preloadHrefs(html) {
  return [...html.matchAll(/<link rel="preload" href="([^"]+)"/g)].map((m) => m[1]);
}

describe('local font preload links', () => {
  beforeEach(() => clearRegistry());

  it('emits no preload link when preload is false, keeping the CSS (#278)', () => {
    localFont({ src: '/fonts/Main.woff2' });
    localFont({ src: '/fonts/Footnotes.woff2', preload: false });

    const hrefs = preloadHrefs(getFontLinkHTML());
    assert.deepEqual(hrefs, ['/fonts/Main.woff2']);

    const css = getFontStyleHTML();
    assert.ok(css.includes('/fonts/Main.woff2'), 'main font CSS should be emitted');
    assert.ok(css.includes('/fonts/Footnotes.woff2'), 'opt-out font CSS should still be emitted');
  });

  it('emits a preload link when preload is true', () => {
    localFont({ src: '/fonts/Main.woff2' });
    localFont({ src: '/fonts/Footnotes.woff2', preload: true });

    const hrefs = preloadHrefs(getFontLinkHTML());
    assert.deepEqual(hrefs, ['/fonts/Main.woff2', '/fonts/Footnotes.woff2']);
  });

  it('emits a preload link when preload is omitted (default is true)', () => {
    localFont({ src: '/fonts/Main.woff2' });

    const hrefs = preloadHrefs(getFontLinkHTML());
    assert.deepEqual(hrefs, ['/fonts/Main.woff2']);
    assert.ok(getFontStyleHTML().includes('/fonts/Main.woff2'));
  });

  it('includes the preload tag type and crossorigin attributes', () => {
    localFont({ src: '/fonts/Main.woff2' });

    assert.ok(
      getFontLinkHTML().includes(
        '<link rel="preload" href="/fonts/Main.woff2" as="font" type="font/woff2" crossorigin />'
      )
    );
  });

  it('does not fall back to a non-woff2 source when preload is false', () => {
    localFont({ src: '/fonts/Main.woff2' });
    localFont({ src: '/fonts/Legacy.woff', preload: false });

    const hrefs = preloadHrefs(getFontLinkHTML());
    assert.deepEqual(hrefs, ['/fonts/Main.woff2']);
    assert.ok(getFontStyleHTML().includes('/fonts/Legacy.woff'));
  });

  it('still falls back to the first non-woff2 source when preload is true', () => {
    localFont({ src: '/fonts/Legacy.woff' });

    const hrefs = preloadHrefs(getFontLinkHTML());
    assert.deepEqual(hrefs, ['/fonts/Legacy.woff']);
    assert.match(getFontLinkHTML(), /type="font\/woff"/);
  });
});
