import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
const { relay, makeRepo, until } = require('./helpers.ts');

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const WT = require('../worktrees.ts');

test('where checkouts live', async (t) => {
  const R = await relay(), { call } = R;
  t.after(R.stop);
  const repo = makeRepo(R.home, 'proj');
  const base = path.join(R.home, '.office-world', 'worktrees', 'proj');
  const stop = async (id) => { await call('POST', '/terminals/' + id + '/stop', {}); await until(async () => !(await call('GET', '/terminals')).body.terminals.some((x) => x.id === id), 'it to stop'); };

  await t.test('a new task checks out under the folder outside the repo, and leaves the repo alone', async () => {
    const task = (await call('POST', '/tasks', { title: 'Outside', repo })).body.task;
    assert.strictEqual(path.dirname(task.worktree), base);
    assert.ok(!fs.existsSync(path.join(repo, '.worktrees')), 'nothing is made inside the repo');
    assert.strictEqual(sh(task.worktree, 'rev-parse', '--abbrev-ref', 'HEAD'), task.branch);
    await stop(task.worker.terminal);
    await call('POST', '/tasks/' + task.id + '/move', { to: 'done' });
    assert.strictEqual((await call('POST', '/tasks/' + task.id + '/clean', {})).status, 200);
    assert.ok(!fs.existsSync(task.worktree));
  });

  await t.test('an old checkout under .worktrees still counts as a checkout of its project', () => {
    const old = path.join(repo, '.worktrees', 'old-one');
    assert.ok(WT.isCheckout(old));
    assert.strictEqual(WT.projectOf(old), 'proj');
    assert.strictEqual(WT.projectOf(path.join(old, 'src')), 'proj');
    assert.strictEqual(WT.projectOf(repo), null);
  });

  await t.test('cleanup removes only finished checkouts and never a folder git does not know', async () => {
    const live = (await call('POST', '/tasks', { title: 'Live', repo })).body.task;
    const gone = path.join(base, 'gone-1'), stranger = path.join(base, 'stranger');
    sh(repo, 'worktree', 'add', '-q', '-b', 'gone-1', gone);
    fs.mkdirSync(stranger, { recursive: true });
    fs.writeFileSync(path.join(stranger, 'mine.txt'), 'keep\n');
    const dirty = path.join(base, 'dirty-1');
    sh(repo, 'worktree', 'add', '-q', '-b', 'dirty-1', dirty);
    fs.writeFileSync(path.join(dirty, 'wip.txt'), 'wip\n');
    const env = { RELAY_STATE_DIR: path.join(R.home, '.office-world'), RELAY_WORKTREES: path.join(R.home, '.office-world', 'worktrees'), RELAY_URL: 'http://127.0.0.1:' + R.port, RELAY_KEY: 'test-key-for-the-relay-tests', CHANNEL: 't' };
    fs.writeFileSync(path.join(env.RELAY_STATE_DIR, 'tasks.json'), JSON.stringify({ t: [{ state: 'working', worktree: gone }] }));
    const used = await WT.inUse(env);
    assert.ok(!used.has(gone), 'a stale state file does not decide what is in use: the relay does');
    const states = Object.fromEntries(WT.scan(env, used).map((r) => [path.basename(r.folder), r.state]));
    assert.strictEqual(states[path.basename(live.worktree)], 'in use');
    assert.strictEqual(states['gone-1'], 'finished');
    assert.strictEqual(states.stranger, 'unknown');
    const done = Object.fromEntries(WT.clean(env, used).map((r) => [path.basename(r.folder), r.state]));
    assert.strictEqual(done['gone-1'], 'removed');
    assert.strictEqual(done['dirty-1'], 'kept');
    assert.strictEqual(done.stranger, 'unknown');
    assert.ok(!fs.existsSync(gone));
    assert.ok(fs.existsSync(path.join(stranger, 'mine.txt')));
    assert.ok(fs.existsSync(path.join(dirty, 'wip.txt')));
    assert.ok(fs.existsSync(live.worktree), 'a task that is not done keeps its checkout');
    await stop(live.worker.terminal);
  });

  await t.test('every named channel is asked, and no channel named stops the call', async () => {
    const env = { RELAY_URL: 'http://127.0.0.1:' + R.port, RELAY_KEY: 'test-key-for-the-relay-tests' };
    await assert.rejects(WT.inUse(env), /Name the room's channels in CHANNEL/);
    const seen: string[] = [];
    const real = globalThis.fetch;
    globalThis.fetch = (async (url) => { seen.push(String(url).replace(/^.*\/channels\//, '')); return real(url, { headers: { Authorization: 'Bearer test-key-for-the-relay-tests' } }); }) as any;
    try { await WT.inUse({ ...env, CHANNEL: 't, other' }); } finally { globalThis.fetch = real; }
    assert.deepStrictEqual(seen, ['t/tasks', 't/checkouts', 'other/tasks', 'other/checkouts']);
  });

  await t.test('with no relay to ask, nothing is listed as in use and the call stops', async () => {
    await assert.rejects(WT.inUse({ RELAY_URL: 'http://127.0.0.1:1', CHANNEL: 't' }), /Could not ask the relay.*Nothing was removed/);
  });

  await t.test('RELAY_WORKTREES moves the folder, and a hook cwd with no symlink in it names the project', () => {
    const env = { RELAY_WORKTREES: path.join(R.home, 'elsewhere') };
    assert.strictEqual(WT.root(env), path.join(R.home, 'elsewhere'));
    assert.strictEqual(WT.projectOf(path.join(R.home, 'elsewhere', 'proj', 'x', 'sub'), env), 'proj');
    assert.strictEqual(WT.projectOf(path.join(R.home, 'elsewhere'), env), null);
    assert.strictEqual(WT.projectOf('/somewhere/proj/.worktrees/x', env), 'proj');
    const before = process.env.RELAY_WORKTREES;
    process.env.RELAY_WORKTREES = env.RELAY_WORKTREES;
    try { assert.strictEqual(require('../office-hook.ts').projectOf(path.join(env.RELAY_WORKTREES, 'proj', 'x')), 'proj'); } finally { if (before === undefined) delete process.env.RELAY_WORKTREES; else process.env.RELAY_WORKTREES = before; }
  });
});
