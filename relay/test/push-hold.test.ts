// The push hold (relay/push-hold.ts and .githooks/pre-push), run with real git pushes from a task
// worktree to a bare remote. On 2026-11-09 three Devs pushed after a merge verdict, and one push broke
// what was reviewed (T-253).
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawnSync, execFileSync } from 'child_process';
import * as hold from '../push-hold.ts';

const HOOKS = path.resolve(import.meta.dirname, '..', '..', '.githooks');
const PR = 'https://github.com/acme/widgets/pull/7';
const SAID = /Push refused: The review of [0-9a-f]{7} says merge\. Do not push\. Reply on the PR, and file a ticket only for a finding that is a real bug or risk outside this PR\./;

function setup() {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-push-hold-')));
  const origin = path.join(home, 'origin.git'), repo = path.join(home, 'repo'), wt = path.join(repo, '.worktrees', 'x');
  const git = (cwd, ...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd, encoding: 'utf8' }).trim();
  execFileSync('git', ['init', '-q', '--bare', origin]);
  execFileSync('git', ['init', '-q', '-b', 'main', repo]);
  fs.writeFileSync(path.join(repo, 'a.txt'), 'hi\n');
  fs.writeFileSync(path.join(repo, 'b.txt'), 'main\n');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-qm', 'init');
  git(repo, 'remote', 'add', 'origin', origin);
  git(repo, 'push', '-q', 'origin', 'main');
  git(repo, 'config', 'core.hooksPath', HOOKS);
  git(repo, 'worktree', 'add', '-q', '-b', 'task/x', wt, 'main');
  let n = 0;
  const commit = (cwd, file?) => { fs.writeFileSync(path.join(cwd, file || 'a.txt'), 'change ' + (++n) + '\n'); git(cwd, 'commit', '-qam', 'change ' + n); return git(cwd, 'rev-parse', 'HEAD'); };
  const push = () => { const r = spawnSync('git', ['push', 'origin', 'HEAD:refs/heads/task/x'], { cwd: wt, encoding: 'utf8' }); return { ok: r.status === 0, out: r.stdout + r.stderr }; };
  const task = { pr: PR, state: 'in_review', base: 'main', worktree: wt };
  const say = (kind, commit) => hold.sync(task, { kind, commit, posted: PR + '#issuecomment-1' });
  return { home, repo, wt, git, commit, push, task, say, done: () => fs.rmSync(home, { recursive: true, force: true }) };
}

test('after a merge verdict, a push of new work is refused with the message', (t) => {
  const s = setup();
  t.after(s.done);
  const reviewed = s.commit(s.wt);
  assert.ok(s.push().ok);
  assert.strictEqual(s.say('merge', reviewed), true, 'the mark is written');
  assert.ok(fs.existsSync(path.join(hold.gitDirOf(s.wt), hold.MARK)));
  assert.strictEqual(s.git(s.wt, 'status', '--porcelain'), '', 'git does not see the mark');
  s.commit(s.wt);
  const r = s.push();
  assert.strictEqual(r.ok, false, r.out);
  assert.match(r.out, SAID);
  assert.match(r.out, new RegExp(reviewed.slice(0, 7)));
  assert.strictEqual(s.git(path.join(s.home, 'origin.git'), 'rev-parse', 'task/x'), reviewed, 'the remote keeps the reviewed commit');
});

test('after a merge verdict, a push of a merge of main is allowed, and new work after it is still refused', (t) => {
  const s = setup();
  t.after(s.done);
  const reviewed = s.commit(s.wt);
  assert.ok(s.push().ok);
  s.say('merge', reviewed);
  s.commit(s.repo, 'b.txt');
  s.git(s.repo, 'push', '-q', 'origin', 'main');
  s.git(s.wt, 'fetch', '-q', 'origin');
  s.git(s.wt, 'merge', '-q', '--no-edit', 'origin/main');
  const r = s.push();
  assert.strictEqual(r.ok, true, r.out);
  s.commit(s.wt);
  const again = s.push();
  assert.strictEqual(again.ok, false, again.out);
  assert.match(again.out, SAID);
});

