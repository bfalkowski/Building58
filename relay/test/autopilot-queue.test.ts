// 1334: Autopilot's merge through a GitHub merge queue (relay/merge-queue.ts), through a real room with a fake
// gh. gh pr merge adds the PR to the queue, so its task waits in "queued" and counts as merged only once GitHub says
// MERGED. When the queue removes the PR, the task goes back to in_review with the reason, and its Dev is told which
// check failed in the group.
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
  const task = await until(taskOf, 'Autopilot to start the ticket');
  const wt = task.worktree, s = { id: task.owner.terminal, sessionId: task.owner.sessionId };
  await until(async () => (await R.screen(s.id)).includes('GOT['), 'the task brief');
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
    const token = { 'X-Office-Token': await until(() => { try { return sessionToken(r.body.sessionId); } catch (e) { return null; } }, 'its token') };
    assert.strictEqual((await R.call('POST', '/autopilot/verdict', { kind: 'merge' }, token)).status, 200);
    await say(r.body, 'UserPromptSubmit');
    await say(r.body, 'PostToolUse', { tool_name: 'Bash', posted: { pr: 7, repo: 'acme/widgets', kind: 'comment', url: PR + '#issuecomment-' + n } });
    await say(r.body, 'Stop');
  };
  await review(wt, 101);
  await until(() => merged().includes(PR + ' --merge --match-head-commit ' + head), 'the merge call');
  await until(async () => (await taskOf()).state === 'queued', 'the task to wait in queued');
  return { R, ap, taskOf, answer, answers: () => answers, head, s, merged, review };
}

test('a PR in the merge queue is queued, and done and counted only once GitHub says MERGED', async (t) => {
  const { ap, taskOf, answer, answers, head } = await rig(t);
  assert.strictEqual((await ap()).mergedToday, 0, 'a PR in the queue is not a merge that landed');
  assert.strictEqual((await taskOf()).state, 'queued');
  assert.ok(/merge queue/.test((await ap()).prs.find((x) => x.pr === PR).why), JSON.stringify((await ap()).prs));
  answer({ prs: { [PR]: Object.assign({}, answers().prs[PR], { state: 'MERGED', headRefOid: head }) } });
  await until(async () => (await taskOf()).state === 'done', 'the task to be done once GitHub says MERGED');
  assert.strictEqual((await ap()).mergedToday, 1);
});

