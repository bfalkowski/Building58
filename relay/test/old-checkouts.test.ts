// The daily cleanup of old checkouts (relay/old-checkouts.ts), on real git repos in a temp folder and a fake clock: no sleep.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import { fakeClock } from './fake-clock.ts';
import { once, begin, idle, needsOf, doneAtOf, EVERY_MS, FIRST_MS } from '../old-checkouts.ts';

const DAY = 24 * 60 * 60 * 1000, COMMITTED = '2026-12-28T12:00:00Z', COMMITTED_MS = Date.parse(COMMITTED);
const sh = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, encoding: 'utf8', env: { ...process.env, GIT_COMMITTER_DATE: COMMITTED, GIT_AUTHOR_DATE: COMMITTED } }).trim();

function world() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'old-checkouts-'));
  const origin = path.join(root, 'origin.git'), repo = path.join(root, 'repo');
  sh(root, 'init', '--bare', '-b', 'main', origin);
  sh(root, 'clone', origin, repo);
  fs.writeFileSync(path.join(repo, 'a.txt'), 'a');
  sh(repo, 'add', '.');
  sh(repo, 'commit', '-m', 'first');
  sh(repo, 'push', 'origin', 'main');
  const clock = fakeClock(Date.parse('2026-12-28T12:00:00Z'));
  const tasks: any[] = [];
  function add(id, { age, pushed = true, unpushed = false, dirty = false, state = 'done' }) {
    const worktree = path.join(root, 'wt', id), branch = 'task/' + id;
    sh(repo, 'worktree', 'add', '-b', branch, worktree, 'main');
    if (unpushed || pushed) { fs.writeFileSync(path.join(worktree, id + '.txt'), id); sh(worktree, 'add', '.'); sh(worktree, 'commit', '-m', id); }
    if (pushed) sh(worktree, 'push', 'origin', branch);
    if (unpushed) { fs.writeFileSync(path.join(worktree, 'extra.txt'), 'x'); sh(worktree, 'add', '.'); sh(worktree, 'commit', '-m', 'more'); }
    if (dirty) fs.writeFileSync(path.join(worktree, 'wip.txt'), 'wip');
    tasks.push({ id, state, repo, worktree, branch, pr: 'https://github.com/o/r/pull/1', doneAt: clock.now() - age });
    return worktree;
  }
  const lines: string[] = [], records: string[] = [];
  const deps: any = { clock, tasks: () => tasks, prState: async () => 'merged', log: (m) => lines.push(m), record: (l) => records.push(l) };
  return { root, repo, clock, tasks, add, deps, lines, records, branches: () => sh(repo, 'branch', '--list', 'task/*').split('\n').map((l) => l.replace(/^[*+ ]+/, '')).filter(Boolean) };
}

test('a clean checkout done 8 days ago is removed with its branch; unpushed, uncommitted and 6-day-old ones are kept', async () => {
  const w = world();
  const clean = w.add('clean', { age: 8 * DAY });
  const ahead = w.add('ahead', { age: 8 * DAY, unpushed: true });
  const dirty = w.add('dirty', { age: 8 * DAY, dirty: true });
  const recent = w.add('recent', { age: 6 * DAY });
  const r = await once(w.deps, false);
  assert.deepStrictEqual(r.removed.map((x) => x.task), ['clean']);
  assert.ok(!fs.existsSync(clean));
  for (const f of [ahead, dirty, recent]) assert.ok(fs.existsSync(f), f);
  assert.deepStrictEqual(w.branches().sort(), ['task/ahead', 'task/dirty', 'task/recent']);
  assert.deepStrictEqual(r.held.map((x) => x.task).sort(), ['ahead', 'dirty']);
  assert.match(r.held.find((x) => x.task === 'ahead').why, /unpushed/);
  assert.match(r.held.find((x) => x.task === 'dirty').why, /uncommitted/);
  assert.strictEqual(needsOf().length, 2);
  assert.strictEqual(needsOf()[0].id, 'old-checkout|ahead');
  assert.strictEqual(w.records.length, 1);
  assert.deepStrictEqual(JSON.parse(w.records[0]).removed.map((x) => x.task), ['clean']);
});

test('a dry run removes nothing and names what it would remove', async () => {
  const w = world();
  const clean = w.add('clean', { age: 8 * DAY });
  const r = await once(w.deps, true);
  assert.deepStrictEqual(r.would.map((x) => x.task), ['clean']);
  assert.deepStrictEqual(r.removed, []);
  assert.ok(fs.existsSync(clean));
  assert.deepStrictEqual(w.branches(), ['task/clean']);
  assert.match(w.lines[0], /^Dry run: would remove 1 old checkout/);
});

test('a PR that is open, or not known, keeps the checkout; a closed one lets it go', async () => {
  const w = world();
  const f = w.add('x', { age: 9 * DAY });
  for (const state of ['open', null]) {
    w.deps.prState = async () => state;
    assert.deepStrictEqual((await once(w.deps, false)).removed, []);
    assert.ok(fs.existsSync(f));
  }
  w.deps.prState = async () => 'closed';
  assert.deepStrictEqual((await once(w.deps, false)).removed.map((x) => x.task), ['x']);
});

test('a running session keeps its checkout', async () => {
  const w = world();
  const f = w.add('x', { age: 9 * DAY });
  w.deps.busy = (folder) => folder === f;
  assert.deepStrictEqual((await once(w.deps, false)).removed, []);
  assert.ok(fs.existsSync(f));
});

test('a commit made before the task was done does not hold a merged task, one made after does', async () => {
  const w = world();
  const before = w.add('before', { age: 0, pushed: false, unpushed: true });
  const after = w.add('after', { age: 0, pushed: false, unpushed: true });
  w.deps.clock = fakeClock(COMMITTED_MS + 30 * DAY);
  w.tasks[0].doneAt = COMMITTED_MS + 60 * 60 * 1000;
  w.tasks[1].doneAt = COMMITTED_MS - 60 * 60 * 1000;
  const r = await once(w.deps, false);
  assert.deepStrictEqual(r.removed.map((x) => x.task), ['before']);
  assert.deepStrictEqual(r.held.map((x) => x.task), ['after']);
  assert.ok(!fs.existsSync(before));
  assert.ok(fs.existsSync(after));
});

test('a task that is not done is never touched', async () => {
  const w = world();
  const f = w.add('x', { age: 30 * DAY, state: 'building' });
  assert.deepStrictEqual((await once(w.deps, false)).removed, []);
  assert.ok(fs.existsSync(f));
});

test('the daily timer runs the cleanup on a fake clock', async () => {
  const w = world();
  const clean = w.add('clean', { age: 8 * DAY });
  begin(w.deps);
  w.clock.advance(FIRST_MS - 1);
  assert.ok(fs.existsSync(clean));
  w.clock.advance(1);
  await idle();
  assert.ok(!fs.existsSync(clean));
  assert.ok(EVERY_MS === DAY);
});

test('doneAtOf reads the last move to done', () => {
  assert.strictEqual(doneAtOf({ history: [{ type: 'moved', to: 'done', at: '2026-12-01T00:00:00Z' }] }), Date.parse('2026-12-01T00:00:00Z'));
  assert.strictEqual(doneAtOf({ history: [] }), null);
});
