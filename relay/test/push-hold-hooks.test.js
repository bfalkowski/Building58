// The push hold in a task repo that does not use .githooks (T-221): relay/push-hold-hooks.js points the
// task's worktree at a hooks folder that runs the hold, then the repo's own hooks.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, execFileSync } = require('child_process');
const hold = require('../push-hold.js');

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

test('a repo whose pre-push already runs the hold is left alone', (t) => {
  const s = setup('.githooks');
  t.after(s.done);
  fs.writeFileSync(path.join(s.wt, '.githooks', 'pre-push'), '#!/bin/sh\nexec node relay/push-hold.js --pre-push "$1"\n', { mode: 0o755 });
  s.say('merge', s.commit(s.wt));
  assert.ok(!fs.existsSync(path.join(hold.gitDirOf(s.wt), 'office-hooks')));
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
