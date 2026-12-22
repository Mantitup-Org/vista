#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const { describe, it } = require('node:test');

const generatePath = path.join(__dirname, '../../dist/metadata/generate.js');
const { generateMetadataHtml } = require(generatePath);

// Collect every <link rel="apple-touch-startup-image" ...> tag in the output.
function startupImageTags(html) {
  return html.match(/<link[^>]*rel="apple-touch-startup-image"[^>]*>/g) || [];
}

describe('appleWebApp.startupImage (#274)', () => {
  it('emits a link for a single string startupImage', () => {
    const html = generateMetadataHtml({
      appleWebApp: { capable: true, startupImage: '/splash.png' },
    });
    const tags = startupImageTags(html);
    assert.equal(tags.length, 1, `expected 1 startup-image link in ${html}`);
    assert.match(tags[0], /href="\/splash\.png"/);
    assert.doesNotMatch(tags[0], /media=/);
  });

  it('emits a link with media for a single object startupImage', () => {
    const html = generateMetadataHtml({
      appleWebApp: {
        capable: true,
        startupImage: { url: '/portrait.png', media: '(orientation: portrait)' },
      },
    });
    const tags = startupImageTags(html);
    assert.equal(tags.length, 1, `expected 1 startup-image link in ${html}`);
    assert.match(tags[0], /href="\/portrait\.png"/);
    assert.match(tags[0], /media="\(orientation: portrait\)"/);
  });

  it('emits every entry of a mixed string/object array', () => {
    const html = generateMetadataHtml({
      appleWebApp: {
        capable: true,
        startupImage: [
          '/splash.png',
          { url: '/landscape.png', media: '(orientation: landscape)' },
        ],
      },
    });
    const tags = startupImageTags(html);
    assert.equal(tags.length, 2, `expected 2 startup-image links in ${html}`);
    assert.match(tags[0], /href="\/splash\.png"/);
    assert.doesNotMatch(tags[0], /media=/);
    assert.match(tags[1], /href="\/landscape\.png"/);
    assert.match(tags[1], /media="\(orientation: landscape\)"/);
  });

  it('resolves relative startupImage URLs against metadataBase', () => {
    const html = generateMetadataHtml({
      metadataBase: 'https://example.com',
      appleWebApp: {
        capable: true,
        startupImage: [
          '/splash.png',
          { url: 'screens/portrait.png', media: '(orientation: portrait)' },
        ],
      },
    });
    const tags = startupImageTags(html);
    assert.equal(tags.length, 2, `expected 2 startup-image links in ${html}`);
    assert.match(tags[0], /href="https:\/\/example\.com\/splash\.png"/);
    assert.match(tags[1], /href="https:\/\/example\.com\/screens\/portrait\.png"/);
    assert.match(tags[1], /media="\(orientation: portrait\)"/);
  });

  it('preserves already-absolute startupImage URLs', () => {
    const html = generateMetadataHtml({
      metadataBase: 'https://example.com',
      appleWebApp: {
        capable: true,
        startupImage: ['https://cdn.example.net/splash.png'],
      },
    });
    const tags = startupImageTags(html);
    assert.equal(tags.length, 1, `expected 1 startup-image link in ${html}`);
    assert.match(tags[0], /href="https:\/\/cdn\.example\.net\/splash\.png"/);
  });

  it('emits no startup-image links when startupImage is absent (appleWebApp: true)', () => {
    const html = generateMetadataHtml({ appleWebApp: true });
    assert.match(html, /name="apple-mobile-web-app-capable" content="yes"/);
    assert.equal(startupImageTags(html).length, 0, `unexpected startup-image link in ${html}`);
  });

  it('emits no startup-image links when startupImage is absent (object form)', () => {
    const html = generateMetadataHtml({ appleWebApp: { capable: true, title: 'Demo' } });
    assert.match(html, /name="apple-mobile-web-app-capable" content="yes"/);
    assert.match(html, /name="apple-mobile-web-app-title" content="Demo"/);
    assert.equal(startupImageTags(html).length, 0, `unexpected startup-image link in ${html}`);
  });
});
