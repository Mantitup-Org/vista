#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const { describe, it } = require('node:test');

const generatePath = path.join(__dirname, '../../dist/metadata/generate.js');

describe('generateMetadataHtml openGraph image secureUrl (#252)', () => {
  it('emits og:image:secure_url right after the matching og:image', () => {
    const { generateMetadataHtml } = require(generatePath);
    const html = generateMetadataHtml({
      openGraph: {
        images: [
          {
            url: 'http://example.org/post.jpg',
            secureUrl: 'https://cdn.example.org/post.jpg',
            width: 1200,
          },
        ],
      },
    });

    assert.match(html, /property="og:image" content="http:\/\/example.org\/post.jpg"/);
    assert.match(html, /property="og:image:secure_url" content="https:\/\/cdn.example.org\/post.jpg"/);
    assert.match(html, /property="og:image:width" content="1200"/);
    assert.ok(
      html.indexOf('og:image:secure_url') > html.indexOf('property="og:image"'),
      'secure_url must follow og:image'
    );
    assert.ok(
      html.indexOf('og:image:secure_url') < html.indexOf('og:image:width'),
      'secure_url must precede og:image:width'
    );
  });

  it('omits secure_url when it is not supplied', () => {
    const { generateMetadataHtml } = require(generatePath);
    const html = generateMetadataHtml({
      openGraph: { images: [{ url: '/post.jpg', width: 800 }] },
    });

    assert.match(html, /property="og:image"/);
    assert.doesNotMatch(html, /og:image:secure_url/);
  });

  it('keeps per-image order for mixed images and URL objects', () => {
    const { generateMetadataHtml } = require(generatePath);
    const html = generateMetadataHtml({
      openGraph: {
        images: [
          '/a.png',
          { url: new URL('https://example.org/b.jpg'), secureUrl: new URL('https://cdn.example.org/b.jpg') },
        ],
      },
    });

    const first = html.indexOf('content="\/a.png"');
    const second = html.indexOf('content="https:\/\/example.org\/b.jpg"');
    const secure = html.indexOf('content="https:\/\/cdn.example.org\/b.jpg"');
    assert.ok(first !== -1 && second !== -1 && secure !== -1);
    assert.ok(first < second, 'images keep their order');
    assert.ok(second < secure, 'secure_url follows its own image');
  });

  it('resolves a relative secureUrl against metadataBase', () => {
    const { generateMetadataHtml } = require(generatePath);
    const html = generateMetadataHtml({
      metadataBase: 'https://example.com',
      openGraph: { images: [{ url: '/post.jpg', secureUrl: '/cdn/post.jpg' }] },
    });

    assert.match(html, /property="og:image:secure_url" content="https:\/\/example.com\/cdn\/post.jpg"/);
  });
});
