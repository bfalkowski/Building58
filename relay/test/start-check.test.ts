// The start check against real checkouts (relay/start-check.ts): a repo with no identity, a remote that cannot be reached, and one that answers.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';

process.env.RELAY_JAMS_FILE = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'start-check-')), 'jams.json');
const { gate, needsOf } = await import('../start-check.ts');
const jamsModule = await import('../jams.ts');

const T0 = Date.UTC(2026, 11, 26, 9, 0);
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'start-check-home-'));
for (const k of Object.keys(process.env)) if (/^GIT_(CONFIG_(COUNT|PARAMETERS|KEY_|VALUE_)|AUTHOR_|COMMITTER_)/.test(k)) delete process.env[k];
Object.assign(process.env, { HOME, XDG_CONFIG_HOME: HOME, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' });
const env = { ...process.env };
const run = (cwd, ...args) => execFileSync('git', args, { cwd, env, stdio: 'pipe' });
function repo(name) {
  const dir = path.join(HOME, name);
  fs.mkdirSync(dir);
  run(dir, 'init', '-q', '-b', 'main');
  return dir;
}
const setIdentity = (dir) => { run(dir, 'config', 'user.name', 'Ada'); run(dir, 'config', 'user.email', 'ada@example.com'); };

test('no identity starts nothing and shows one item; with both set it starts and the item goes', async () => {
  const dir = repo('plain');
  const bad = await gate('c1', dir);
  assert.strictEqual(bad.ok, false);
  assert.match(bad.idle, /identity check failed in plain: git has no user\.name and user\.email/);
  assert.strictEqual(needsOf('c1').length, 1);
  assert.strictEqual(needsOf('c1')[0].kind, 'start-check');
  setIdentity(dir);
  assert.strictEqual((await gate('c1', dir)).ok, true);
  assert.deepStrictEqual(needsOf('c1'), []);
});

test('only one of the two set still fails, and names it', async () => {
  const dir = repo('half');
  run(dir, 'config', 'user.name', 'Ada');
  const bad = await gate('c2', dir);
  assert.strictEqual(bad.ok, false);
  assert.match(bad.idle, /git has no user\.email/);
  assert.doesNotMatch(bad.idle, /no user\.name/);
});

test('a remote that cannot be asked fails the remote check, one that answers passes, and one jam is logged for the period', async () => {
  const dir = repo('remote');
  setIdentity(dir);
  run(dir, 'remote', 'add', 'origin', path.join(HOME, 'nowhere.git'));
  const bad = await gate('c3', dir, T0);
  assert.strictEqual(bad.ok, false);
  assert.match(bad.idle, /remote check failed in remote/);
  await gate('c3', dir, T0 + 1000);
  const mine = () => jamsModule.listOf('c3').filter((j) => /^start-check: Remote/.test(j.fix || ''));
  assert.strictEqual(mine().length, 1, 'one jam for two looks in one period');
  const bare = path.join(HOME, 'there.git');
  run(HOME, 'init', '-q', '--bare', bare);
  run(dir, 'remote', 'set-url', 'origin', bare);
  assert.strictEqual((await gate('c3', dir, T0 + 2000)).ok, true);
  assert.deepStrictEqual(needsOf('c3'), []);
  run(dir, 'remote', 'set-url', 'origin', path.join(HOME, 'gone.git'));
  assert.strictEqual((await gate('c3', dir, T0 + 2000)).ok, true, 'a pass is kept for 20 seconds');
  assert.strictEqual((await gate('c3', dir, T0 + 30000)).ok, false);
  assert.strictEqual(mine().length, 2, 'a new period logs a new jam');
});

test('a repo with no remote passes the remote check', async () => {
  const dir = repo('local');
  setIdentity(dir);
  assert.strictEqual((await gate('c4', dir)).ok, true);
});

test('the author and committer variables stand for the identity, and one of them alone does not', async () => {
  const dir = repo('env');
  const names = ['GIT_AUTHOR_NAME', 'GIT_AUTHOR_EMAIL', 'GIT_COMMITTER_NAME', 'GIT_COMMITTER_EMAIL'];
  try {
    assert.strictEqual((await gate('c5', dir, T0)).ok, false);
    for (const n of names.slice(0, 3)) process.env[n] = 'x';
    assert.strictEqual((await gate('c5', dir, T0)).ok, false, 'no committer email');
    process.env[names[3]] = 'x@x';
    assert.strictEqual((await gate('c5', dir, T0)).ok, true);
  } finally { for (const n of names) delete process.env[n]; }
});
