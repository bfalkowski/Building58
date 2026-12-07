// Work left out of the PR (relay/merge-hold.js, relay/autopilot.js, T-1279): Autopilot waits 5 minutes
// (RELAY_LEFT_OUT_MS here) before it hands a task over for commits that are not pushed, hands one over at
// once when they change a workflow file, and brings a handed-over task back by itself once the PR has them.
'use strict';
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const test = require('node:test');
const assert = require('node:assert');
const { pushHead, relay, makeRepo, removeDir, until, sessionToken, writeAnswers } = require('./helpers.js');
const { prBrief } = require('../../office/reviews.js');
const { leftOutStep, LEFT_OUT_MS } = require('../autopilot-plan.js');
const { changesWorkflows, unpushedIn } = require('../merge-hold.js');

const sh = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t'].concat(args), { cwd, encoding: 'utf8' }).trim();
const PR = 'https://github.com/acme/widgets/pull/7';
const GREEN = [{ name: 'pipeline', status: 'COMPLETED', conclusion: 'SUCCESS' }];
const WHY = 'Its Dev stopped, but its checkout has 2 commits that are not pushed, so the PR does not hold all its work.';
const hold = { act: 'person', reason: 'work-left-out', why: WHY };
const MIN = 60 * 1000;

test('commits not pushed wait out the grace period, counted from the first look', () => {
  const first = leftOutStep({ hold, now: 1000 });
  assert.strictEqual(first.act, 'wait');
  assert.deepStrictEqual(first.seen, { why: WHY, at: 1000 });
  assert.match(first.why, /^Its Dev stopped, but its checkout has 2 commits that are not pushed yet, so Autopilot gives it 5 more minutes to push before it hands the task over\.$/);
  const later = leftOutStep({ hold, seen: first.seen, now: 1000 + 4 * MIN + 30000 });
  assert.strictEqual(later.act, 'wait');
  assert.match(later.why, /gives it 1 more minute to push/);
  assert.strictEqual(later.seen.at, 1000, 'the clock does not restart');
  assert.strictEqual(leftOutStep({ hold, seen: first.seen, now: 1000 + LEFT_OUT_MS }).act, 'person');
});

test('other commits, or none seen before, start the clock again', () => {
  const old = { why: WHY.replace('2 commits', '1 commit'), at: 0 };
  assert.deepStrictEqual(leftOutStep({ hold, seen: old, now: 10 * MIN }).seen, { why: WHY, at: 10 * MIN });
  assert.strictEqual(leftOutStep({ hold, seen: old, now: 10 * MIN }).act, 'wait');
});

test('uncommitted changes and workflow commits are handed over at once', () => {
  const dirty = { act: 'person', reason: 'work-left-out', why: 'Its Dev stopped, but its checkout has uncommitted changes, so the PR does not hold all its work.' };
  assert.deepStrictEqual(leftOutStep({ hold: dirty, now: 1000 }), { act: 'person', seen: null });
  assert.deepStrictEqual(leftOutStep({ hold, workflow: true, now: 1000 }), { act: 'person', seen: null });
});

test('changesWorkflows and unpushedIn read a real checkout', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'left-out-'));
  t.after(() => removeDir(dir));
  sh(dir, 'init', '-q');
  fs.writeFileSync(path.join(dir, 'a.txt'), 'one\n');
  sh(dir, 'add', 'a.txt'); sh(dir, 'commit', '-qm', 'one');
  const head = sh(dir, 'rev-parse', 'HEAD');
  assert.strictEqual(await unpushedIn(dir, head), null);
  assert.strictEqual(changesWorkflows(dir, head), false);
  fs.writeFileSync(path.join(dir, 'a.txt'), 'two\n');
  sh(dir, 'commit', '-qam', 'two');
  assert.strictEqual((await unpushedIn(dir, head)).count, 1);
  assert.strictEqual(changesWorkflows(dir, head), false, 'a commit that touches no workflow');
  fs.mkdirSync(path.join(dir, '.github', 'workflows'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.github', 'workflows', 'ci.yml'), 'on: push\n');
  sh(dir, 'add', '.'); sh(dir, 'commit', '-qm', 'workflow');
  assert.strictEqual(changesWorkflows(dir, head), true);
  assert.strictEqual(changesWorkflows(dir, 'f'.repeat(40)), true, 'a head the checkout lacks: every commit no remote has');
  assert.strictEqual(await unpushedIn(path.join(dir, 'missing'), head), null);
});

