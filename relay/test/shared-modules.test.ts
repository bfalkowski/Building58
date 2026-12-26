// The checkout that task worktrees come from keeps installed packages (relay/shared-modules.ts): a new
// worktree links them, a failed install links nothing, and a branch with another bun.lock gets no link.
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import { relay, makeRepo, until } from './helpers.ts';

const sh = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, encoding: 'utf8' }).trim();
function project(home, name, lock) {
  const repo = makeRepo(home, name);
  fs.writeFileSync(path.join(repo, '.gitignore'), 'node_modules\n');
  fs.writeFileSync(path.join(repo, 'bun.lock'), lock);
  sh(repo, 'add', '.');
  sh(repo, 'commit', '-qm', 'lock');
  return repo;
}
function stubBun(home, fails) {
  const bin = path.join(home, 'stub-bun'), log = path.join(home, 'stub-bun.log');
  fs.writeFileSync(bin, '#!/bin/sh\necho "$PWD $@" >> "' + log + '"\n' + (fails ? 'echo "no network" >&2; exit 1\n' : 'mkdir -p node_modules/.bin && : > node_modules/.bin/eslint && cp bun.lock node_modules/lock-copy\n'), { mode: 0o755 });
  return { bin, log };
}
const runs = (log) => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean) : []);

