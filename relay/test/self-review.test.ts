// The Dev's own code-review comes before a review of its PR (ticket 1272): made-up transcripts, and the relay's gate on them.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'self-review-'));
process.env.RELAY_STATE_DIR = home;
process.env.RELAY_DELIVERIES_FILE = path.join(home, 'deliveries.json');
process.env.CLAUDE_CONFIG_DIR = path.join(home, 'claude');
fs.writeFileSync(path.join(home, 'reviews.json'), JSON.stringify({ c: { prs: {} } }));
const selfReview = require('../self-review.ts');
const seatSteps = require('../seat-steps.ts');
const delivery = require('../delivery.ts');
const reviews = require('../reviews.ts');

const SKILL = 'mattpocock-skills:code-review';
const T0 = Date.parse('2026-12-07T10:00:00Z');
const at = (min) => new Date(T0 + min * 60000).toISOString();
const call = (min, skill = SKILL) => JSON.stringify({ type: 'assistant', timestamp: at(min), message: { role: 'assistant', content: [{ type: 'tool_use', name: 'Skill', input: { skill } }] } });
const says = (min) => JSON.stringify({ type: 'assistant', timestamp: at(min), message: { role: 'assistant', content: [{ type: 'text', text: 'ok' }] } });
const typed = (min) => JSON.stringify({ type: 'user', timestamp: at(min), message: { role: 'user', content: '<command-name>/' + SKILL + '</command-name> Review your own diff' } });
const lines = (...l) => l.join('\n');
const PR = 'https://github.com/acme/app/pull/7', cwd = path.join(home, 'work');

let seats = 0;
function setup(transcript) {
  delivery.drop('c', 'self-review ' + PR);
  const dev = { id: 'd1', sessionId: 'aaaaaaaa-' + String(++seats).padStart(4, '0'), cwd, role: 'dev', state: 'idle', exited: false };
  const file = seatSteps.fileOf(cwd, dev.sessionId, process.env.CLAUDE_CONFIG_DIR);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, transcript);
  const rec: Record<string, any> = { count: 0, head: null, first: { from: cwd, dev: 'd1', at: 1 } };
  reviews.chOf('c').prs[PR] = rec;
  return { dev, rec, file };
}
const holds = (s, head, commitAt) => reviews.selfReviewHolds('c', PR, s.rec, s.rec.first, head, { dev: s.dev, commitAt: T0 + commitAt * 60000 });
const queued = () => delivery.pending('c').filter((p) => p.key === 'self-review ' + PR);

