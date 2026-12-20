#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const { describe, it } = require('node:test');

const generatePath = path.join(__dirname, '../../dist/metadata/generate.js');

describe('generateMetadataHtml openGraph.book fields (#275)', () => {
  it('emits isbn, release date and one tag per tag', () => {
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
    });

    assert.match(html, /property="og:type" content="book"/);
    assert.match(html, /property="book:isbn" content="9780140328721"/);
    assert.match(html, /property="book:release_date" content="2025-01-02"/);
    assert.match(html, /property="book:tag" content="fiction"/);
    assert.match(html, /property="book:tag" content="paperback"/);
  });

  it('resolves relative author urls against metadataBase', () => {
    const { generateMetadataHtml } = require(generatePath);
    const html = generateMetadataHtml({
      metadataBase: 'https://example.com',
      openGraph: { type: 'book', book: { authors: ['/author', new URL('https://writers.test/lee')] } },
    });

    assert.match(html, /property="book:author" content="https:\/\/example.com\/author"/);
    assert.match(html, /property="book:author" content="https:\/\/writers.test\/lee"/);
  });

  it('accepts a single tag and omits nothing else', () => {
    const { generateMetadataHtml } = require(generatePath);
    const html = generateMetadataHtml({
      openGraph: { type: 'book', book: { tags: 'fiction' } },
    });

    assert.match(html, /property="book:tag" content="fiction"/);
    assert.doesNotMatch(html, /book:isbn/);
    assert.doesNotMatch(html, /book:author/);
  });

  it('emits nothing when the book object is missing', () => {
    const { generateMetadataHtml } = require(generatePath);
    const html = generateMetadataHtml({ openGraph: { type: 'book' } });

    assert.match(html, /property="og:type" content="book"/);
    assert.doesNotMatch(html, /book:isbn|book:tag|book:author/);
  });
});
