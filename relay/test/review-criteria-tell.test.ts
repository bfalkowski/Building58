// A merge review whose Criteria list the relay cannot read (ticket 2222): the reviewer gets one tell and its session is kept,
// so a corrected comment counts and no new review starts.
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import { pushHead, relay, makeRepo, removeDir, until, sessionToken, writeAnswers } from './helpers.ts';

const sh = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t'].concat(args), { cwd, encoding: 'utf8' }).trim();
const PR = 'https://github.com/acme/widgets/pull/7';
const PREFIX = '## Review of abc\n\nI read the diff and ran every changed test and checked each line.\n\n';
const BAD = PREFIX + '1. met: a.test.ts\n2. met: b.test.ts\n\nVerdict: merge\n';
const GOOD = PREFIX + 'Criteria:\n1. met: a.test.ts\n2. met: b.test.ts\n\nVerdict: merge\n';
const GREEN = [{ name: 'pipeline', status: 'COMPLETED', conclusion: 'SUCCESS' }];

test('a merge review whose Criteria list cannot be read is told once, and its reviewer stays to post the correction', async (t) => {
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
  const ticket = (await R.call('POST', '/tickets', { title: 'Hard one', repo, body: 'What to build:\n- a thing\nAcceptance criteria:\n- one\n- two\n' })).body.ticket;
  await R.call('POST', '/autopilot', { on: true, only: ticket.id });
  const x = await until(async () => (await R.call('GET', '/tasks')).body.tasks[0], 'the task'), wt = x.worktree;
  const dev = (await terminals()).find((y) => y.id === x.worker.terminal);
  fs.writeFileSync(path.join(wt, 'a.txt'), 'change\n');
  sh(wt, 'commit', '-qam', 'change');
  pushHead(wt, origin); sh(wt, 'update-ref', 'refs/remotes/origin/pr', 'HEAD');
  const head = sh(wt, 'rev-parse', 'HEAD');
  writeAnswers(ghDir, JSON.stringify({
    prs: { [PR]: { state: 'OPEN', headRefOid: head, mergeStateStatus: 'CLEAN', statusCheckRollup: GREEN } },
    api: { 'repos/acme/widgets/pulls/7/files': [{ filename: 'a.txt' }], 'repos/acme/widgets/issues/7/comments': [], 'repos/acme/widgets/issues/comments/101': { body: BAD }, 'repos/acme/widgets/issues/comments/102': { body: GOOD } },
    
  }));
  await say(dev, 'PostToolUse', { pr_url: PR, cwd: wt });
  const r = await until(async () => (await terminals()).find((y) => y.role === 'reviewer' && y.pr === PR), 'a reviewer');
  const token = { 'X-Office-Token': await until(() => { try { return sessionToken(r.sessionId); } catch (e) { return null; } }, 'its token') };
  assert.strictEqual((await R.call('POST', '/autopilot/verdict', { kind: 'merge' }, token)).status, 200);
  await say(r, 'UserPromptSubmit');
  await say(r, 'PostToolUse', { tool_name: 'Bash', posted: { pr: 7, repo: 'acme/widgets', kind: 'comment', url: PR + '#issuecomment-101' } });
  const delivered = () => { try { return fs.readFileSync(path.join(R.home, '.office-world', 'deliveries.json'), 'utf8').includes('autopilot-criteria-tell'); } catch (e) { return false; } };
  await until(delivered, 'the one tell to the reviewer');
  assert.ok((await terminals()).some((y) => y.id === r.id && y.running), 'the reviewer is still running after the tell');
  await say(r, 'Stop');
  await say(r, 'PostToolUse', { tool_name: 'Bash', posted: { pr: 7, repo: 'acme/widgets', kind: 'comment', url: PR + '#issuecomment-102' } });
  await until(async () => (await R.call('GET', '/autopilot')).body.notes.some((n) => /PR #7 .*says merge/.test(n.text)), 'the corrected review to count');
  assert.ok(!R.output().includes('came back empty'), 'no new review started: ' + R.output().split('\n').slice(-12).join('\n'));
  assert.strictEqual(R.output().split('does not count').length, 2, 'one refusal only');
});