async function office(t, leftOutMs, extraFile) {
  const ghDir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-gh-'));
  const R = await relay({ GH_CMD: path.join(__dirname, 'fake-gh.js'), FAKE_GH_DIR: ghDir, RELAY_AUTOPILOT_TICK_MS: '300', RELAY_REVIEW_GRACE_MS: '200', RELAY_PIPELINE_POLL_SECONDS: '1', RELAY_GH_FRESH_MS: '0', RELAY_LEFT_OUT_MS: String(leftOutMs) });
  t.after(async () => { try { await R.stop(); } finally { removeDir(ghDir); } });
  const repo = makeRepo(R.home), origin = path.join(R.home, 'origin.git');
  sh(R.home, 'init', '-q', '--bare', origin);
  fs.writeFileSync(path.join(R.home, '.gitconfig'), '[url "' + origin + '"]\n\tinsteadOf = https://github.com/acme/widgets.git\n');
  sh(repo, 'remote', 'add', 'origin', 'https://github.com/acme/widgets.git');
  sh(repo, 'push', '-q', origin, 'HEAD:refs/heads/' + sh(repo, 'symbolic-ref', '--short', 'HEAD'));
  const terminals = async () => (await R.call('GET', '/terminals')).body.terminals;
  const say = (s, event, extra) => R.hook(Object.assign({ hook_event_name: event, session_id: s.sessionId.slice(0, 12) }, extra));
  const ap = async () => (await R.call('GET', '/autopilot')).body;
  const task = async () => (await R.call('GET', '/tasks')).body.tasks[0];
  const ticket = (await R.call('POST', '/tickets', { title: 'Make a.txt say hello', repo })).body.ticket;
  await R.call('POST', '/autopilot', { on: true, only: ticket.id });
  const x = await until(task, 'the task'), wt = x.worktree;
  const dev = (await terminals()).find((y) => y.id === x.worker.terminal);
  fs.writeFileSync(path.join(wt, 'a.txt'), 'hello\n');
  sh(wt, 'commit', '-qam', 'hello');
  pushHead(wt, origin); sh(wt, 'update-ref', 'refs/remotes/origin/pr', 'HEAD');
  const head = sh(wt, 'rev-parse', 'HEAD');
  const answer = (at) => writeAnswers(ghDir, JSON.stringify({ prs: { [PR]: { state: 'OPEN', headRefOid: at, mergeStateStatus: 'CLEAN', statusCheckRollup: GREEN } }, api: { 'repos/acme/widgets/pulls/7/files': [{ filename: 'a.txt' }] } }));
  answer(head);
  await say(dev, 'PostToolUse', { pr_url: PR, cwd: wt });
  const r = (await R.call('POST', '/checkouts', { from: wt, pr: PR, prompt: prBrief(PR) })).body;
  const token = { 'X-Office-Token': await until(() => { try { return sessionToken(r.sessionId); } catch (e) { return null; } }, 'its token') };
  assert.strictEqual((await R.call('POST', '/autopilot/verdict', { kind: 'merge' }, token)).status, 200);
  await say(dev, 'UserPromptSubmit');
  await say(r, 'UserPromptSubmit');
  await say(r, 'PostToolUse', { tool_name: 'Bash', posted: { pr: 7, repo: 'acme/widgets', kind: 'comment', url: PR + '#issuecomment-101' } });
  await say(r, 'Stop');
  fs.mkdirSync(path.join(wt, '.github', 'workflows'), { recursive: true });
  fs.writeFileSync(path.join(wt, extraFile || 'a.txt'), 'fixed\n');
  sh(wt, 'add', '.'); sh(wt, 'commit', '-qm', 'a fix the PR lacks');
  await say(dev, 'Stop');
  const push = () => { pushHead(wt, origin); sh(wt, 'update-ref', 'refs/remotes/origin/pr', 'HEAD'); answer(sh(wt, 'rev-parse', 'HEAD')); };
  return { R, wt, ap, task, push, head, jams: async () => (await R.call('GET', '/jams')).body.jams };
}

test('commits pushed within the grace period cause no hand-over', async (t) => {
  const o = await office(t, 600000);
  await until(async () => (await o.ap()).prs.some((p) => /not pushed yet, so Autopilot gives it \d+ more minutes? to push/.test(p.why || '')), 'the wait for the push');
  assert.notStrictEqual((await o.task()).state, 'waiting_on_you');
  o.push();
  await until(async () => (await o.task()).state === 'waiting_on_you', 'the new head, with no review, to go to the person');
  const notes = (await o.task()).history.map((h) => h.note || '');
  assert.ok(!notes.some((n) => /not pushed/.test(n)), 'no hand-over for work left out: ' + JSON.stringify(notes));
});

test('commits still not pushed after the grace period are handed over, and the task returns once they are pushed', async (t) => {
  const o = await office(t, 1500);
  await until(async () => (await o.task()).state === 'waiting_on_you', 'the hand-over after the grace period');
  assert.ok((await o.task()).history.some((h) => /Its Dev stopped, but its checkout has 1 commit that is not pushed/.test(h.note || '')));
  o.push();
  await until(async () => (await o.task()).state === 'in_review', 'the task to return by itself');
  const back = await o.task();
  assert.ok(back.history.some((h) => /Autopilot: the PR's head [0-9a-f]{7} now holds the commits of its Dev's checkout, so the task is back\./.test(h.note || '')), JSON.stringify(back.history));
  const jam = (await o.jams()).find((j) => j.kind === 'handed-over' && j.by === 'the relay');
  assert.ok(jam, 'the relay logged the jam');
  assert.strictEqual(jam.pr, PR);
});

test('commits that change a workflow file are handed over at once', async (t) => {
  const o = await office(t, 600000, '.github/workflows/ci.yml');
  await until(async () => (await o.task()).state === 'waiting_on_you', 'the hand-over, with no grace');
  assert.ok((await o.task()).history.some((h) => /commit that is not pushed/.test(h.note || '')));
});
