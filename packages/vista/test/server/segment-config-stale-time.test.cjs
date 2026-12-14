#!/usr/bin/env node

const assert = require('node:assert/strict');
const { test } = require('node:test');

const { parseSegmentConfig, mergeSegmentConfigs } = require('../../dist/server/segment-config.js');

test('staleTime is parsed as whole seconds', () => {
  const { config, issues } = parseSegmentConfig('export const staleTime = 0;', 'page.tsx');
  assert.deepEqual(issues, []);
  assert.equal(config.staleTime, 0);
});

test('an invalid staleTime is reported', () => {
  const { config, issues } = parseSegmentConfig("export const staleTime = '30s';", 'page.tsx');
  assert.equal(config.staleTime, undefined);
  assert.equal(issues.length, 1);
  assert.equal(issues[0].exportName, 'staleTime');
});

test('the deepest segment staleTime wins', () => {
  const merged = mergeSegmentConfigs([
    { absolutePath: 'layout.tsx', segmentConfig: { staleTime: 120 } },
    { absolutePath: 'page.tsx', segmentConfig: { staleTime: 0 } },
  ]);
  assert.equal(merged.staleTime, 0);
});
