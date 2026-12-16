#!/usr/bin/env node

const assert = require('node:assert/strict');
const path = require('node:path');
const { test } = require('node:test');

const React = require('react');
const ReactDOMServer = require('react-dom/server');

const { Link, useIsActive } = require('../../dist/client/link.js');
const { RouterContext } = require('../../dist/client/router.js');

test('Link renders download attribute without modification', () => {
  const html = ReactDOMServer.renderToString(
    React.createElement(
      Link,
      { href: '/assets/whitepaper.pdf', download: 'whitepaper.pdf' },
      'Download PDF'
    )
  );

  assert(html.includes('href="/assets/whitepaper.pdf"'));
  assert(html.includes('download="whitepaper.pdf"'));
  assert(html.includes('>Download PDF</a>'));
});

test('Link preserves frame targets like _top, _parent, and custom targets', () => {
  const targets = ['_blank', '_top', '_parent', 'workspace-frame'];

  for (const target of targets) {
    const html = ReactDOMServer.renderToString(
      React.createElement(
        Link,
        { href: '/external-embed', target },
        'Open Frame'
      )
    );
    assert(html.includes(`target="${target}"`), `Failed to preserve target ${target}`);
  }
});

test('Link formats Url object with query and hash parameters correctly', () => {
  const html = ReactDOMServer.renderToString(
    React.createElement(
      Link,
      {
        href: {
          href: '/projects',
          query: { filter: 'active', sort: 'desc' },
          hash: 'details',
        },
      },
      'Projects'
    )
  );

  assert(html.includes('href="/projects?filter=active&amp;sort=desc#details"'));
});

test('Link source handles same-page hash and download navigation checks', () => {
  const fs = require('node:fs');
  const source = fs.readFileSync(path.join(__dirname, '../../src/client/link.tsx'), 'utf8');

  // Verify non-self targets are passed through natively
  assert(
    source.includes("target && target !== '_self'"),
    'Link must bypass preventDefault for any non-_self target'
  );

  // Verify download attribute is checked
  assert(
    source.includes('props.download != null && props.download !== false'),
    'Link must bypass preventDefault when download attribute is present'
  );

  // Verify same-page hash detection (normalized, so /docs/ and /docs#x match)
  assert(
    source.includes("comparablePath(targetBase) === pathname"),
    'Link must allow native scroll for same-page hash links'
  );

  // Verify query/hash-aware active state comparison
  assert(
    source.includes('comparablePath(targetPath)'),
    'Link must compare normalized base pathname for active state matching'
  );
});

const { formatUrl, comparablePath } = require('../../dist/client/link.js');
const { RSCRouterContext } = require('../../dist/client/rsc-router.js');

test('formatUrl accepts Next.js-style URL objects', () => {
  assert.equal(
    formatUrl({ pathname: '/blog', query: { id: 1, tag: ['a', 'b'], empty: undefined }, hash: 'top' }),
    '/blog?id=1&tag=a&tag=b#top'
  );
  assert.equal(formatUrl({ pathname: '/search', search: '?q=vista' }), '/search?q=vista');
});

test('formatUrl places query parameters before an existing #hash', () => {
  assert.equal(formatUrl({ href: '/docs#install', query: { v: '2' } }), '/docs?v=2#install');
  assert.equal(formatUrl({ href: '/docs?a=1', query: { b: '2' }, hash: '#x' }), '/docs?a=1&b=2#x');
});

test('comparablePath ignores trailing slashes, query, hash and same-origin hosts', () => {
  assert.equal(comparablePath('/docs/'), '/docs');
  assert.equal(comparablePath('/docs/react-app/?tab=1#intro'), '/docs/react-app');
  assert.equal(comparablePath('/'), '/');
  assert.equal(comparablePath('https://example.com/docs/'), '/docs');
});

test('Link with legacyBehavior renders the child anchor instead of nesting anchors', () => {
  const html = ReactDOMServer.renderToString(
    React.createElement(
      Link,
      { href: '/about', legacyBehavior: true },
      React.createElement('a', { className: 'nav' }, 'About')
    )
  );
  assert.equal((html.match(/<a\b/g) || []).length, 1, html);
  assert(html.includes('href="/about"'));
  assert(html.includes('class="nav"'));
});

test('useIsActive reads the RSC router pathname and tolerates trailing slashes', () => {
  function Probe() {
    return React.createElement('span', null, useIsActive('/docs') ? 'active' : 'inactive');
  }
  const router = { pathname: '/docs/', searchParams: new URLSearchParams(), push() {}, replace() {}, back() {}, forward() {}, prefetch() {}, refresh() {}, isPending: false };
  const html = ReactDOMServer.renderToString(
    React.createElement(RSCRouterContext.Provider, { value: router }, React.createElement(Probe))
  );
  assert(html.includes('>active<'), html);
});

test('external URLs with matching paths are never marked active in Link or useIsActive (#235)', () => {
  const router = {
    pathname: '/docs',
    searchParams: new URLSearchParams(),
    push() {},
    replace() {},
    back() {},
    forward() {},
    prefetch() {},
    refresh() {},
    isPending: false,
  };

  // 1. SSR check (typeof window === 'undefined')
  function SsrProbe() {
    return React.createElement(
      'div',
      null,
      `${useIsActive('/docs')}|${useIsActive('https://other.test/docs')}|${useIsActive('//other.test/docs')}|${useIsActive('mailto:docs')}`
    );
  }
  const ssrHtml = ReactDOMServer.renderToString(
    React.createElement(RSCRouterContext.Provider, { value: router }, React.createElement(SsrProbe))
  );
  assert(ssrHtml.includes('>true|false|false|false<'), ssrHtml);

  // 2. Client origin check (window.location.origin present, including prefix-spoofed origin)
  const localOrigin = 'https://vista.example';
  const spoofOrigin = 'https://vista.example.other.test';
  const prevWindow = globalThis.window;
  globalThis.window = {
    location: {
      origin: localOrigin,
      href: `${localOrigin}/docs`,
      pathname: '/docs',
      search: '',
    },
  };
  try {
    assert.equal(comparablePath(`${localOrigin}/docs/`), '/docs');
    assert.equal(comparablePath('https://other.test/docs/'), 'https://other.test/docs');
    assert.equal(comparablePath(`${spoofOrigin}/docs/`), `${spoofOrigin}/docs`);

    function ClientProbe() {
      return React.createElement(
        'div',
        null,
        [
          useIsActive('/docs'),
          useIsActive(`${localOrigin}/docs`),
          useIsActive('https://other.test/docs'),
          useIsActive(`${spoofOrigin}/docs`),
          useIsActive('//other.test/docs'),
        ].join('|')
      );
    }
    const clientHtml = ReactDOMServer.renderToString(
      React.createElement(RSCRouterContext.Provider, { value: router }, React.createElement(ClientProbe))
    );
    assert(clientHtml.includes('>true|true|false|false|false<'), clientHtml);
  } finally {
    if (prevWindow === undefined) {
      delete globalThis.window;
    } else {
      globalThis.window = prevWindow;
    }
  }
});
