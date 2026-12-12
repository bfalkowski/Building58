// T-396: the Dev heard the review's fix verdict, was stopped before it pushed, and Autopilot brought it
// back. The news was already delivered, so nothing new was saved and the resumed Dev sat idle. Now the
// bring-back saves the review's fixes for the resumed Dev again.
// The relay's 1 second comment check tells the Dev of the early comment 102 before the review exists, so
// "the Dev heard the review" waits for the message that names the review's comment, 101. Any news message
// would pass on a slow machine, and the Dev, now in a turn, could not be told of the review.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
const { pushHead, relay, makeRepo, removeDir, until, sessionToken, writeAnswers } = require('./helpers.ts');

const sh = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t'].concat(args), { cwd, encoding: 'utf8' }).trim();
const PR = 'https://github.com/acme/widgets/pull/7';
const GREEN = [{ name: 'pipeline', status: 'COMPLETED', conclusion: 'SUCCESS' }];
const NEWS = PR + '#issuecomment-102';

async function office(t, poll?) {
  const ghDir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-gh-'));
  const R = await relay({ GH_CMD: path.join(import.meta.dirname, 'fake-gh.ts'), FAKE_GH_DIR: ghDir, RELAY_AUTOPILOT_TICK_MS: '300', RELAY_REVIEW_GRACE_MS: '200', RELAY_REVIEW_POLL_SECONDS: poll || '3600' }, null, { autoReview: true });
  t.after(async () => { try { await R.stop(); } finally { removeDir(ghDir); } });
  const repo = makeRepo(R.home), origin = path.join(R.home, 'origin.git');
  sh(R.home, 'init', '-q', '--bare', origin);
  fs.writeFileSync(path.join(R.home, '.gitconfig'), '[url "' + origin + '"]\n\tinsteadOf = https://github.com/acme/widgets.git\n');
  sh(repo, 'remote', 'add', 'origin', 'https://github.com/acme/widgets.git');
  sh(repo, 'push', '-q', origin, 'HEAD:refs/heads/' + sh(repo, 'symbolic-ref', '--short', 'HEAD'));
  const terminals = async () => (await R.call('GET', '/terminals')).body.terminals;
  const say = (s, event, extra?) => R.hook(Object.assign({ hook_event_name: event, session_id: s.sessionId.slice(0, 12) }, extra));
  const task = async () => (await R.call('GET', '/tasks')).body.tasks[0];
  const ap = async () => (await R.call('GET', '/autopilot')).body;
  const ticket = (await R.call('POST', '/tickets', { title: 'Told before the stop', repo })).body.ticket;
  await R.call('POST', '/autopilot', { on: true, only: ticket.id });
  const x = await until(task, 'the task'), wt = x.worktree;
  const dev = (await terminals()).find((y) => y.id === x.worker.terminal);
  await until(async () => /GOT\[Your task is to build/.test(await R.screen(dev.id)), 'the brief');
  await say(dev, 'UserPromptSubmit');
  await until(async () => (await task()).history.some((h) => h.type === 'briefed'), 'the brief to land');
  fs.writeFileSync(path.join(wt, 'a.txt'), 'change\n');
  sh(wt, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qam', 'change');
  pushHead(wt, origin); sh(wt, 'update-ref', 'refs/remotes/origin/pr', 'HEAD');
  const head = sh(wt, 'rev-parse', 'HEAD');
  const comments = [{ id: 102, html_url: NEWS, body: 'Please also rename the helper.', created_at: new Date().toISOString(), user: { login: 'someone' } }];
  const answer = (list) => writeAnswers(ghDir, JSON.stringify({ prs: { [PR]: { state: 'OPEN', headRefOid: head, mergeStateStatus: 'CLEAN', statusCheckRollup: GREEN } }, api: { 'repos/acme/widgets/pulls/7/files': [{ filename: 'a.txt' }], 'repos/acme/widgets/issues/7/comments': list } }));
  answer(comments);
  await say(dev, 'PostToolUse', { pr_url: PR, cwd: wt });
  await say(dev, 'Stop');
  const r = await until(async () => (await terminals()).find((y) => y.role === 'reviewer' && y.pr === PR), 'a reviewer');
  const review = { id: 101, html_url: PR + '#issuecomment-101', body: '## Review of ' + head + '\nVerdict: merge.', created_at: new Date().toISOString(), user: { login: 'reviewer' } };
  return { ticket: ticket.id, wt, R, repo, dev, r, say, task, ap, terminals, ghDir, answer: (...extra) => answer([review].concat(comments, extra)) };
}

test('a fix verdict heard before the Dev was stopped: the brought-back Dev is told the fixes again', async (t) => {
  const o = await office(t);
  const token = { 'X-Office-Token': await until(() => { try { return sessionToken(o.r.sessionId); } catch (e) { return null; } }, 'its token') };
  assert.strictEqual((await o.R.call('POST', '/autopilot/verdict', { kind: 'fix' }, token)).status, 200);
  await o.say(o.r, 'UserPromptSubmit');
  await o.say(o.r, 'PostToolUse', { tool_name: 'Bash', posted: { pr: 7, repo: 'acme/widgets', kind: 'comment', url: PR + '#issuecomment-101' } });
  o.answer();
  await o.say(o.r, 'Stop');
  await until(async () => /GOT\[There is news on your pull request[^\]]*issuecomment-101\b/.test(await o.R.screen(o.dev.id)), 'the Dev to hear the review');
  await o.R.call('POST', '/terminals/' + o.dev.id + '/stop', {});
  const back = await until(async () => { const y = await o.task(); return y.worker && y.worker.terminal !== o.dev.id && y; }, 'the Dev brought back');
  await o.say((await o.terminals()).find((y) => y.id === back.worker.terminal), 'Stop');
  await until(async () => /GOT\[Your PR .* was reviewed at \w{7}, and the review says fix: .*issuecomment-101\b/.test(await o.R.screen(back.worker.terminal)), 'the fixes told again');
});

test('news still pending when the Dev is stopped: the brought-back Dev is told the review fixes too', async (t) => {
  const o = await office(t, '1');
  const token = { 'X-Office-Token': await until(() => { try { return sessionToken(o.r.sessionId); } catch (e) { return null; } }, 'its token') };
  assert.strictEqual((await o.R.call('POST', '/autopilot/verdict', { kind: 'fix' }, token)).status, 200);
  await o.say(o.r, 'UserPromptSubmit');
  await o.say(o.r, 'PostToolUse', { tool_name: 'Bash', posted: { pr: 7, repo: 'acme/widgets', kind: 'comment', url: PR + '#issuecomment-101' } });
  o.answer();
  await o.say(o.r, 'Stop');
  await until(async () => /GOT\[There is news on your pull request[^\]]*issuecomment-101\b/.test(await o.R.screen(o.dev.id)), 'the Dev to hear the review');
  await o.say(o.dev, 'UserPromptSubmit');
  await until(async () => !(await o.task()).reviews.pending, 'the review news delivered');
  const more = { id: 103, html_url: PR + '#issuecomment-103', body: 'One more thing.', created_at: new Date().toISOString(), user: { login: 'someone' } };
  o.answer(more);
  await until(async () => (await o.task()).reviews.pending, 'new news pending');
  await o.R.call('POST', '/terminals/' + o.dev.id + '/stop', {});
  const back = await until(async () => { const y = await o.task(); return y.worker && y.worker.terminal !== o.dev.id && y; }, 'the Dev brought back');
  await o.say((await o.terminals()).find((y) => y.id === back.worker.terminal), 'Stop');
  await until(async () => /GOT\[Your PR .* was reviewed at \w{7}, and the review says fix: .*issuecomment-101\b/.test(await o.R.screen(back.worker.terminal)), 'the fixes told again');
});
