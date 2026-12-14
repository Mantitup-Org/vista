#!/usr/bin/env node

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

const { resolveDeployConfig } = require('../../dist/config');
const { getDeployAdapter } = require('../../dist/deploy/adapters');
const {
  listKnownTargets,
  normalizeResolvedTarget,
  resolveDeployTarget,
} = require('../../dist/deploy/detect');
const { runDeploy } = require('../../dist/deploy/index');
const { runDeployCommand } = require('../../dist/bin/deploy');
const { packVercelFullRuntime } = require('../../dist/deploy/runtime-pack');
const { copyDirectoryRecursive } = require('../../dist/deploy/utils');

function makeTempWorkspace() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'vista-deploy-'));
}

function writeMinimalVistaArtifacts(cwd) {
  const vistaDir = path.join(cwd, '.vista');
  fs.mkdirSync(path.join(vistaDir, 'standalone'), { recursive: true });
  fs.mkdirSync(path.join(vistaDir, 'server'), { recursive: true });
  fs.mkdirSync(path.join(vistaDir, 'static', 'pages'), { recursive: true });

  const requiredFiles = [
    'BUILD_ID',
    'artifact-manifest.json',
    'build-manifest.json',
    'routes-manifest.json',
    'app-path-routes-manifest.json',
    'prerender-manifest.json',
    'required-server-files.json',
    'react-client-manifest.json',
    'react-server-manifest.json',
    'server/server-manifest.json',
    'server/runtime-manifest.json',
    'server/file-trace.json',
    'standalone/server.js',
  ];

  for (const relativePath of requiredFiles) {
    const absolutePath = path.join(vistaDir, relativePath);
    fs.mkdirSync(path.dirname(absolutePath), { recursive: true });
    if (relativePath.endsWith('.json')) {
      const payload =
        relativePath === 'artifact-manifest.json' ||
        relativePath === 'server/runtime-manifest.json' ||
        relativePath === 'server/file-trace.json'
          ? { schemaVersion: 1, copiedFiles: [] }
          : relativePath === 'prerender-manifest.json'
            ? { routes: { '/': {} } }
            : relativePath === 'routes-manifest.json'
              ? { staticRoutes: [{ page: '/' }] }
              : {};
      fs.writeFileSync(absolutePath, `${JSON.stringify(payload)}\n`, 'utf8');
    } else {
      fs.writeFileSync(absolutePath, 'ok', 'utf8');
    }
  }

  fs.writeFileSync(path.join(vistaDir, 'static', 'pages', 'index.html'), '<html></html>', 'utf8');
}

