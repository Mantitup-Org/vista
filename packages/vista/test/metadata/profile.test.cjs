#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const { describe, it } = require('node:test');

const generatePath = path.join(__dirname, '../../dist/metadata/generate.js');

describe('generateMetadataHtml openGraph.profile fields (#268)', () => {
  it('emits all four profile fields for og:type=profile', () => {
    const { generateMetadataHtml } = require(generatePath);
    const html = generateMetadataHtml({
      openGraph: {
        type: 'profile',
        profile: { firstName: 'Ada', lastName: 'Lovelace', username: 'ada', gender: 'female' },
      },
    });

    assert.match(html, /property="og:type" content="profile"/);
    assert.match(html, /property="profile:first_name" content="Ada"/);
    assert.match(html, /property="profile:last_name" content="Lovelace"/);
    assert.match(html, /property="profile:username" content="ada"/);
    assert.match(html, /property="profile:gender" content="female"/);
  });

  it('emits only the fields that are supplied', () => {
    const { generateMetadataHtml } = require(generatePath);
    const html = generateMetadataHtml({
      openGraph: { type: 'profile', profile: { username: 'ada' } },
    });

    assert.match(html, /property="profile:username" content="ada"/);
    assert.doesNotMatch(html, /profile:first_name/);
    assert.doesNotMatch(html, /profile:last_name/);
    assert.doesNotMatch(html, /profile:gender/);
  });

  it('emits nothing when the profile object is missing', () => {
    const { generateMetadataHtml } = require(generatePath);
    const html = generateMetadataHtml({ openGraph: { type: 'profile' } });

    assert.match(html, /property="og:type" content="profile"/);
    assert.doesNotMatch(html, /profile:first_name|profile:username/);
  });

  it('leaves website output unchanged', () => {
    const { generateMetadataHtml } = require(generatePath);
    const html = generateMetadataHtml({ openGraph: { type: 'website', siteName: 'Vista' } });

    assert.match(html, /property="og:site_name" content="Vista"/);
    assert.doesNotMatch(html, /profile:/);
  });
});
