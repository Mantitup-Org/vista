#!/usr/bin/env node
'use strict';

/**
 * Regression tests for Mantitup-Org/vista#221:
 * On Windows, PATH-resolved `.cmd`/`.bat` shims must execute cleanly via cmd.exe
 * with safe quoting (no shell injection), and `spawnSync` errors must be surfaced
 * in `stderr` instead of silently dropped.
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

const runner = require(path.join(__dirname, '..', '..', 'dist', 'deploy', 'cli-runner.js'));

const IS_WIN = process.platform === 'win32';

function withTempDir(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vista-cli-test-'));
  const origPath = process.env.PATH;
  try {
    process.env.PATH = dir + path.delimiter + origPath;
    return fn(dir);
  } finally {
    process.env.PATH = origPath;
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('#221 repro: PATH-resolved .cmd shim runs on Windows', { skip: !IS_WIN }, () => {
  withTempDir((dir) => {
    fs.writeFileSync(path.join(dir, 'vista-bounty-probe.cmd'), '@echo off\r\necho VISTA_CLI_OK\r\n');
    assert.equal(runner.isCliAvailable('vista-bounty-probe'), true);
    const res = runner.runCliCommand('vista-bounty-probe', { cwd: dir });
    assert.equal(res.ok, true, `expected ok=true, got: ${JSON.stringify(res)}`);
    assert.equal(res.missingCli, false);
    assert.match(res.stdout, /VISTA_CLI_OK/);
  });
});

test('#221: .cmd shim preserves quoted argument boundaries with spaces', { skip: !IS_WIN }, () => {
  withTempDir((dir) => {
    fs.writeFileSync(
      path.join(dir, 'vista-arg-probe.cmd'),
      '@echo off\r\necho ARG1=[%~1] ARG2=[%~2]\r\n'
    );
    const res = runner.runCliCommand('vista-arg-probe "hello world" plain', { cwd: dir });
    assert.equal(res.ok, true, `expected ok=true, got: ${JSON.stringify(res)}`);
    assert.match(res.stdout, /ARG1=\[hello world\] ARG2=\[plain\]/);
  });
});

test('#221: unsafe cmd.exe metacharacters fail closed without executing', { skip: !IS_WIN }, () => {
  withTempDir((dir) => {
    fs.writeFileSync(path.join(dir, 'vista-safe-probe.cmd'), '@echo off\r\necho SHOULD_NOT_RUN\r\n');
    for (const arg of ['%PATH%', 'x&echo PWNED', 'x|echo PWNED', 'x<in', 'x>out', 'x^y', '(x)']) {
      const res = runner.runCliCommand(`vista-safe-probe "${arg}"`, { cwd: dir });
      assert.equal(res.ok, false, `expected refusal for ${arg}, got: ${JSON.stringify(res)}`);
      assert.match(res.stderr, /Refusing to run|cannot be safely quoted/i);
      assert.doesNotMatch(res.stdout, /SHOULD_NOT_RUN|PWNED/);
    }
  });
});

test('#221: options.env.PATH resolves .cmd shim without mutating process.env.PATH', { skip: !IS_WIN }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vista-cli-env-'));
  const origPath = process.env.PATH;
  try {
    fs.writeFileSync(path.join(dir, 'vista-env-probe.cmd'), '@echo off\r\necho ENV_PATH_OK\r\n');
    const res = runner.runCliCommand('vista-env-probe', {
      cwd: os.tmpdir(),
      env: { PATH: dir + path.delimiter + origPath },
    });
    assert.equal(res.ok, true, `expected ok=true, got: ${JSON.stringify(res)}`);
    assert.equal(res.missingCli, false);
    assert.match(res.stdout, /ENV_PATH_OK/);
    assert.equal(process.env.PATH, origPath);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('#221: missing CLI returns missingCli=true and non-empty diagnostic', () => {
  const res = runner.runCliCommand('definitely-nonexistent-vista-cli-xyz-999', {
    cwd: os.tmpdir(),
  });
  assert.equal(res.ok, false);
  assert.equal(res.missingCli, true);
  assert.ok(res.stderr.length > 0, 'stderr must explain the failure');
});

test('#221: dryRun bypasses execution cleanly', () => {
  const res = runner.runCliCommand('definitely-nonexistent-vista-cli-xyz-999', {
    cwd: os.tmpdir(),
    dryRun: true,
  });
  assert.equal(res.ok, true);
  assert.equal(res.stdout, '');
  assert.equal(res.stderr, '');
});
