// The overlap watch on real checkouts (relay/overlap.ts): it reads each open task's changes with git against the
// base, committed, uncommitted and untracked, counts lines, notes a shared file once on the later ticket, and does
// not write to a checkout.
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import { changesOf, passFor } from '../overlap.ts';

const sh = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t'].concat(args), { cwd, encoding: 'utf8' }).trim();

function world(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'overlap-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const repo = path.join(home, 'repo');
  sh(home, 'init', '-q', '-b', 'main', repo);
  fs.writeFileSync(path.join(repo, 'shared.txt'), 'one\ntwo\n');
  fs.writeFileSync(path.join(repo, 'other.txt'), 'x\n');
  sh(repo, 'add', '.');
  sh(repo, 'commit', '-qm', 'init');
  const dev = (name, ticket, began) => {
    const worktree = path.join(home, name);
    sh(repo, 'worktree', 'add', '-q', '-b', 'task/' + name, worktree, 'main');
    return { id: name, ticket, repo, base: 'main', worktree, state: 'building', createdAt: began };
  };
  return { repo, dev };
}

const harness = (list, had = {}) => {
  const noted = [];
  return {
    noted,
    deps: { tasks: () => list, changes: changesOf, notesOf: (id) => had[id] || [], note: async (c, id, text) => { noted.push([id, text]); }, tried: new Set() },
  };
};

test('two Devs change one file: the later ticket gets one note, and a second pass adds none', async (t) => {
  const { dev } = world(t);
  const a = dev('a', '10', 1), b = dev('b', '11', 2);
  fs.writeFileSync(path.join(a.worktree, 'shared.txt'), 'one\nTWO\n');
  sh(a.worktree, 'commit', '-qam', 'a changes shared');
  fs.writeFileSync(path.join(b.worktree, 'shared.txt'), 'one\ntwo\nthree\n');
  const h = harness([a, b]);
  await passFor('c', h.deps);
  await passFor('c', h.deps);
  assert.strictEqual(h.noted.length, 1);
  assert.strictEqual(h.noted[0][0], '11');
  assert.match(h.noted[0][1], /^Overlap with 10: the file shared\.txt /);
});

test('no shared file gives no note', async (t) => {
  const { dev } = world(t);
  const a = dev('a', '10', 1), b = dev('b', '11', 2);
  fs.writeFileSync(path.join(a.worktree, 'shared.txt'), 'changed\n');
  fs.writeFileSync(path.join(b.worktree, 'other.txt'), 'changed\n');
  const h = harness([a, b]);
  await passFor('c', h.deps);
  assert.deepStrictEqual(h.noted, []);
});

test('an untracked file counts, and its lines are counted at the desk', async (t) => {
  const { dev } = world(t);
  const a = dev('a', '10', 1), b = dev('b', '11', 2);
  fs.writeFileSync(path.join(a.worktree, 'new.ts'), 'a\nb\nc\n');
  fs.writeFileSync(path.join(b.worktree, 'new.ts'), 'z\n');
  const h = harness([a, b]);
  await passFor('c', h.deps);
  assert.deepStrictEqual(h.noted.map((n) => n[0]), ['11']);
  assert.match(h.noted[0][1], /new\.ts/);
  assert.deepStrictEqual(await changesOf(a), { files: ['new.ts'], added: 3, removed: 0 });
});

test('lines added and removed count committed and uncommitted changes against the base', async (t) => {
  const { dev } = world(t);
  const a = dev('a', '10', 1);
  fs.writeFileSync(path.join(a.worktree, 'shared.txt'), 'one\nTWO\nthree\n');
  sh(a.worktree, 'commit', '-qam', 'edit');
  fs.writeFileSync(path.join(a.worktree, 'other.txt'), '');
  assert.deepStrictEqual(await changesOf(a), { files: ['other.txt', 'shared.txt'], added: 2, removed: 2 });
});

test('a pair that already has its note is not noted again after a restart', async (t) => {
  const { dev } = world(t);
  const a = dev('a', '10', 1), b = dev('b', '11', 2);
  for (const d of [a, b]) fs.writeFileSync(path.join(d.worktree, 'shared.txt'), d.id + '\n');
  const first = harness([a, b]);
  await passFor('c', first.deps);
  const again = harness([a, b], { 11: [{ text: first.noted[0][1] }] });
  await passFor('c', again.deps);
  assert.deepStrictEqual(again.noted, []);
});

