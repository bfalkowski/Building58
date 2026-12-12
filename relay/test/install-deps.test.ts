// Update installs the packages after it moves the relay's folder, but only when the lockfile changed
// (relay/install-deps.ts): bun install for a commit with bun.lock. An older one with only package-lock.json
// needs Node, so it is refused and nothing runs. Real git, a fake installer.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import { installIfLockChanged } from '../install-deps.ts';

const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, encoding: 'utf8' }).trim();
function repo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'install-deps-'));
  git(dir, 'init', '-q');
  fs.writeFileSync(path.join(dir, 'bun.lock'), '{"a":1}\n');
  fs.writeFileSync(path.join(dir, 'other.txt'), '1\n');
  git(dir, 'add', '.'); git(dir, 'commit', '-qm', 'one');
  return dir;
}
const commit = (dir, file, text) => { fs.writeFileSync(path.join(dir, file), text); git(dir, 'add', '.'); git(dir, 'commit', '-qm', file); return git(dir, 'rev-parse', 'HEAD'); };

test('runs bun install with no dev packages when bun.lock changed and the folder has none', async () => {
  const dir = repo();
  const from = git(dir, 'rev-parse', 'HEAD');
  const to = commit(dir, 'bun.lock', '{"a":2}\n');
  const calls = [];
  const out = await installIfLockChanged(dir, from, to, async (cwd, cmd) => { calls.push({ cwd, cmd }); });
  assert.strictEqual(out, true);
  assert.deepStrictEqual(calls, [{ cwd: dir, cmd: ['bun', 'install', '--frozen-lockfile', '--production'] }]);
});

test('a commit from before bun.lock, with only package-lock.json, is refused and runs nothing', async () => {
  const dir = repo();
  const from = git(dir, 'rev-parse', 'HEAD');
  git(dir, 'rm', '-q', 'bun.lock');
  const to = commit(dir, 'package-lock.json', '{"b":1}\n');
  const calls = [];
  await assert.rejects(installIfLockChanged(dir, from, to, async (cwd, cmd) => { calls.push(cmd); }), /before Building58 moved to Bun.*0\.6\.x/);
  assert.deepStrictEqual(calls, []);
});

test('keeps the dev tools when the folder has them', async () => {
  const dir = repo();
  fs.mkdirSync(path.join(dir, 'node_modules', '.bin'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'node_modules', '.bin', 'eslint'), '');
  const from = git(dir, 'rev-parse', 'HEAD');
  const to = commit(dir, 'bun.lock', '{"a":4}\n');
  const calls = [];
  await installIfLockChanged(dir, from, to, async (cwd, cmd) => { calls.push(cmd); });
  assert.deepStrictEqual(calls, [['bun', 'install', '--frozen-lockfile']]);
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
  const to = commit(dir, 'bun.lock', '{"a":3}\n');
  await assert.rejects(installIfLockChanged(dir, from, to, async () => { throw new Error('boom'); }), /bun install.*boom/);
});

test('a rollback across a changed lockfile installs in the folder it went back to', async () => {
  const dir = repo();
  const prev = git(dir, 'rev-parse', 'HEAD');
  const failed = commit(dir, 'bun.lock', '{"a":5}\n');
  process.env.RELAY_UPDATE_DIR = dir;
  try {
    const calls = [];
    await require('../rollback.ts').checkoutAndInstall(prev, failed, 'it failed', async (cwd, cmd) => { calls.push({ cwd, cmd, lock: fs.readFileSync(path.join(cwd, 'bun.lock'), 'utf8') }); });
    assert.strictEqual(git(dir, 'rev-parse', 'HEAD'), prev);
    assert.deepStrictEqual(calls, [{ cwd: dir, cmd: ['bun', 'install', '--frozen-lockfile', '--production'], lock: '{"a":1}\n' }]);
  } finally { delete process.env.RELAY_UPDATE_DIR; }
});

test('a rollback whose install fails is still on the earlier commit and still recorded', async () => {
  const dir = repo();
  const prev = git(dir, 'rev-parse', 'HEAD');
  const failed = commit(dir, 'bun.lock', '{"a":6}\n');
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rollback-state-'));
  process.env.RELAY_UPDATE_DIR = dir;
  process.env.RELAY_GOOD_FILE = path.join(stateDir, 'good-commit.json');
  try {
    const rollback = require('../rollback.ts');
    await assert.rejects(rollback.checkoutAndInstall(prev, failed, 'it failed', async () => { throw new Error('boom'); }), (e: any) => e.moved === true && /bun install.*boom/.test(e.message));
    assert.strictEqual(git(dir, 'rev-parse', 'HEAD'), prev);
    assert.strictEqual(rollback.read().rollback.failed, failed);
    assert.strictEqual(rollback.read().rollback.running, prev);
  } finally { delete process.env.RELAY_UPDATE_DIR; delete process.env.RELAY_GOOD_FILE; }
});
