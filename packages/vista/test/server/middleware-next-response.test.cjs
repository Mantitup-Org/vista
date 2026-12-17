const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

const {
  runMiddleware,
  applyMiddlewareResult,
  clearMiddlewareCaches,
} = require('../../dist/server/middleware-runner');

function makeTempProject() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'vista-mw-next-response-'));
}

function createMockReq(overrides = {}) {
  const headers = {
    host: 'localhost:3000',
    ...(overrides.headers || {}),
  };
  return {
    method: 'GET',
    url: '/',
    path: '/',
    originalUrl: '/',
    protocol: 'http',
    headers,
    query: {},
    get(name) {
      return headers[String(name).toLowerCase()];
    },
    ...overrides,
  };
}

function createMockRes() {
  const res = {
    _status: 200,
    _headers: {},
    _body: null,
    _redirectUrl: null,
    _ended: false,
    status(code) {
      res._status = code;
      return res;
    },
    setHeader(key, val) {
      res._headers[String(key).toLowerCase()] = String(val);
      return res;
    },
    getHeader(key) {
      return res._headers[String(key).toLowerCase()];
    },
    send(body) {
      res._body = body;
      res._ended = true;
      return res;
    },
    end() {
      res._ended = true;
      return res;
    },
    redirect(statusOrUrl, url) {
      if (typeof statusOrUrl === 'number') {
        res._status = statusOrUrl;
        res._redirectUrl = url || null;
      } else {
        res._status = 302;
        res._redirectUrl = statusOrUrl;
      }
      res._ended = true;
      return res;
    },
  };
  return res;
}

