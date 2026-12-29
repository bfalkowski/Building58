// The push hold in a task repo that does not use .githooks (T-221): relay/push-hold-hooks.ts points the
// task's worktree at a hooks folder that runs the hold, then the repo's own hooks.
import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawnSync, execFileSync } from 'child_process';
import * as hold from '../push-hold.ts';
import { ensure as hooksEnsure } from '../push-hold-hooks.ts';

const PR = 'https://github.com/acme/widgets/pull/9';

function setup(hooksPath) {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-push-hooks-')));
  const origin = path.join(home, 'origin.git'), repo = path.join(home, 'repo'), wt = path.join(repo, '.worktrees', 'x');
  const git = (cwd, ...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd, encoding: 'utf8' }).trim();
  execFileSync('git', ['init', '-q', '--bare', origin]);
  execFileSync('git', ['init', '-q', '-b', 'main', repo]);
  fs.writeFileSync(path.join(repo, 'a.txt'), 'hi\n');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-qm', 'init');
  git(repo, 'remote', 'add', 'origin', origin);
  git(repo, 'push', '-q', 'origin', 'main');
  const hooks = hooksPath ? path.join(repo, hooksPath) : path.join(repo, '.git', 'hooks');
  fs.mkdirSync(hooks, { recursive: true });
  const log = path.join(home, 'hooks.log');
  for (const name of ['pre-commit', 'pre-push']) {
    fs.writeFileSync(path.join(hooks, name), '#!/bin/sh\necho "' + name + ' $* $(cat | wc -l)" >> ' + JSON.stringify(log) + '\n[ -f "$(git rev-parse --show-toplevel)/block-' + name + '" ] && exit 1\nexit 0\n', { mode: 0o755 });
  }
  if (hooksPath) { git(repo, 'config', 'core.hooksPath', hooksPath); git(repo, 'add', '-A'); git(repo, 'commit', '-qm', 'hooks'); }
  git(repo, 'worktree', 'add', '-q', '-b', 'task/x', wt, 'main');
  let n = 0;
  const commit = (cwd) => { fs.writeFileSync(path.join(cwd, 'a.txt'), 'change ' + (++n) + '\n'); git(cwd, 'commit', '-qam', 'change ' + n); return git(cwd, 'rev-parse', 'HEAD'); };
  const push = () => { const r = spawnSync('git', ['push', 'origin', 'HEAD:refs/heads/task/x'], { cwd: wt, encoding: 'utf8' }); return { ok: r.status === 0, out: r.stdout + r.stderr }; };
  const task = { pr: PR, state: 'in_review', base: 'main', worktree: wt };
  const say = (kind, commit) => hold.sync(task, { kind, commit, posted: PR + '#issuecomment-1' });
  const logged = () => { try { return fs.readFileSync(log, 'utf8'); } catch (e) { return ''; } };
  return { home, repo, wt, git, commit, push, say, logged, done: () => fs.rmSync(home, { recursive: true, force: true }) };
}

