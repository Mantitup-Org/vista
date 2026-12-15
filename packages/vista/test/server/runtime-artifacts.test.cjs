const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

const { resolveRuntimeProjectRoot } = require('../../dist/server/runtime-artifacts.js');

test('development ignores the app copy left behind by an earlier build', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vista-runtime-root-'));
  const previousEnv = process.env.NODE_ENV;
  t.after(() => {
    if (previousEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousEnv;
    fs.rmSync(root, { recursive: true, force: true });
  });

  fs.mkdirSync(path.join(root, '.vista', 'server'), { recursive: true });
  fs.writeFileSync(
    path.join(root, '.vista', 'server', 'runtime-manifest.json'),
    JSON.stringify({ runtimeRootRelative: '.vista/standalone/project' })
  );

  process.env.NODE_ENV = 'production';
  assert.equal(resolveRuntimeProjectRoot(root), path.resolve(root, '.vista/standalone/project'));

  process.env.NODE_ENV = 'development';
  assert.equal(resolveRuntimeProjectRoot(root), root);
});
