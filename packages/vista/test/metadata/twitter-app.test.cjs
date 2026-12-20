#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const { describe, it } = require('node:test');

const generatePath = path.join(__dirname, '../../dist/metadata/generate.js');

describe('generateMetadataHtml twitter app descriptor (#269)', () => {
  it('emits app name, id and url for each platform that has a value', () => {
    const { generateMetadataHtml } = require(generatePath);
    const html = generateMetadataHtml({
      twitter: {
        card: 'app',
        app: {
          name: 'Field Notes',
          id: { iphone: 12345, googleplay: 'org.example.notes' },
          url: { iphone: 'notes://entry/72' },
        },
      },
    });

    assert.match(html, /name="twitter:card" content="app"/);
    assert.match(html, /name="twitter:app:name:iphone" content="Field Notes"/);
    assert.match(html, /name="twitter:app:id:iphone" content="12345"/);
    assert.match(html, /name="twitter:app:url:iphone" content="notes:\/\/entry\/72"/);
    assert.match(html, /name="twitter:app:name:googleplay" content="Field Notes"/);
    assert.match(html, /name="twitter:app:id:googleplay" content="org.example.notes"/);
    assert.doesNotMatch(html, /twitter:app:(name|id|url):ipad/);
  });

  it('keeps numeric ids as strings and skips platforms without id or url', () => {
    const { generateMetadataHtml } = require(generatePath);
    const html = generateMetadataHtml({
      twitter: {
        card: 'app',
        app: { id: { ipad: 987654 } },
      },
    });

    assert.match(html, /name="twitter:app:id:ipad" content="987654"/);
    assert.doesNotMatch(html, /twitter:app:name:/);
    assert.doesNotMatch(html, /twitter:app:id:iphone/);
    assert.doesNotMatch(html, /twitter:app:id:googleplay/);
  });

  it('resolves relative app urls against metadataBase', () => {
    const { generateMetadataHtml } = require(generatePath);
    const html = generateMetadataHtml({
      metadataBase: 'https://example.com',
      twitter: {
        card: 'app',
        app: {
          name: 'Docs',
          id: { googleplay: 'org.example.docs' },
          url: { googleplay: '/open' },
        },
      },
    });

    assert.match(html, /name="twitter:app:url:googleplay" content="https:\/\/example.com\/open"/);
  });

  it('does not emit app tags for non-app cards', () => {
    const { generateMetadataHtml } = require(generatePath);
    const html = generateMetadataHtml({
      twitter: { card: 'summary_large_image', title: 'Plain' },
    });

    assert.match(html, /name="twitter:card" content="summary_large_image"/);
    assert.doesNotMatch(html, /twitter:app:/);
  });
});