test('a merge of another branch is refused', (t) => {
  const s = setup();
  t.after(s.done);
  const reviewed = s.commit(s.wt);
  assert.ok(s.push().ok);
  s.say('merge', reviewed);
  s.git(s.repo, 'checkout', '-q', '-b', 'side', 'main');
  s.commit(s.repo, 'b.txt');
  s.git(s.wt, 'merge', '-q', '--no-edit', 'side');
  const r = s.push();
  assert.strictEqual(r.ok, false, r.out);
  assert.match(r.out, SAID);
});

test('after a fix verdict, the mark is gone and a push works', (t) => {
  const s = setup();
  t.after(s.done);
  const reviewed = s.commit(s.wt);
  assert.ok(s.push().ok);
  s.say('merge', reviewed);
  assert.strictEqual(s.say('fix', reviewed), true, 'the mark is removed');
  assert.ok(!fs.existsSync(path.join(hold.gitDirOf(s.wt), hold.MARK)));
  s.commit(s.wt);
  const r = s.push();
  assert.strictEqual(r.ok, true, r.out);
});

test('a merge verdict on a commit older than the PR head does not hold the push', (t) => {
  const s = setup();
  t.after(s.done);
  const reviewed = s.commit(s.wt);
  assert.ok(s.push().ok);
  s.commit(s.wt);
  assert.ok(s.push().ok, 'the Dev pushed while the review ran');
  s.say('merge', reviewed);
  s.commit(s.wt);
  const r = s.push();
  assert.strictEqual(r.ok, true, r.out);
});

test('the mark follows the latest posted verdict, and goes once the PR merges or the task is Done', () => {
  const task = { pr: PR, state: 'in_review', base: 'main', worktree: '/x' };
  const merge = { kind: 'merge', commit: 'abc1234', posted: PR + '#issuecomment-1' };
  assert.deepStrictEqual(hold.markOf(task, merge, null), { pr: PR, commit: 'abc1234', base: 'main' });
  assert.strictEqual(hold.markOf(task, Object.assign({}, merge, { posted: null }), null), null, 'a verdict counts once posted');
  assert.strictEqual(hold.markOf(task, Object.assign({}, merge, { kind: 'fix' }), null), null);
  assert.strictEqual(hold.markOf(task, merge, { open: false }), null, 'the PR merged or closed');
  assert.strictEqual(hold.markOf(Object.assign({}, task, { state: 'done' }), merge, null), null);
  assert.strictEqual(hold.markOf(Object.assign({}, task, { pr: null }), merge, null), null);
  assert.strictEqual(hold.sync(task, merge, null), false, 'no checkout, no mark');
});

// 2026-11-24, PR #402: main moved after a merge verdict, and the merge needed two more commits (an API version
// bump and a test fix). The merge alone failed CI, and the hold refused the merge with its fixes (T-424).
function mergeMain(s, file?) {
  s.commit(s.repo, file || 'b.txt');
  s.git(s.repo, 'push', '-q', 'origin', 'main');
  s.git(s.wt, 'fetch', '-q', 'origin');
  s.git(s.wt, 'merge', '-q', '--no-edit', 'origin/main');
}
const refusedOf = (s) => hold.refusalsOf(s.task).list;

test('under a push hold, a merge of main plus a commit that changes only a file the merge changed is allowed', (t) => {
  const s = setup();
  t.after(s.done);
  const reviewed = s.commit(s.wt);
  assert.ok(s.push().ok);
  s.say('merge', reviewed);
  mergeMain(s);
  s.commit(s.wt, 'b.txt');
  const r = s.push();
  assert.strictEqual(r.ok, true, r.out);
  assert.strictEqual(s.git(path.join(s.home, 'origin.git'), 'rev-parse', 'task/x'), s.git(s.wt, 'rev-parse', 'HEAD'));
  assert.deepStrictEqual(refusedOf(s), [], 'nothing was refused');
  s.commit(s.wt, 'b.txt');
  assert.strictEqual(s.push().ok, true, 'a second fix on the same file in a later push is allowed too');
});

