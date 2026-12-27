// 1334: Autopilot's merge through a GitHub merge queue (relay/merge-queue.ts), through a real room with a fake
// gh. gh pr merge adds the PR to the queue, so its task waits in "queued" and counts as merged only once GitHub says
// MERGED. When the queue removes the PR, the task goes back to in_review with the reason, and its Dev is told which
// check failed in the group. While a test pushes a new commit and its review, gh cannot read the PR, so
// Autopilot never sees the review's commit next to the old head of the PR.
// The tests wait on the relay's settled events (R.settledUntil, relay/settled.ts), not on a poll: an Autopilot tick for a task or merge call, the
// relay typing into a session for what its Dev is told. The two held-look tests still poll while the held look blocks every tick, so no tick ends.
import { pageScript } from '../page-script.ts';
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import { pushHead, relay, makeRepo, removeDir, until, sessionToken, writeAnswers } from './helpers.ts';
const { prBrief } = pageScript('reviews.js');

const sh = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t'].concat(args), { cwd, encoding: 'utf8' }).trim();
const PR = 'https://github.com/acme/widgets/pull/7';
const GREEN = [{ name: 'pipeline', status: 'COMPLETED', conclusion: 'SUCCESS' }];
const queue = (isInMergeQueue) => ({ data: { repository: { pullRequest: { isInMergeQueue } } } });

async function rig(t, asked: any = queue(true)) {
  const ghDir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-gh-'));
  const R = await relay({ GH_CMD: path.join(import.meta.dirname, 'fake-gh.ts'), FAKE_GH_DIR: ghDir, RELAY_AUTOPILOT_TICK_MS: '300', RELAY_REVIEW_GRACE_MS: '200' });
  t.after(async () => { try { await R.stop(); } finally { removeDir(ghDir); } });
  const till = (fn, what) => R.settledUntil('tick:autopilot', fn, what);
  const tillSent = (id, fn, what) => R.settledUntil('sent:' + id, fn, what);
  const repo = makeRepo(R.home), origin = path.join(R.home, 'origin.git');
  sh(R.home, 'init', '-q', '--bare', origin);
  fs.writeFileSync(path.join(R.home, '.gitconfig'), '[url "' + origin + '"]\n\tinsteadOf = https://github.com/acme/widgets.git\n');
  sh(repo, 'remote', 'add', 'origin', 'https://github.com/acme/widgets.git');
  sh(repo, 'push', '-q', origin, 'HEAD:refs/heads/' + sh(repo, 'symbolic-ref', '--short', 'HEAD'));
  const merged = () => { try { return fs.readFileSync(path.join(ghDir, 'merged.log'), 'utf8'); } catch (e) { return ''; } };
  const say = (s, event, extra?) => R.hook(Object.assign({ hook_event_name: event, session_id: s.sessionId.slice(0, 12) }, extra));
  const ap = async () => (await R.call('GET', '/autopilot')).body;
  const taskOf = async () => (await R.call('GET', '/tasks')).body.tasks[0];
  let answers = { prs: {}, api: {} };
  const answer = (patch) => { answers = Object.assign({}, answers, patch); writeAnswers(ghDir, JSON.stringify(answers)); };
  await R.call('POST', '/tickets', { title: 'Change it', repo });
  await R.call('POST', '/autopilot', { on: true });
  const task = await till(taskOf, 'Autopilot to start the ticket');
  const wt = task.worktree, s = { id: task.owner.terminal, sessionId: task.owner.sessionId };
  await tillSent(s.id, async () => (await R.screen(s.id)).includes('GOT['), 'the task brief');
  await say(s, 'UserPromptSubmit');
  await say(s, 'Stop');
  fs.writeFileSync(path.join(wt, 'a.txt'), 'change\n');
  sh(wt, 'add', '.');
  sh(wt, 'commit', '-qm', 'change');
  pushHead(wt, origin, 7);
  sh(wt, 'update-ref', 'refs/remotes/origin/pr', 'HEAD');
  const head = sh(wt, 'rev-parse', 'HEAD');
  answer({ prs: { [PR]: { state: 'OPEN', headRefOid: head, mergeStateStatus: 'CLEAN', statusCheckRollup: GREEN } }, api: { 'repos/acme/widgets/pulls/7/files': [{ filename: 'a.txt' }], graphql: asked } });
  await say(s, 'PostToolUse', { pr_url: PR, cwd: wt });
  const review = async (from, n) => {
    const r = await R.call('POST', '/checkouts', { from, pr: PR, prompt: prBrief(PR) });
    assert.strictEqual(r.status, 201, JSON.stringify(r.body));
    const token = { 'X-Office-Token': await tillSent(r.body.id, () => { try { return sessionToken(r.body.sessionId); } catch (e) { return null; } }, 'its token') };
    assert.strictEqual((await R.call('POST', '/autopilot/verdict', { kind: 'merge' }, token)).status, 200);
    await say(r.body, 'UserPromptSubmit');
    await say(r.body, 'PostToolUse', { tool_name: 'Bash', posted: { pr: 7, repo: 'acme/widgets', kind: 'comment', url: PR + '#issuecomment-' + n } });
    await say(r.body, 'Stop');
    return r.body;
  };
  await review(wt, 101);
  await till(() => merged().includes(PR + ' --merge --match-head-commit ' + head), 'the merge call');
  await till(async () => (await taskOf()).state === 'queued', 'the task to wait in queued');
  return { R, till, tillSent, ap, taskOf, answer, answers: () => answers, head, s, merged, review, ghDir, say };
}

