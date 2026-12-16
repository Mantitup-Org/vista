#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const { describe, it, beforeEach } = require('node:test');

const localFontPath = path.join(__dirname, '../../dist/font/local.js');
const registryPath = path.join(__dirname, '../../dist/font/registry.js');

const localFontModule = require(localFontPath);
const localFont = localFontModule.default || localFontModule.createLocalFont;
const { clearRegistry, getFontStyleHTML } = require(registryPath);

describe('vista/font/local fallback formatting (#226)', () => {
  beforeEach(() => clearRegistry());

  it('omits trailing comma when fallback is an empty array', () => {
    const font = localFont({ src: '/brand.woff2', fallback: [] });
    assert.match(font.style.fontFamily, /^'__vista_local_[a-z0-9]+'$/);
    assert.doesNotMatch(font.style.fontFamily, /,\s*$/);

    const styleHtml = getFontStyleHTML();
    assert.doesNotMatch(styleHtml, /,\s*;/);
    assert(styleHtml.includes(`.${font.className} { font-family: ${font.style.fontFamily}; }`));
    assert(styleHtml.includes(`:root { ${font.variable}: ${font.style.fontFamily}; }`));
  });

  it('preserves default and explicit fallback lists without extra separators', () => {
    const withDefault = localFont({ src: '/default.woff2' });
    assert.match(withDefault.style.fontFamily, /^'__vista_local_[a-z0-9]+', system-ui, sans-serif$/);

    const withSingle = localFont({ src: '/single.woff2', fallback: ['serif'] });
    assert.match(withSingle.style.fontFamily, /^'__vista_local_[a-z0-9]+', serif$/);

    const withMulti = localFont({ src: '/multi.woff2', fallback: ['Arial', '  ', 'serif'] });
    assert.match(withMulti.style.fontFamily, /^'__vista_local_[a-z0-9]+', Arial, serif$/);
  });
});
