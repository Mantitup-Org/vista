#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const { describe, it } = require('node:test');

const mergePath = path.join(__dirname, '../../dist/metadata/merge.js');
const generatePath = path.join(__dirname, '../../dist/metadata/generate.js');

describe('deepMergeMetadata', () => {
  it('deep-merges openGraph and inherits title template', () => {
    const { deepMergeMetadata } = require(mergePath);
    const parent = {
      title: { default: 'Vista', template: '%s | Vista' },
      openGraph: { siteName: 'Vista', type: 'website' },
      robots: { index: true, follow: true },
    };
    const child = {
      title: 'Docs',
      description: 'Guide',
      openGraph: { title: 'Docs', images: '/og.png' },
      robots: { googleBot: { index: true, 'max-snippet': -1 } },
    };
    const merged = deepMergeMetadata(parent, child);
    assert.equal(merged.title.default, 'Docs');
    assert.equal(merged.title.template, '%s | Vista');
    assert.equal(merged.openGraph.siteName, 'Vista');
    assert.equal(merged.openGraph.title, 'Docs');
    assert.equal(merged.robots.index, true);
    assert.equal(merged.robots.googleBot['max-snippet'], -1);
  });
});

describe('generateMetadataHtml', () => {
  it('emits other, object googleBot, and theme-color', () => {
    const { generateMetadataHtml } = require(generatePath);
    const html = generateMetadataHtml({
      title: { default: 'Home', template: '%s | Vista' },
      description: 'Hello',
      robots: {
        index: true,
        follow: true,
        googleBot: { index: true, follow: true, 'max-image-preview': 'large' },
      },
      other: { 'theme-color': '#111111' },
      appleWebApp: { capable: true, title: 'Vista' },
      formatDetection: { telephone: false },
      alternates: { canonical: '/docs' },
      metadataBase: 'https://example.com',
    });
    // title.default is used as-is, not formatted by template (#171)
    assert.match(html, /<title>Home<\/title>/);
    assert.match(html, /name="description" content="Hello"/);
    assert.match(html, /name="googlebot"[^>]*max-image-preview:large/);
    assert.match(html, /name="theme-color" content="#111111"/);
    assert.match(html, /name="apple-mobile-web-app-capable" content="yes"/);
    assert.match(html, /name="format-detection" content="telephone=no"/);
    assert.match(html, /rel="canonical" href="https:\/\/example.com\/docs"/);
  });

  it('formats child page string title with parent template', () => {
    const { generateMetadataHtml } = require(generatePath);
    const html = generateMetadataHtml(
      { title: 'Docs' },
      '%s | Vista'
    );
    assert.match(html, /<title>Docs \| Vista<\/title>/);
  });
});

describe('openGraph book properties (#275)', () => {
  it('emits book:isbn, book:author, book:release_date and one book:tag per tag', () => {
    const { generateMetadataHtml } = require(generatePath);
    const html = generateMetadataHtml({
      openGraph: {
        type: 'book',
        book: {
          isbn: '9780140328721',
          authors: '/author',
          releaseDate: '2025-01-02',
          tags: ['fiction', 'paperback'],
        },
      },
      metadataBase: 'https://example.com',
    });
    assert.match(html, /property="og:type" content="book"/);
    assert.match(html, /property="book:isbn" content="9780140328721"/);
    assert.match(html, /property="book:author" content="https:\/\/example.com\/author"/);
    assert.match(html, /property="book:release_date" content="2025-01-02"/);
    assert.match(html, /property="book:tag" content="fiction"/);
    assert.match(html, /property="book:tag" content="paperback"/);
  });

  it('keeps absolute author URLs and emits every author', () => {
    const { generateMetadataHtml } = require(generatePath);
    const html = generateMetadataHtml({
      openGraph: {
        type: 'book',
        book: { authors: ['https://a.example.com/one', '/two'] },
      },
      metadataBase: 'https://example.com',
    });
    assert.match(html, /property="book:author" content="https:\/\/a.example.com\/one"/);
    assert.match(html, /property="book:author" content="https:\/\/example.com\/two"/);
    assert.equal((html.match(/property="book:author"/g) || []).length, 2);
  });

  it('emits no book properties when the book object is empty', () => {
    const { generateMetadataHtml } = require(generatePath);
    const html = generateMetadataHtml({ openGraph: { type: 'book', book: {} } });
    assert.match(html, /property="og:type" content="book"/);
    assert.doesNotMatch(html, /property="book:/);
  });
});
