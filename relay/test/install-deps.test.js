// Update runs npm ci after it moves the relay's folder, but only when package-lock.json changed
// (relay/install-deps.js). Real git, a fake npm.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { installIfLockChanged } = require('../install-deps.js');

const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, encoding: 'utf8' }).trim();
function repo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'install-deps-'));
  git(dir, 'init', '-q');
  fs.writeFileSync(path.join(dir, 'package-lock.json'), '{"a":1}\n');
  fs.writeFileSync(path.join(dir, 'other.txt'), '1\n');
  git(dir, 'add', '.'); git(dir, 'commit', '-qm', 'one');
  return dir;
}
const commit = (dir, file, text) => { fs.writeFileSync(path.join(dir, file), text); git(dir, 'add', '.'); git(dir, 'commit', '-qm', file); return git(dir, 'rev-parse', 'HEAD'); };

test('runs npm ci with no dev packages when the lockfile changed and the folder has none', async () => {
  const dir = repo();
  const from = git(dir, 'rev-parse', 'HEAD');
  const to = commit(dir, 'package-lock.json', '{"a":2}\n');
  const calls = [];
  const out = await installIfLockChanged(dir, from, to, async (cwd, args) => { calls.push({ cwd, args }); });
  assert.strictEqual(out, true);
  assert.deepStrictEqual(calls, [{ cwd: dir, args: ['ci', '--omit=dev'] }]);
});

test('keeps the dev tools when the folder has them', async () => {
  const dir = repo();
  fs.mkdirSync(path.join(dir, 'node_modules', '.bin'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'node_modules', '.bin', 'eslint'), '');
  const from = git(dir, 'rev-parse', 'HEAD');
  const to = commit(dir, 'package-lock.json', '{"a":4}\n');
  const calls = [];
  await installIfLockChanged(dir, from, to, async (cwd, args) => { calls.push(args); });
  assert.deepStrictEqual(calls, [['ci']]);
});

test('runs nothing when the lockfile did not change', async () => {
  const dir = repo();
  const from = git(dir, 'rev-parse', 'HEAD');
  const to = commit(dir, 'other.txt', '2\n');
  const calls = [];
  assert.strictEqual(await installIfLockChanged(dir, from, to, async () => { calls.push(1); }), false);
  assert.deepStrictEqual(calls, []);
});

test('a failed install says what failed', async () => {
  const dir = repo();
  const from = git(dir, 'rev-parse', 'HEAD');
  const to = commit(dir, 'package-lock.json', '{"a":3}\n');
  await assert.rejects(installIfLockChanged(dir, from, to, async () => { throw new Error('boom'); }), /npm ci.*boom/);
});

test('a rollback across a changed lockfile runs npm ci in the folder it went back to', async () => {
  const dir = repo();
  const prev = git(dir, 'rev-parse', 'HEAD');
  const failed = commit(dir, 'package-lock.json', '{"a":5}\n');
  process.env.RELAY_UPDATE_DIR = dir;
  try {
    const calls = [];
    await require('../rollback.js').checkoutAndInstall(prev, failed, 'it failed', async (cwd, args) => { calls.push({ cwd, args, lock: fs.readFileSync(path.join(cwd, 'package-lock.json'), 'utf8') }); });
    assert.strictEqual(git(dir, 'rev-parse', 'HEAD'), prev);
    assert.deepStrictEqual(calls, [{ cwd: dir, args: ['ci', '--omit=dev'], lock: '{"a":1}\n' }]);
  } finally { delete process.env.RELAY_UPDATE_DIR; }
});

test('a rollback whose install fails is still on the earlier commit and still recorded', async () => {
  const dir = repo();
  const prev = git(dir, 'rev-parse', 'HEAD');
  const failed = commit(dir, 'package-lock.json', '{"a":6}\n');
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rollback-state-'));
  process.env.RELAY_UPDATE_DIR = dir;
  process.env.RELAY_GOOD_FILE = path.join(stateDir, 'good-commit.json');
  try {
    const rollback = require('../rollback.js');
    await assert.rejects(rollback.checkoutAndInstall(prev, failed, 'it failed', async () => { throw new Error('boom'); }), (e) => e.moved === true && /npm ci.*boom/.test(e.message));
    assert.strictEqual(git(dir, 'rev-parse', 'HEAD'), prev);
    assert.strictEqual(rollback.read().rollback.failed, failed);
    assert.strictEqual(rollback.read().rollback.running, prev);
  } finally { delete process.env.RELAY_UPDATE_DIR; delete process.env.RELAY_GOOD_FILE; }
});
