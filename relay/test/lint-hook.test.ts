// The pre-commit lint check (.githooks/lint-staged.js), run by real git commits in a throwaway repo
// with a small ESLint config of its own. ESLint is found the way Node finds it from the repo, so the test
// also runs in a task worktree that has no node_modules of its own. With no node_modules near, Bun would
// fetch the newest ESLint from the registry by itself and lint with it, so the hooks run with --no-install,
// and bunfig.toml turns that off for Bun started in the repo.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawnSync, execFileSync } from 'child_process';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const HOOKS = path.join(ROOT, '.githooks');
const MODULES = path.resolve(require.resolve('eslint/package.json', { paths: [ROOT] }), '..', '..');
const CONFIG = "module.exports = [{ rules: { 'no-unused-vars': 'error' } }];\n";

function attempt(files, { eslint = true } = {}) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'office-lint-hook-'));
  try {
    const run = (...a) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: repo, encoding: 'utf8' });
    execFileSync('git', ['init', '-q', repo]);
    fs.writeFileSync(path.join(repo, '.gitignore'), 'node_modules\n');
    fs.writeFileSync(path.join(repo, 'eslint.config.js'), CONFIG);
    run('add', '-A');
    run('commit', '-q', '--no-verify', '-m', 'init');
    run('config', 'core.hooksPath', HOOKS);
    if (eslint) fs.symlinkSync(MODULES, path.join(repo, 'node_modules'));
    for (const [file, text] of Object.entries<any>(files)) fs.writeFileSync(path.join(repo, file), text);
    run('add', '-A');
    const r = run('commit', '-qm', 'try');
    return { ok: r.status === 0, out: r.stdout + r.stderr };
  } finally { fs.rmSync(repo, { recursive: true, force: true }); }
}

test('a commit with a lint error is stopped, and the message says why', () => {
  const r = attempt({ 'a.js': 'const unused = 1;\n' });
  assert.strictEqual(r.ok, false);
  assert.match(r.out, /no-unused-vars/);
  assert.match(r.out, /Commit stopped: lint failed/);
});

test('a commit with clean JavaScript goes through', () => {
  assert.strictEqual(attempt({ 'a.js': 'module.exports = 1;\n' }).ok, true);
});

test('only staged JavaScript files are linted', () => {
  assert.strictEqual(attempt({ 'notes.md': 'const unused = 1;\n' }).ok, true);
});

test('with no ESLint installed, the commit goes through with a note', () => {
  const r = attempt({ 'a.js': 'const unused = 1;\n' }, { eslint: false });
  assert.strictEqual(r.ok, true);
  assert.match(r.out, /Lint check skipped/);
});

test('the secret check still runs first', () => {
  const r = attempt({ 'a.js': 'module.exports = "' + 'AKIA' + 'ABCDEFGHIJKLMNOP";\n' });
  assert.strictEqual(r.ok, false);
  assert.doesNotMatch(r.out, /Commit stopped: lint failed/);
});

test('Bun never fetches a missing package by itself: bunfig.toml turns it off, and each hook passes --no-install', () => {
  assert.match(fs.readFileSync(path.join(ROOT, 'bunfig.toml'), 'utf8'), /^\[install\]\nauto = "disable"$/m);
  for (const hook of ['pre-commit', 'pre-push']) {
    const lines = fs.readFileSync(path.join(HOOKS, hook), 'utf8').split('\n').filter((l) => /\bbun /.test(l));
    assert.ok(lines.length > 0, hook + ' runs bun');
    for (const l of lines) assert.match(l, /\bbun --no-install /, hook + ': ' + l);
  }
});
