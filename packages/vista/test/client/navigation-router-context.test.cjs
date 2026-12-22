#!/usr/bin/env node
'use strict';

/**
 * Regression tests for Mantitup-Org/vista#267:
 * Inside the route-tree `Router`, `vista/navigation` hooks (`useParams`,
 * `usePathname`, `useSelectedLayoutSegment`, `useSelectedLayoutSegments`) must
 * read `RouterContext` from `./router` so SSR with `initialPath` agrees with
 * `vista/router` instead of losing named params and defaulting pathname to `/`.
 */

const assert = require('node:assert/strict');
const path = require('node:path');
const { test } = require('node:test');

const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

const distClient = path.join(__dirname, '..', '..', 'dist', 'client');
const { Router, useParams: useRouterParams, usePathname: useRouterPathname } = require(
  path.join(distClient, 'router.js')
);
const nav = require(path.join(distClient, 'navigation.js'));

function renderAt(routeTree, initialPath) {
  let captured = null;
  function Page() {
    captured = {
      routerParams: useRouterParams(),
      routerPathname: useRouterPathname(),
      navParams: nav.useParams(),
      navPathname: nav.usePathname(),
      segment: nav.useSelectedLayoutSegment(),
      segments: nav.useSelectedLayoutSegments(),
    };
    return null;
  }

  const tree = routeTree(Page);
  renderToStaticMarkup(React.createElement(Router, { routeTree: tree, initialPath }));
  assert.ok(captured, `expected Page to render for ${initialPath}`);
  return captured;
}

test('#267 repro: vista/navigation matches vista/router on dynamic SSR routes', () => {
  const routeTree = (Page) => ({
    segment: '',
    kind: 'static',
    children: [
      {
        segment: 'posts',
        kind: 'static',
        children: [{ segment: 'slug', kind: 'dynamic', index: Page }],
      },
    ],
  });

  const hello = renderAt(routeTree, '/posts/hello');
  assert.deepEqual(hello.routerParams, { slug: 'hello' });
  assert.deepEqual(hello.navParams, { slug: 'hello' });
  assert.equal(hello.routerPathname, '/posts/hello');
  assert.equal(hello.navPathname, '/posts/hello');
  assert.equal(hello.segment, 'hello');
  assert.deepEqual(hello.segments, ['posts', 'hello']);

  const numeric = renderAt(routeTree, '/posts/42');
  assert.deepEqual(numeric.routerParams, { slug: '42' });
  assert.deepEqual(numeric.navParams, { slug: '42' });
  assert.equal(numeric.routerPathname, '/posts/42');
  assert.equal(numeric.navPathname, '/posts/42');
});

test('#267: multi-param dynamic and catch-all routes propagate params and pathname', () => {
  const multiTree = (Page) => ({
    segment: '',
    kind: 'static',
    children: [
      {
        segment: 'users',
        kind: 'static',
        children: [
          {
            segment: 'userId',
            kind: 'dynamic',
            children: [
              {
                segment: 'posts',
                kind: 'static',
                children: [{ segment: 'postId', kind: 'dynamic', index: Page }],
              },
            ],
          },
        ],
      },
    ],
  });

  const multi = renderAt(multiTree, '/users/alice/posts/99');
  assert.deepEqual(multi.navParams, { userId: 'alice', postId: '99' });
  assert.equal(multi.navPathname, '/users/alice/posts/99');

  const catchAllTree = (Page) => ({
    segment: '',
    kind: 'static',
    children: [
      {
        segment: 'docs',
        kind: 'static',
        children: [{ segment: 'slug', kind: 'catch-all', index: Page }],
      },
    ],
  });

  const catchAll = renderAt(catchAllTree, '/docs/a/b');
  assert.deepEqual(catchAll.navParams, { slug: 'a/b' });
  assert.equal(catchAll.navPathname, '/docs/a/b');
});

test('#267: static route inside Router returns empty params and initialPath segments', () => {
  const staticTree = (Page) => ({
    segment: '',
    kind: 'static',
    children: [{ segment: 'about', kind: 'static', index: Page }],
  });

  const res = renderAt(staticTree, '/about');
  assert.deepEqual(res.navParams, {});
  assert.equal(res.navPathname, '/about');
  assert.equal(res.segment, 'about');
  assert.deepEqual(res.segments, ['about']);
});

test('#267: outside Router on SSR falls back to pathname "/" and empty params', () => {
  let captured = null;
  function Bare() {
    captured = {
      pathname: nav.usePathname(),
      params: nav.useParams(),
    };
    return null;
  }

  renderToStaticMarkup(React.createElement(Bare));
  assert.equal(captured.pathname, '/');
  assert.deepEqual(captured.params, {});
});
