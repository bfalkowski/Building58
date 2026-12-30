// Ticket 615: the round-3 gate through a real relay with a fake claude and a fake gh. A review that is the PR's
// third and says fix goes to the Lead (technical) and the PM (functional), one saved message for each finding. An
// answer is kept, and a session that does not own the finding is refused. The PM and the Lead are in a turn from the
// start, so a saved ask is never typed into one while the test reads the saved list (a typed ask leaves the list).
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import { pushHead, relay, makeRepo, removeDir, until, sessionToken, writeAnswers } from './helpers.ts';
import { findingsOf, askText, fixText, gatedVerdict } from '../round-gate.ts';
import { forReviewed } from '../autopilot-plan.ts';
import { nextMove } from '../pr-watch-plan.ts';
import { tokenReaches } from '../token-routes.ts';

const sh = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t'].concat(args), { cwd, encoding: 'utf8' }).trim();
const PR = 'https://github.com/acme/widgets/pull/7';
const GREEN = [{ name: 'pipeline', status: 'COMPLETED', conclusion: 'SUCCESS' }];
const BODY = [
  '## Review of abc1234', '',
  '- [test-missing] blocking, technical: relay/a.js:3 has no test for the empty case',
  '- [docs-drift] fix now, functional: the manual says 5 minutes and the code says 10',
  '- [naming] non-blocking fix now, technical: relay/b.js:9 names a value badly',
  '- [other] follow-up, technical: later work', '', 'Verdict: fix'
].join('\n');

test('a review is read into findings with ids, tags and a blocking mark; follow-ups are not asked', () => {
  assert.deepStrictEqual(findingsOf(BODY).map((f) => [f.id, f.tag, f.blocking]), [['f1', 'technical', true], ['f2', 'functional', false], ['f3', 'technical', false]]);
  assert.deepStrictEqual(findingsOf('Nothing here.\nVerdict: merge'), []);
  const word = findingsOf('- [logic] fix now, technical: blocking I/O in the handler\n- [logic] non-blocking fix now, technical: a name');
  assert.deepStrictEqual(word.map((f) => f.blocking), [false, false], 'the word in the text is not the mark');
});

