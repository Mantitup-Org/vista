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

// ---------------------------------------------------------------------------
// The real auth/config fix, and apps generated before the manifest existed
// ---------------------------------------------------------------------------

const authConfigV1 = () => GENERATED_TEMPLATES['auth/config'].history[1]({});

test('vista g auth writes the fixed auth config: placeholder sign-in works in development only', async () => {
  const cwd = workspace();
  await generateAuth(cwd);
  assert.match(read(cwd, 'auth.ts'), /NODE_ENV !== 'development'\) return null;/);
  assert.equal(readManifest(cwd).files['auth.ts'].templateVersion, 2);
});

test('a tracked auth.ts still on v1 stops build until vista g update fixes it', async () => {
  const cwd = workspace();
  await generateAuth(cwd);
  fs.writeFileSync(path.join(cwd, 'auth.ts'), authConfigV1());
  const manifest = readManifest(cwd);
  manifest.files['auth.ts'] = { ...manifest.files['auth.ts'], templateVersion: 1, hash: hashGeneratedContent(authConfigV1()) };
  fs.writeFileSync(path.join(cwd, 'vista-generated.json'), JSON.stringify(manifest));

  const build = quiet();
  assert.deepEqual(checkGeneratedFilesForCommand(cwd, 'build', { ...build }), { blocked: true });
  assert.match(build.lines.join('\n'), /CRITICAL: .*any email and password.*\[VISTA-GEN-2026-001\]/);

  assert.equal(await runGenerateCommand(['update'], { cwd, ...quiet() }), 0);
  assert.match(read(cwd, 'auth.ts'), /NODE_ENV !== 'development'/);
  assert.deepEqual(checkGeneratedFilesForCommand(cwd, 'build', { ...quiet() }), { blocked: false });
});

/** An app made with an older Vista: generated files, no manifest, auth.ts on v1. */
async function legacyAuthApp() {
  const cwd = workspace();
  await generateAuth(cwd);
  fs.rmSync(path.join(cwd, 'vista-generated.json'));
  fs.writeFileSync(path.join(cwd, 'auth.ts'), authConfigV1());
  return cwd;
}

test('an app without a manifest whose auth.ts is an unchanged v1 copy is caught', async () => {
  const cwd = await legacyAuthApp();
  const dev = quiet();
  assert.deepEqual(checkGeneratedFilesForCommand(cwd, 'dev', { ...dev }), { blocked: false });
  assert.match(dev.lines.join('\n'), /auth\.ts\s+\(auth\/config v1 -> v2\)/);
  assert.deepEqual(checkGeneratedFilesForCommand(cwd, 'build', { ...quiet() }), { blocked: true });
});

test('vista g update tracks and fixes an app without a manifest', async () => {
  const cwd = await legacyAuthApp();
  const out = quiet();
  assert.equal(await runGenerateCommand(['update'], { cwd, ...out }), 0);
  const text = out.lines.join('\n');
  assert.match(text, /tracked auth\.ts \(auth\/config v1, unchanged\)/);
  assert.match(text, /tracked middleware\.ts \(auth\/middleware v1, unchanged\)/);
  assert.match(text, /updated auth\.ts \(auth\/config v1 -> v2\)/);
  assert.equal(readManifest(cwd).files['auth.ts'].templateVersion, 2);
  assert.deepEqual(checkGeneratedFilesForCommand(cwd, 'build', { ...quiet() }), { blocked: false });
});

test('an edited auth.ts without a manifest gets a hint, not a blocked build', async () => {
  const cwd = await legacyAuthApp();
  fs.writeFileSync(
    path.join(cwd, 'auth.ts'),
    authConfigV1().replace('return { id: credentials.email', 'const user = await db.findUser(credentials.email);\n        return { id: user.id')
  );
  const build = quiet();
  assert.deepEqual(checkGeneratedFilesForCommand(cwd, 'build', { ...build }), { blocked: false });
  assert.match(build.lines.join('\n'), /auth\.ts looks like it came from `vista g` .* Run `vista g adopt`/);
});

test('vista g adopt tracks an edited file at the oldest version until the user reviews it', async () => {
  const cwd = await legacyAuthApp();
  fs.appendFileSync(path.join(cwd, 'auth.ts'), '// my change\n');
  const out = quiet();
  assert.equal(await runGenerateCommand(['adopt'], { cwd, ...out }), 0);
  assert.match(out.lines.join('\n'), /tracked auth\.ts \(auth\/config v1, edited\)/);
  assert.match(out.lines.join('\n'), /CRITICAL/);
  assert.deepEqual(checkGeneratedFilesForCommand(cwd, 'build', { ...quiet() }), { blocked: true });

  assert.equal(await runGenerateCommand(['update', '--accept', 'auth.ts'], { cwd, ...quiet() }), 0);
  assert.deepEqual(checkGeneratedFilesForCommand(cwd, 'build', { ...quiet() }), { blocked: false });
});

test('vista g adopt skips files at generator paths that did not come from a template', async () => {
  const cwd = workspace();
  fs.writeFileSync(
    path.join(cwd, 'middleware.ts'),
    "import { rateLimit } from './lib/rate-limit';\n\nexport default function middleware(request) {\n  return rateLimit(request);\n}\n"
  );
  const out = quiet();
  await runGenerateCommand(['adopt'], { cwd, ...out });
  assert.match(out.lines.join('\n'), /No untracked generated files found/);
  assert.equal(fs.existsSync(path.join(cwd, 'vista-generated.json')), false);
});

test('vista g adopt works out which variant of a template produced a file', async () => {
  const cwd = workspace();
  await runGenerateCommand(['procedure', 'create-user', 'post'], { cwd, ...quiet() });
  fs.rmSync(path.join(cwd, 'vista-generated.json'));
  await runGenerateCommand(['adopt'], { cwd, ...quiet() });
  const entry = readManifest(cwd).files['app/api/procedures/create-user.ts'];
  assert.equal(entry.args.method, 'post');
  assert.equal(entry.hash, hashGeneratedContent(read(cwd, 'app/api/procedures/create-user.ts')));
});

test('an up-to-date app without a manifest reports nothing', async () => {
  const cwd = workspace();
  await generateAuth(cwd);
  fs.rmSync(path.join(cwd, 'vista-generated.json'));
  const out = quiet();
  assert.deepEqual(checkGeneratedFilesForCommand(cwd, 'build', { ...out }), { blocked: false });
  assert.deepEqual(out.lines, []);
});
