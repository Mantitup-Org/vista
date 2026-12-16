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

  it('emits og:image:secure_url in structured Open Graph order when secureUrl is supplied (#252)', () => {
    const { generateMetadataHtml } = require(generatePath);

    // 1. Absolute secureUrl immediately follows og:image before width
    const exactHtml = generateMetadataHtml({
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
    assert.equal(
      exactHtml,
      '<meta property="og:type" content="website"/>' +
        '<meta property="og:image" content="http://example.org/post.jpg"/>' +
        '<meta property="og:image:secure_url" content="https://cdn.example.org/post.jpg"/>' +
        '<meta property="og:image:width" content="1200"/>'
    );

    // 2. Relative secureUrl resolved against metadataBase with HTML attribute escaping
    const relativeHtml = generateMetadataHtml({
      metadataBase: 'https://cdn.example.org',
      openGraph: {
        images: [
          {
            url: 'http://example.org/post.jpg',
            secureUrl: '/media/post.jpg?w=1200&fit=crop',
          },
        ],
      },
    });
    assert.match(
      relativeHtml,
      /<meta property="og:image" content="http:\/\/example\.org\/post\.jpg"\/><meta property="og:image:secure_url" content="https:\/\/cdn\.example\.org\/media\/post\.jpg\?w=1200&amp;fit=crop"\/>/
    );

    // 3. Mixed images (string, OpenGraphImage with URL object secureUrl, unset secureUrl, URL object)
    const mixedHtml = generateMetadataHtml({
      metadataBase: 'https://example.org',
      openGraph: {
        images: [
          '/first.jpg',
          {
            url: 'http://example.org/second.jpg',
            secureUrl: new URL('https://cdn.example.org/second.jpg'),
            width: 800,
          },
          {
            url: 'https://example.org/third.jpg',
            alt: 'No secureUrl',
          },
          new URL('https://example.org/fourth.jpg'),
        ],
      },
    });
    const ogTags = [...mixedHtml.matchAll(/property="(og:image(?::[a-z_]+)?)" content="([^"]*)"/g)].map(
      (m) => `${m[1]}=${m[2]}`
    );
    assert.deepEqual(ogTags, [
      'og:image=https://example.org/first.jpg',
      'og:image=http://example.org/second.jpg',
      'og:image:secure_url=https://cdn.example.org/second.jpg',
      'og:image:width=800',
      'og:image=https://example.org/third.jpg',
      'og:image:alt=No secureUrl',
      'og:image=https://example.org/fourth.jpg',
    ]);
  });
});