test('the ask names the finding, both answers, and what no answer means', () => {
  const [a, , c] = findingsOf(BODY), cli = '/x/ticket.js';
  assert.match(askText(cli, PR, a, 3), /f1 \(technical, blocking\).*gate https:\/\/github.com\/acme\/widgets\/pull\/7 f1 fix.*follow-up.*blocking, so it stays open/);
  assert.match(askText(cli, PR, c, 3), /With no answer in 10 minutes it becomes a follow-up/);
  assert.match(fixText(PR, ['f1'], findingsOf(BODY)), /Fix only f1 \(.*no test for the empty case.*Every other finding .* is a follow-up/);
});

test('Autopilot waits while the gate is open and never merges on it, and the PR watch names who owes the answers', () => {
  const pr = { state: 'OPEN', headRefOid: 'a'.repeat(40), mergeStateStatus: 'CLEAN', statusCheckRollup: GREEN };
  const open = [{ id: 'f1', to: 'lead' }];
  const v = { kind: 'fix', commit: pr.headRefOid, posted: 'u', gateOpen: open };
  assert.strictEqual(forReviewed(pr, v, 3, 6, false).act, 'wait');
  assert.strictEqual(forReviewed(pr, Object.assign({}, v, { kind: 'merge', gateOpen: undefined }), 3, 6, false).act, 'merge');
  const s = { pr, task: { state: 'in_review' }, dev: { state: 'idle' }, verdict: { kind: 'fix', commit: pr.headRefOid, posted: 'u', open } };
  assert.deepStrictEqual([nextMove(s).owner, nextMove(s).cause], ['Lead', 'gate']);
  s.verdict.open = [{ id: 'f2', to: 'pm' }];
  assert.strictEqual(nextMove(s).owner, 'PM');
});

test('the Lead and the PM can reach the gate route, a reviewer and the manager cannot', () => {
  assert.strictEqual(tokenReaches({ lead: true }, 'POST', '/autopilot/gate'), true);
  assert.strictEqual(tokenReaches({ role: 'pm' }, 'POST', '/autopilot/gate'), true);
  assert.strictEqual(tokenReaches({ role: 'reviewer' }, 'POST', '/autopilot/gate'), false);
  assert.strictEqual(tokenReaches({ role: 'manager' }, 'POST', '/autopilot/gate'), false);
  assert.strictEqual(tokenReaches({ role: 'security' }, 'POST', '/autopilot/gate'), false);
});

test('the third review gates its findings; answers settle it; nothing merges through it', async (t) => {
  const ghDir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-gh-'));
  const env = { GH_CMD: path.join(import.meta.dirname, 'fake-gh.ts'), FAKE_GH_DIR: ghDir, RELAY_AUTOPILOT_TICK_MS: '300', RELAY_REVIEW_GRACE_MS: '200', RELAY_REVIEW_POLL_SECONDS: '3600' };
  const first = await relay(env, null, { autoReview: true });
  let R = first;
  t.after(async () => { try { await R.stop(); await first.stop(); } finally { removeDir(ghDir); } });
  const repo = makeRepo(R.home), origin = path.join(R.home, 'origin.git');
  sh(R.home, 'init', '-q', '--bare', origin);
  fs.writeFileSync(path.join(R.home, '.gitconfig'), '[url "' + origin + '"]\n\tinsteadOf = https://github.com/acme/widgets.git\n');
  sh(repo, 'remote', 'add', 'origin', 'https://github.com/acme/widgets.git');
  sh(repo, 'push', '-q', origin, 'HEAD:refs/heads/' + sh(repo, 'symbolic-ref', '--short', 'HEAD'));
  const ticket = (await R.call('POST', '/tickets', { title: 'Hard one', repo })).body.ticket;
  await R.kill();
  const dir = path.join(R.home, '.office-world');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'autopilot.json'), JSON.stringify({ t: { on: true, only: ticket.id, day: new Date().toISOString().slice(0, 10), merged: 0, notes: [], prs: { [PR]: { verdicts: [], conflictAt: null, handedOver: null, roundsFrom: -2 } } } }));
  R = await relay(env, first.home, { autoReview: true });
  const terminals = async () => (await R.call('GET', '/terminals')).body.terminals;
  const say = (s, event, extra?) => R.hook(Object.assign({ hook_event_name: event, session_id: s.sessionId.slice(0, 12) }, extra));
  const x = await until(async () => (await R.call('GET', '/tasks')).body.tasks[0], 'the task'), wt = x.worktree;
  const dev = (await terminals()).find((y) => y.id === x.worker.terminal);
  fs.writeFileSync(path.join(wt, 'a.txt'), 'change\n');
  sh(wt, 'commit', '-qam', 'change');
  pushHead(wt, origin); sh(wt, 'update-ref', 'refs/remotes/origin/pr', 'HEAD');
  const head = sh(wt, 'rev-parse', 'HEAD');
  writeAnswers(ghDir, JSON.stringify({
    prs: { [PR]: { state: 'OPEN', headRefOid: head, mergeStateStatus: 'CLEAN', statusCheckRollup: GREEN } },
    api: { 'repos/acme/widgets/pulls/7/files': [{ filename: 'a.txt' }], 'repos/acme/widgets/issues/7/comments': [], 'repos/acme/widgets/issues/comments/101': { body: BODY } }
  }));
  const pm = (await R.call('POST', '/terminals', { cwd: repo, role: 'pm' })).body;
  await say(pm, 'UserPromptSubmit');
  const lead = (await R.call('POST', '/terminals', { cwd: repo })).body;
  await R.hook({ hook_event_name: 'UserPromptSubmit', session_id: lead.sessionId.slice(0, 12), title: '' });
  assert.strictEqual((await R.call('POST', '/terminals/lead', { terminal: lead.id })).status, 200);
  const leadT = { 'X-Office-Token': await until(() => { try { return sessionToken(lead.sessionId); } catch (e) { return null; } }, 'the Lead\'s token') };
  await say(dev, 'PostToolUse', { pr_url: PR, cwd: wt });
  const r = await until(async () => (await terminals()).find((y) => y.role === 'reviewer' && y.pr === PR), 'a reviewer');
  const token = { 'X-Office-Token': await until(() => { try { return sessionToken(r.sessionId); } catch (e) { return null; } }, 'its token') };
  assert.strictEqual((await R.call('POST', '/autopilot/verdict', { kind: 'fix' }, token)).status, 200);
  await say(r, 'UserPromptSubmit');
  await say(r, 'PostToolUse', { tool_name: 'Bash', posted: { pr: 7, repo: 'acme/widgets', kind: 'comment', url: PR + '#issuecomment-101' } });
  await say(r, 'Stop');
  const notes = async () => (await R.call('GET', '/autopilot')).body.notes.map((n) => n.text);
  await until(async () => (await notes()).some((n) => /Round 3 of PR #7 is gated: 3 findings/.test(n)), 'the gate to open');
  const saved = () => JSON.parse(fs.readFileSync(path.join(dir, 'deliveries.json'), 'utf8')).t || [];
  const keys = () => saved().map((d) => d.key).sort();
  assert.deepStrictEqual(keys().filter((k) => k.startsWith('gate ')), ['gate ' + PR + ' f1', 'gate ' + PR + ' f2', 'gate ' + PR + ' f3']);
  const kept = () => JSON.parse(fs.readFileSync(path.join(dir, 'autopilot.json'), 'utf8')).t.prs[PR].verdicts[0].gate.asked;
  assert.deepStrictEqual(kept(), { f1: true, f2: true, f3: true }, 'each finding is asked once, and the relay keeps that it was');
  const to = (id) => saved().find((d) => d.key === 'gate ' + PR + ' ' + id);
  assert.deepStrictEqual([to('f1').to, to('f3').to, to('f2').to, to('f2').terminal], ['lead', 'lead', null, pm.id], 'the Lead has the technical findings, the PM the functional one');
  const line = async () => (await R.call('GET', '/autopilot')).body.prs.find((p) => p.pr === PR);
  await until(async () => /round-3 gate/.test((await line()).why || ''), 'Autopilot to say it waits at the gate');
  assert.strictEqual((await line()).act, 'wait');
  const gate = (id, answer, who) => R.call('POST', '/autopilot/gate', { pr: PR, id, answer }, who);
  assert.strictEqual((await gate('f2', 'follow-up', leadT)).status, 403, 'the Lead does not decide a functional finding');
  assert.strictEqual((await gate('f1', 'maybe', leadT)).status, 400);
  assert.strictEqual((await gate('f9', 'fix', leadT)).status, 404);
  assert.strictEqual((await gate('f1', 'fix', token)).status, 401, 'a reviewer\'s token does not reach the route');
  assert.strictEqual((await gate('f1', 'fix', leadT)).status, 200);
  assert.strictEqual((await gate('f1', 'follow-up', leadT)).status, 409, 'one answer for one finding');
  assert.deepStrictEqual(keys().filter((k) => k.startsWith('gate ')), ['gate ' + PR + ' f2', 'gate ' + PR + ' f3'], 'an answered finding is not asked again');
  const pmT = { 'X-Office-Token': await until(() => { try { return sessionToken(pm.sessionId); } catch (e) { return null; } }, 'the PM\'s token') };
  assert.strictEqual((await gate('f3', 'follow-up', pmT)).status, 403, 'the PM does not decide a technical finding');
  assert.strictEqual((await gate('f3', 'follow-up', leadT)).status, 200);
  assert.strictEqual((await gate('f2', 'follow-up', pmT)).status, 200);
  await until(async () => (await notes()).some((n) => /the gate on PR #7 is decided: 1 to fix, 2 follow-up\.$/.test(n)), 'the gate to settle');
  assert.deepStrictEqual(keys().filter((k) => k.startsWith('gate ')), [], 'nothing is left asked');
  const told = saved().find((d) => d.key === 'gate-fix ' + PR);
  assert.match(told.text, /Fix only f1 \(.*no test for the empty case.*Every other finding .* is a follow-up/);
  assert.strictEqual((await line()).verdict, 'fix', 'a kept fix keeps the verdict at fix, so the PR does not merge');
});

test('the 10-minute default: no answer is a follow-up unless blocking, all follow-ups read as merge, a kept fix stays fix', () => {
  const findings = [{ id: 'f1', tag: 'technical', blocking: false }, { id: 'f2', tag: 'functional', blocking: true }];
  const at = (minutes, answers) => gatedVerdict({ kind: 'fix', commit: 'c', posted: 'u', gate: { round: 3, askedAt: Date.now() - minutes * 60000, findings, answers } }, Date.now());
  assert.deepStrictEqual([at(9, {}).kind, at(9, {}).gateOpen.length], ['fix', 2]);
  assert.deepStrictEqual(at(11, {}).gateOpen, [{ id: 'f2', to: 'pm' }], 'only the blocking finding is still open');
  assert.deepStrictEqual([at(11, { f2: 'follow-up' }).kind, at(11, { f2: 'follow-up' }).gated], ['merge', true]);
  assert.deepStrictEqual([at(11, { f2: 'fix' }).kind, at(11, { f2: 'fix' }).gateOpen], ['fix', undefined]);
  assert.strictEqual(gatedVerdict({ kind: 'merge', commit: 'c', posted: 'u', gate: { round: 3, askedAt: 0, findings, answers: {} } }, 0).kind, 'merge');
  assert.strictEqual(gatedVerdict({ kind: 'fix', commit: 'c', posted: 'u' }, 0).kind, 'fix');
});

test('a Lead that takes no input is asked once more, tested, and brought back fresh; the ask reaches the new Lead', async (t) => {
  const ghDir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-gh-'));
  const env = { GH_CMD: path.join(import.meta.dirname, 'fake-gh.ts'), FAKE_GH_DIR: ghDir, RELAY_AUTOPILOT_TICK_MS: '300', RELAY_REVIEW_GRACE_MS: '200', RELAY_REVIEW_POLL_SECONDS: '3600', RELAY_GATE_MINUTES: '0.03' };
  const first = await relay(env, null, { autoReview: true });
  let R = first;
  t.after(async () => { try { await R.stop(); await first.stop(); } finally { removeDir(ghDir); } });
  const repo = makeRepo(R.home), origin = path.join(R.home, 'origin.git');
  sh(R.home, 'init', '-q', '--bare', origin);
  fs.writeFileSync(path.join(R.home, '.gitconfig'), '[url "' + origin + '"]\n\tinsteadOf = https://github.com/acme/widgets.git\n');
  sh(repo, 'remote', 'add', 'origin', 'https://github.com/acme/widgets.git');
  sh(repo, 'push', '-q', origin, 'HEAD:refs/heads/' + sh(repo, 'symbolic-ref', '--short', 'HEAD'));
  const ticket = (await R.call('POST', '/tickets', { title: 'Hard one', repo })).body.ticket;
  await R.kill();
  const dir = path.join(R.home, '.office-world');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'autopilot.json'), JSON.stringify({ t: { on: true, only: ticket.id, day: '2026-01-01', merged: 0, notes: [], prs: { [PR]: { verdicts: [], conflictAt: null, handedOver: null, roundsFrom: -2 } } } }));
  R = await relay(env, first.home, { autoReview: true });
  const terminals = async () => (await R.call('GET', '/terminals')).body.terminals;
  const say = (s, event, extra?) => R.hook(Object.assign({ hook_event_name: event, session_id: s.sessionId.slice(0, 12) }, extra));
  const x = await until(async () => (await R.call('GET', '/tasks')).body.tasks[0], 'the task'), wt = x.worktree;
  const dev = (await terminals()).find((y) => y.id === x.worker.terminal);
  fs.writeFileSync(path.join(wt, 'a.txt'), 'change\n');
  sh(wt, 'commit', '-qam', 'change');
  pushHead(wt, origin); sh(wt, 'update-ref', 'refs/remotes/origin/pr', 'HEAD');
  const head = sh(wt, 'rev-parse', 'HEAD');
  writeAnswers(ghDir, JSON.stringify({
    prs: { [PR]: { state: 'OPEN', headRefOid: head, mergeStateStatus: 'CLEAN', statusCheckRollup: GREEN } },
    api: { 'repos/acme/widgets/pulls/7/files': [{ filename: 'a.txt' }], 'repos/acme/widgets/issues/7/comments': [], 'repos/acme/widgets/issues/comments/101': { body: '## Review\n\n- [test-missing] blocking, technical: relay/a.js:3 has no test\n\nVerdict: fix' } }
  }));
  const lead = (await R.call('POST', '/terminals', { cwd: repo })).body;
  await R.call('POST', '/terminals/' + lead.id + '/input', { data: 'hello\r' });
  assert.strictEqual((await R.call('POST', '/terminals/lead', { terminal: lead.id })).status, 200);
  await until(async () => (await terminals()).find((y) => y.id === lead.id).hooksSilent, 'control: the Lead was typed to and no hook came');
  await say(dev, 'PostToolUse', { pr_url: PR, cwd: wt });
  const r = await until(async () => (await terminals()).find((y) => y.role === 'reviewer' && y.pr === PR), 'a reviewer');
  const token = { 'X-Office-Token': await until(() => { try { return sessionToken(r.sessionId); } catch (e) { return null; } }, 'its token') };
  assert.strictEqual((await R.call('POST', '/autopilot/verdict', { kind: 'fix' }, token)).status, 200);
  await say(r, 'UserPromptSubmit');
  await say(r, 'PostToolUse', { tool_name: 'Bash', posted: { pr: 7, repo: 'acme/widgets', kind: 'comment', url: PR + '#issuecomment-101' } });
  await say(r, 'Stop');
  const notes = async () => (await R.call('GET', '/autopilot')).body.notes.map((n) => n.text);
  await until(async () => (await notes()).some((n) => /is gated: 1 finding goes/.test(n)), 'the gate to open');
  await until(async () => (await notes()).some((n) => /so it is asked once more/.test(n)), 'the repeat');
  const saved = () => JSON.parse(fs.readFileSync(path.join(dir, 'deliveries.json'), 'utf8')).t || [];
  assert.match(saved().find((d) => d.key === 'gate ' + PR + ' f1').text, /^Asked again: /);
  await until(async () => (await notes()).some((n) => /did not take input \(no_hooks\), so it is brought back fresh/.test(n)), 'the fresh Lead');
  const back = await until(async () => (await terminals()).find((y) => y.lead && y.id !== lead.id && y.running), 'a new Lead');
  assert.notStrictEqual(back.sessionId, lead.sessionId, 'fresh, not the old conversation');
  assert.strictEqual(back.hooksSilent, false);
  assert.strictEqual((await notes()).filter((n) => /so it is asked once more/.test(n)).length, 1, 'asked once more, once');
  const backT = { 'X-Office-Token': await until(() => { try { return sessionToken(back.sessionId); } catch (e) { return null; } }, 'the new Lead\'s token') };
  assert.strictEqual((await R.call('POST', '/autopilot/gate', { pr: PR, id: 'f1', answer: 'follow-up' }, backT)).status, 200, 'the new Lead decides the finding');
  await until(async () => (await notes()).some((n) => /the gate on PR #7 is decided/.test(n)), 'the gate to settle');
});