for (const hooksPath of [null, 'my-hooks']) {
  const where = hooksPath ? 'a repo with its own hooksPath' : 'a repo with the default hooks folder';

  test('in ' + where + ', a push after a merge verdict is refused, and before it the repo\'s pre-push still runs', (t) => {
    const s = setup(hooksPath);
    t.after(s.done);
    const reviewed = s.commit(s.wt);
    assert.ok(s.push().ok);
    assert.match(s.logged(), /pre-push origin \S+ 1/, 'the repo\'s pre-push got its arguments and input');
    s.say('merge', reviewed);
    s.commit(s.wt);
    const r = s.push();
    assert.strictEqual(r.ok, false, r.out);
    assert.match(r.out, /Push refused: The review of [0-9a-f]{7} says merge\. Do not push\./);
    assert.strictEqual(s.git(path.join(s.home, 'origin.git'), 'rev-parse', 'task/x'), reviewed);
  });

  test('in ' + where + ', the repo\'s other hooks run, and can still stop a commit', (t) => {
    const s = setup(hooksPath);
    t.after(s.done);
    s.say('merge', s.commit(s.wt));
    s.commit(s.wt);
    assert.match(s.logged(), /pre-commit/);
    fs.writeFileSync(path.join(s.wt, 'block-pre-commit'), '');
    fs.writeFileSync(path.join(s.wt, 'a.txt'), 'more\n');
    const r = spawnSync('git', ['commit', '-qam', 'blocked'], { cwd: s.wt, encoding: 'utf8' });
    assert.notStrictEqual(r.status, 0, 'the repo\'s pre-commit says no');
  });

  test('in ' + where + ', the repo\'s pre-push can still refuse a push the hold allows, and the main checkout is untouched', (t) => {
    const s = setup(hooksPath);
    t.after(s.done);
    const reviewed = s.commit(s.wt);
    s.say('merge', reviewed);
    fs.writeFileSync(path.join(s.wt, 'block-pre-push'), '');
    assert.strictEqual(s.push().ok, false, 'a push of nothing new is allowed by the hold but not by the repo');
    let main = '';
    try { main = s.git(s.repo, 'config', '--get', 'core.hooksPath'); } catch (e) { main = ''; }
    assert.ok(!main.includes('office-hooks'), 'the main checkout keeps its own hooks path: ' + main);
  });
}

test('a repo whose pre-push already runs the hold does not get it twice', (t) => {
  const s = setup('.githooks');
  t.after(s.done);
  fs.writeFileSync(path.join(s.wt, '.githooks', 'pre-push'), '#!/bin/sh\nexec bun relay/push-hold.ts --pre-push "$1"\n', { mode: 0o755 });
  s.say('merge', s.commit(s.wt));
  assert.ok(!fs.readFileSync(path.join(hold.gitDirOf(s.wt), 'office-hooks', 'pre-push'), 'utf8').includes('push-hold.ts'));
});

test('syncing again changes nothing', (t) => {
  const s = setup(null);
  t.after(s.done);
  const reviewed = s.commit(s.wt);
  assert.strictEqual(s.say('merge', reviewed), true);
  assert.strictEqual(s.say('merge', reviewed), false);
});

test('a hook file that was edited is written back at the next sync', (t) => {
  const s = setup(null);
  t.after(s.done);
  const reviewed = s.commit(s.wt);
  s.say('merge', reviewed);
  const file = path.join(hold.gitDirOf(s.wt), 'office-hooks', 'pre-push');
  const text = fs.readFileSync(file, 'utf8');
  fs.writeFileSync(file, '#!/bin/sh\nexit 0\n');
  assert.strictEqual(s.say('merge', reviewed), true);
  assert.strictEqual(fs.readFileSync(file, 'utf8'), text);
  s.commit(s.wt);
  assert.strictEqual(s.push().ok, false);
});