test('a PR the merge queue removes goes back to in_review with the reason, and its Dev is told which check failed', async (t) => {
  const { R, ap, taskOf, answer, s, merged } = await rig(t);
  const failedJobs = JSON.stringify({ jobs: [{ name: 'pipeline', conclusion: 'failure' }, { name: 'secret-scan', conclusion: 'success' }] });
  answer({ api: { 'repos/acme/widgets/pulls/7/files': [{ filename: 'a.txt' }], graphql: queue(false) }, runs: [{ databaseId: 55, workflowName: 'CI', conclusion: 'failure', url: 'https://github.com/acme/widgets/actions/runs/55', headBranch: 'gh-readonly-queue/main/pr-7-abc' }], jobs: { 55: failedJobs }, logs: { 55: Array.from({ length: 30 }, (x, i) => 'line ' + (i + 1)).join('\n') + '\nGITHUB_TOKEN=' + 'ghp' + '_abcdefghijklmnopqrstuvwxyz0123456789\n' } });
  await until(async () => (await taskOf()).state === 'in_review', 'the task to go back to in_review');
  const why = (await ap()).prs.find((x) => x.pr === PR).why;
  assert.ok(/removed PR #7: its group failed at CI, pipeline/.test(why), why);
  await until(async () => /GOT\[The merge queue removed your PR .*failed at CI, pipeline/.test(await R.screen(s.id)), 'its Dev to be told the failed check');
  assert.strictEqual((await ap()).mergedToday, 0);
  assert.strictEqual(merged().trim().split('\n').length, 1, 'the PR is not queued again at the same commit');
  const screen = await R.screen(s.id);
  assert.ok(/line 30/.test(screen) && /line 12\b/.test(screen) && !/line 11\b/.test(screen), 'the last 20 lines of the log');
  assert.ok(!screen.includes('ghp_abcdefghij'), 'keys are taken out');
  assert.strictEqual(screen.split('GOT[The merge queue removed').length, 2, 'the Dev is told once');
});

test('a PR the merge queue removes twice in a row for the same check goes to the person with the reason', async (t) => {
  const { R, ap, taskOf, answer, answers, s, review, merged } = await rig(t);
  const run = { databaseId: 55, workflowName: 'CI', conclusion: 'failure', url: 'https://github.com/acme/widgets/actions/runs/55', headBranch: 'gh-readonly-queue/main/pr-7-abc' };
  const jobs = JSON.stringify({ jobs: [{ name: 'pipeline', conclusion: 'failure' }] });
  answer({ api: { 'repos/acme/widgets/pulls/7/files': [{ filename: 'a.txt' }], graphql: queue(false) }, runs: [run], jobs: { 55: jobs }, logs: { 55: 'boom' } });
  await until(async () => (await taskOf()).state === 'in_review', 'the first removal');
  await until(async () => /GOT\[The merge queue removed your PR/.test(await R.screen(s.id)), 'its Dev to be told');
  const wt = (await taskOf()).worktree;
  fs.writeFileSync(path.join(wt, 'b.txt'), 'more\n');
  sh(wt, 'add', '.');
  sh(wt, 'commit', '-qm', 'fix');
  const head = sh(wt, 'rev-parse', 'HEAD');
  const origin = path.join(R.home, 'origin.git');
  pushHead(wt, origin, 7);
  sh(wt, 'update-ref', 'refs/remotes/origin/pr', 'HEAD');
  answer({ prs: { [PR]: Object.assign({}, answers().prs[PR], { headRefOid: head }) }, api: { 'repos/acme/widgets/pulls/7/files': [{ filename: 'a.txt' }], graphql: queue(true) } });
  await review(wt, 102);
  await until(() => merged().includes('--match-head-commit ' + head), 'the merge call at the new commit').catch(async (e) => { throw new Error(e.message + JSON.stringify((await ap()).prs) + JSON.stringify((await taskOf()).state)); });
  await until(async () => (await taskOf()).state === 'queued', 'the task to be queued again', 60000);
  answer({ api: { 'repos/acme/widgets/pulls/7/files': [{ filename: 'a.txt' }], graphql: queue(false) } });
  await until(async () => (await taskOf()).state === 'waiting_on_you', 'the second removal to go to the person');
  assert.ok(/removed twice in a row/.test((await ap()).prs.find((x) => x.pr === PR).why), JSON.stringify((await ap()).prs));
  assert.strictEqual((await ap()).mergedToday, 0);
  assert.strictEqual((await R.screen(s.id)).split('GOT[The merge queue removed').length, 2, 'the Dev is told only once');
});

test('when gh cannot say whether the PR is in the queue, it waits queued and is not counted, and counts once GitHub says MERGED', async (t) => {
  const { ap, taskOf, answer, answers, head } = await rig(t, {});
  assert.strictEqual((await ap()).mergedToday, 0, 'an unreadable answer is not a merge that landed');
  await until(async () => /could not say/.test((await ap()).prs.find((x) => x.pr === PR).why), 'the wait for an answer');
  assert.strictEqual((await taskOf()).state, 'queued');
  answer({ prs: { [PR]: Object.assign({}, answers().prs[PR], { state: 'MERGED', headRefOid: head }) } });
  await until(async () => (await taskOf()).state === 'done', 'the task to be done once GitHub says MERGED');
  assert.strictEqual((await ap()).mergedToday, 1);
});

test('a PR closed while queued leaves queued, is not counted, and goes to the person', async (t) => {
  const { ap, taskOf, answer, answers } = await rig(t);
  answer({ prs: { [PR]: Object.assign({}, answers().prs[PR], { state: 'CLOSED' }) } });
  await until(async () => (await taskOf()).state === 'waiting_on_you', 'the closed PR to go to the person');
  assert.ok((await taskOf()).history.some((h) => /closed while in the merge queue/.test(h.note || '')), JSON.stringify((await taskOf()).history));
  assert.strictEqual((await ap()).mergedToday, 0);
});
