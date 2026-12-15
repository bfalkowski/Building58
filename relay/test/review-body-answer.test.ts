// Jams 394, 610 and 632 (ticket 711): the review asked for fixes, the Dev fixed only the PR body with gh pr edit, and
// no follow-up review started, because only a PR comment counted as an answer without a push. A body edit now owes
// the same follow-up review of the same commit.
import { pageScript } from '../page-script.ts';
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import { pushHead, relay, makeRepo, removeDir, until, sleep, sessionToken, writeAnswers } from './helpers.ts';
const { prBrief } = pageScript('reviews.js');

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const PR = 'https://github.com/acme/widgets/pull/7';
const GREEN = [{ name: 'pipeline', status: 'COMPLETED', conclusion: 'SUCCESS' }];

test('a Dev that fixes only the PR body owes a follow-up review; a title edit owes none', async (t) => {
  const ghDir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-gh-'));
  const R = await relay({ GH_CMD: path.join(import.meta.dirname, 'fake-gh.ts'), FAKE_GH_DIR: ghDir, RELAY_AUTOPILOT_TICK_MS: '300' });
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
  const others = async () => (await terminals()).filter((y) => y.id !== dev.id);
  for (const y of await others()) await R.call('POST', '/terminals/' + y.id + '/stop', {});
  await until(async () => (await others()).length === 0, 'the reviewers to stop');
  await until(async () => { const p = await record(); return p.head && !p.held && !p.pending && !p.waits && !p.failed; }, 'the review of the PR to settle: no review held back or waiting for a desk');
  const before = await started();

  const edit = (command) => say(dev, 'PostToolUse', { tool_name: 'Bash', cwd: wt, tool_input: { command }, tool_response: { stdout: PR + '\n' }, edited: /--body/.test(command) ? { pr: 7, repo: 'acme/widgets', marked: !/unmarked/.test(command) } : undefined });
  await edit('gh pr edit 7 --title "T"');
  await edit('gh pr edit 7 --body unmarked');
  await say(dev, 'Stop');
  await sleep(1500);
  assert.strictEqual(await started(), before, 'a title edit, and a body edit without the Dev mark, is no answer');

  await edit('gh pr edit 7 --body "<!-- office:dev -->"');
  await say(dev, 'Stop');
  await until(async () => (await started()) === before + 1, 'the follow-up review of the same commit');
});