test('void outer middleware calling await next() preserves downstream 401 short-circuit', async () => {
  clearMiddlewareCaches();
  const tmp = makeTempProject();
  try {
    fs.writeFileSync(
      path.join(tmp, 'middleware.js'),
      `
      exports.middleware = async function ({ next }) {
        await next({ request: { headers: { 'x-trace-id': 'req-401' } } });
      };
      `,
      'utf8'
    );

    const adminDir = path.join(tmp, 'app', 'admin');
    fs.mkdirSync(adminDir, { recursive: true });
    fs.writeFileSync(
      path.join(adminDir, 'middleware.js'),
      `
      exports.middleware = async function ({ request }) {
        if (!request.headers.get('authorization')) {
          return new Response(JSON.stringify({ error: 'Unauthorized' }), {
            status: 401,
            headers: {
              'Content-Type': 'application/json',
              'x-auth-denied': '1',
            },
          });
        }
      };
      `,
      'utf8'
    );

    const req = createMockReq({ url: '/admin', path: '/admin', originalUrl: '/admin' });
    const res = createMockRes();
    const result = await runMiddleware(req, tmp, true);

    assert.equal(result.kind, 'short-circuit');
    assert.equal(result.status, 401);
    assert.equal(JSON.parse(result.body).error, 'Unauthorized');
    assert.equal(result.responseHeaders.get('x-auth-denied'), '1');
    assert.equal(result.requestHeaders.get('x-trace-id'), 'req-401');

    const finalized = applyMiddlewareResult(result, req, res);
    assert.equal(finalized, true);
    assert.equal(res._status, 401);
    assert.equal(res.getHeader('x-auth-denied'), '1');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('void outer middleware calling await next() preserves downstream VistaAuth authMiddleware redirect', async () => {
  clearMiddlewareCaches();
  const tmp = makeTempProject();
  const authDistPath = JSON.stringify(path.resolve(__dirname, '../../dist/auth'));
  try {
    fs.writeFileSync(
      path.join(tmp, 'middleware.js'),
      `
      exports.middleware = async function ({ next }) {
        await next();
      };
      `,
      'utf8'
    );

    const dashboardDir = path.join(tmp, 'app', 'dashboard');
    fs.mkdirSync(dashboardDir, { recursive: true });
    fs.writeFileSync(
      path.join(dashboardDir, 'middleware.js'),
      `
      const { VistaAuth } = require(${authDistPath});
      const { authMiddleware } = VistaAuth({
        secret: 'test-auth-secret-for-regression',
        providers: [],
      });
      exports.middleware = authMiddleware(({ auth }) => Boolean(auth));
      `,
      'utf8'
    );

    const req = createMockReq({ url: '/dashboard', path: '/dashboard', originalUrl: '/dashboard' });
    const res = createMockRes();
    const result = await runMiddleware(req, tmp, true);

    assert.equal(result.kind, 'redirect');
    assert.equal(result.status, 307);
    assert.equal(result.location, '/api/auth/signin');

    const finalized = applyMiddlewareResult(result, req, res);
    assert.equal(finalized, true);
    assert.equal(res._status, 307);
    assert.equal(res._redirectUrl, '/api/auth/signin');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('void outer middleware calling await next() preserves downstream rewrite', async () => {
  clearMiddlewareCaches();
  const tmp = makeTempProject();
  try {
    fs.writeFileSync(
      path.join(tmp, 'middleware.js'),
      `
      exports.middleware = async function ({ next }) {
        await next();
      };
      `,
      'utf8'
    );

    const betaDir = path.join(tmp, 'app', 'beta');
    fs.mkdirSync(betaDir, { recursive: true });
    fs.writeFileSync(
      path.join(betaDir, 'middleware.js'),
      `
      exports.middleware = async function () {
        return new Response(null, {
          status: 200,
          headers: { 'x-middleware-rewrite': '/v2/beta' },
        });
      };
      `,
      'utf8'
    );

    const req = createMockReq({ url: '/beta', path: '/beta', originalUrl: '/beta' });
    const result = await runMiddleware(req, tmp, true);

    assert.equal(result.kind, 'rewrite');
    assert.equal(result.location, '/v2/beta');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('void outer middleware mutating awaited next() response preserves both outer and downstream headers', async () => {
  clearMiddlewareCaches();
  const tmp = makeTempProject();
  try {
    fs.writeFileSync(
      path.join(tmp, 'middleware.js'),
      `
      exports.middleware = async function ({ next }) {
        const res = await next();
        res.headers.set('x-outer-mw', 'outer-ok');
      };
      `,
      'utf8'
    );

    const infoDir = path.join(tmp, 'app', 'info');
    fs.mkdirSync(infoDir, { recursive: true });
    fs.writeFileSync(
      path.join(infoDir, 'middleware.js'),
      `
      exports.middleware = async function ({ next }) {
        const res = await next();
        res.headers.set('x-inner-mw', 'inner-ok');
        return res;
      };
      `,
      'utf8'
    );

    const req = createMockReq({ url: '/info', path: '/info', originalUrl: '/info' });
    const result = await runMiddleware(req, tmp, true);

    assert.equal(result.kind, 'next');
    assert.equal(result.responseHeaders.get('x-inner-mw'), 'inner-ok');
    assert.equal(result.responseHeaders.get('x-outer-mw'), 'outer-ok');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('outer middleware returning an explicit Response after await next() still overrides downstream', async () => {
  clearMiddlewareCaches();
  const tmp = makeTempProject();
  try {
    fs.writeFileSync(
      path.join(tmp, 'middleware.js'),
      `
      exports.middleware = async function ({ next }) {
        await next();
        return new Response('overridden', { status: 418 });
      };
      `,
      'utf8'
    );

    const overrideDir = path.join(tmp, 'app', 'override');
    fs.mkdirSync(overrideDir, { recursive: true });
    fs.writeFileSync(
      path.join(overrideDir, 'middleware.js'),
      `
      exports.middleware = async function () {
        return new Response('Unauthorized', { status: 401 });
      };
      `,
      'utf8'
    );

    const req = createMockReq({ url: '/override', path: '/override', originalUrl: '/override' });
    const result = await runMiddleware(req, tmp, true);

    assert.equal(result.kind, 'short-circuit');
    assert.equal(result.status, 418);
    assert.equal(result.body, 'overridden');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