test('under a push hold, a merge of main plus a commit that changes an unrelated file is refused, with what and why', (t) => {
  const s = setup();
  t.after(s.done);
  const reviewed = s.commit(s.wt);
  assert.ok(s.push().ok);
  s.say('merge', reviewed);
  mergeMain(s);
  s.commit(s.wt, 'b.txt');
  const unrelated = s.commit(s.wt, 'a.txt');
  const r = s.push();
  assert.strictEqual(r.ok, false, r.out);
  assert.match(r.out, SAID);
  assert.match(r.out, new RegExp('Refused: commit ' + unrelated.slice(0, 7) + ' changes a\\.txt, which the merge did not change\\.'));
  assert.match(r.out, /only commits that change files the merge changed/);
  const [line] = refusedOf(s);
  assert.deepStrictEqual([line.pr, line.commit, line.tip, line.why], [PR, reviewed, unrelated, 'commit ' + unrelated.slice(0, 7) + ' changes a.txt, which the merge did not change.']);
  assert.strictEqual(hold.refusalsOf(s.task).seen, 0, 'the relay has not logged it yet');
});

test('a fix before the merge, or on a new file, is refused', (t) => {
  const s = setup();
  t.after(s.done);
  const reviewed = s.commit(s.wt);
  assert.ok(s.push().ok);
  s.say('merge', reviewed);
  s.commit(s.wt, 'a.txt');
  mergeMain(s);
  const before = s.push();
  assert.strictEqual(before.ok, false, 'new work before the merge: ' + before.out);
  assert.match(before.out, /is new work, not a merge of the base or a fix after one/);
  s.git(s.wt, 'reset', '-q', '--hard', reviewed);
  mergeMain(s, 'b.txt');
  fs.writeFileSync(path.join(s.wt, 'c.txt'), 'new\n');
  s.git(s.wt, 'add', 'c.txt');
  s.git(s.wt, 'commit', '-qm', 'new file');
  const added = s.push();
  assert.strictEqual(added.ok, false, 'a file the merge did not touch: ' + added.out);
  assert.match(added.out, /changes c\.txt, which the merge did not change/);
});

test('a refused push is noted, a later allowed push is noted after it, and the notes go with the mark', (t) => {
  const s = setup();
  t.after(s.done);
  const reviewed = s.commit(s.wt);
  assert.ok(s.push().ok);
  s.say('merge', reviewed);
  mergeMain(s);
  s.commit(s.wt, 'a.txt');
  assert.strictEqual(s.push().ok, false);
  s.git(s.wt, 'reset', '-q', '--hard', 'HEAD~1');
  s.commit(s.wt, 'b.txt');
  assert.strictEqual(s.push().ok, true);
  assert.deepStrictEqual(refusedOf(s).map((l) => !!l.allowed), [false, true]);
  hold.markSeen(s.task, 2);
  assert.strictEqual(hold.refusalsOf(s.task).seen, 2);
  s.say('fix', reviewed);
  assert.deepStrictEqual(hold.refusalsOf(s.task), { list: [], seen: 0 });
});

test('a merge verdict on a red PR has no mark, and the Dev push goes through', (t) => {
  const s = setup();
  t.after(s.done);
  const reviewed = s.commit(s.wt);
  assert.ok(s.push().ok);
  const mark = path.join(hold.gitDirOf(s.wt), hold.MARK);
  const verdict = { kind: 'merge', commit: reviewed, posted: PR + '#issuecomment-1' };
  assert.strictEqual(hold.sync(s.task, verdict, { state: 'red', failing: true, open: true }), true, 'the lift is written');
  assert.ok(!fs.existsSync(mark));
  assert.strictEqual(hold.untoldLift(s.task).commit, reviewed, 'the lift is kept for the relay to tell the Dev and log the jam');
  s.commit(s.wt);
  const r = s.push();
  assert.ok(r.ok, r.out);
  assert.doesNotMatch(r.out, SAID);
  for (const state of ['pending', 'green']) {
    hold.sync(s.task, verdict, { state, open: true });
    assert.ok(!fs.existsSync(mark), state + ' on the same verdict keeps the hold off until a newer verdict');
  }
  assert.strictEqual(hold.sync(s.task, { kind: 'merge', commit: s.commit(s.wt), posted: PR + '#issuecomment-2' }, { state: 'green', open: true }), true);
  assert.ok(fs.existsSync(mark), 'the follow-up review says merge, so the hold is back on the new commit');
  assert.strictEqual(hold.untoldLift(s.task), null);
});