test('worktrees link packages the room installed', async (t) => {
  const home = fs.mkdtempSync(path.join(fs.realpathSync(process.env.TMPDIR || '/tmp'), 'shared-modules-'));
  const ok = stubBun(home, false);
  const R = await relay({ RELAY_BUN_CMD: ok.bin }, home);
  t.after(R.stop);
  const stop = async (task) => { await R.call('POST', '/terminals/' + task.worker.terminal + '/stop', {}); await until(async () => !(await R.call('GET', '/terminals')).body.terminals.some((x) => x.id === task.worker.terminal), 'it to stop'); };

  await t.test('a main checkout with no packages is installed once, and the worktrees link it', async () => {
    const repo = project(R.home, 'bare', '{"v":1}\n');
    const a = (await R.call('POST', '/tasks', { title: 'First', repo })).body.task;
    const link = path.join(a.worktree, 'node_modules');
    assert.ok(fs.lstatSync(link).isSymbolicLink());
    assert.ok(fs.existsSync(path.join(link, '.bin', 'eslint')), 'dev tools are there');
    const b = (await R.call('POST', '/tasks', { title: 'Second', repo })).body.task;
    assert.ok(fs.lstatSync(path.join(b.worktree, 'node_modules')).isSymbolicLink());
    assert.strictEqual(runs(ok.log).filter((l) => l.includes(path.join('.git', 'room-modules') + path.sep)).length, 1, 'one install, in a folder of its own, for two worktrees');
    await stop(a); await stop(b);
  });

  await t.test('a main checkout that already has packages is not installed again', async () => {
    const repo = project(R.home, 'has', '{"v":2}\n');
    fs.mkdirSync(path.join(repo, 'node_modules', '.bin'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'node_modules', '.bin', 'eslint'), '');
    fs.writeFileSync(path.join(repo, 'node_modules', '.room-lock'), sh(repo, 'hash-object', 'bun.lock') + '\n');
    const before = runs(ok.log).length;
    const next = (await R.call('POST', '/tasks', { title: 'Two', repo })).body.task;
    assert.strictEqual(runs(ok.log).length, before);
    assert.ok(fs.lstatSync(path.join(next.worktree, 'node_modules')).isSymbolicLink());
    await stop(next);
  });

  await t.test('when main on the remote moves bun.lock, the checkout follows it and installs again', async () => {
    const repo = project(R.home, 'moving', '{"v":5}\n');
    const origin = path.join(R.home, 'moving-origin.git');
    sh(R.home, 'clone', '-q', '--bare', repo, origin);
    sh(repo, 'remote', 'add', 'origin', origin);
    sh(repo, 'fetch', '-q', 'origin');
    sh(repo, 'branch', '-q', '-u', 'origin/main');
    const first = (await R.call('POST', '/tasks', { title: 'Before', repo })).body.task;
    const pusher = path.join(R.home, 'moving-pusher');
    sh(R.home, 'clone', '-q', origin, pusher);
    fs.writeFileSync(path.join(pusher, 'bun.lock'), '{"v":6}\n');
    sh(pusher, 'commit', '-qam', 'new lock');
    sh(pusher, 'push', '-q', 'origin', 'main');
    const before = runs(ok.log).length;
    const next = (await R.call('POST', '/tasks', { title: 'After', repo })).body.task;
    assert.strictEqual(fs.readFileSync(path.join(repo, 'bun.lock'), 'utf8'), '{"v":6}\n');
    assert.strictEqual(runs(ok.log).length, before + 1, 'one new install');
    const lockIn = (task) => fs.readFileSync(path.join(task.worktree, 'node_modules', 'lock-copy'), 'utf8');
    assert.strictEqual(lockIn(first), '{"v":5}\n', 'a running Dev keeps the packages it started on');
    assert.strictEqual(lockIn(next), '{"v":6}\n');
    assert.notStrictEqual(fs.realpathSync(path.join(first.worktree, 'node_modules')), fs.realpathSync(path.join(next.worktree, 'node_modules')));
    assert.strictEqual(fs.readdirSync(path.join(repo, '.git', 'room-modules')).length, 2, 'both folders stay while a worktree links them');
    assert.ok(fs.lstatSync(path.join(next.worktree, 'node_modules')).isSymbolicLink());
    await stop(first); await stop(next);
  });

  await t.test('a branch that changes bun.lock gets no link, so its Dev installs its own', async () => {
    const repo = project(R.home, 'changed', '{"v":3}\n');
    sh(repo, 'checkout', '-qb', 'newer');
    fs.writeFileSync(path.join(repo, 'bun.lock'), '{"v":4}\n');
    sh(repo, 'commit', '-qam', 'new lock');
    sh(repo, 'checkout', '-q', 'main');
    const same = (await R.call('POST', '/tasks', { title: 'Same lock', repo, base: 'main' })).body.task;
    assert.ok(fs.lstatSync(path.join(same.worktree, 'node_modules')).isSymbolicLink());
    const other = (await R.call('POST', '/tasks', { title: 'Other lock', repo, base: 'newer' })).body.task;
    assert.ok(!fs.existsSync(path.join(other.worktree, 'node_modules')), 'no link');
    assert.ok(fs.existsSync(path.join(repo, 'node_modules', '.bin', 'eslint')), 'the shared packages stay');
    await stop(same); await stop(other);
  });
});

test('a failed install links nothing and leaves no stamp', async (t) => {
  const home = fs.mkdtempSync(path.join(fs.realpathSync(process.env.TMPDIR || '/tmp'), 'shared-modules-'));
  const bad = stubBun(home, true);
  const R = await relay({ RELAY_BUN_CMD: bad.bin }, home);
  t.after(R.stop);
  const repo = project(R.home, 'broken', '{"v":1}\n');
  const task = (await R.call('POST', '/tasks', { title: 'No network', repo })).body.task;
  assert.ok(!fs.existsSync(path.join(task.worktree, 'node_modules')));
  assert.ok(!fs.existsSync(path.join(repo, 'node_modules', '.room-lock')));
  assert.strictEqual(runs(bad.log).length, 1);
  assert.ok(task.history.some((h) => h.type === 'note' && /packages are missing.*no network/.test(h.note)), 'a note says so');
  assert.ok(!fs.existsSync(path.join(repo, '.git', 'room-modules', fs.readdirSync(path.join(repo, '.git', 'room-modules'))[0] || 'x')), 'no half folder');
  await R.call('POST', '/terminals/' + task.worker.terminal + '/stop', {});
});
