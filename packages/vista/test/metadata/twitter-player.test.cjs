#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const { describe, it } = require('node:test');

const generatePath = path.join(__dirname, '../../dist/metadata/generate.js');

function render(metadata) {
  const { generateMetadataHtml } = require(generatePath);
  return generateMetadataHtml(metadata);
}

function count(html, name) {
  const re = new RegExp(`name="${name}"`, 'g');
  return (html.match(re) || []).length;
}

describe('twitter player card (#253)', () => {
  it('emits twitter:player* for a single player descriptor (exact #253 repro)', () => {
    const html = render({
      metadataBase: 'https://example.com',
      twitter: {
        card: 'player',
        title: 'Player card',
        players: {
          playerUrl: 'https://example.com/player.html',
          streamUrl: 'https://example.com/stream.mp4',
          width: 1280,
          height: 720,
        },
      },
    });

    assert.match(html, /name="twitter:card" content="player"/);
    assert.match(html, /name="twitter:player" content="https:\/\/example\.com\/player\.html"/);
    assert.match(html, /name="twitter:player:width" content="1280"/);
    assert.match(html, /name="twitter:player:height" content="720"/);
    assert.match(html, /name="twitter:player:stream" content="https:\/\/example\.com\/stream\.mp4"/);
    assert.equal(count(html, 'twitter:player'), 1);
  });

  it('emits one tag group per descriptor for an array of URL objects', () => {
    const html = render({
      metadataBase: 'https://example.com',
      twitter: {
        card: 'player',
        players: [
          {
            playerUrl: new URL('https://cdn.example.com/a/player.html'),
            streamUrl: new URL('https://cdn.example.com/a/stream.mp4'),
            width: 640,
            height: 360,
          },
          {
            playerUrl: new URL('https://cdn.example.com/b/player.html'),
            streamUrl: new URL('https://cdn.example.com/b/stream.mp4'),
            width: 1280,
            height: 720,
          },
        ],
      },
    });

    assert.equal(count(html, 'twitter:player'), 2);
    assert.equal(count(html, 'twitter:player:width'), 2);
    assert.equal(count(html, 'twitter:player:height'), 2);
    assert.equal(count(html, 'twitter:player:stream'), 2);
    assert.match(html, /content="https:\/\/cdn\.example\.com\/a\/player\.html"/);
    assert.match(html, /content="https:\/\/cdn\.example\.com\/b\/player\.html"/);
    assert.match(html, /content="640"/);
    assert.match(html, /content="1280"/);
  });

  it('resolves relative URLs against metadataBase and escapes attributes', () => {
    const html = render({
      metadataBase: 'https://example.com/base/',
      twitter: {
        card: 'player',
        players: {
          playerUrl: '/player.html?a=1&b="quoted"',
          streamUrl: '/stream.mp4?x=1&y=2',
          width: 480,
          height: 270,
        },
      },
    });

    // URL resolution percent-encodes " as %22, and React escapes & as &amp;.
    assert.match(
      html,
      /name="twitter:player" content="https:\/\/example\.com\/player\.html\?a=1&amp;b=%22quoted%22"/
    );
    assert.match(
      html,
      /name="twitter:player:stream" content="https:\/\/example\.com\/stream\.mp4\?x=1&amp;y=2"/
    );
  });

  it('escapes quotes and omits missing optional fields at runtime', () => {
    const html = render({
      twitter: {
        card: 'player',
        players: {
          playerUrl: '/player.html?a=1&b="quoted"',
          width: 640,
          height: 360,
        },
      },
    });

    assert.match(
      html,
      /name="twitter:player" content="\/player\.html\?a=1&amp;b=&quot;quoted&quot;"/
    );
    assert.equal(count(html, 'twitter:player:stream'), 0);
  });

  it('emits no player tags for an empty players array', () => {
    const html = render({
      twitter: { card: 'player', players: [] },
    });

    assert.match(html, /name="twitter:card" content="player"/);
    assert.equal(count(html, 'twitter:player'), 0);
    assert.equal(count(html, 'twitter:player:width'), 0);
    assert.equal(count(html, 'twitter:player:height'), 0);
    assert.equal(count(html, 'twitter:player:stream'), 0);
  });

  it('emits no player tags for a summary card even with a stray players property', () => {
    const html = render({
      twitter: {
        card: 'summary',
        players: {
          playerUrl: 'https://example.com/player.html',
          streamUrl: 'https://example.com/stream.mp4',
          width: 640,
          height: 360,
        },
      },
    });

    assert.match(html, /name="twitter:card" content="summary"/);
    assert.equal(count(html, 'twitter:player'), 0);
    assert.equal(count(html, 'twitter:player:stream'), 0);
  });
});