test('a merge verdict on a green, pending or unread pipeline still has the hold', (t) => {
  const s = setup();
  t.after(s.done);
  const reviewed = s.commit(s.wt);
  const verdict = { kind: 'merge', commit: reviewed, posted: PR + '#issuecomment-1' };
  for (const seen of [{ state: 'green', open: true }, { state: 'pending', open: true }, { state: 'unknown', open: true }, undefined]) {
    fs.rmSync(path.join(hold.gitDirOf(s.wt), hold.MARK), { force: true });
    assert.strictEqual(hold.sync(s.task, verdict, seen), true);
    s.commit(s.wt);
    assert.strictEqual(s.push().ok, false);
    s.git(s.wt, 'reset', '-q', '--hard', reviewed);
  }
});

test('the Dev is told CI is red, not that a finding must be fixed', () => {
  assert.strictEqual(hold.RED_CI_TEXT, 'CI is red on your PR. Fix the failure in this PR, run the tests, and push. A follow-up review checks the fix.');
  assert.doesNotMatch(hold.RED_CI_TEXT, /finding/);
});

test('a cancelled run reads as red but lifts nothing, and a failed one lifts', () => {
  const pipeline = require('../pipeline.ts');
  const cancelled = [{ conclusion: 'CANCELLED', status: 'COMPLETED' }], failed = [{ conclusion: 'FAILURE', status: 'COMPLETED' }];
  assert.strictEqual(pipeline.failingOf(cancelled), false);
  assert.strictEqual(pipeline.failingOf(failed), true);
  const s = setup();
  const reviewed = s.commit(s.wt);
  const verdict = { kind: 'merge', commit: reviewed, posted: PR + '#issuecomment-1' };
  const seen = (rollup) => ({ state: pipeline.stateOf(rollup), failing: pipeline.failingOf(rollup), open: true });
  assert.strictEqual(hold.sync(s.task, verdict, seen(cancelled)), true);
  assert.ok(fs.existsSync(path.join(hold.gitDirOf(s.wt), hold.MARK)), 'the hold stays');
  assert.strictEqual(hold.untoldLift(s.task), null);
  hold.sync(s.task, verdict, seen(failed));
  assert.ok(!fs.existsSync(path.join(hold.gitDirOf(s.wt), hold.MARK)), 'the hold lifts');
  s.done();
});

test('a push over a remote commit this checkout has not fetched is refused with a message to fetch first', (t) => {
  const s = setup();
  t.after(s.done);
  const reviewed = s.commit(s.wt);
  assert.ok(s.push().ok);
  s.say('merge', reviewed);
  const other = path.join(s.home, 'other');
  s.git(s.home, 'clone', '-q', path.join(s.home, 'origin.git'), other);
  s.git(other, 'checkout', '-q', 'task/x');
  const theirs = s.commit(other);
  s.git(other, 'push', '-q', 'origin', 'task/x');
  s.git(s.wt, 'reset', '-q', '--hard', 'main');
  s.commit(s.wt, 'b.txt');
  const r = spawnSync('git', ['push', '-f', 'origin', 'HEAD:refs/heads/task/x'], { cwd: s.wt, encoding: 'utf8' });
  assert.notStrictEqual(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stderr, SAID);
  assert.match(r.stderr, /Fetch first/);
  assert.strictEqual(s.git(path.join(s.home, 'origin.git'), 'rev-parse', 'task/x'), theirs, 'the remote keeps its head');
  assert.ok(refusedOf(s).length >= 1);
});

test('once the remote commit is fetched, a push over it is judged as before', (t) => {
  const s = setup();
  t.after(s.done);
  const reviewed = s.commit(s.wt);
  assert.ok(s.push().ok);
  s.say('merge', reviewed);
  const other = path.join(s.home, 'other');
  s.git(s.home, 'clone', '-q', path.join(s.home, 'origin.git'), other);
  s.git(other, 'checkout', '-q', 'task/x');
  s.commit(other);
  s.git(other, 'push', '-q', 'origin', 'task/x');
  s.git(s.wt, 'fetch', '-q', 'origin');
  s.git(s.wt, 'pull', '-q', '--no-rebase', '--no-edit', 'origin', 'task/x');
  s.commit(s.wt, 'b.txt');
  assert.ok(s.push().ok, 'the remote has commits the verdict did not read, so a follow-up review is owed anyway');
});