test('a PR in the merge queue is queued, and done and counted only once GitHub says MERGED', async (t) => {
  const { till, ap, taskOf, answer, answers, head } = await rig(t);
  assert.strictEqual((await ap()).mergedToday, 0, 'a PR in the queue is not a merge that landed');
  assert.strictEqual((await taskOf()).state, 'queued');
  assert.ok(/merge queue/.test((await ap()).prs.find((x) => x.pr === PR).why), JSON.stringify((await ap()).prs));
  answer({ prs: { [PR]: Object.assign({}, answers().prs[PR], { state: 'MERGED', headRefOid: head }) } });
  await till(async () => (await taskOf()).state === 'done', 'the task to be done once GitHub says MERGED');
  assert.strictEqual((await ap()).mergedToday, 1);
});

test('a PR the merge queue removes goes back to in_review with the reason, and its Dev is told which check failed', async (t) => {
  const { till, tillSent, R, ap, taskOf, answer, s, merged } = await rig(t);
  const failedJobs = JSON.stringify({ jobs: [{ name: 'pipeline', conclusion: 'failure' }, { name: 'secret-scan', conclusion: 'success' }] });
  answer({ api: { 'repos/acme/widgets/pulls/7/files': [{ filename: 'a.txt' }], graphql: queue(false) }, runs: [{ databaseId: 55, workflowName: 'CI', conclusion: 'failure', url: 'https://github.com/acme/widgets/actions/runs/55', headBranch: 'gh-readonly-queue/main/pr-7-abc' }], jobs: { 55: failedJobs }, logs: { 55: Array.from({ length: 30 }, (x, i) => 'line ' + (i + 1)).join('\n') + '\nGITHUB_TOKEN=' + 'ghp' + '_abcdefghijklmnopqrstuvwxyz0123456789\n' } });
  await till(async () => (await taskOf()).state === 'in_review', 'the task to go back to in_review');
  const why = (await ap()).prs.find((x) => x.pr === PR).why;
  assert.ok(/removed PR #7: its group failed at CI, pipeline/.test(why), why);
  await tillSent(s.id, async () => /GOT\[The merge queue removed your PR .*failed at CI, pipeline/.test(await R.screen(s.id)), 'its Dev to be told the failed check');
  assert.strictEqual((await ap()).mergedToday, 0);
  assert.strictEqual(merged().trim().split('\n').length, 1, 'the PR is not queued again at the same commit');
  const screen = await R.screen(s.id);
  assert.ok(/line 30/.test(screen) && /line 12\b/.test(screen) && !/line 11\b/.test(screen), 'the last 20 lines of the log');
  assert.ok(!screen.includes('ghp_abcdefghij'), 'keys are taken out');
  assert.strictEqual(screen.split('GOT[The merge queue removed').length, 2, 'the Dev is told once');
});

function removals(rigged) {
  const { till, tillSent, R, ap, taskOf, answer, answers, review, merged } = rigged;
  const jobs = JSON.stringify({ jobs: [{ name: 'pipeline', conclusion: 'failure' }] });
  const files = { 'repos/acme/widgets/pulls/7/files': [{ filename: 'a.txt' }] };
  const remove = (workflow) => answer({ api: Object.assign({ graphql: queue(false) }, files), runs: [{ databaseId: 55, workflowName: workflow, conclusion: 'failure', url: 'https://github.com/acme/widgets/actions/runs/55', headBranch: 'gh-readonly-queue/main/pr-7-abc' }], jobs: { 55: jobs }, logs: { 55: 'boom' } });
  let n = 0;
  const push = async () => {
    const wt = (await taskOf()).worktree, origin = path.join(R.home, 'origin.git');
    const open = answers().prs[PR];
    answer({ prs: {} });
    sh(wt, 'commit', '-q', '--allow-empty', '-m', 'fix ' + (++n));
    const head = sh(wt, 'rev-parse', 'HEAD');
    pushHead(wt, origin, 7);
    sh(wt, 'update-ref', 'refs/remotes/origin/pr', 'HEAD');
    await review(wt, 100 + n);
    answer({ prs: { [PR]: Object.assign({}, open, { headRefOid: head }) }, api: Object.assign({ graphql: queue(true) }, files) });
    await till(() => merged().includes('--match-head-commit ' + head), 'the merge call at the new commit ' + n).catch(async (e) => { throw new Error(e.message + ' ' + (await taskOf()).state + ' ' + (await ap()).prs.map((x) => x.why)); });
    await till(async () => (await taskOf()).state === 'queued', 'the task to be queued again');
  };
  const state = (want, what) => till(async () => (await taskOf()).state === want, what);
  const why = async () => (await ap()).prs.find((x) => x.pr === PR).why;
  const told = (k) => tillSent(rigged.s.id, async () => (await R.screen(rigged.s.id)).split('GOT[The merge queue removed').length > k, 'its Dev to be told ' + k);
  return { remove, push, state, why, told };
}

test('a PR the merge queue removes twice in a row for the same check goes to the person with the reason', async (t) => {
  const rigged = await rig(t);
  const { R, ap, s, tillSent } = rigged, { remove, push, state, why } = removals(rigged);
  remove('CI');
  await state('in_review', 'the first removal');
  await tillSent(s.id, async () => /GOT\[The merge queue removed your PR/.test(await R.screen(s.id)), 'its Dev to be told');
  await push();
  remove('CI');
  await state('waiting_on_you', 'the second removal to go to the person');
  assert.ok(/removed twice in a row/.test(await why()), await why());
  assert.strictEqual((await ap()).mergedToday, 0);
  assert.strictEqual((await R.screen(s.id)).split('GOT[The merge queue removed').length, 2, 'the Dev is told only once');
});

test('a removal for a different check does not count as a second, and a removal after the hand-over counts again from one', async (t) => {
  const rigged = await rig(t);
  const { remove, push, state, why, told } = removals(rigged);
  remove('CI');
  await state('in_review', 'the removal for CI');
  await told(1);
  await push();
  remove('Lint');
  await rigged.till(async () => /group failed at Lint/.test(await why()), 'the removal for Lint');
  await state('in_review', 'the task to stay in review');
  await told(2);
  await push();
  remove('Lint');
  await state('waiting_on_you', 'the second removal for Lint');
  assert.strictEqual((await rigged.R.call('POST', '/tasks/' + (await rigged.taskOf()).id + '/move', { to: 'in_review' })).status, 200);
  await push();
  remove('Lint');
  await rigged.till(async () => /group failed at Lint/.test(await why()) && !/twice/.test(await why()), 'the removal after the hand-over');
  await state('in_review', 'the removal after the hand-over to count as a first');
  await told(3);
});

test('when gh cannot say whether the PR is in the queue, it waits queued and is not counted, and counts once GitHub says MERGED', async (t) => {
  const { till, ap, taskOf, answer, answers, head } = await rig(t, {});
  assert.strictEqual((await ap()).mergedToday, 0, 'an unreadable answer is not a merge that landed');
  await till(async () => /could not say/.test((await ap()).prs.find((x) => x.pr === PR).why), 'the wait for an answer');
  assert.strictEqual((await taskOf()).state, 'queued');
  answer({ prs: { [PR]: Object.assign({}, answers().prs[PR], { state: 'MERGED', headRefOid: head }) } });
  await till(async () => (await taskOf()).state === 'done', 'the task to be done once GitHub says MERGED');
  assert.strictEqual((await ap()).mergedToday, 1);
});

test('a PR closed while queued leaves queued, is not counted, and goes to the person', async (t) => {
  const { till, ap, taskOf, answer, answers } = await rig(t);
  answer({ prs: { [PR]: Object.assign({}, answers().prs[PR], { state: 'CLOSED' }) } });
  await till(async () => (await taskOf()).state === 'waiting_on_you', 'the closed PR to go to the person');
  assert.ok((await taskOf()).history.some((h) => /closed while in the merge queue/.test(h.note || '')), JSON.stringify((await taskOf()).history));
  assert.strictEqual((await ap()).mergedToday, 0);
});

async function reviewedNewCommit(rigged) {
  const { till, R, taskOf, answer, review } = rigged;
  const files = { 'repos/acme/widgets/pulls/7/files': [{ filename: 'a.txt' }] };
  answer({ api: Object.assign({ graphql: queue(false) }, files), runs: [{ databaseId: 55, workflowName: 'CI', conclusion: 'failure', url: 'https://github.com/acme/widgets/actions/runs/55', headBranch: 'gh-readonly-queue/main/pr-7-abc' }], jobs: { 55: JSON.stringify({ jobs: [{ name: 'pipeline', conclusion: 'failure' }] }) }, logs: { 55: 'boom' } });
  await till(async () => (await taskOf()).state === 'in_review', 'the removal');
  const wt = (await taskOf()).worktree;
  await rigged.say(rigged.s, 'UserPromptSubmit');
  fs.writeFileSync(path.join(wt, 'b.txt'), 'fix\n');
  sh(wt, 'add', '.');
  sh(wt, 'commit', '-qm', 'fix');
  await rigged.say(rigged.s, 'Stop');
  const head = sh(wt, 'rev-parse', 'HEAD');
  pushHead(wt, path.join(R.home, 'origin.git'), 7);
  sh(wt, 'update-ref', 'refs/remotes/origin/pr', 'HEAD');
  return { wt, head, files, review: () => review(wt, 102) };
}

async function heldLook(rigged, atRelease = {}) {
  const { R, answer, answers } = rigged;
  const next = await reviewedNewCommit(rigged);
  const gate = path.join(R.home, 'gate-pr-view');
  const views = () => fs.readFileSync(path.join(rigged.ghDir, 'calls.log'), 'utf8').split('\n').filter((l) => /^pr view/.test(l)).length;
  answer({ gatePrView: gate });
  const before = views();
  await until(() => views() > before, 'a look to start reading the PR');
  const reviewer = await next.review();
  await until(async () => (await rigged.ap()).prs[0].rounds >= 2, 'the new review to be counted');
  await until(async () => !(await R.call('GET', '/terminals')).body.terminals.some((x) => x.id === reviewer.id), 'the reviewer to end');
  answer(Object.assign({ prs: { [PR]: Object.assign({}, answers().prs[PR], { headRefOid: next.head }) }, api: Object.assign({ graphql: queue(true) }, next.files) }, atRelease));
  fs.writeFileSync(gate, '');
  return next;
}

test('a look that read the PR before a review of its new head was counted waits instead of handing the PR to the person', async (t) => {
  const rigged = await rig(t);
  const next = await heldLook(rigged);
  await rigged.till(() => rigged.merged().includes('--match-head-commit ' + next.head), 'the merge call at the new commit');
  assert.notStrictEqual((await rigged.taskOf()).state, 'waiting_on_you');
});

test('a look that cannot read the PR again goes on with the hand-over to the person', async (t) => {
  const rigged = await rig(t);
  await heldLook(rigged, { failPrView: 'gh is down' });
  await rigged.till(async () => (await rigged.taskOf()).state === 'waiting_on_you', 'the PR to go to the person');
  assert.ok((await rigged.taskOf()).history.some((h) => /commits after the review said merge/.test(h.note || '')), JSON.stringify((await rigged.taskOf()).history));
});

test('a PR whose head did not move and has no review of it goes to the person', async (t) => {
  const rigged = await rig(t);
  const { till, taskOf } = rigged;
  const next = await reviewedNewCommit(rigged);
  await next.review();
  await till(async () => (await taskOf()).state === 'waiting_on_you', 'the PR to go to the person');
  assert.ok((await taskOf()).history.some((h) => /commits after the review said merge/.test(h.note || '')), JSON.stringify((await taskOf()).history));
});
