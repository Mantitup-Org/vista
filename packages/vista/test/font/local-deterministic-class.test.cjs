#!/usr/bin/env node
'use strict';

/**
 * Regression tests for Mantitup-Org/vista#293
 *
 * `localFont()` used to append a module-level counter to the hash input, so
 * every call produced a *new* family name.  During SSR that meant two renders
 * of the same configuration produced different class names, and a fresh
 * client hydrating against server HTML computed yet another name — a mismatch.
 *
 * The family name must now be a pure function of the (normalised) config.
 */

const assert = require('node:assert/strict');
const path = require('node:path');
const { describe, it, beforeEach } = require('node:test');

const localPath = path.join(__dirname, '../../dist/font/local.js');
const registryPath = path.join(__dirname, '../../dist/font/registry.js');

const { createLocalFont } = require(localPath);
const { clearRegistry, getRegisteredFonts, getFontStyleHTML, getFontHeadHTML } = require(registryPath);

/** Render a "page": build the font, then collect the head HTML it produced. */
function render(options) {
  const result = createLocalFont(options);
  const head = getFontHeadHTML();
  return { ...result, name: result.className, head };
}

describe('localFont deterministic class names (#293)', () => {
  beforeEach(() => clearRegistry());

  it('exact #293 repro: two renders separated by clearRegistry() are identical', () => {
    const options = {
      src: './fonts/MyFont.woff2',
      weight: '400',
      display: 'swap',
      variable: '--font-my',
    };

    const first = render(options);
    clearRegistry();
    const second = render(options);

    assert.equal(second.className, first.className);
    assert.equal(second.variable, first.variable);
    assert.equal(second.style.fontFamily, first.style.fontFamily);
    // The server-rendered CSS must contain the class the client will use.
    assert.equal(second.head.includes('.' + first.name + ' {'), true);
    assert.equal(second.head.includes('.' + second.className + ' {'), true);
  });

  it('is order independent: A-then-B equals B-then-A', () => {
    const a = { src: './fonts/A.woff2', weight: '400', variable: '--font-a' };
    const b = { src: './fonts/B.woff2', weight: '700', variable: '--font-b' };

    const aFirst = render(a);
    const bSecond = render(b);

    clearRegistry();

    const bFirst = render(b);
    const aSecond = render(a);

    assert.equal(aSecond.className, aFirst.className);
    assert.equal(bSecond.className, bFirst.className);
    assert.notEqual(aFirst.className, bFirst.className);
  });

  it('is sensitive to every configuration field that affects generated CSS', () => {
    const base = {
      src: './fonts/Base.woff2',
      weight: '400',
      style: 'normal',
      display: 'swap',
      fallback: ['system-ui', 'sans-serif'],
      variable: '--font-base',
      declarations: [],
    };

    const variants = {
      src: { ...base, src: './fonts/Other.woff2' },
      weight: { ...base, weight: '700' },
      style: { ...base, style: 'italic' },
      display: { ...base, display: 'block' },
      fallback: { ...base, fallback: ['Georgia', 'serif'] },
      variable: { ...base, variable: '--font-other' },
      declarations: { ...base, declarations: [{ prop: 'ascent-override', value: '90%' }] },
    };

    const baseClass = render(base).className;

    for (const [field, options] of Object.entries(variants)) {
      clearRegistry();
      const changed = render(options).className;
      assert.notEqual(
        changed,
        baseClass,
        `changing \`${field}\` must produce a distinct className`
      );
    }
  });

  it('normalises multi-source arrays deterministically', () => {
    const options = {
      src: [
        { path: './fonts/Brand-Regular.woff2', weight: '400', style: 'normal' },
        { path: './fonts/Brand-Bold.woff2', weight: '700', style: 'normal' },
        { path: './fonts/Brand-Italic.woff2', weight: '400', style: 'italic' },
      ],
      variable: '--font-brand',
    };

    const first = render(options);
    clearRegistry();
    const second = render(options);
    clearRegistry();
    const third = render(options);

    assert.equal(second.className, first.className);
    assert.equal(third.className, first.className);
    assert.equal(second.style.fontFamily, first.style.fontFamily);
    assert.equal(second.head.includes('.' + first.name + ' {'), true);
  });

  it('treats string src and equivalent single-entry array as the same configuration', () => {
    const fromString = render({ src: './fonts/Same.woff2', weight: '400', style: 'normal' });
    clearRegistry();
    const fromArray = render({
      src: [{ path: './fonts/Same.woff2', weight: '400', style: 'normal' }],
      weight: '400',
      style: 'normal',
    });
    clearRegistry();
    const fromArrayDefaults = render({
      src: [{ path: './fonts/Same.woff2', weight: '700', style: 'italic' }],
    });
    clearRegistry();
    const fromTopLevel = render({
      src: './fonts/Same.woff2',
      weight: '700',
      style: 'italic',
    });

    assert.equal(fromArray.className, fromString.className);
    assert.equal(fromArray.style.fontFamily, fromString.style.fontFamily);
    assert.equal(fromArrayDefaults.className, fromTopLevel.className);
    assert.equal(fromArrayDefaults.style.fontFamily, fromTopLevel.style.fontFamily);
  });

  it('normalises numeric and string weights identically', () => {
    const stringWeight = render({
      src: [{ path: './fonts/Num.woff2', weight: '400', style: 'normal' }],
    });
    clearRegistry();
    const numericPerSource = render({
      src: [{ path: './fonts/Num.woff2', weight: 400, style: 'normal' }],
    });
    clearRegistry();
    const numericTopLevel = render({
      src: './fonts/Num.woff2',
      weight: 400,
      style: 'normal',
    });

    assert.equal(numericPerSource.className, stringWeight.className);
    assert.equal(numericTopLevel.className, stringWeight.className);
  });

  it('registry deduplicates repeat registrations of the same configuration', () => {
    const options = { src: './fonts/Once.woff2', variable: '--font-once' };

    createLocalFont(options);
    createLocalFont(options);
    createLocalFont(options);

    assert.equal(getRegisteredFonts().length, 1);

    // And the style block only carries one copy of the class rule.
    const styleHTML = getFontStyleHTML();
    const occurrences = styleHTML.split('font-family:').length - 1;
    assert.equal(occurrences, 2); // @font-face + class/variable rules, i.e. one entry
  });
});