function commitNew(s, file, text) {
  fs.mkdirSync(path.dirname(path.join(s.wt, file)), { recursive: true });
  fs.writeFileSync(path.join(s.wt, file), text);
  s.git(s.wt, 'add', file);
  s.git(s.wt, 'commit', '-qm', 'regenerate ' + file);
  return s.git(s.wt, 'rev-parse', 'HEAD');
}

// 2026-12-29, ticket 1318 (PR 2174): after a merge of main, docs/openapi.json had to be made again, and the
// hold refused that commit 8 times because the merge had not changed the file.
test('after a merge of main, a commit that changes only docs/openapi.json is allowed, and one that changes a relay file is refused', (t) => {
  const s = setup();
  t.after(s.done);
  const reviewed = s.commit(s.wt);
  assert.ok(s.push().ok);
  s.say('merge', reviewed);
  mergeMain(s);
  commitNew(s, 'docs/openapi.json', '{"openapi":"3.1.0"}\n');
  const ok = s.push();
  assert.strictEqual(ok.ok, true, ok.out);
  assert.deepStrictEqual(refusedOf(s), [], 'nothing was refused');
  const code = commitNew(s, 'relay/x.ts', 'export {};\n');
  const bad = s.push();
  assert.strictEqual(bad.ok, false, bad.out);
  assert.match(bad.out, new RegExp('commit ' + code.slice(0, 7) + ' changes relay/x\\.ts'));
});

test('a commit that changes a generated file and a relay file together is refused', (t) => {
  const s = setup();
  t.after(s.done);
  const reviewed = s.commit(s.wt);
  assert.ok(s.push().ok);
  s.say('merge', reviewed);
  mergeMain(s);
  fs.mkdirSync(path.join(s.wt, 'docs'), { recursive: true });
  fs.writeFileSync(path.join(s.wt, 'docs/openapi.json'), '{}\n');
  fs.writeFileSync(path.join(s.wt, 'relay-x.ts'), 'x\n');
  s.git(s.wt, 'add', '-A');
  s.git(s.wt, 'commit', '-qm', 'both');
  const r = s.push();
  assert.strictEqual(r.ok, false, r.out);
  assert.match(r.out, /changes relay-x\.ts/);
});

test('tsc-baseline.json is allowed when a count goes down and refused when it goes up', (t) => {
  const s = setup();
  t.after(s.done);
  fs.writeFileSync(path.join(s.repo, 'tsc-baseline.json'), '{"a.ts":5}\n');
  s.git(s.repo, 'add', '-A');
  s.git(s.repo, 'commit', '-qm', 'baseline');
  s.git(s.repo, 'push', '-q', 'origin', 'main');
  s.git(s.wt, 'fetch', '-q', 'origin');
  s.git(s.wt, 'merge', '-q', '--no-edit', 'origin/main');
  const reviewed = s.commit(s.wt);
  assert.ok(s.push().ok);
  s.say('merge', reviewed);
  mergeMain(s);
  commitNew(s, 'tsc-baseline.json', '{"a.ts":4}\n');
  assert.strictEqual(s.push().ok, true);
  const up = commitNew(s, 'tsc-baseline.json', '{"a.ts":9}\n');
  const r = s.push();
  assert.strictEqual(r.ok, false, r.out);
  assert.match(r.out, new RegExp('commit ' + up.slice(0, 7)));
});

test('repeated names the refusal once the same pushed tip is refused twice, and not a different tip or an allowed push', () => {
  const r = (tip, extra?) => Object.assign({ pr: PR, tip, why: 'w' }, extra);
  assert.strictEqual(hold.repeated([r('a')]), null, 'once is not repeated');
  assert.strictEqual(hold.repeated([r('a'), r('b')]), null, 'a different tip');
  assert.strictEqual(hold.repeated([r('a'), r('a', { allowed: true })]), null, 'the last was allowed');
  assert.strictEqual(hold.repeated([r('a'), r('b'), r('a')]).tip, 'a');
  assert.strictEqual(hold.repeated([]), null);
});