test('no Skill call: the skill is typed in once for the head, and the review waits', () => {
  const s = setup(lines(says(1)));
  assert.strictEqual(holds(s, 'h1', 0), true);
  assert.strictEqual(s.rec.why, selfReview.WAITING);
  assert.strictEqual(queued().length, 1);
  assert.match(selfReview.typedText(PR, '#7'), /^\/mattpocock-skills:code-review Review your own diff on PR #7 against the ticket and CODING_STANDARDS\.md, fix what it finds, push, and add a Self-review line to the PR body\./);
  assert.strictEqual(holds(s, 'h1', 0), true);
  assert.strictEqual(queued().length, 1, 'typed once per head');
  delivery.drop('c', 'self-review ' + PR);
});

test('a call after the head\'s commit lets the review start', () => {
  const s = setup(lines(call(5)));
  assert.strictEqual(holds(s, 'h1', 0), false);
  assert.strictEqual(queued().length, 0);
});

test('a call before the last commit does not count', () => {
  const s = setup(lines(call(1)));
  assert.strictEqual(holds(s, 'h1', 2), true);
  assert.strictEqual(queued().length, 1);
  delivery.drop('c', 'self-review ' + PR);
});

test('a push after the typed review passes; the next head needs its own call', () => {
  const s = setup(lines(says(1)));
  assert.strictEqual(holds(s, 'h1', 0), true);
  delivery.drop('c', 'self-review ' + PR);
  fs.appendFileSync(seatSteps.fileOf(cwd, s.dev.sessionId, process.env.CLAUDE_CONFIG_DIR), '\n' + lines(call(Math.ceil((Date.now() - T0) / 60000) + 5)) + '\n');
  assert.strictEqual(holds(s, 'h2', 1), false, 'a call after the typed time, on a new head');
  assert.strictEqual(s.rec.selfReview, undefined);
  assert.strictEqual(holds(s, 'h3', 2000000), true, 'a newer head with a call before its commit');
  delivery.drop('c', 'self-review ' + PR);
});

test('the typed command counts once the Dev answered it and is idle, not while it works', () => {
  const s = setup(lines(typed(5), says(6)));
  s.dev.state = 'working';
  assert.strictEqual(holds(s, 'h1', 0), true);
  s.dev.state = 'idle';
  s.rec.selfReview = undefined;
  assert.strictEqual(holds(s, 'h1', 0), false);
  delivery.drop('c', 'self-review ' + PR);
});

test('a typed command with no answer yet does not count', () => {
  assert.deepStrictEqual(selfReview.callsOf(lines(typed(5))), []);
  assert.deepStrictEqual(selfReview.callsOf(lines(typed(5), says(6))).map((c) => c.typed), [true]);
});

test('a merge of main alone adds no commit of its own, so its head needs no new code-review', () => {
  const s = setup(lines(call(5)));
  assert.strictEqual(holds(s, 'merge-head', 0), false);
});

test('a Dev with no transcript, or no commit time, holds nothing', () => {
  const s = setup('');
  fs.rmSync(seatSteps.fileOf(cwd, s.dev.sessionId, process.env.CLAUDE_CONFIG_DIR));
  assert.strictEqual(holds(s, 'h1', 0), false);
  const t = setup(lines(says(1)));
  assert.strictEqual(reviews.selfReviewHolds('c', PR, t.rec, t.rec.first, 'h1', { dev: t.dev, commitAt: 0 }), false);
});

test('the commit time is that of the newest commit of the PR\'s own, so a merge of main does not move it', async () => {
  const { execFileSync } = require('child_process');
  const dir = fs.mkdtempSync(path.join(home, 'repo-'));
  const sh = (date, ...a) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t'].concat(a), { encoding: 'utf8', env: Object.assign({}, process.env, { GIT_COMMITTER_DATE: date, GIT_AUTHOR_DATE: date }) }).trim();
  const commit = (date, f) => { fs.writeFileSync(path.join(dir, f), f); sh(date, 'add', f); sh(date, 'commit', '-qm', f); };
  sh('2026-12-07T09:00:00Z', 'init', '-q', '-b', 'main'); commit('2026-12-07T09:00:00Z', 'base');
  sh('2026-12-07T09:00:00Z', 'checkout', '-q', '-b', 'task'); commit('2026-12-07T10:00:00Z', 'work');
  sh('2026-12-07T09:00:00Z', 'checkout', '-q', 'main'); commit('2026-12-07T11:00:00Z', 'moved'); sh('2026-12-07T09:00:00Z', 'update-ref', 'refs/remotes/origin/main', 'main');
  sh('2026-12-07T09:00:00Z', 'checkout', '-q', 'task'); sh('2026-12-07T12:00:00Z', 'merge', '-q', '--no-edit', 'main');
  const head = sh('2026-12-07T12:00:00Z', 'rev-parse', 'HEAD');
  assert.strictEqual(reviews.ownCommitAt(dir, head), undefined, 'the first answer waits for git');
  await reviews.lookedUp(dir, head);
  assert.strictEqual(reviews.ownCommitAt(dir, head), Date.parse('2026-12-07T10:00:00Z'));
});

test('passes() holds a green head with no call, types the skill once, and lets the head through once the call is there', async () => {
  const { execFileSync } = require('child_process');
  const terminal = require('./fake-module.ts').swappable('terminal.ts');
  const dir = fs.mkdtempSync(path.join(home, 'repo-'));
  const sh = (date, ...a) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t'].concat(a), { encoding: 'utf8', env: Object.assign({}, process.env, { GIT_COMMITTER_DATE: date, GIT_AUTHOR_DATE: date }) }).trim();
  const when = '2026-12-07T10:00:00Z';
  sh(when, 'init', '-q', '-b', 'main'); fs.writeFileSync(path.join(dir, 'a'), 'a'); sh(when, 'add', 'a'); sh(when, 'commit', '-qm', 'base');
  sh(when, 'update-ref', 'refs/remotes/origin/main', 'main'); sh(when, 'checkout', '-q', '-b', 'task');
  fs.writeFileSync(path.join(dir, 'b'), 'b'); sh(when, 'add', 'b'); sh(when, 'commit', '-qm', 'work');
  const head = sh(when, 'rev-parse', 'HEAD');
  const s = setup(lines(says(1)));
  const held = { from: dir, dev: 'd1', at: 1 };
  const was = [terminal.find];
  const { fake } = require('./fake-module.ts');
  fake('pipeline.ts', { on: () => true, of: () => ({ head }), gate: () => ({ go: true }) });
  terminal.find = () => s.dev;
  try {
    assert.strictEqual(reviews.passes('c', PR, s.rec, held, null), false, 'the commit time is not known yet');
    await reviews.lookedUp(dir, head);
    assert.strictEqual(reviews.passes('c', PR, s.rec, held, null), false, 'no call after the commit');
    assert.strictEqual(s.rec.why, selfReview.WAITING);
    assert.strictEqual(queued().length, 1);
    assert.strictEqual(reviews.passes('c', PR, s.rec, held, null), false);
    assert.strictEqual(queued().length, 1, 'typed once for the head');
    fs.writeFileSync(seatSteps.fileOf(cwd, s.dev.sessionId, process.env.CLAUDE_CONFIG_DIR), lines(says(1), call(60 * 24 * 365 * 5)));
    assert.strictEqual(reviews.passes('c', PR, s.rec, held, null), true, 'a call after the commit lets the head through');
    assert.strictEqual(s.rec.why, null);
  } finally { [terminal.find] = was; fake('pipeline.ts', {}); delivery.drop('c', 'self-review ' + PR); }
});

const MIN = 60000;
const overdueAt = (s, min, record, extra?) => selfReview.overdue({ calls: selfReview.callsOf(s), commitAt: T0, idle: true, record, head: 'h1', now: T0 + min * MIN, ...extra });

test('1329: 30 minutes with no call hands the task over, 29 do not', () => {
  const record = { head: 'h1', at: T0 };
  assert.strictEqual(overdueAt(lines(says(1)), 29, record), false);
  assert.strictEqual(overdueAt(lines(says(1)), 30, record), true);
  assert.strictEqual(overdueAt(lines(says(1)), 29.99, record), false);
  assert.strictEqual(overdueAt(lines(says(1)), 90, null), false, 'no hold on this head, nothing to hand over');
  assert.strictEqual(overdueAt(lines(says(1)), 90, { head: 'old', at: T0 }), false, 'a hold on another head does not count');
});

test('1329: a call after the head\'s commit, before the hand-over, cancels it', () => {
  assert.strictEqual(overdueAt(lines(says(1), call(20)), 31, { head: 'h1', at: T0 }), false);
  assert.strictEqual(overdueAt(lines(call(-5), says(1)), 31, { head: 'h1', at: T0 }), true, 'a call before the commit does not count');
  assert.strictEqual(overdueAt(lines(typed(20), says(21)), 31, { head: 'h1', at: T0 }), false, 'a typed command the Dev answered counts');
  assert.strictEqual(overdueAt(lines(typed(20), says(21)), 31, { head: 'h1', at: T0 }, { idle: false }), true, 'not while the Dev is at work');
});

test('1329: a call after the hand-over returns the task, a call before it does not', () => {
  const handedAt = T0 + 30 * MIN, calls = (s) => selfReview.callsOf(s);
  assert.strictEqual(selfReview.calledSince({ calls: calls(lines(says(1), call(29))), at: handedAt, idle: true }), false);
  assert.strictEqual(selfReview.calledSince({ calls: calls(lines(says(1), call(31))), at: handedAt, idle: true }), true);
  assert.strictEqual(selfReview.calledSince({ calls: calls(lines(typed(31), says(32))), at: handedAt, idle: true }), true);
  assert.strictEqual(selfReview.calledSince({ calls: calls(lines(typed(31))), at: handedAt, idle: true }), false);
});

test('1329: reviews reads the Dev\'s transcript for the hand-over and for the return', () => {
  const s = setup(lines(says(1)));
  s.rec.selfReview = { head: 'h1', at: T0 };
  const o = { dev: s.dev, commitAt: T0, ms: undefined };
  assert.strictEqual(reviews.selfReviewOverdue('c', PR, 'h1', T0 + 29 * MIN, o), false);
  assert.strictEqual(reviews.selfReviewOverdue('c', PR, 'h1', T0 + 30 * MIN, o), true);
  assert.strictEqual(reviews.selfReviewWaits('c', PR), false, 'no Dev running, so the stall check still applies');
  assert.strictEqual(reviews.selfReviewCalledSince('c', PR, T0 + 30 * MIN, { dev: s.dev }), false);
  fs.appendFileSync(seatSteps.fileOf(cwd, s.dev.sessionId, process.env.CLAUDE_CONFIG_DIR), '\n' + call(31));
  assert.strictEqual(reviews.selfReviewCalledSince('c', PR, T0 + 30 * MIN, { dev: s.dev }), true);
  assert.strictEqual(reviews.selfReviewOverdue('c', PR, 'h1', T0 + 40 * MIN, o), false, 'the call cancels it');
  s.rec.selfReview = undefined;
  assert.strictEqual(reviews.selfReviewWaits('c', PR), false);
});
