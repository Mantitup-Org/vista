#!/usr/bin/env node

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const distImage = path.join(__dirname, '..', '..', 'dist', 'image');
const { getImgProps, getImageProps } = require(path.join(distImage, 'get-img-props.js'));
const { defaultLoader } = require(path.join(distImage, 'image-loader.js'));

const STATIC_ENV_KEYS = ['VISTA_DEPLOY_OUTPUT', 'VISTA_IMAGES_UNOPTIMIZED', 'CF_PAGES', 'NETLIFY', 'VERCEL', 'VERCEL_URL'];

function withCleanEnv(fn) {
  const saved = {};
  for (const key of STATIC_ENV_KEYS) {
    saved[key] = process.env[key];
    delete process.env[key];
  }
  try {
    return fn();
  } finally {
    for (const key of STATIC_ENV_KEYS) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  }
}

test('getImgProps works without passing a loader (defaults to the Vista loader)', () => {
  withCleanEnv(() => {
    const props = getImgProps({ src: '/hero.png', alt: 'Hero', width: 400, height: 200 });
    assert.ok(props.srcSet, 'expected an optimized srcSet');
  });
});

test('fallback src goes through the loader instead of the raw original (#110)', () => {
  withCleanEnv(() => {
    const props = getImgProps({ src: '/hero.png', alt: 'Hero', width: 400, height: 200 });
    assert.match(props.src, /^\/_vista\/image\?url=%2Fhero\.png&w=\d+&q=75$/);
    assert.notEqual(props.src, '/hero.png');
  });
});

test('fixed-width images use 1x/2x density descriptors, not every device size', () => {
  withCleanEnv(() => {
    const props = getImgProps({ src: '/logo.png', alt: 'Logo', width: 104, height: 34 }, undefined, defaultLoader);
    const entries = props.srcSet.split(', ');
    assert.equal(entries.length, 2);
    assert.match(entries[0], /&w=128&q=75 1x$/);
    assert.match(entries[1], /&w=256&q=75 2x$/);
    assert.equal(props.sizes, undefined);
  });
});

test('images with sizes or fill keep width descriptors across all configured sizes', () => {
  withCleanEnv(() => {
    const withSizes = getImgProps({ src: '/a.png', alt: '', width: 800, height: 600, sizes: '50vw' });
    assert.equal(withSizes.srcSet.split(', ').length, 16);
    assert.match(withSizes.srcSet, / 3840w$/);

    const filled = getImgProps({ src: '/a.png', alt: '', fill: true });
    assert.match(filled.srcSet, / 640w/);
    assert.equal(filled.sizes, '100vw');
  });
});

test('fill defaults do not override an explicit style', () => {
  withCleanEnv(() => {
    const props = getImgProps({ src: '/a.png', alt: '', fill: true, style: { objectFit: 'contain' } });
    assert.equal(props.style.objectFit, 'contain');
    assert.equal(props.style.position, 'absolute');
  });
});

test('svg, data URLs and static hosts keep the raw src with no srcSet', () => {
  withCleanEnv(() => {
    const svg = getImgProps({ src: '/vista.svg', alt: '', width: 104, height: 34 });
    assert.equal(svg.src, '/vista.svg');
    assert.equal(svg.srcSet, undefined);
  });
  withCleanEnv(() => {
    process.env.CF_PAGES = '1';
    const onPages = getImgProps({ src: '/hero.png', alt: '', width: 400, height: 200 });
    assert.equal(onPages.src, '/hero.png');
    assert.equal(onPages.srcSet, undefined);
  });
});

test('getImageProps returns { props } like Next.js and is exported from vista/image', () => {
  withCleanEnv(() => {
    const result = getImageProps({ src: '/hero.png', alt: 'Hero', width: 400, height: 200 });
    assert.ok(result.props.srcSet);
    const entry = require(path.join(distImage, 'index.js'));
    assert.equal(typeof entry.getImageProps, 'function');
    assert.equal(typeof entry.getImgProps, 'function');
    const serverEntry = require(path.join(distImage, 'react-server.js'));
    assert.equal(typeof serverEntry.getImageProps, 'function');
  });
});

/**
 * Run a compiled dist module the way a client bundle runs it: there is no `process`
 * global (the bundler only inlines the env keys it defines).
 */
function loadWithoutProcess(file) {
  const source = fs.readFileSync(file, 'utf8');
  const mod = { exports: {} };
  const localRequire = (request) =>
    request.startsWith('.') ? loadWithoutProcess(path.join(path.dirname(file), `${request}.js`)) : require(request);
  const sandbox = { module: mod, exports: mod.exports, require: localRequire, console, URLSearchParams };
  vm.createContext(sandbox);
  vm.runInContext(`(function (module, exports, require) {${source}\n})(module, exports, require);`, sandbox, {
    filename: file,
  });
  return mod.exports;
}

test('getImgProps and resolveRuntimeImageConfig do not throw without a process global', () => {
  const browserProps = loadWithoutProcess(path.join(distImage, 'get-img-props.js'));
  const browserConfig = loadWithoutProcess(path.join(distImage, 'image-config.js'));
  const props = browserProps.getImgProps(
    { src: '/hero.png', alt: 'Hero', width: 400, height: 200 },
    browserConfig.resolveRuntimeImageConfig()
  );
  assert.ok(props.srcSet, 'expected optimized output when no static-host flag is defined');
});
