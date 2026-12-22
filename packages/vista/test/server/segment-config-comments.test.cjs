#!/usr/bin/env node

// Regression tests for Mantitup-Org/vista#277: a commented-out segment config
// export used to win over the active one because comment stripping only trimmed
// leading comments and left `// export const revalidate = 60;` mid-file intact.

const assert = require('node:assert/strict');
const { test } = require('node:test');

const {
  parseSegmentConfig,
  getSegmentConfigExportNames,
  hasUseClientDirective,
  hasUseServerDirective,
} = require('../../dist/server/segment-config.js');

test('#277: a commented-out revalidate does not shadow the active export', () => {
  const source = [
    "import React from 'react'",
    '// export const revalidate = 3600;',
    'export const revalidate = 0;',
    'export default function Page() { return null }',
  ].join('\n');

  const { config, issues } = parseSegmentConfig(source, 'page.tsx');
  assert.equal(config.revalidate, 0);
  assert.deepEqual(issues, []);
});

test('a block-commented export does not shadow the active export', () => {
  const source = ['/* export const revalidate = 60; */', 'export const revalidate = 300;'].join('\n');

  const { config, issues } = parseSegmentConfig(source, 'page.tsx');
  assert.equal(config.revalidate, 300);
  assert.deepEqual(issues, []);
});

test('a fully commented-out export is not reported as an export', () => {
  const source = '// export const revalidate = 60;\n';

  const { config, issues } = parseSegmentConfig(source, 'page.tsx');
  assert.equal(config.revalidate, undefined);
  assert.deepEqual(issues, []);
  assert.deepEqual(getSegmentConfigExportNames(source), []);
});

test('trailing line comments are ignored', () => {
  for (const source of [
    'export const revalidate = 300; // 5 min',
    'export const revalidate = 300 // 5 min',
  ]) {
    const { config, issues } = parseSegmentConfig(source, 'page.tsx');
    assert.equal(config.revalidate, 300, `failed for: ${source}`);
    assert.deepEqual(issues, [], `failed for: ${source}`);
  }
});

test('trailing block comments are ignored', () => {
  const source = "export const dynamic = 'force-dynamic' /* override */";

  const { config, issues } = parseSegmentConfig(source, 'page.tsx');
  assert.equal(config.dynamic, 'force-dynamic');
  assert.deepEqual(issues, []);
});

test('comment markers inside string literals are not treated as comments', () => {
  const source = [
    "const url = 'https://example.com';",
    'const other = "/* not a comment */";',
    'export const revalidate = 120;',
  ].join('\n');

  const { config, issues } = parseSegmentConfig(source, 'page.tsx');
  assert.equal(config.revalidate, 120);
  assert.deepEqual(issues, []);

  // The URL literal itself must survive untouched when it is the export value.
  const urlExport = "export const preferredRegion = 'https://example.com';\n";
  assert.deepEqual(getSegmentConfigExportNames(urlExport), ['preferredRegion']);
  const parsedUrl = parseSegmentConfig(urlExport, 'page.tsx');
  assert.equal(parsedUrl.config.preferredRegion, 'https://example.com');
  assert.deepEqual(parsedUrl.issues, []);
});

test('template literals with // and /* are preserved', () => {
  const source = [
    'const template = `https://example.com /* keep */ // keep`;',
    'export const revalidate = 45;',
  ].join('\n');

  const { config, issues } = parseSegmentConfig(source, 'page.tsx');
  assert.equal(config.revalidate, 45);
  assert.deepEqual(issues, []);
});

test('unterminated block comments do not throw', () => {
  const { config, issues } = parseSegmentConfig('/* export const revalidate = 60;\n', 'page.tsx');
  assert.equal(config.revalidate, undefined);
  assert.deepEqual(issues, []);
  assert.deepEqual(getSegmentConfigExportNames('/* export const revalidate = 60;\n'), []);
});

test('use client / use server directives still detected after leading comments', () => {
  const clientSource = [
    '// leading line comment',
    '/* leading block',
    '   comment */',
    "'use client';",
    '',
    'export default function Page() { return null }',
  ].join('\n');
  assert.equal(hasUseClientDirective(clientSource), true);

  const serverSource = [
    '// leading line comment',
    '/* leading block comment */',
    '"use server";',
    'export async function action() {}',
  ].join('\n');
  assert.equal(hasUseServerDirective(serverSource), true);
});

test('multiple semicolon-separated exports on one line are all parsed', () => {
  const source = 'export const maxDuration = 5; export const revalidate = 0;';

  const { config, issues } = parseSegmentConfig(source, 'page.tsx');
  assert.equal(config.maxDuration, 5);
  assert.equal(config.revalidate, 0);
  assert.deepEqual(issues, []);
  assert.deepEqual(getSegmentConfigExportNames(source), ['revalidate', 'maxDuration']);
});

test('export-like string with semicolon does not shadow active export or trigger false positive', () => {
  const withActive = [
    "const example = '; export const revalidate = 10';",
    'export const revalidate = 60;',
  ].join('\n');
  const activeResult = parseSegmentConfig(withActive, 'page.tsx');
  assert.equal(activeResult.config.revalidate, 60);
  assert.deepEqual(activeResult.issues, []);

  const stringOnly = "const example = '; export const revalidate = 10';\n";
  const onlyResult = parseSegmentConfig(stringOnly, 'page.tsx');
  assert.equal(onlyResult.config.revalidate, undefined);
  assert.deepEqual(onlyResult.issues, []);
  assert.deepEqual(getSegmentConfigExportNames(stringOnly), []);
});

test('export-like multi-line template literal does not shadow active export', () => {
  const source = [
    'const doc = `',
    'export const revalidate = 10',
    '`;',
    'export const revalidate = 60;',
  ].join('\n');

  const { config, issues } = parseSegmentConfig(source, 'page.tsx');
  assert.equal(config.revalidate, 60);
  assert.deepEqual(issues, []);
});
