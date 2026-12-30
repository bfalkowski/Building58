// Low-load mode holds an automatic review (relay/reviews.ts): with the mode on, a first review, a follow-up and a PR opened by a Dev wait and use no try;
// when the mode ends, the relay starts them, so a try is counted then and not before. A review the person asked for is not held.
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import { relay, makeRepo, until } from './helpers.ts';

const PR = 'https://github.com/o/r/pull/9';
const ON = { state: { on: true, aboveSince: null, insideSince: null, why: 'Over the normal top tenth.' }, marks: [] };
const HELD_TICKS = 35;

function seeded(t, prs) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-review-low-load-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const reviews = path.join(dir, 'reviews.json'), low = path.join(dir, 'low-load.json');
  fs.writeFileSync(reviews, JSON.stringify({ t: { prs: prs(dir) } }));
  fs.writeFileSync(low, JSON.stringify(ON));
  return { dir, reviews, low, rec: () => { try { return JSON.parse(fs.readFileSync(reviews, 'utf8')).t.prs[PR]; } catch (e) { return undefined; } } };
}

test('a first review waits while low-load mode is on, and is tried when it ends', { timeout: 40000 }, async (t) => {
  const S = seeded(t, (dir) => ({ [PR]: { count: 0, head: null, pending: null, waits: false, first: { at: 1, desk: false, tries: 0, from: dir } } }));
  const R = await relay({ RELAY_REVIEWS_FILE: S.reviews, RELAY_LOW_LOAD_FILE: S.low, RELAY_REVIEW_RETRY_SECONDS: '1' }, null, { autoReview: true });
  t.after(R.stop);
  await assert.rejects(until(async () => { const f = S.rec().first; return !f || f.tries > 0; }, 'a try while held', HELD_TICKS), 'a held review used a try');
  assert.strictEqual((await R.call('POST', '/settings', { values: { lowLoad: false } })).status, 200);
  await until(async () => { const f = S.rec().first; return !f || f.tries > 0 || f.desk; }, 'the review to be tried once the mode ends', 200);
});

test('a follow-up review waits while low-load mode is on, and is tried when it ends', { timeout: 40000 }, async (t) => {
  const S = seeded(t, (dir) => ({ [PR]: { count: 1, head: 'abc', waits: false, pending: { from: dir, at: 1, watch: true, tries: 0 } } }));
  const R = await relay({ RELAY_REVIEWS_FILE: S.reviews, RELAY_LOW_LOAD_FILE: S.low, RELAY_REVIEW_RETRY_SECONDS: '1' }, null, { autoReview: true });
  t.after(R.stop);
  await assert.rejects(until(async () => { const p = S.rec().pending; return !p || p.tries > 0; }, 'a try while held', HELD_TICKS), 'a held follow-up used a try');
  assert.strictEqual((await R.call('POST', '/settings', { values: { lowLoad: false } })).status, 200);
  await until(async () => { const p = S.rec().pending; return !p || p.tries > 0 || p.desk; }, 'the follow-up to be tried once the mode ends', 200);
});

test('a review the person asked for is not held by the mode', { timeout: 40000 }, async (t) => {
  const S = seeded(t, (dir) => ({ [PR]: { count: 0, head: null, pending: null, waits: false, first: { at: 1, desk: false, tries: 0, from: dir, asked: true } } }));
  const R = await relay({ RELAY_REVIEWS_FILE: S.reviews, RELAY_LOW_LOAD_FILE: S.low, RELAY_REVIEW_RETRY_SECONDS: '1' }, null, { autoReview: true });
  t.after(R.stop);
  await until(async () => { const f = S.rec().first; return !f || f.tries > 0 || f.desk; }, 'the asked review to be tried while the mode is on', 200);
});

test('a PR a Dev opens while the mode is on is held, and its review starts when the mode ends', { timeout: 60000 }, async (t) => {
  const S = seeded(t, () => ({}));
  const R = await relay({ RELAY_REVIEWS_FILE: S.reviews, RELAY_LOW_LOAD_FILE: S.low }, null, { autoReview: true });
  t.after(R.stop);
  const repo = makeRepo(R.home), origin = path.join(R.home, 'origin.git'), pr = 'https://github.com/acme/widgets/pull/7';
  const sh = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim();
  execFileSync('git', ['init', '-q', '--bare', origin], { cwd: R.home });
  fs.writeFileSync(path.join(R.home, '.gitconfig'), '[url "' + origin + '"]\n\tinsteadOf = https://github.com/acme/widgets.git\n');
  sh('remote', 'add', 'origin', 'https://github.com/acme/widgets.git');
  sh('push', '-qf', origin, 'HEAD:refs/pull/7/head');
  const dev = (await R.call('POST', '/terminals', { cwd: repo })).body;
  await R.hook({ hook_event_name: 'PostToolUse', session_id: dev.sessionId.slice(0, 12), pr_url: pr, cwd: repo });
  const reviewers = async () => (await R.call('GET', '/terminals')).body.terminals.filter((x) => x.role === 'reviewer' && x.pr === pr);
  const held = JSON.parse(await until(async () => { try { const c = JSON.parse(fs.readFileSync(S.reviews, 'utf8')).t.prs[pr]; return c && c.first ? JSON.stringify(c) : null; } catch (e) { return null; } }, 'the PR to be held'));
  assert.strictEqual(held.first.tries || 0, 0);
  await assert.rejects(until(async () => (await reviewers()).length > 0, 'a reviewer while held', HELD_TICKS), 'a held review started');
  assert.strictEqual((await R.call('POST', '/settings', { values: { lowLoad: false } })).status, 200);
  await until(async () => (await reviewers()).length > 0, 'the review to start once the mode ends', 200);
});
