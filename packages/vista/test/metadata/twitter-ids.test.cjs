#!/usr/bin/env node
'use strict';

// Regression tests for Mantitup-Org/vista#279:
// SSR ignored `twitter.siteId` / `twitter.creatorId` even when the
// `site` / `creator` handles rendered correctly.

const assert = require('node:assert/strict');
const path = require('node:path');
const { describe, it } = require('node:test');

const generatePath = path.join(__dirname, '../../dist/metadata/generate.js');

const { generateMetadataHtml } = require(generatePath);

function render(twitter) {
  return generateMetadataHtml({ twitter });
}

function attr(html, name) {
  const re = new RegExp(`<meta[^>]*name="${name}"[^>]*>`);
  const m = html.match(re);
  return m ? m[0] : null;
}

describe('twitter site/creator numeric ids (#279)', () => {
  it('emits siteId and creatorId from the exact issue repro', () => {
    const siteId = '9007199254740993'; // 2^53 + 1, not representable as a Number
    const creatorId = '9007199254740995'; // 2^53 + 3
    const html = render({
      card: 'summary_large_image',
      site: '@vista',
      siteId,
      creator: '@creator',
      creatorId,
      title: 'Vista',
    });

    const siteTag = attr(html, 'twitter:site:id');
    const creatorTag = attr(html, 'twitter:creator:id');

    assert.ok(siteTag, 'twitter:site:id must be rendered');
    assert.ok(creatorTag, 'twitter:creator:id must be rendered');

    assert.match(siteTag, /content="9007199254740993"/);
    assert.match(creatorTag, /content="9007199254740995"/);

    // String precision survives the round-trip (Number() would yield ...992).
    assert.notEqual(String(Number(siteId)), siteId);
    assert.notEqual(String(Number(creatorId)), creatorId);
    assert.notEqual(siteId, creatorId);

    // Ordering: ids sit immediately after their handle tag.
    assert.ok(html.indexOf('twitter:site:id') > html.indexOf('name="twitter:site"'));
    assert.ok(html.indexOf('twitter:site:id') < html.indexOf('name="twitter:creator"'));
    assert.ok(html.indexOf('twitter:creator:id') > html.indexOf('name="twitter:creator"'));
    assert.ok(html.indexOf('twitter:creator:id') < html.indexOf('name="twitter:title"'));

    // Handles still render.
    assert.match(html, /name="twitter:site" content="@vista"/);
    assert.match(html, /name="twitter:creator" content="@creator"/);
  });

  it('renders siteId alone without a site handle', () => {
    const html = render({ card: 'summary', siteId: '12345' });
    assert.match(html, /name="twitter:site:id" content="12345"/);
    assert.equal(attr(html, 'twitter:site'), null);
    assert.equal(attr(html, 'twitter:creator:id'), null);
    assert.equal(attr(html, 'twitter:creator'), null);
  });

  it('renders creatorId alone without a creator handle', () => {
    const html = render({ card: 'summary', creatorId: '67890' });
    assert.match(html, /name="twitter:creator:id" content="67890"/);
    assert.equal(attr(html, 'twitter:creator'), null);
    assert.equal(attr(html, 'twitter:site:id'), null);
    assert.equal(attr(html, 'twitter:site'), null);
  });

  it('renders ids alongside both handles', () => {
    const html = render({
      card: 'summary',
      site: '@a',
      siteId: '1',
      creator: '@b',
      creatorId: '2',
    });
    assert.match(html, /name="twitter:site" content="@a"/);
    assert.match(html, /name="twitter:site:id" content="1"/);
    assert.match(html, /name="twitter:creator" content="@b"/);
    assert.match(html, /name="twitter:creator:id" content="2"/);
  });

  it('keeps ids for summary_large_image cards', () => {
    const html = render({
      card: 'summary_large_image',
      site: '@vista',
      siteId: '9007199254740993',
      creator: '@vista',
      creatorId: '9007199254740995',
      images: 'https://example.com/og.png',
    });
    assert.match(html, /name="twitter:card" content="summary_large_image"/);
    assert.match(html, /name="twitter:site:id" content="9007199254740993"/);
    assert.match(html, /name="twitter:creator:id" content="9007199254740995"/);
  });

  it('keeps ids for player cards', () => {
    const html = render({
      card: 'player',
      site: '@vista',
      siteId: '42',
      creator: '@creator',
      creatorId: '43',
      players: {
        playerUrl: 'https://example.com/player.html',
        streamUrl: 'https://example.com/stream.mp4',
        width: 1280,
        height: 720,
      },
    });
    assert.match(html, /name="twitter:card" content="player"/);
    assert.match(html, /name="twitter:site:id" content="42"/);
    assert.match(html, /name="twitter:creator:id" content="43"/);
  });

  it('keeps ids for app cards', () => {
    const html = render({
      card: 'app',
      site: '@vista',
      siteId: '7',
      creator: '@creator',
      creatorId: '8',
      app: { id: { iphone: '307234133' }, name: 'Vista' },
    });
    assert.match(html, /name="twitter:card" content="app"/);
    assert.match(html, /name="twitter:site:id" content="7"/);
    assert.match(html, /name="twitter:creator:id" content="8"/);
  });

  it('omits ids when undefined', () => {
    const html = render({
      card: 'summary',
      site: '@vista',
      creator: '@creator',
      siteId: undefined,
      creatorId: undefined,
    });
    assert.equal(attr(html, 'twitter:site:id'), null);
    assert.equal(attr(html, 'twitter:creator:id'), null);
    assert.match(html, /name="twitter:site" content="@vista"/);
    assert.match(html, /name="twitter:creator" content="@creator"/);
  });

  it('omits ids when empty strings', () => {
    const html = render({ card: 'summary', siteId: '', creatorId: '' });
    assert.equal(attr(html, 'twitter:site:id'), null);
    assert.equal(attr(html, 'twitter:creator:id'), null);
    assert.doesNotMatch(html, /twitter:site:id/);
    assert.doesNotMatch(html, /twitter:creator:id/);
  });

  it('omits ids when keys are absent entirely', () => {
    const html = render({ card: 'summary', title: 'Hello' });
    assert.doesNotMatch(html, /twitter:site:id/);
    assert.doesNotMatch(html, /twitter:creator:id/);
  });

  it('renders nothing twitter-wise when twitter is missing', () => {
    const html = generateMetadataHtml({ title: 'Hello' });
    assert.doesNotMatch(html, /twitter:/);
  });
});
