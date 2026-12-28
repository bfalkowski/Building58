// The relay opens a task's PR itself (relay/pr-open.ts) with a real git repo, a bare origin and a fake gh: from the body file the Dev left,
// else from the commit messages, nothing when the branch has no commits ahead, and a refused gh pr create is an error, not a PR.
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import test from 'node:test';
import assert from 'node:assert';
import { writeAnswers } from './helpers.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-pr-open-'));
process.env.GH_CMD = path.join(import.meta.dirname, 'fake-gh.ts');
process.env.FAKE_GH_DIR = dir;
const { openFor } = await import('../pr-open.ts');
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

const sh = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, encoding: 'utf8' }).trim();
function checkout(name, commit) {
  const origin = path.join(dir, name + '.git'), wt = path.join(dir, name);
  sh(dir, 'init', '-q', '--bare', origin);
  sh(dir, 'init', '-q', '-b', 'main', wt);
  fs.writeFileSync(path.join(wt, 'a.txt'), 'a\n');
  sh(wt, 'add', '.'); sh(wt, 'commit', '-qm', 'start');
  sh(wt, 'remote', 'add', 'origin', origin);
  sh(wt, 'push', '-q', 'origin', 'main');
  sh(wt, 'checkout', '-q', '-b', 'task/x');
  if (commit) { fs.writeFileSync(path.join(wt, 'a.txt'), 'b\n'); sh(wt, 'commit', '-qam', 'Say b in a.txt\n\nBecause the ticket says so.'); sh(wt, 'push', '-q', 'origin', 'task/x'); }
  return { worktree: wt, branch: 'task/x', base: 'main', ticket: '2017', title: 'Jam: x', pr: null };
}
const created = () => { const f = path.join(dir, 'created.log'); return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n---\n').filter(Boolean) : []; };
const answer = (o) => writeAnswers(dir, JSON.stringify(o));

test('a pushed branch with a body file opens the PR with that body, and the ticket link', async () => {
  answer({});
  const task = checkout('withfile', true);
  fs.writeFileSync(path.join(task.worktree, '.pr-body.md'), 'My own words about the work.\n');
  const out = await openFor(task, 'idle', 120000, false);
  assert.strictEqual(out.url, 'https://github.com/acme/widgets/pull/101');
  const [entry] = created();
  assert.ok(entry.includes('--base main') && entry.includes('--title 2017: Jam: x'));
  assert.ok(fs.readFileSync(path.join(dir, 'calls.log'), 'utf8').includes('pr create --head task/x --base main'));
  assert.ok(entry.includes('My own words about the work.') && entry.includes('Ticket: #2017'));
  assert.ok(!entry.includes('Because the ticket says so'));
});

test('a pushed branch with no body file opens the PR with its commit messages', async () => {
  const before = created().length;
  const task = checkout('nofile', true);
  const out = await openFor(task, 'gone', 120000, false);
  assert.ok(out.url);
  const entry = created()[before];
  assert.ok(entry.includes('Say b in a.txt') && entry.includes('Because the ticket says so'));
});

test('no commits ahead, an unpushed commit or a Dev at work opens nothing', async () => {
  const before = created().length;
  assert.strictEqual((await openFor(checkout('flat', false), 'idle', 120000, false)).url, undefined);
  const local = checkout('local', true);
  fs.writeFileSync(path.join(local.worktree, 'a.txt'), 'c\n'); sh(local.worktree, 'commit', '-qam', 'not pushed');
  assert.strictEqual((await openFor(local, 'idle', 120000, false)).url, undefined);
  assert.strictEqual((await openFor(checkout('busy', true), 'working', 120000, false)).url, undefined);
  assert.strictEqual(created().length, before);
});

test('a head the relay tried before is not tried again', async () => {
  answer({});
  const task = checkout('again', true);
  const first = await openFor(task, 'idle', 120000, false);
  const again = await openFor(task, 'idle', 120000, false, { head: first.head, n: 3 });
  assert.ok(first.url);
  assert.strictEqual(again.url, undefined);
});

test('a person who stopped the task gets no PR from the relay', async () => {
  assert.strictEqual((await openFor(checkout('stopped', true), 'idle', 120000, true)).url, undefined);
});

test('a gh pr create that fails is reported, opens no PR, and is tried again until TRIES', async () => {
  answer({ failCreate: 'refused' });
  const task = checkout('refused', true);
  const out = await openFor(task, 'idle', 120000, false);
  assert.strictEqual(out.url, undefined);
  assert.ok(out.error);
  assert.strictEqual((await openFor(task, 'idle', 120000, false, { head: out.head, n: 2 })).error, out.error);
  assert.strictEqual((await openFor(task, 'idle', 120000, false, { head: out.head, n: 3 })).error, undefined);
});

test('an idle Dev of a moment ago is left to make its own PR', async () => {
  answer({});
  assert.strictEqual((await openFor(checkout('moment', true), 'idle', 1000, false)).url, undefined);
});
