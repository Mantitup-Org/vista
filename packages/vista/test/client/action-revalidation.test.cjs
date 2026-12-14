#!/usr/bin/env node

const assert = require('node:assert/strict');
const { test } = require('node:test');

const { getActionRevalidation } = require('../../dist/client/action-revalidation.js');

const response = (ok, headers = {}) => ({
  ok,
  headers: new Map(Object.entries(headers)),
});

test('a successful action revalidates by default', () => {
  assert.deepEqual(getActionRevalidation(response(true)), { revalidate: true, paths: [], tags: [] });
});

test('skipRevalidation() opts out', () => {
  assert.equal(getActionRevalidation(response(true, { 'x-vista-revalidate': '0' })).revalidate, false);
});

test('an explicit revalidateTag/revalidatePath overrides skipRevalidation()', () => {
  const result = getActionRevalidation(
    response(true, {
      'x-vista-revalidate': '0',
      'x-vista-revalidated-tags': JSON.stringify(['orders']),
    })
  );
  assert.equal(result.revalidate, true);
  assert.deepEqual(result.tags, ['orders']);
});

test('a failed action does not revalidate', () => {
  assert.equal(getActionRevalidation(response(false)).revalidate, false);
});

test('malformed revalidation headers are ignored', () => {
  const result = getActionRevalidation(response(true, { 'x-vista-revalidated-paths': 'not-json' }));
  assert.deepEqual(result.paths, []);
  assert.equal(result.revalidate, true);
});
