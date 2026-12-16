const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

const {
  createImageHandler,
  isAllowedRemoteUrl,
  resolveSafeLocalFilePath,
} = require('../../dist/server/image-optimizer');

function invokeHandler(handler, query, headers = {}) {
  return new Promise((resolve) => {
    let statusCode = 200;
    const outHeaders = {};
    const req = { query: { ...query }, headers };
    const res = {
      status(code) {
        statusCode = code;
        return this;
      },
      setHeader(k, v) {
        outHeaders[k.toLowerCase()] = v;
      },
      send(payload) {
        const body = Buffer.isBuffer(payload) ? payload : Buffer.from(String(payload));
        resolve({ statusCode, headers: outHeaders, body, text: body.toString('utf8') });
      },
      end(payload) {
        const body = payload ? Buffer.from(String(payload)) : Buffer.alloc(0);
        resolve({ statusCode, headers: outHeaders, body, text: body.toString('utf8') });
      },
    };
    Promise.resolve(handler(req, res)).catch((err) =>
      resolve({ statusCode: 500, headers: outHeaders, body: Buffer.from(String(err)), text: String(err) })
    );
  });
}

test('image optimizer blocks local path traversal, non-image reads, and symlink escapes', async () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'vista-img-traversal-'));
  const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vista-img-outside-'));
  try {
    fs.mkdirSync(path.join(cwd, 'public'), { recursive: true });
    fs.mkdirSync(path.join(cwd, 'app'), { recursive: true });
    fs.writeFileSync(path.join(cwd, '.env'), 'SECRET=do-not-leak\n');
    fs.writeFileSync(path.join(cwd, 'app', 'page.tsx'), 'export default function Page() { return null; }\n');
    fs.writeFileSync(
      path.join(cwd, 'public', 'valid.png'),
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    );
    const outsidePng = path.join(outsideDir, 'secret.png');
    fs.writeFileSync(outsidePng, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));

    let symlinkCreated = false;
    try {
      fs.symlinkSync(outsidePng, path.join(cwd, 'public', 'escape.png'));
      symlinkCreated = true;
    } catch {
      // Windows without Developer Mode may disallow file symlinks
    }

    const handler = createImageHandler(cwd, false);

    // 1. Direct traversal to .env
    const rEnv = await invokeHandler(handler, { url: '../.env', w: '64' });
    assert.equal(rEnv.statusCode, 400);
    assert.doesNotMatch(rEnv.text, /SECRET/);

    // 2. URL-encoded traversal
    const rEncoded = await invokeHandler(handler, { url: '%2e%2e/.env', w: '64' });
    assert.equal(rEncoded.statusCode, 400);
    assert.doesNotMatch(rEncoded.text, /SECRET/);

    // 3. Backslash traversal
    const rBackslash = await invokeHandler(handler, { url: '..\\.env', w: '64' });
    assert.equal(rBackslash.statusCode, 400);

    // 4. Non-image source file inside app/
    const rSource = await invokeHandler(handler, { url: '/page.tsx', w: '64' });
    assert.equal(rSource.statusCode, 400);
    assert.doesNotMatch(rSource.text, /export default/);

    // 5. Symlink escape outside public/
    if (symlinkCreated) {
      assert.throws(() => resolveSafeLocalFilePath('escape.png', cwd), /Symlink escape not allowed/);
      const rSym = await invokeHandler(handler, { url: '/escape.png', w: '64' });
      assert.equal(rSym.statusCode, 400);
    }

    // 6. Legitimate local image still works
    const rOk = await invokeHandler(handler, { url: '/valid.png', w: '64' });
    assert.equal(rOk.statusCode, 200);
    assert.equal(rOk.headers['content-type'], 'image/png');
    assert.equal(rOk.body[0], 0x89);
    assert.equal(rOk.body[1], 0x50);
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
    fs.rmSync(outsideDir, { recursive: true, force: true });
  }
});

