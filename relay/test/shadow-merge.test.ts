// Shadow mode for a merge, through a real relay with a fake gh (relay/shadow.ts, autopilot.wouldMerge): with
// Autopilot off, a PR that is reviewed with a merge verdict, green and clean is recorded as a decision to
// merge, and nothing merges. A PR the person never merges counts a wrong move after the window, and a PR the
// person closes counts a wrong move at once.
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
const lines = (home) => {
  const file = path.join(home, '.office-world', 'shadow.jsonl');
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
};

async function reviewedPr(t, env) {
  const ghDir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-gh-'));
  const R = await relay({ GH_CMD: path.join(import.meta.dirname, 'fake-gh.ts'), FAKE_GH_DIR: ghDir, RELAY_AUTOPILOT_TICK_MS: '300', RELAY_REVIEW_GRACE_MS: '200', RELAY_REVIEW_POLL_SECONDS: '3600', RELAY_WIP_LIMIT: '1', ...env }, null, { autoReview: true });
  t.after(async () => { try { await R.stop(); } finally { removeDir(ghDir); } });
  const repo = makeRepo(R.home), origin = path.join(R.home, 'origin.git');
  sh(R.home, 'init', '-q', '--bare', origin);
  fs.writeFileSync(path.join(R.home, '.gitconfig'), '[url "' + origin + '"]\n\tinsteadOf = https://github.com/acme/widgets.git\n');
  sh(repo, 'remote', 'add', 'origin', 'https://github.com/acme/widgets.git');
  sh(repo, 'push', '-q', origin, 'HEAD:refs/heads/' + sh(repo, 'symbolic-ref', '--short', 'HEAD'));
  const terminals = async () => (await R.call('GET', '/terminals')).body.terminals;
  const say = (s, event, extra?) => R.hook(Object.assign({ hook_event_name: event, session_id: s.sessionId.slice(0, 12) }, extra));
  const tasks = async () => (await R.call('GET', '/tasks')).body.tasks;
  const ticket = (await R.call('POST', '/tickets', { title: 'Person started', repo })).body.ticket;
  await R.call('POST', '/tickets/' + ticket.id + '/start', {});
  const x = await until(async () => (await tasks())[0], 'the task'), wt = x.worktree;
  const dev = (await terminals()).find((y) => y.id === x.worker.terminal);
  await until(async () => /GOT\[Your task is to build/.test(await R.screen(dev.id)), 'the brief');
  await say(dev, 'UserPromptSubmit');
  await until(async () => (await tasks())[0].history.some((h) => h.type === 'briefed'), 'the brief to land');
  fs.writeFileSync(path.join(wt, 'a.txt'), 'change\n');
  sh(wt, 'commit', '-qam', 'change');
  pushHead(wt, origin); sh(wt, 'update-ref', 'refs/remotes/origin/pr', 'HEAD');
  const head = sh(wt, 'rev-parse', 'HEAD');
  writeAnswers(ghDir, JSON.stringify({ prs: { [PR]: { state: 'OPEN', headRefOid: head, mergeStateStatus: 'CLEAN', statusCheckRollup: GREEN, body: 'x'.repeat(120) } }, api: { 'repos/acme/widgets/pulls/7/files': [{ filename: 'a.txt' }], 'repos/acme/widgets/issues/7/comments': [] } }));
  await say(dev, 'PostToolUse', { pr_url: PR, cwd: wt });
  await say(dev, 'Stop');
  const r = await until(async () => (await terminals()).find((y) => y.role === 'reviewer' && y.pr === PR), 'a reviewer');
  await R.call('POST', '/terminals/' + dev.id + '/stop', {});
  await until(async () => !(await terminals()).some((y) => y.id === dev.id), 'the Dev to stop');
  const token = { 'X-Office-Token': await until(() => { try { return sessionToken(r.sessionId); } catch (e) { return null; } }, 'its token') };
  assert.strictEqual((await R.call('POST', '/autopilot/verdict', { kind: 'merge' }, token)).status, 200);
  await say(r, 'UserPromptSubmit');
  await say(r, 'PostToolUse', { tool_name: 'Bash', posted: { pr: 7, repo: 'acme/widgets', kind: 'comment', url: PR + '#issuecomment-101' } });
  await say(r, 'Stop');
  await until(async () => !(await terminals()).some((y) => y.id === r.id), 'the reviewer to end');
  const merges = () => fs.readFileSync(path.join(ghDir, 'calls.log'), 'utf8').split('\n').filter((c) => /pr merge/.test(c)).length;
  const setPr = (change) => {
    const held = JSON.parse(fs.readFileSync(path.join(ghDir, 'answers.json'), 'utf8'));
    Object.assign(held.prs[PR], change);
    writeAnswers(ghDir, JSON.stringify(held));
  };
  const row = async () => (await R.call('GET', '/shadow')).body.agreement.find((a) => a.rung === 5 && a.kind === 'all');
  return { R, repo, tasks, merges, setPr, row };
}

test('a PR the rung would merge is recorded and not merged, and counts a wrong move when the person does not merge it in time', async (t) => {
  const o = await reviewedPr(t, { RELAY_SHADOW_MINUTES: '0.05' });
  assert.strictEqual((await o.R.call('GET', '/autopilot')).body.on, false);
  const state = (await o.tasks())[0].state;
  assert.strictEqual((await o.R.call('POST', '/shadow', { rung: 5, on: true })).status, 200);
  await until(() => lines(o.R.home).find((l) => l.k === 'decision' && l.move === 'merge' && l.id === PR), 'the decision to merge');
  assert.strictEqual(o.merges(), 0, 'nothing merged');
  assert.strictEqual((await o.tasks())[0].state, state, 'no card moved');
  await until(async () => (await o.row()) && (await o.row()).wrongMoves === 1, 'a wrong move after the window');
  assert.strictEqual(o.merges(), 0, 'still nothing merged');
});

test('closing a PR the rung would merge counts a wrong move at once', async (t) => {
  const o = await reviewedPr(t, {});
  assert.strictEqual((await o.R.call('POST', '/shadow', { rung: 5, on: true })).status, 200);
  await until(() => lines(o.R.home).find((l) => l.k === 'decision' && l.move === 'merge' && l.id === PR), 'the decision to merge');
  o.setPr({ state: 'CLOSED' });
  await until(async () => (await o.row()) && (await o.row()).wrongMoves === 1, 'a wrong move for the close');
  assert.deepStrictEqual(lines(o.R.home).filter((l) => l.k === 'case').map((l) => [l.move, l.result]), [['merge', 'wrong']]);
});

test('the Lead answers for rung 4 with an open PR: it is recorded, nothing merges, and a PR no task holds or a session that is not the Lead is refused', async (t) => {
  const o = await reviewedPr(t, {});
  const lead = (await o.R.call('POST', '/terminals', { cwd: o.repo })).body;
  await o.R.hook({ hook_event_name: 'UserPromptSubmit', session_id: lead.sessionId.slice(0, 12), title: '' });
  assert.strictEqual((await o.R.call('POST', '/terminals/lead', { terminal: lead.id })).status, 200);
  const token = { 'X-Office-Token': await until(() => { try { return sessionToken(lead.sessionId); } catch (e) { return null; } }, 'the Lead token') };
  const answer = (id, who) => o.R.call('POST', '/shadow/answer', { rung: 4, id }, who);
  assert.strictEqual((await answer(PR, token)).body.error, 'not_active', 'no shadow of rung 4 is on yet');
  assert.strictEqual((await o.R.call('POST', '/shadow', { rung: 4, on: true })).status, 200);
  const other = (await o.R.call('POST', '/terminals', { cwd: o.repo })).body;
  const otherToken = { 'X-Office-Token': await until(() => { try { return sessionToken(other.sessionId); } catch (e) { return null; } }, 'the token') };
  assert.strictEqual((await answer(PR, otherToken)).status, 403, 'a session that is not the Lead');
  const refused = await answer('https://github.com/acme/widgets/pull/99', token);
  assert.deepStrictEqual([refused.status, refused.body.error], [409, 'not_open_pr']);
  const state = (await o.tasks())[0].state;
  const ok = await answer('7', token);
  assert.deepStrictEqual([ok.status, ok.body.recorded, ok.body.id], [200, true, PR]);
  assert.strictEqual((await answer(PR, token)).body.recorded, false, 'the same answer is recorded once');
  assert.deepStrictEqual(lines(o.R.home).filter((l) => l.k === 'decision').map((l) => [l.rung, l.move, l.id]), [[4, 'merge', PR]]);
  assert.strictEqual(o.merges(), 0, 'nothing merged');
  assert.strictEqual((await o.tasks())[0].state, state, 'no card moved');
});

test('a person merging a PR the rung had decided on counts a match', async (t) => {
  const o = await reviewedPr(t, { RELAY_CHAT_POLL_SECONDS: '1' });
  assert.strictEqual((await o.R.call('POST', '/shadow', { rung: 5, on: true })).status, 200);
  await until(() => lines(o.R.home).find((l) => l.k === 'decision' && l.move === 'merge' && l.id === PR), 'the decision to merge');
  o.setPr({ state: 'MERGED' });
  await until(async () => (await o.row()) && (await o.row()).matches === 1, 'a match for the merge');
  const row = await o.row();
  assert.deepStrictEqual([row.matches, row.misses, row.wrongMoves, row.cases], [1, 0, 0, 1]);
  assert.deepStrictEqual(lines(o.R.home).filter((l) => l.k === 'case').map((l) => [l.move, l.result]), [['merge', 'match']]);
  assert.strictEqual(o.merges(), 0, 'the relay merged nothing');
});
