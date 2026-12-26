// The relay mechanic's no-new-commit row (ticket 1805; relay/mechanic.ts, reviews.ts oweAnswer): a Dev answered a fix review by editing the PR
// description and no hook saw it. The mechanic reads lastEditedAt and starts the same-commit follow-up review. An edit older than the review starts none.
import { pageScript } from '../page-script.ts';
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import { pushHead, relay, makeRepo, removeDir, until, sessionToken, writeAnswers } from './helpers.ts';
const { prBrief } = pageScript('reviews.js');

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const PR = 'https://github.com/acme/widgets/pull/7';
const GREEN = [{ name: 'pipeline', status: 'COMPLETED', conclusion: 'SUCCESS' }];

test('the mechanic asks for a same-commit review when the PR description changed after the review and no hook saw it, and not before', async (t) => {
  const ghDir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-gh-'));
  const R = await relay({ GH_CMD: path.join(import.meta.dirname, 'fake-gh.ts'), FAKE_GH_DIR: ghDir, RELAY_AUTOPILOT_TICK_MS: '300', RELAY_PR_WATCH_SECONDS: '1' }, undefined, { mechanic: true });
  t.after(async () => { try { await R.stop(); } finally { removeDir(ghDir); } });
  const repo = makeRepo(R.home), origin = path.join(R.home, 'origin.git');
  sh(R.home, 'init', '-q', '--bare', origin);
  fs.writeFileSync(path.join(R.home, '.gitconfig'), '[url "' + origin + '"]\n\tinsteadOf = https://github.com/acme/widgets.git\n');
  sh(repo, 'remote', 'add', 'origin', 'https://github.com/acme/widgets.git');
  sh(repo, 'push', '-q', origin, 'HEAD:refs/heads/' + sh(repo, 'symbolic-ref', '--short', 'HEAD'));
  const terminals = async () => (await R.call('GET', '/terminals')).body.terminals;
  const record = async () => (await R.call('GET', '/reviews')).body.prs[0] || {};
  const started = async () => (await record()).count;
  const say = (s, event, extra?) => R.hook(Object.assign({ hook_event_name: event, session_id: s.sessionId.slice(0, 12) }, extra));
  const ticket = (await R.call('POST', '/tickets', { title: 'Make a.txt say hello', repo })).body.ticket;
  await R.call('POST', '/autopilot', { on: true, only: ticket.id });
  await R.call('POST', '/reviews', { auto: true });
  const x = await until(async () => (await R.call('GET', '/tasks')).body.tasks[0], 'the task'), wt = x.worktree;
  const dev = (await terminals()).find((y) => y.id === x.worker.terminal);
  fs.writeFileSync(path.join(wt, 'a.txt'), 'hello\n');
  sh(wt, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qam', 'hello');
  pushHead(wt, origin); sh(wt, 'update-ref', 'refs/remotes/origin/pr', 'HEAD');
  const head = sh(wt, 'rev-parse', 'HEAD');
  writeAnswers(ghDir, JSON.stringify({ prs: { [PR]: { state: 'OPEN', headRefOid: head, mergeStateStatus: 'CLEAN', statusCheckRollup: GREEN } }, api: { 'repos/acme/widgets/pulls/7/files': [{ filename: 'a.txt' }] } }));
  await say(dev, 'PostToolUse', { pr_url: PR, cwd: wt });
  const r = (await R.call('POST', '/checkouts', { from: wt, pr: PR, prompt: prBrief(PR) })).body;
  const token = { 'X-Office-Token': await until(() => { try { return sessionToken(r.sessionId); } catch (e) { return null; } }, 'its token') };
  assert.strictEqual((await R.call('POST', '/autopilot/verdict', { kind: 'fix' }, token)).status, 200);
  await R.hook({ hook_event_name: 'PostToolUse', session_id: r.sessionId.slice(0, 12), tool_name: 'Bash', posted: { pr: 7, repo: 'acme/widgets', kind: 'comment', url: PR + '#issuecomment-101' } });
  const others = async () => (await terminals()).filter((y) => y.id !== dev.id);
  await until(async () => { const open = await others(); for (const y of open) await R.call('POST', '/terminals/' + y.id + '/stop', {}); return open.length === 0; }, 'the reviewers to stop');
  await until(async () => { const p = await record(); return p.head && !p.held && !p.pending && !p.waits && !p.failed; }, 'the review of the PR to settle: no review held back or waiting for a desk');
  const before = await started();

  const answer = (extra) => writeAnswers(ghDir, JSON.stringify({ prs: { [PR]: Object.assign({ state: 'OPEN', headRefOid: head, mergeStateStatus: 'CLEAN', statusCheckRollup: GREEN }, extra) }, api: { 'repos/acme/widgets/pulls/7/files': [{ filename: 'a.txt' }] } }));
  const looks = () => fs.readFileSync(path.join(ghDir, 'calls.log'), 'utf8').split('\n').filter((l) => /^pr view /.test(l)).length;
  await say(dev, 'Stop');
  answer({ lastEditedAt: '2000-01-01T00:00:00Z' });
  assert.strictEqual((await R.call('POST', '/settings', { values: { mechanic: true } })).status, 200);
  const seen = looks();
  for (let i = 0; i < 3; i++) await R.settled('tick:mechanic', { fresh: true });
  assert.ok(looks() >= seen + 3, 'each look of the mechanic read the PR');
  assert.strictEqual(await started(), before, 'a description edited before the review is no answer');
  answer({ lastEditedAt: '2099-01-01T00:00:00Z' });
  await R.settledUntil('tick:mechanic', async () => (await started()) === before + 1, 'the follow-up review of the same commit');
  assert.ok((await R.call('GET', '/jams')).body.jams.some((j) => j.kind === 'no-new-commit' && j.by === 'the relay'));
});