test('isAllowedRemoteUrl blocks unconfigured remote URLs in production and allows them in dev', () => {
  const emptyConfig = { domains: [], remotePatterns: [] };

  // Production / default (fail-closed)
  assert.equal(isAllowedRemoteUrl('http://169.254.169.254/latest/meta-data/', emptyConfig), false);
  assert.equal(isAllowedRemoteUrl('https://example.com/photo.png', emptyConfig, false), false);

  // Dev mode allows unconfigured remote URLs for convenience
  assert.equal(isAllowedRemoteUrl('https://example.com/photo.png', emptyConfig, true), true);

  // Explicit allowlist still works in production
  const configured = { domains: ['cdn.example.com'], remotePatterns: [] };
  assert.equal(isAllowedRemoteUrl('https://cdn.example.com/photo.png', configured, false), true);
  assert.equal(isAllowedRemoteUrl('http://169.254.169.254/latest/meta-data/', configured, false), false);
});

test('image optimizer enforces dangerouslyAllowSVG across local files, query strings, and sniffed content', async () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'vista-img-svg-'));
  fs.mkdirSync(path.join(cwd, 'public'), { recursive: true });
  fs.writeFileSync(
    path.join(cwd, 'public', 'local.svg'),
    '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'
  );

  const server = http.createServer((req, res) => {
    if (req.url.startsWith('/remote.svg') || req.url.startsWith('/remote.SVG')) {
      res.writeHead(200, { 'Content-Type': 'image/svg+xml' });
      res.end('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
    } else if (req.url === '/disguised-image') {
      res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
      res.end('<!-- comment --><svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
    } else if (req.url === '/metadata') {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('SECRET_METADATA');
    } else {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;

  try {
    // 1. Default production config blocks unconfigured remote SSRF
    const defaultProd = createImageHandler(cwd, false);
    const rSsrf = await invokeHandler(defaultProd, {
      url: `http://127.0.0.1:${port}/metadata`,
      w: '64',
    });
    assert.equal(rSsrf.statusCode, 400);
    assert.doesNotMatch(rSsrf.text, /SECRET_METADATA/);

    // 2. Local SVG blocked when dangerouslyAllowSVG is false
    const rLocalSvg = await invokeHandler(defaultProd, { url: '/local.svg', w: '64' });
    assert.equal(rLocalSvg.statusCode, 400);
    assert.match(rLocalSvg.text, /SVG images are not allowed/);

    // 3. Remote SVG with query string, uppercase extension, or extensionless SVG body blocked
    const allowLocalhost = createImageHandler(cwd, false, {
      domains: ['127.0.0.1'],
      dangerouslyAllowSVG: false,
    });
    const rQuerySvg = await invokeHandler(allowLocalhost, {
      url: `http://127.0.0.1:${port}/remote.svg?v=1`,
      w: '64',
    });
    assert.equal(rQuerySvg.statusCode, 400);

    const rUpperSvg = await invokeHandler(allowLocalhost, {
      url: `http://127.0.0.1:${port}/remote.SVG`,
      w: '64',
    });
    assert.equal(rUpperSvg.statusCode, 400);

    const rSniffedSvg = await invokeHandler(allowLocalhost, {
      url: `http://127.0.0.1:${port}/disguised-image`,
      w: '64',
    });
    assert.equal(rSniffedSvg.statusCode, 400);
    assert.match(rSniffedSvg.text, /SVG images are not allowed/);

    // 4. Local SVG allowed when dangerouslyAllowSVG is explicitly enabled
    const allowSvgHandler = createImageHandler(cwd, false, { dangerouslyAllowSVG: true });
    const rAllowedSvg = await invokeHandler(allowSvgHandler, { url: '/local.svg', w: '64' });
    assert.equal(rAllowedSvg.statusCode, 200);
    assert.equal(rAllowedSvg.headers['content-type'], 'image/svg+xml');
    assert.ok(rAllowedSvg.headers['content-security-policy']);
  } finally {
    server.close();
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});
