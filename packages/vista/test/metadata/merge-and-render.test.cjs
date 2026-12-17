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

  it('emits openGraph.profile fields for a profile page (#268)', () => {
    const { generateMetadataHtml } = require(generatePath);
    const html = generateMetadataHtml({
      openGraph: {
        type: 'profile',
        profile: {
          firstName: 'Ada',
          lastName: 'Lovelace',
          username: 'ada',
          gender: 'female',
        },
      },
    });
    assert.match(html, /<meta property="og:type" content="profile"\/>/);
    assert.match(html, /<meta property="profile:first_name" content="Ada"\/>/);
    assert.match(html, /<meta property="profile:last_name" content="Lovelace"\/>/);
    assert.match(html, /<meta property="profile:username" content="ada"\/>/);
    assert.match(html, /<meta property="profile:gender" content="female"\/>/);
  });

  it('omits unset openGraph.profile fields and escapes values (#268)', () => {
    const { generateMetadataHtml } = require(generatePath);
    const html = generateMetadataHtml({
      openGraph: { type: 'profile', profile: { username: 'a&b<c>' } },
    });
    assert.match(html, /<meta property="profile:username" content="a&amp;b&lt;c&gt;"\/>/);
    assert.doesNotMatch(html, /profile:first_name|profile:last_name|profile:gender/);

    // Non-profile pages never emit profile tags even if a stray object is present.
    const websiteHtml = generateMetadataHtml({
      openGraph: { type: 'website', profile: { username: 'ada' } },
    });
    assert.doesNotMatch(websiteHtml, /profile:username/);
  });
});