test('directory copy preserves sibling aliases while stopping ancestor cycles', () => {
  const cwd = makeTempWorkspace();
  try {
    const source = path.join(cwd, 'source');
    const target = path.join(cwd, 'target');
    const dependency = path.join(source, '.pnpm', 'dependency');
    fs.mkdirSync(dependency, { recursive: true });
    fs.writeFileSync(path.join(dependency, 'index.js'), 'module.exports = "copied";');
    const linkType = process.platform === 'win32' ? 'junction' : 'dir';
    fs.symlinkSync(dependency, path.join(source, 'first-alias'), linkType);
    fs.symlinkSync(dependency, path.join(source, 'second-alias'), linkType);
    fs.symlinkSync(source, path.join(dependency, 'cycle'), linkType);

    copyDirectoryRecursive(source, target);

    for (const relative of ['.pnpm/dependency', 'first-alias', 'second-alias']) {
      assert.equal(
        fs.readFileSync(path.join(target, relative, 'index.js'), 'utf8'),
        'module.exports = "copied";'
      );
      assert.equal(fs.existsSync(path.join(target, relative, 'cycle')), false);
    }
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

test('relocated Vercel handler loads a dependency alias after its store was copied', () => {
  const cwd = makeTempWorkspace();
  try {
    const app = path.join(cwd, 'app');
    writeMinimalVistaArtifacts(app);
    fs.writeFileSync(path.join(app, 'package.json'), '{}');
    const modules = path.join(app, 'node_modules');
    const dependency = path.join(modules, '.pnpm', 'leaf@1.0.0', 'node_modules', 'leaf');
    fs.mkdirSync(dependency, { recursive: true });
    fs.writeFileSync(path.join(dependency, 'index.js'), 'module.exports = "packaged";');
    fs.symlinkSync(
      dependency,
      path.join(modules, 'leaf'),
      process.platform === 'win32' ? 'junction' : 'dir'
    );
    fs.writeFileSync(
      path.join(app, '.vista', 'standalone', 'server.js'),
      'const value = require("leaf"); exports.createRequestListener = () => (req, res) => res.end(value);'
    );
    packVercelFullRuntime({
      cwd: app,
      vistaDir: path.join(app, '.vista'),
      config: {},
      deployConfig: resolveDeployConfig({ deploy: { output: 'standalone' } }),
      target: 'vercel',
      dryRun: true,
      skipBuild: true,
      prod: true,
      preview: false,
      force: true,
    });
    const relocated = path.join(cwd, 'relocated');
    fs.cpSync(path.join(app, '.vercel', 'output', 'functions', 'index.func'), relocated, {
      recursive: true,
    });
    fs.rmSync(app, { recursive: true, force: true });
    const result = spawnSync(
      process.execPath,
      ['-e', 'require("./index.js")({}, { end: value => process.stdout.write(value) });'],
      { cwd: relocated, encoding: 'utf8', timeout: 60000 }
    );
    assert.equal(result.status, 0, result.error?.message || result.stderr);
    assert.equal(result.stdout, 'packaged');
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

test('resolveDeployTarget prefers CLI flag over config and env', () => {
  const cwd = makeTempWorkspace();
  try {
    const deployConfig = resolveDeployConfig({ deploy: { target: 'render' } });
    assert.equal(resolveDeployTarget(cwd, deployConfig, 'vercel'), 'vercel');
    assert.equal(resolveDeployTarget(cwd, deployConfig, null), 'render');
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

test('normalizeResolvedTarget accepts known platform ids', () => {
  assert.equal(normalizeResolvedTarget('render'), 'render');
  assert.equal(normalizeResolvedTarget('VERCEL'), 'vercel');
  assert.equal(normalizeResolvedTarget('unknown'), null);
});

test('listKnownTargets includes auto and all platforms', () => {
  const targets = listKnownTargets();
  assert.equal(targets.includes('auto'), true);
  assert.equal(targets.includes('docker'), true);
});

test('render adapter emit does not overwrite existing render.yaml without force', async () => {
  const cwd = makeTempWorkspace();
  try {
    writeMinimalVistaArtifacts(cwd);
    fs.writeFileSync(path.join(cwd, 'render.yaml'), 'custom: true\n', 'utf8');

    const adapter = getDeployAdapter('render');
    const result = await adapter.emit({
      cwd,
      vistaDir: path.join(cwd, '.vista'),
      config: {},
      deployConfig: resolveDeployConfig({}),
      target: 'render',
      dryRun: true,
      skipBuild: true,
      prod: true,
      preview: false,
      force: false,
    });

    assert.equal(result.status, 'emitted');
    assert.equal(fs.readFileSync(path.join(cwd, 'render.yaml'), 'utf8'), 'custom: true\n');
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

test('vercel adapter dry-run emits build output when forced', async () => {
  const cwd = makeTempWorkspace();
  try {
    writeMinimalVistaArtifacts(cwd);
    fs.mkdirSync(path.join(cwd, 'public'), { recursive: true });
    fs.writeFileSync(path.join(cwd, 'public', 'favicon.ico'), 'icon', 'utf8');

    const adapter = getDeployAdapter('vercel');
    const result = await adapter.emit({
      cwd,
      vistaDir: path.join(cwd, '.vista'),
      config: { deploy: { preferBuildOutputApi: true } },
      deployConfig: resolveDeployConfig({ deploy: { preferBuildOutputApi: true } }),
      target: 'vercel',
      dryRun: true,
      skipBuild: true,
      prod: true,
      preview: false,
      force: true,
    });

    assert.equal(result.status, 'emitted');
    const vercelConfig = JSON.parse(
      fs.readFileSync(path.join(cwd, '.vercel', 'output', 'config.json'), 'utf8')
    );
    const catchAllRoute = vercelConfig.routes.find((r) => r.src === '/(.*)');
    assert.equal(catchAllRoute?.dest, '/index');
    assert.equal(
      fs.existsSync(
        path.join(
          cwd,
          '.vercel',
          'output',
          'functions',
          'index.func',
          '.vista',
          'standalone',
          'server.js'
        )
      ),
      true
    );
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

test('vercel static-only Build Output routes point to actual file locations', async () => {
  const cwd = makeTempWorkspace();
  try {
    // Create a static-only build (no standalone server)
    const vistaDir = path.join(cwd, '.vista');
    fs.mkdirSync(path.join(vistaDir, 'server'), { recursive: true });
    fs.mkdirSync(path.join(vistaDir, 'static', 'pages'), { recursive: true });
    fs.mkdirSync(path.join(vistaDir, 'static', 'chunks'), { recursive: true });

    const requiredFiles = [
      'BUILD_ID',
      'artifact-manifest.json',
      'build-manifest.json',
      'routes-manifest.json',
      'app-path-routes-manifest.json',
      'prerender-manifest.json',
      'required-server-files.json',
      'react-client-manifest.json',
      'react-server-manifest.json',
      'server/server-manifest.json',
      'server/runtime-manifest.json',
      'server/file-trace.json',
    ];
    for (const rel of requiredFiles) {
      const abs = path.join(vistaDir, rel);
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      if (rel.endsWith('.json')) {
        const payload =
          rel === 'artifact-manifest.json' || rel === 'server/runtime-manifest.json' || rel === 'server/file-trace.json'
            ? { schemaVersion: 1, copiedFiles: [] }
            : rel === 'prerender-manifest.json'
              ? { routes: { '/': {} } }
              : rel === 'routes-manifest.json'
                ? { staticRoutes: [{ page: '/' }] }
                : {};
        fs.writeFileSync(abs, `${JSON.stringify(payload)}\n`, 'utf8');
      } else {
        fs.writeFileSync(abs, 'ok', 'utf8');
      }
    }

    // Static pages + RSC payloads
    fs.writeFileSync(path.join(vistaDir, 'static', 'pages', 'index.html'), '<html>home</html>', 'utf8');
    fs.writeFileSync(path.join(vistaDir, 'static', 'pages', 'index.rsc'), 'flight-home', 'utf8');
    fs.writeFileSync(path.join(vistaDir, 'static', 'pages', 'about.html'), '<html>about</html>', 'utf8');
    fs.writeFileSync(path.join(vistaDir, 'static', 'pages', 'about.rsc'), 'flight-about', 'utf8');
    fs.writeFileSync(path.join(vistaDir, 'static', 'chunks', 'main.js'), 'console.log(1)', 'utf8');

    fs.mkdirSync(path.join(cwd, 'public'), { recursive: true });
    fs.writeFileSync(path.join(cwd, 'public', 'favicon.ico'), 'icon', 'utf8');

    const { writeVercelBuildOutput } = require('../../dist/deploy/adapters/vercel');
    const wrote = writeVercelBuildOutput({ cwd, vistaDir, force: true });
    assert.equal(wrote, true);

    const configPath = path.join(cwd, '.vercel', 'output', 'config.json');
    assert.equal(fs.existsSync(configPath), true);
    const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));

    // copyStaticHostAssets nests files under static/static/ — routes must match.
    assert.equal(fs.existsSync(path.join(cwd, '.vercel', 'output', 'static', 'static', 'pages', 'index.html')), true);
    assert.equal(fs.existsSync(path.join(cwd, '.vercel', 'output', 'static', 'static', 'pages', 'about.rsc')), true);

    // Verify every non-filesystem route dest resolves to a real file
    // (using a concrete substitution that matches an actual file path).
    const substitutions = {
      '^/_vista/static/(.*)$': 'chunks/main.js',
      '^/(?:rsc|_rsc)/(.+)$': 'about',
      '^/(.+)$': 'about',
    };
    for (const route of config.routes) {
      if (route.handle || !route.dest) continue;
      const sub = substitutions[route.src] || 'index';
      const testDest = route.dest.replace('$1', sub);
      const resolved = path.join(cwd, '.vercel', 'output', testDest.replace(/^\//, ''));
      assert.equal(
        fs.existsSync(resolved),
        true,
        `Route dest ${route.dest} (resolved ${testDest}) does not match any file at ${resolved}`
      );
    }
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

test('runDeployCommand returns non-zero when target cannot be detected', async () => {
  const cwd = makeTempWorkspace();
  try {
    fs.writeFileSync(
      path.join(cwd, 'package.json'),
      JSON.stringify({ name: 'tmp', scripts: {} }),
      'utf8'
    );
    fs.writeFileSync(
      path.join(cwd, 'vista.config.ts'),
      ['const config = { deploy: { target: "auto" } };', 'export default config;'].join('\n'),
      'utf8'
    );

    const code = await runDeployCommand(['--skip-build'], { cwd });
    assert.equal(code, 1);
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

test('runDeploy dry-run succeeds for docker target with existing artifacts', async () => {
  const cwd = makeTempWorkspace();
  try {
    writeMinimalVistaArtifacts(cwd);

    const result = await runDeploy({
      cwd,
      target: 'docker',
      dryRun: true,
      skipBuild: true,
      force: true,
    });

    assert.equal(result.status, 'emitted');
    assert.equal(fs.existsSync(path.join(cwd, 'Dockerfile')), true);
    assert.match(fs.readFileSync(path.join(cwd, 'Dockerfile'), 'utf8'), /standalone\/server\.js/);
    assert.match(fs.readFileSync(path.join(cwd, 'Dockerfile'), 'utf8'), /node_modules/);
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

test('cloudflare static emit flattens pages and copies /_vista/static', async () => {
  const cwd = makeTempWorkspace();
  try {
    writeMinimalVistaArtifacts(cwd);
    fs.mkdirSync(path.join(cwd, 'public'), { recursive: true });
    fs.writeFileSync(path.join(cwd, 'public', 'vista.svg'), '<svg></svg>', 'utf8');
    fs.mkdirSync(path.join(cwd, '.vista', 'static', 'chunks'), { recursive: true });
    fs.writeFileSync(
      path.join(cwd, '.vista', 'static', 'chunks', 'main.js'),
      'console.log(1)',
      'utf8'
    );
    fs.mkdirSync(path.join(cwd, '.vista', 'static', 'pages', 'docs'), { recursive: true });
    fs.writeFileSync(
      path.join(cwd, '.vista', 'static', 'pages', 'docs.html'),
      '<html>docs</html>',
      'utf8'
    );
    fs.writeFileSync(
      path.join(cwd, '.vista', 'static', 'pages', 'index.rsc'),
      'flight-index',
      'utf8'
    );
    fs.writeFileSync(
      path.join(cwd, '.vista', 'static', 'pages', 'docs.rsc'),
      'flight-docs',
      'utf8'
    );

    const adapter = getDeployAdapter('cloudflare');
    const result = await adapter.emit({
      cwd,
      vistaDir: path.join(cwd, '.vista'),
      config: { deploy: { target: 'cloudflare', output: 'static' } },
      deployConfig: resolveDeployConfig({ deploy: { target: 'cloudflare', output: 'static' } }),
      target: 'cloudflare',
      dryRun: true,
      skipBuild: true,
      prod: true,
      preview: false,
      force: true,
    });

    assert.equal(result.status, 'emitted');
    const outputDir = path.join(cwd, '.vista', 'deploy', 'cloudflare');
    assert.equal(fs.existsSync(path.join(outputDir, 'index.html')), true);
    assert.equal(fs.existsSync(path.join(outputDir, 'docs', 'index.html')), true);
    assert.equal(fs.existsSync(path.join(outputDir, 'vista.svg')), true);
    assert.equal(
      fs.existsSync(path.join(outputDir, '_vista', 'static', 'chunks', 'main.js')),
      true
    );
    assert.equal(fs.readFileSync(path.join(outputDir, 'rsc', 'index.rsc'), 'utf8'), 'flight-index');
    assert.equal(fs.readFileSync(path.join(outputDir, 'rsc', 'docs.rsc'), 'utf8'), 'flight-docs');
    const redirects = fs.readFileSync(path.join(outputDir, '_redirects'), 'utf8');
    assert.doesNotMatch(redirects, /^\/rsc\/docs\.rsc \/rsc\/docs\.rsc 200$/m);
    assert.match(redirects, /^\/rsc\/docs \/rsc\/docs\.rsc 200$/m);
    assert.doesNotMatch(redirects, /\/rsc\/\* \/rsc\/:splat\.rsc 200/);
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

test('render adapter emits startCommand pointing to standalone server.js', async () => {
  const cwd = makeTempWorkspace();
  try {
    writeMinimalVistaArtifacts(cwd);
    const adapter = getDeployAdapter('render');
    const result = await adapter.emit({
      cwd,
      vistaDir: path.join(cwd, '.vista'),
      config: {},
      deployConfig: resolveDeployConfig({}),
      target: 'render',
      dryRun: true,
      skipBuild: true,
      prod: true,
      preview: false,
      force: true,
    });
    assert.equal(result.status, 'emitted');
    const yaml = fs.readFileSync(path.join(cwd, 'render.yaml'), 'utf8');
    assert.match(yaml, /startCommand: node \.vista\/standalone\/server\.js/);
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

test('cloudflare adapter auto-detects static Pages from wrangler.toml', async () => {
  const cwd = makeTempWorkspace();
  try {
    writeMinimalVistaArtifacts(cwd);
    fs.writeFileSync(
      path.join(cwd, 'wrangler.toml'),
      'pages_build_output_dir = ".vista/deploy/cloudflare"\n',
      'utf8'
    );
    const adapter = getDeployAdapter('cloudflare');
    const result = await adapter.emit({
      cwd,
      vistaDir: path.join(cwd, '.vista'),
      config: {},
      deployConfig: resolveDeployConfig({}),
      target: 'cloudflare',
      dryRun: true,
      skipBuild: true,
      prod: true,
      preview: false,
      force: true,
    });
    assert.equal(result.status, 'emitted');
    assert.equal(fs.existsSync(path.join(cwd, 'Dockerfile')), false);
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

test('cloudflare adapter defaults to static Pages when no wrangler.toml and only static pages exist', async () => {
  const cwd = makeTempWorkspace();
  try {
    writeMinimalVistaArtifacts(cwd);
    // Remove standalone server.js to simulate static-only build
    fs.rmSync(path.join(cwd, '.vista', 'standalone', 'server.js'), { force: true });
    fs.mkdirSync(path.join(cwd, '.vista', 'static', 'pages'), { recursive: true });
    fs.writeFileSync(path.join(cwd, '.vista', 'static', 'pages', 'index.html'), '<html>index</html>');

    const adapter = getDeployAdapter('cloudflare');
    const result = await adapter.emit({
      cwd,
      vistaDir: path.join(cwd, '.vista'),
      config: {},
      deployConfig: resolveDeployConfig({}),
      target: 'cloudflare',
      dryRun: true,
      skipBuild: true,
      prod: true,
      preview: false,
      force: true,
    });
    assert.equal(result.status, 'emitted');
    assert.equal(fs.existsSync(path.join(cwd, 'Dockerfile')), false, 'Should not emit Dockerfile for static build');
    const wrangler = fs.readFileSync(path.join(cwd, 'wrangler.toml'), 'utf8');
    assert.match(wrangler, /pages_build_output_dir/, 'Should emit static pages wrangler.toml');

    // Also verify runDeploy end-to-end succeeds without standalone/server.js
    const e2e = await runDeploy({
      cwd,
      target: 'cloudflare',
      dryRun: true,
      skipBuild: true,
      force: true,
    });
    assert.equal(e2e.status, 'emitted');
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

test('svg Image props skip /_vista/image srcSet', () => {
  const { getImgProps } = require('../../dist/image/get-img-props');
  const { defaultLoader } = require('../../dist/image/image-loader');
  const { imageConfigDefault } = require('../../dist/image/image-config');
  const props = getImgProps(
    { src: '/vista.svg', alt: 'logo', width: 120, height: 40 },
    imageConfigDefault,
    defaultLoader
  );
  assert.equal(props.src, '/vista.svg');
  assert.equal(props.srcSet, undefined);
});

test('PPR shell HTML does not inline the full-page Flight payload', () => {
  const src = fs.readFileSync(path.join(__dirname, '../../src/server/static-generator.ts'), 'utf8');
  const fn = src.slice(
    src.indexOf('async function attachFlightPayload'),
    src.indexOf('function getCSSLinks')
  );
  assert.match(fn, /page\.html = injectInlineFlightBootstrap/);
  assert.doesNotMatch(
    fn,
    /shellHtml = injectInlineFlightBootstrap/,
    'PPR shells must stay loading-only; full Flight belongs on page.html'
  );
});

test('SSG HTML inlines Flight payload before deferred chunks', () => {
  const { injectInlineFlightBootstrap } = require('../../dist/server/static-generator');
  const html = [
    '<html><body>',
    '<script>window.__VISTA_HYDRATE_DOCUMENT__ = true;</script>',
    '<script defer src="/_vista/static/chunks/main.js"></script>',
    '</body></html>',
  ].join('\n');
  const next = injectInlineFlightBootstrap(html, '1:["$","div"]');
  assert.match(next, /window\.__VISTA_RSC_DATA__=/);
  assert.ok(
    next.indexOf('__VISTA_RSC_DATA__') < next.indexOf('<script defer'),
    'Flight bootstrap must run before deferred hydration chunks'
  );
});

test('netlify adapter emit packs Flight function with .vista standalone', async () => {
  const cwd = makeTempWorkspace();
  try {
    writeMinimalVistaArtifacts(cwd);
    const adapter = getDeployAdapter('netlify');
    const result = await adapter.emit({
      cwd,
      vistaDir: path.join(cwd, '.vista'),
      config: {},
      deployConfig: resolveDeployConfig({}),
      target: 'netlify',
      dryRun: true,
      skipBuild: true,
      prod: true,
      preview: false,
      force: true,
    });

    assert.equal(result.status, 'emitted');
    assert.equal(fs.existsSync(path.join(cwd, 'netlify', 'functions', 'ssr.js')), true);
    assert.equal(
      fs.existsSync(path.join(cwd, 'netlify', 'functions', '.vista', 'standalone', 'server.js')),
      true
    );
    const handler = fs.readFileSync(path.join(cwd, 'netlify', 'functions', 'ssr.js'), 'utf8');
    assert.match(handler, /http\.ServerResponse/);
    assert.match(
      fs.readFileSync(path.join(cwd, 'netlify.toml'), 'utf8'),
      /\.netlify\/functions\/ssr/
    );
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

test('netlify emitted ssr handler serializes body without wire headers or chunk framing', async () => {
  const cwd = makeTempWorkspace();
  const vm = require('node:vm');
  try {
    writeMinimalVistaArtifacts(cwd);
    const adapter = getDeployAdapter('netlify');
    await adapter.emit({
      cwd,
      vistaDir: path.join(cwd, '.vista'),
      config: {},
      deployConfig: resolveDeployConfig({}),
      target: 'netlify',
      dryRun: true,
      skipBuild: true,
      prod: true,
      preview: false,
      force: true,
    });

    const handlerSource = fs.readFileSync(path.join(cwd, 'netlify', 'functions', 'ssr.js'), 'utf8');

    async function probe(streamed) {
      const output = {};
      vm.runInNewContext(handlerSource, {
        exports: output,
        __dirname: path.join(cwd, 'netlify', 'functions'),
        Buffer,
        URLSearchParams,
        process: { env: {}, chdir() {} },
        require(name) {
          if (name === path.join(cwd, 'netlify', 'functions', '.vista', 'standalone', 'server.js')) {
            return {
              createRequestListener: () => (_req, res) => {
                res.sendDate = false;
                res.setHeader('Content-Type', 'text/plain');
                res.setHeader('Set-Cookie', ['a=1', 'b=2']);
                if (streamed) {
                  res.write('O');
                  res.end('K');
                } else {
                  res.end('OK');
                }
              },
            };
          }
          if (['path', 'http', 'stream'].includes(name)) return require(name);
          throw new Error(`Unexpected handler import: ${name}`);
        },
      });

      const response = await output.handler({ path: '/docs', httpMethod: 'GET', headers: {} });
      const decoded = Buffer.from(response.body, 'base64').toString();
      assert.equal(response.statusCode, 200);
      assert.equal(response.headers['content-type'], 'text/plain');
      assert.equal(JSON.stringify(response.multiValueHeaders['set-cookie']), '["a=1","b=2"]');
      assert.equal(decoded, 'OK');
      assert.doesNotMatch(decoded, /^HTTP\/1\.1/);
    }

    await probe(false);
    await probe(true);

    // Test: res.end(callback) overload and HEAD/204/304 body suppression
    async function probeEdgeCases() {
      const output = {};
      let callbackInvoked = false;
      let targetStatus = 200;
      let targetPayload = 'OK';

      vm.runInNewContext(handlerSource, {
        exports: output,
        __dirname: path.join(cwd, 'netlify', 'functions'),
        Buffer,
        URLSearchParams,
        process: { env: {}, chdir() {} },
        require(name) {
          if (name === path.join(cwd, 'netlify', 'functions', '.vista', 'standalone', 'server.js')) {
            return {
              createRequestListener: () => (_req, res) => {
                res.statusCode = targetStatus;
                res.setHeader('Content-Type', 'text/plain');
                if (typeof targetPayload === 'function') {
                  res.write('OK');
                  res.end(targetPayload);
                } else {
                  res.end(targetPayload);
                }
              },
            };
          }
          if (['path', 'http', 'stream'].includes(name)) return require(name);
          throw new Error(`Unexpected handler import: ${name}`);
        },
      });

      // 1. res.end(callback)
      targetStatus = 200;
      targetPayload = () => { callbackInvoked = true; };
      const resCallback = await output.handler({ path: '/docs', httpMethod: 'GET', headers: {} });
      assert.equal(callbackInvoked, true, 'res.end(callback) must invoke the callback');
      assert.equal(Buffer.from(resCallback.body, 'base64').toString(), 'OK');

      // 2. HEAD method
      targetStatus = 200;
      targetPayload = 'SHOULD_NOT_SEND';
      const resHead = await output.handler({ path: '/docs', httpMethod: 'HEAD', headers: {} });
      assert.equal(Buffer.from(resHead.body, 'base64').toString(), '', 'HEAD responses must not contain body');

      // 3. 204 No Content
      targetStatus = 204;
      targetPayload = 'SHOULD_NOT_SEND';
      const res204 = await output.handler({ path: '/docs', httpMethod: 'GET', headers: {} });
      assert.equal(Buffer.from(res204.body, 'base64').toString(), '', '204 responses must not contain body');

      // 4. 304 Not Modified
      targetStatus = 304;
      targetPayload = 'SHOULD_NOT_SEND';
      const res304 = await output.handler({ path: '/docs', httpMethod: 'GET', headers: {} });
      assert.equal(Buffer.from(res304.body, 'base64').toString(), '', '304 responses must not contain body');
    }

    await probeEdgeCases();
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});
