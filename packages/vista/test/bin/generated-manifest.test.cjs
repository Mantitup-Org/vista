#!/usr/bin/env node

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { test } = require('node:test');

const {
  runGenerateCommand,
  checkGeneratedFilesForCommand,
  GENERATED_TEMPLATES,
} = require('../../dist/bin/generate.js');
const { hashGeneratedContent, diffLines } = require('../../dist/bin/generated-manifest.js');

const VISTA_BIN = path.join(__dirname, '..', '..', 'bin', 'vista.js');

function workspace() {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'vista-gen-manifest-'));
  fs.mkdirSync(path.join(cwd, 'app'), { recursive: true });
  fs.writeFileSync(
    path.join(cwd, 'app', 'root.tsx'),
    'export default function Root({ children }) {\n  return <html><body>{children}</body></html>;\n}\n'
  );
  return cwd;
}

const quiet = () => {
  const lines = [];
  return { lines, log: (m) => lines.push(m), error: (m) => lines.push(m) };
};

const readManifest = (cwd) => JSON.parse(fs.readFileSync(path.join(cwd, 'vista-generated.json'), 'utf8'));
const read = (cwd, file) => fs.readFileSync(path.join(cwd, file), 'utf8');

/** The registry with auth/middleware bumped to v2 and a new rule in its output. */
function middlewareV2() {
  return {
    ...GENERATED_TEMPLATES,
    'auth/middleware': {
      version: 2,
      render: (args) =>
        GENERATED_TEMPLATES['auth/middleware']
          .render(args)
          .replace("pathname.startsWith('/account')", "(pathname.startsWith('/account') || pathname.startsWith('/admin'))"),
    },
  };
}

const criticalAdvisory = [
  { id: 'VISTA-GEN-TEST', template: 'auth/middleware', fixedIn: 2, severity: 'critical', summary: '/admin was not protected' },
];

async function generateAuth(cwd) {
  const out = quiet();
  assert.equal(await runGenerateCommand(['auth'], { cwd, ...out }), 0);
  return out;
}

test('vista g auth records each generated file with its template, version and hash', async () => {
  const cwd = workspace();
  await generateAuth(cwd);
  const manifest = readManifest(cwd);
  const entry = manifest.files['middleware.ts'];
  assert.equal(entry.template, 'auth/middleware');
  assert.equal(entry.templateVersion, 1);
  assert.equal(entry.args.authImportPath, './auth');
  assert.equal(entry.hash, hashGeneratedContent(read(cwd, 'middleware.ts')));
  for (const file of ['auth.ts', 'app/api/auth/[...vista]/route.ts', 'app/signin/page.tsx', 'app/account/page.tsx']) {
    assert.ok(manifest.files[file], `${file} is recorded`);
  }
  assert.equal(manifest.files['.env.example'], undefined, 'env example is not tracked');
});

test('files that already existed are not recorded', async () => {
  const cwd = workspace();
  fs.writeFileSync(path.join(cwd, 'middleware.ts'), 'export default () => true;\n');
  await generateAuth(cwd);
  assert.equal(readManifest(cwd).files['middleware.ts'], undefined);
});

test('a fresh project reports nothing', async () => {
  const cwd = workspace();
  await generateAuth(cwd);
  const out = quiet();
  assert.deepEqual(checkGeneratedFilesForCommand(cwd, 'build', { ...out }), { blocked: false });
  assert.deepEqual(out.lines, []);
});

test('an untouched outdated file is reported as safe to replace, even with CRLF line endings', async () => {
  const cwd = workspace();
  await generateAuth(cwd);
  const file = path.join(cwd, 'middleware.ts');
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(/\n/g, '\r\n'));
  const out = quiet();
  checkGeneratedFilesForCommand(cwd, 'dev', { ...out, templates: middlewareV2() });
  const text = out.lines.join('\n');
  assert.match(text, /middleware\.ts\s+\(auth\/middleware v1 -> v2\)/);
  assert.match(text, /unchanged since generated/);
});

test('an edited outdated file is reported as needing a diff', async () => {
  const cwd = workspace();
  await generateAuth(cwd);
  fs.appendFileSync(path.join(cwd, 'middleware.ts'), '// my change\n');
  const out = quiet();
  checkGeneratedFilesForCommand(cwd, 'dev', { ...out, templates: middlewareV2() });
  assert.match(out.lines.join('\n'), /edited since generated/);
});

