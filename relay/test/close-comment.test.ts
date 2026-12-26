// Ticket 1137: a ticket the relay closes on GitHub gets one comment that names its PR, or says why it was not planned,
// and the Dev's brief asks for a "Ticket: #n" line in the PR body, never a closing keyword.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import * as H from './helpers.ts';
import { closeComment } from '../close-comment.ts';

const PR = 'https://github.com/o/r/pull/1103';
const at = Date.UTC(2026, 11, 16, 1, 2, 3);

test('a done ticket names its PR as a number and a link, with the time', () => {
  assert.strictEqual(closeComment({ status: 'done' }, PR, at), 'Done: merged in PR #1103 (' + PR + ') at 2026-12-16T01:02:03Z.');
  assert.strictEqual(closeComment({ status: 'done', pr: PR }, undefined, at), 'Done: merged in PR #1103 (' + PR + ') at 2026-12-16T01:02:03Z.');
});
test('a done ticket with no PR link, or a link that is not a pull request, names no PR', () => {
  assert.strictEqual(closeComment({ status: 'done' }, undefined, at), 'Done at 2026-12-16T01:02:03Z.');
  assert.strictEqual(closeComment({ status: 'done' }, 'https://evil.example/pull/1\n@all', at), 'Done at 2026-12-16T01:02:03Z.');
});
test('a ticket closed as not needed names the commit and the reason on one line', () => {
  const c = closeComment({ status: 'done', notNeeded: { commit: 'abc123', why: 'It is\non main.' } }, undefined, at);
  assert.strictEqual(c, 'Done at 2026-12-16T01:02:03Z: not needed, the work is already on main in commit abc123. It is on main.');
});
test('a rejected ticket says it was not planned, and names what replaced it', () => {
  assert.strictEqual(closeComment({ status: 'rejected', closedAs: 'replaced', closedFor: ['12'] }, undefined, at), 'Closed as not planned at 2026-12-16T01:02:03Z. It was replaced by #12.');
  assert.strictEqual(closeComment({ status: 'rejected', closedAs: 'merged', closedFor: ['12', '13'] }, undefined, at), 'Closed as not planned at 2026-12-16T01:02:03Z. It was merged into #12, #13.');
  assert.strictEqual(closeComment({ status: 'rejected', closedAs: 'closed', closedFor: [] }, undefined, at), 'Closed as not planned at 2026-12-16T01:02:03Z. It was closed.');
  assert.strictEqual(closeComment({ status: 'rejected' }, undefined, at), 'Closed as not planned at 2026-12-16T01:02:03Z.');
});
test('a change that does not close posts nothing', () => {
  assert.strictEqual(closeComment({ status: 'started' }, PR, at), null);
  assert.strictEqual(closeComment({ priority: 'low' }, PR, at), null);
});

const github = require('../ticket-stores/github.ts');
const fakeGh = path.join(import.meta.dirname, 'fake-github.ts');
function onGithub(t) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'office-close-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  process.env.FAKE_GITHUB_DIR = d;
  const s: any = github.open({ repo: 'p=o/r', gh: fakeGh, folder: '/home/repo', keyFile: path.join(d, 'key') });
  s.comments = () => JSON.parse(fs.readFileSync(path.join(d, 'state.json'), 'utf8'))['o/r'].issues[0].comments || [];
  return s;
}
const fresh = (s) => s.create('p', { title: 'A', body: 'B', status: 'started', priority: 'low', repo: '/r', base: 'main', createdBy: 'you', blockedBy: [] });

test('github: closing an open issue posts one plain comment, and a second close posts none', async (t) => {
  const s = onGithub(t);
  const a = await fresh(s);
  await s.update('p', a.id, { status: 'done' }, { closeNote: 'Done: merged in PR #1103 (' + PR + ') at 2026-12-16T01:02:03Z.' });
  assert.deepStrictEqual(s.comments().map((c) => c.body), ['Done: merged in PR #1103 (' + PR + ') at 2026-12-16T01:02:03Z.']);
  await s.update('p', a.id, { status: 'done' }, { closeNote: 'Done: merged in PR #1104 (x) at later.' });
  await s.update('p', a.id, { priority: 'high' }, { closeNote: 'Done again.' });
  assert.strictEqual(s.comments().length, 1);
  assert.strictEqual(((await s.get("p", a.id)).notes || []).length, 0);
});
test('github: a write that does not close posts nothing, and a failed comment leaves the issue closed', async (t) => {
  const s = onGithub(t);
  const a = await fresh(s);
  await s.update('p', a.id, { priority: 'high' }, { closeNote: 'Done.' });
  assert.strictEqual(s.comments().length, 0);
  fs.writeFileSync(path.join(process.env.FAKE_GITHUB_DIR, 'fail.json'), JSON.stringify({ fail: 'boom', match: '/comments' }));
  const err = console.error; console.error = () => {};
  try { await s.update('p', a.id, { status: 'done' }, { closeNote: 'Done.' }); } finally { console.error = err; }
  assert.strictEqual((await s.get('p', a.id)).status, 'done');
});

const env = (dir) => ({ RELAY_TICKET_STORE: path.join(import.meta.dirname, '..', 'ticket-stores', 'github.js'), RELAY_TICKET_REPO: 't=o/r', GH_CMD: fakeGh, FAKE_GITHUB_DIR: dir, RELAY_TICKET_CACHE_MS: '0' });
const commentsOf = (dir) => JSON.parse(fs.readFileSync(path.join(dir, 'state.json'), 'utf8'))['o/r'].issues[0].comments || [];

test('the relay posts the PR comment when a ticket is moved to done, and not again', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-github-'));
  const R = await H.relay(env(dir));
  t.after(() => { R.stop(); fs.rmSync(dir, { recursive: true, force: true }); });
  const repo = H.makeRepo(R.home);
  const made = (await R.call('POST', '/tickets', { title: 'Close me', repo, body: 'Do it.' })).body.ticket;
  const moved = await R.call('POST', '/tickets/' + made.id + '/move', { to: 'done', pr: PR });
  assert.strictEqual(moved.status, 200, JSON.stringify(moved.body));
  assert.match(commentsOf(dir).map((c) => c.body).join('|'), /^Done: merged in PR #1103 \(https:\/\/github\.com\/o\/r\/pull\/1103\) at \d{4}-\d\d-\d\dT[\d:]+Z\.$/);
  assert.strictEqual(commentsOf(dir).length, 1);
  await R.call('POST', '/tickets/' + made.id + '/move', { to: 'done', pr: PR });
  assert.strictEqual(commentsOf(dir).length, 1);
});
test('the relay posts a not planned comment that names the replacing ticket', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-github-'));
  const R = await H.relay(env(dir));
  t.after(() => { R.stop(); fs.rmSync(dir, { recursive: true, force: true }); });
  const repo = H.makeRepo(R.home);
  const old = (await R.call('POST', '/tickets', { title: 'Old', repo, body: 'Do it.' })).body.ticket;
  const next = (await R.call('POST', '/tickets', { title: 'New', repo, body: 'Do it better.' })).body.ticket;
  const r = await R.call('POST', '/tickets/' + old.id + '/move', { to: 'rejected', replacedBy: next.id });
  assert.strictEqual(r.status, 200, JSON.stringify(r.body));
  assert.match(commentsOf(dir)[0].body, new RegExp('^Closed as not planned at \\S+\\. It was replaced by #' + next.id + '\\.$'));
});