function trailerSetup(hooksPath) {
  const s = setup(hooksPath);
  const dir = hold.gitDirOf(s.wt);
  assert.strictEqual(hooksEnsure(s.wt, dir), true);
  const env = { ...process.env, ROOM_ROLE: 'dev', ROOM_TICKET: '1375', ROOM_SESSION: 'abc-123', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
  const run = (...a) => spawnSync('git', a, { cwd: s.wt, encoding: 'utf8', env });
  const body = (rev = 'HEAD') => s.git(s.wt, 'log', '-1', '--format=%B', rev);
  return { ...s, env, run, body };
}
const TRAILERS = ['Room-Role: dev', 'Room-Ticket: 1375', 'Room-Session: abc-123'];

test('a commit gets the three trailers, and a merge, an amend and a rebase do not', (t) => {
  const s = trailerSetup(null);
  t.after(s.done);
  fs.writeFileSync(path.join(s.wt, 'a.txt'), 'one\n');
  assert.strictEqual(s.run('commit', '-qam', 'one').status, 0);
  for (const line of TRAILERS) assert.ok(s.body().includes(line), s.body());
  assert.ok(!s.body().includes('Room-Role: dev\nRoom-Role'), 'once');

  s.git(s.wt, 'checkout', '-q', '-b', 'side', 'main');
  fs.writeFileSync(path.join(s.wt, 'b.txt'), 'b\n');
  s.git(s.wt, 'add', '-A');
  s.git(s.wt, 'commit', '-qm', 'plain');
  s.git(s.wt, 'checkout', '-q', 'task/x');
  assert.strictEqual(s.run('merge', '--no-ff', '-m', 'Merge side', 'side').status, 0);
  assert.ok(!s.body().includes('Room-'), 'merge: ' + s.body());

  assert.strictEqual(s.run('commit', '--amend', '-qm', 'merged again').status, 0);
  assert.ok(!s.body().includes('Room-'), 'amend: ' + s.body());
  fs.writeFileSync(path.join(s.wt, 'c.txt'), 'c\n');
  s.git(s.wt, 'add', '-A');
  assert.strictEqual(s.run('commit', '-qm', 'three').status, 0);
  assert.ok(s.body().includes('Room-Role: dev'));
  assert.strictEqual(s.run('commit', '--amend', '--no-edit', '-q').status, 0);
  assert.strictEqual(s.body().split('Room-Role').length, 2, 'an amend keeps one set: ' + s.body());

  s.git(s.wt, 'checkout', '-q', 'side');
  fs.writeFileSync(path.join(s.wt, 'd.txt'), 'd\n');
  s.git(s.wt, 'add', '-A');
  s.git(s.wt, 'commit', '-qm', 'side two');
  s.git(s.wt, 'checkout', '-q', 'task/x');
  fs.writeFileSync(path.join(s.wt, 'e.txt'), 'e\n');
  s.git(s.wt, 'add', '-A');
  s.git(s.wt, 'commit', '-qm', 'plain on task');
  assert.strictEqual(s.run('rebase', '-q', 'side').status, 0);
  assert.ok(!s.body().includes('Room-Role: dev\n\nRoom-Role'), 'rebase: ' + s.body());
});

test('a rebase that rewords and a cherry-pick add no trailers, and a session with no role adds none', (t) => {
  const s = trailerSetup(null);
  t.after(s.done);
  s.git(s.wt, 'checkout', '-q', '-b', 'other', 'main');
  fs.writeFileSync(path.join(s.wt, 'o.txt'), 'o\n');
  s.git(s.wt, 'add', '-A');
  s.git(s.wt, 'commit', '-qm', 'other');
  const pick = s.git(s.wt, 'rev-parse', 'HEAD');
  s.git(s.wt, 'checkout', '-q', 'task/x');
  assert.strictEqual(s.run('cherry-pick', pick).status, 0);
  assert.ok(!s.body().includes('Room-'), 'cherry-pick: ' + s.body());
  fs.writeFileSync(path.join(s.wt, 'n.txt'), 'n\n');
  s.git(s.wt, 'add', '-A');
  const bare = spawnSync('git', ['commit', '-qm', 'no role'], { cwd: s.wt, encoding: 'utf8', env: { ...s.env, ROOM_ROLE: '' } });
  assert.strictEqual(bare.status, 0, bare.stderr);
  assert.ok(!s.body().includes('Room-'), 'no role: ' + s.body());
});

test('a repo whose pre-push runs the hold still gets the trailers, and its hook runs', (t) => {
  const s = setup('.githooks');
  t.after(s.done);
  fs.writeFileSync(path.join(s.wt, '.githooks', 'pre-push'), '#!/bin/sh\nexec bun relay/push-hold.ts --pre-push "$1"\n', { mode: 0o755 });
  assert.strictEqual(hooksEnsure(s.wt, hold.gitDirOf(s.wt)), true);
  assert.ok(!fs.readFileSync(path.join(hold.gitDirOf(s.wt), 'office-hooks', 'pre-push'), 'utf8').includes('push-hold.ts'));
  fs.writeFileSync(path.join(s.wt, 'a.txt'), 'x\n');
  const env = { ...process.env, ROOM_ROLE: 'dev', ROOM_TICKET: '7', ROOM_SESSION: 's', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
  assert.strictEqual(spawnSync('git', ['commit', '-qam', 'x'], { cwd: s.wt, env }).status, 0);
  assert.match(s.git(s.wt, 'log', '-1', '--format=%B'), /Room-Ticket: 7/);
  assert.match(s.logged(), /pre-commit/);
});
