// The wiring of the empty PR description in lookAt (relay/autopilot.ts): a PR with a merge verdict and an empty
// description is not merged, its Dev is told once (tellEmptyBody) however many looks Autopilot makes, and once the
// description is back bodyBack clears the flag, so the next empty one is told again. A real relay, with a fake gh.
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import { pushHead, relay, makeRepo, removeDir, until, sessionToken, writeAnswers } from './helpers.ts';

const sh = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t'].concat(args), { cwd, encoding: 'utf8' }).trim();
const PR = 'https://github.com/acme/widgets/pull/7';
const GREEN = [{ name: 'pipeline', status: 'COMPLETED', conclusion: 'SUCCESS' }];
const PENDING = [{ name: 'pipeline', status: 'IN_PROGRESS', conclusion: '' }];
const FULL = 'Evidence: '.padEnd(200, 'x');

test('an empty description is told to the Dev once, and told again after it was filled in and emptied', async (t) => {
  const ghDir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-gh-'));
  const R = await relay({ GH_CMD: path.join(import.meta.dirname, 'fake-gh.ts'), FAKE_GH_DIR: ghDir, RELAY_AUTOPILOT_TICK_MS: '300', RELAY_REVIEW_GRACE_MS: '200', RELAY_REVIEW_POLL_SECONDS: '3600' }, null, { autoReview: true });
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
  const ticket = (await R.call('POST', '/tickets', { title: 'Empty description', repo })).body.ticket;
  await R.call('POST', '/autopilot', { on: true, only: ticket.id });
  const x = await until(task, 'the task'), wt = x.worktree;
  const dev = (await terminals()).find((y) => y.id === x.worker.terminal);
  await until(async () => /GOT\[Your task is to build/.test(await R.screen(dev.id)), 'the brief');
  await say(dev, 'UserPromptSubmit');
  await until(async () => (await task()).history.some((h) => h.type === 'briefed'), 'the brief to land');
  fs.writeFileSync(path.join(wt, 'a.txt'), 'change\n');
  sh(wt, 'commit', '-qam', 'change');
  pushHead(wt, origin); sh(wt, 'update-ref', 'refs/remotes/origin/pr', 'HEAD');
  const head = sh(wt, 'rev-parse', 'HEAD');
  const review = { id: 101, html_url: PR + '#issuecomment-101', body: '## Review of ' + head + '\nVerdict: merge.', created_at: '2026-12-29T10:00:00Z', user: { login: 'reviewer' } };
  const answer = (body, rollup) => writeAnswers(ghDir, JSON.stringify({ prs: { [PR]: { state: 'OPEN', headRefOid: head, mergeStateStatus: 'CLEAN', body, statusCheckRollup: rollup } }, api: { 'repos/acme/widgets/pulls/7/files': [{ filename: 'a.txt' }], 'repos/acme/widgets/issues/7/comments': [review] } }));
  answer('', GREEN);
  await say(dev, 'PostToolUse', { pr_url: PR, cwd: wt });
  await say(dev, 'Stop');
  const r = await until(async () => (await terminals()).find((y) => y.role === 'reviewer' && y.pr === PR), 'a reviewer');
  const token = { 'X-Office-Token': await until(() => { try { return sessionToken(r.sessionId); } catch (e) { return null; } }, 'its token') };
  assert.strictEqual((await R.call('POST', '/autopilot/verdict', { kind: 'merge' }, token)).status, 200);
  await say(r, 'UserPromptSubmit');
  await say(r, 'PostToolUse', { tool_name: 'Bash', posted: { pr: 7, repo: 'acme/widgets', kind: 'comment', url: PR + '#issuecomment-101' } });
  await say(r, 'Stop');

  const told = async () => (await ap()).notes.filter((n) => /has an empty description, so Autopilot does not merge it and its Dev was told/.test(n.text)).length;
  const waits = async (word) => until(async () => { const a = await ap(); return new RegExp(word).test(JSON.stringify(a.prs || a)) && a; }, 'Autopilot to say ' + word);
  await until(async () => (await told()) === 1, 'the Dev to be told of the empty description');
  const screen = async () => (await R.screen(dev.id)).replace(/\s+/g, ' ');
  await say(dev, 'Stop');
  await until(async () => (await screen()).includes('description is empty'), 'the text on the Dev\'s screen');

  answer(FULL, PENDING);
  await waits('Waiting for CI');
  assert.strictEqual(await told(), 1, 'a description that is back tells nothing');
  answer('', GREEN);
  await until(async () => (await told()) === 2, 'the second empty description to be told again');
  assert.strictEqual((await task()).state !== 'done', true, 'the PR was not merged');
});