test('a missing critical fix stops build, only warns in dev, and can be overridden', async () => {
  const cwd = workspace();
  await generateAuth(cwd);
  const opts = { templates: middlewareV2(), advisories: criticalAdvisory };

  const dev = quiet();
  assert.deepEqual(checkGeneratedFilesForCommand(cwd, 'dev', { ...dev, ...opts }), { blocked: false });
  assert.match(dev.lines.join('\n'), /CRITICAL: \/admin was not protected/);

  const build = quiet();
  assert.deepEqual(checkGeneratedFilesForCommand(cwd, 'build', { ...build, ...opts }), { blocked: true });
  assert.match(build.lines.join('\n'), /Build stopped/);

  const allowed = quiet();
  assert.deepEqual(
    checkGeneratedFilesForCommand(cwd, 'build', { ...allowed, ...opts, allowOutdated: true }),
    { blocked: false }
  );
});

test('a warning-level fix never stops build', async () => {
  const cwd = workspace();
  await generateAuth(cwd);
  const advisories = [{ ...criticalAdvisory[0], severity: 'warning' }];
  const out = quiet();
  assert.deepEqual(
    checkGeneratedFilesForCommand(cwd, 'build', { ...out, templates: middlewareV2(), advisories }),
    { blocked: false }
  );
});

test('deleted generated files are ignored', async () => {
  const cwd = workspace();
  await generateAuth(cwd);
  fs.rmSync(path.join(cwd, 'middleware.ts'));
  const out = quiet();
  checkGeneratedFilesForCommand(cwd, 'build', { ...out, templates: middlewareV2(), advisories: criticalAdvisory });
  assert.deepEqual(out.lines, []);
});

test('vista g update replaces untouched files and bumps the manifest', async () => {
  const cwd = workspace();
  await generateAuth(cwd);
  const templates = middlewareV2();
  const out = quiet();
  assert.equal(await runGenerateCommand(['update'], { cwd, ...out, templates }), 0);
  assert.match(read(cwd, 'middleware.ts'), /\/admin/);
  assert.equal(readManifest(cwd).files['middleware.ts'].templateVersion, 2);
  const after = quiet();
  checkGeneratedFilesForCommand(cwd, 'build', { ...after, templates, advisories: criticalAdvisory });
  assert.deepEqual(after.lines, []);
});

test('vista g update shows a diff for edited files and leaves them alone until accepted', async () => {
  const cwd = workspace();
  await generateAuth(cwd);
  const templates = middlewareV2();
  fs.appendFileSync(path.join(cwd, 'middleware.ts'), '// my change\n');
  const before = read(cwd, 'middleware.ts');

  const out = quiet();
  await runGenerateCommand(['update'], { cwd, ...out, templates });
  const text = out.lines.join('\n');
  assert.match(text, /review middleware\.ts/);
  assert.match(text, /\+ .*\/admin/);
  assert.match(text, /vista g update --accept middleware\.ts/);
  assert.equal(read(cwd, 'middleware.ts'), before, 'edited file is not overwritten');

  const accept = quiet();
  assert.equal(await runGenerateCommand(['update', '--accept', 'middleware.ts'], { cwd, ...accept, templates }), 0);
  const entry = readManifest(cwd).files['middleware.ts'];
  assert.equal(entry.templateVersion, 2);
  assert.notEqual(entry.hash, hashGeneratedContent(read(cwd, 'middleware.ts')), 'user edits stay marked as edited');
  const after = quiet();
  checkGeneratedFilesForCommand(cwd, 'build', { ...after, templates, advisories: criticalAdvisory });
  assert.deepEqual(after.lines, []);
});

test('projects without a manifest are skipped quietly', () => {
  const cwd = workspace();
  const out = quiet();
  assert.deepEqual(checkGeneratedFilesForCommand(cwd, 'build', { ...out }), { blocked: false });
  assert.deepEqual(out.lines, []);
});

test('diffLines marks removed and added lines', () => {
  assert.deepEqual(diffLines('a\nb\nc', 'a\nx\nc'), ['  a', '- b', '+ x', '  c']);
});

test('the vista CLI lists the update command', () => {
  const result = spawnSync(process.execPath, [VISTA_BIN, 'g'], { encoding: 'utf8' });
  assert.match(result.stdout, /vista g update \[--accept <file>\]/);
});