test('a done task and a task without a ticket are left out', async (t) => {
  const { dev } = world(t);
  const a = dev('a', '10', 1), b = dev('b', '11', 2), c = dev('c', null, 3);
  for (const d of [a, b, c]) fs.writeFileSync(path.join(d.worktree, 'shared.txt'), d.id + '\n');
  b.state = 'done';
  const h = harness([a, b, c]);
  await passFor('c', h.deps);
  assert.deepStrictEqual(h.noted, []);
});

test('reading a checkout writes nothing to it: the index is not rewritten', async (t) => {
  const { dev } = world(t);
  const a = dev('a', '10', 1);
  const gitDir = sh(a.worktree, 'rev-parse', '--absolute-git-dir');
  fs.writeFileSync(path.join(a.worktree, 'shared.txt'), 'one\ntwo\n');
  fs.utimesSync(path.join(a.worktree, 'shared.txt'), new Date(0), new Date(0));
  const before = fs.readFileSync(path.join(gitDir, 'index'));
  await changesOf(a);
  assert.ok(fs.readFileSync(path.join(gitDir, 'index')).equals(before));
  assert.ok(!fs.existsSync(path.join(gitDir, 'index.lock')));
});

test('a checkout git cannot read is left out of the pass', async () => {
  assert.strictEqual(await changesOf({ worktree: '/nonexistent/x', base: 'main' }), null);
});

test('a note that failed for a passing reason is tried again at the next pass, and one the ticket can never take is not', async (t) => {
  const { dev } = world(t);
  const a = dev('a', '10', 1), b = dev('b', '11', 2);
  for (const d of [a, b]) fs.writeFileSync(path.join(d.worktree, 'shared.txt'), d.id + '\n');
  const tried = new Set(), calls = [];
  let fail = (): Error | null => Object.assign(new Error('store busy'), { permanent: false });
  const deps = { tasks: () => [a, b], changes: changesOf, notesOf: () => [], tried, note: async (c, id) => { calls.push(id); const e = fail(); if (e) throw e; } };
  await passFor('c', deps);
  await passFor('c', deps);
  assert.deepStrictEqual(calls, ['11', '11']);
  fail = () => Object.assign(new Error('notes full'), { permanent: true });
  await passFor('c', deps);
  await passFor('c', deps);
  assert.deepStrictEqual(calls, ['11', '11', '11']);
});

test('a stale remote ref does not list the files a Dev merged in from the base', async (t) => {
  const { repo, dev } = world(t);
  sh(repo, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  fs.writeFileSync(path.join(repo, 'newer.txt'), 'n\n');
  sh(repo, 'add', '.');
  sh(repo, 'commit', '-qm', 'main moves');
  const a = dev('a', '10', 1);
  fs.writeFileSync(path.join(a.worktree, 'mine.txt'), 'm\n');
  assert.deepStrictEqual((await changesOf(a)).files, ['mine.txt']);
});

test('a task whose read fails keeps its last lines', async (t) => {
  const { dev } = world(t);
  const a = dev('a', '10', 1);
  fs.writeFileSync(path.join(a.worktree, 'new.ts'), 'a\n');
  const deps = { tasks: () => [a], changes: changesOf, notesOf: () => [], note: async () => {}, tried: new Set() };
  await passFor('kept', deps);
  const { of } = await import('../overlap.ts');
  assert.strictEqual(of('kept', 'a').added, 1);
  deps.changes = async () => null;
  await passFor('kept', deps);
  assert.strictEqual(of('kept', 'a').added, 1);
});

test('tickets are read only for a ticket that is the later one of a pair', async (t) => {
  const { dev } = world(t);
  const a = dev('a', '10', 1), b = dev('b', '11', 2);
  fs.writeFileSync(path.join(a.worktree, 'shared.txt'), 'a\n');
  fs.writeFileSync(path.join(b.worktree, 'other.txt'), 'b\n');
  const read = [];
  const deps = { tasks: () => [a, b], changes: changesOf, notesOf: async (id) => { read.push(id); return []; }, note: async () => {}, tried: new Set() };
  await passFor('c', deps);
  assert.deepStrictEqual(read, []);
  fs.writeFileSync(path.join(b.worktree, 'shared.txt'), 'b\n');
  await passFor('c', deps);
  assert.deepStrictEqual(read, ['11']);
});
