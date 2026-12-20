#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const { describe, it } = require('node:test');

const generatePath = path.join(__dirname, '../../dist/metadata/generate.js');

describe('generateMetadataHtml article authors and expirationTime (#247)', () => {
  it('emits expiration_time and resolves relative author urls against metadataBase', () => {
    const { generateMetadataHtml } = require(generatePath);
    const html = generateMetadataHtml({
      metadataBase: 'https://example.test',
      openGraph: {
        type: 'article',
        article: {
          authors: ['/authors/alex', new URL('https://writers.test/lee')],
          expirationTime: '2027-01-02T00:00:00Z',
          publishedTime: '2026-12-01T10:00:00Z',
          tags: ['a', 'b'],
        },
      },
    });

    assert.match(html, /property="article:published_time" content="2026-12-01T10:00:00Z"/);
    assert.match(html, /property="article:expiration_time" content="2027-01-02T00:00:00Z"/);
    assert.match(html, /property="article:author" content="https:\/\/example.test\/authors\/alex"/);
    assert.match(html, /property="article:author" content="https:\/\/writers.test\/lee"/);
    assert.match(html, /property="article:tag" content="a"/);
  });

  it('accepts a single author string', () => {
    const { generateMetadataHtml } = require(generatePath);
    const html = generateMetadataHtml({
      openGraph: { type: 'article', article: { authors: 'https://writers.test/lee' } },
    });

    assert.match(html, /property="article:author" content="https:\/\/writers.test\/lee"/);
  });

  it('emits neither field when absent or null', () => {
    const { generateMetadataHtml } = require(generatePath);
    const html = generateMetadataHtml({
      openGraph: { type: 'article', article: { authors: null, publishedTime: '2026-12-01T10:00:00Z' } },
    });

    assert.match(html, /article:published_time/);
    assert.doesNotMatch(html, /article:author/);
    assert.doesNotMatch(html, /article:expiration_time/);
  });

  it('leaves website output unchanged', () => {
    const { generateMetadataHtml } = require(generatePath);
    const html = generateMetadataHtml({ openGraph: { type: 'website', title: 'Home' } });

    assert.match(html, /property="og:title" content="Home"/);
    assert.doesNotMatch(html, /article:/);
  });
});
