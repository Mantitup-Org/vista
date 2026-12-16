#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const { describe, it } = require('node:test');

const routesPath = path.join(__dirname, '../../dist/metadata/routes.js');

describe('metadata route helpers', () => {
  it('serializes robots.txt and sitemap.xml', () => {
    const { serializeRobots, serializeSitemap, robots, sitemap, manifest } = require(routesPath);

    const robotsBody = serializeRobots({
      rules: { userAgent: '*', allow: '/', disallow: '/private' },
      sitemap: 'https://example.com/sitemap.xml',
      host: 'example.com',
    });
    assert.match(robotsBody, /User-agent: \*/);
    assert.match(robotsBody, /Allow: \//);
    assert.match(robotsBody, /Disallow: \/private/);
    assert.match(robotsBody, /Sitemap: https:\/\/example.com\/sitemap.xml/);

    const xml = serializeSitemap([
      { url: 'https://example.com', lastModified: '2026-01-01', changeFrequency: 'weekly', priority: 1 },
    ]);
    assert.match(xml, /<loc>https:\/\/example.com<\/loc>/);
    assert.match(xml, /<changefreq>weekly<\/changefreq>/);

    assert.equal(robots({ rules: { userAgent: '*', allow: '/' } }).headers.get('content-type'), 'text/plain; charset=utf-8');
    assert.equal(sitemap([{ url: 'https://example.com' }]).headers.get('content-type'), 'application/xml; charset=utf-8');
    assert.equal(manifest({ name: 'App' }).headers.get('content-type'), 'application/manifest+json; charset=utf-8');
  });

  it('serializes SitemapEntry.videos with XML escaping while leaving image-only output unchanged (#229)', async () => {
    const { serializeSitemap, metadataRouteToResponse } = require(routesPath);

    const imageOnlyEntry = {
      url: 'https://example.org/lesson',
      images: ['https://example.org/cover.jpg'],
    };
    const imageOnlyXml = await metadataRouteToResponse('sitemap', [imageOnlyEntry]).text();
    assert.equal(
      imageOnlyXml,
      '<?xml version="1.0" encoding="UTF-8"?>\n' +
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">' +
        '<url><loc>https://example.org/lesson</loc><image:image><image:loc>https://example.org/cover.jpg</image:loc></image:image></url>' +
        '</urlset>'
    );

    const withTwoVideosXml = serializeSitemap([
      {
        ...imageOnlyEntry,
        videos: [
          {
            title: 'A & B <Intro>',
            description: 'Lesson "one" & setup',
            thumbnail_loc: 'https://example.org/cover.jpg?v=1&s=2',
            content_loc: 'https://cdn.example.org/lesson-1.mp4',
            duration: 185,
            tag: ['vista', 'ssr & xml'],
          },
          {
            title: 'Part 2',
            description: 'Deep dive',
            thumbnail_loc: 'https://example.org/cover-2.jpg',
            player_loc: 'https://player.example.org/embed/2',
            family_friendly: true,
          },
        ],
      },
    ]);

    assert.notEqual(withTwoVideosXml, imageOnlyXml);
    assert.match(withTwoVideosXml, /xmlns:video="http:\/\/www\.google\.com\/schemas\/sitemap-video\/1\.1"/);
    assert.match(withTwoVideosXml, /<image:image><image:loc>https:\/\/example\.org\/cover\.jpg<\/image:loc><\/image:image>/);
    assert.equal((withTwoVideosXml.match(/<video:video>/g) || []).length, 2);
    assert.match(withTwoVideosXml, /<video:title>A &amp; B &lt;Intro&gt;<\/video:title>/);
    assert.match(withTwoVideosXml, /<video:description>Lesson &quot;one&quot; &amp; setup<\/video:description>/);
    assert.match(withTwoVideosXml, /<video:thumbnail_loc>https:\/\/example\.org\/cover\.jpg\?v=1&amp;s=2<\/video:thumbnail_loc>/);
    assert.match(withTwoVideosXml, /<video:content_loc>https:\/\/cdn\.example\.org\/lesson-1\.mp4<\/video:content_loc>/);
    assert.match(withTwoVideosXml, /<video:duration>185<\/video:duration>/);
    assert.match(withTwoVideosXml, /<video:tag>ssr &amp; xml<\/video:tag>/);
    assert.match(withTwoVideosXml, /<video:player_loc>https:\/\/player\.example\.org\/embed\/2<\/video:player_loc>/);
    assert.match(withTwoVideosXml, /<video:family_friendly>yes<\/video:family_friendly>/);

    const edgeXml = serializeSitemap([
      {
        url: 'https://example.org/invalid-video-and-date',
        lastModified: new Date('not-a-valid-date'),
        videos: [
          {
            title: 'Missing locators',
            description: 'Should be omitted rather than emitting invalid Google video entry',
            thumbnail_loc: 'https://example.org/thumb.jpg',
          },
        ],
      },
    ]);
    assert.doesNotMatch(edgeXml, /<lastmod>/);
    assert.doesNotMatch(edgeXml, /<video:video>/);
    assert.doesNotMatch(edgeXml, /xmlns:video=/);
  });
});
