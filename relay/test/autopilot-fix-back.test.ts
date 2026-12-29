// 499: On 2026-11-25 the relay stopped the Devs of two PRs to free desks for their reviews, and both reviews said
// fix. A stopped Dev held no WIP slot, so each freed slot went to a new ticket, and both tasks were handed
// to the person as stalled and waited 4.5 hours. Now a task owed a fix keeps its slot, Autopilot starts nothing
// new while a Dev is owed, and the task waits for its turn and is not handed over as stalled.
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import { pushHead, relay, makeRepo, removeDir, sleep, until, sessionToken, writeAnswers } from './helpers.ts';

const sh = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t'].concat(args), { cwd, encoding: 'utf8' }).trim();
const PR = 'https://github.com/acme/widgets/pull/7';
const GREEN = [{ name: 'pipeline', status: 'COMPLETED', conclusion: 'SUCCESS' }];

const STALL_MS = 2000;
const NEVER_STALLS_MS = 600000;

async function office(t, stallMs = NEVER_STALLS_MS) {
  const ghDir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-gh-'));
  const R = await relay({ GH_CMD: path.join(import.meta.dirname, 'fake-gh.ts'), FAKE_GH_DIR: ghDir, RELAY_AUTOPILOT_TICK_MS: '300', RELAY_AUTOPILOT_STALL_MS: String(stallMs), RELAY_REVIEW_GRACE_MS: '200', RELAY_REVIEW_POLL_SECONDS: '3600', RELAY_WIP_LIMIT: '1' }, null, { autoReview: true });
  t.after(async () => { try { await R.stop(); } finally { removeDir(ghDir); } });
  const repo = makeRepo(R.home), origin = path.join(R.home, 'origin.git');
  sh(R.home, 'init', '-q', '--bare', origin);
  fs.writeFileSync(path.join(R.home, '.gitconfig'), '[url "' + origin + '"]\n\tinsteadOf = https://github.com/acme/widgets.git\n');
  sh(repo, 'remote', 'add', 'origin', 'https://github.com/acme/widgets.git');
  sh(repo, 'push', '-q', origin, 'HEAD:refs/heads/' + sh(repo, 'symbolic-ref', '--short', 'HEAD'));
  const terminals = async () => (await R.call('GET', '/terminals')).body.terminals;
  const say = (s, event, extra?) => R.hook(Object.assign({ hook_event_name: event, session_id: s.sessionId.slice(0, 12) }, extra));
  const tasks = async () => (await R.call('GET', '/tasks')).body.tasks;
  const ap = async () => (await R.call('GET', '/autopilot')).body;
  const first = (await R.call('POST', '/tickets', { title: 'Owed a fix', repo })).body.ticket;
  await R.call('POST', '/autopilot', { on: true, only: first.id });
  const x = await until(async () => (await tasks())[0], 'the task'), wt = x.worktree;
  const dev = (await terminals()).find((y) => y.id === x.worker.terminal);
  await until(async () => /GOT\[Your task is to build/.test(await R.screen(dev.id)), 'the brief');
  await say(dev, 'UserPromptSubmit');
  await until(async () => (await tasks())[0].history.some((h) => h.type === 'briefed'), 'the brief to land');
  fs.writeFileSync(path.join(wt, 'a.txt'), 'change\n');
  sh(wt, 'commit', '-qam', 'change');
  pushHead(wt, origin); sh(wt, 'update-ref', 'refs/remotes/origin/pr', 'HEAD');
  const head = sh(wt, 'rev-parse', 'HEAD');
  writeAnswers(ghDir, JSON.stringify({ prs: { [PR]: { state: 'OPEN', headRefOid: head, mergeStateStatus: 'CLEAN', statusCheckRollup: GREEN } }, api: { 'repos/acme/widgets/pulls/7/files': [{ filename: 'a.txt' }], 'repos/acme/widgets/issues/7/comments': [] } }));
  await say(dev, 'PostToolUse', { pr_url: PR, cwd: wt });
  await say(dev, 'Stop');
  const r = await until(async () => (await terminals()).find((y) => y.role === 'reviewer' && y.pr === PR), 'a reviewer');
  await say(r, 'UserPromptSubmit');
  await R.call('POST', '/terminals/' + dev.id + '/stop', {});
  await until(async () => !(await terminals()).some((y) => y.id === dev.id), 'the Dev to stop');
  return { first, R, repo, dev, r, say, tasks, ap, terminals, ghDir };
}
async function fixVerdict(o) {
  const token = { 'X-Office-Token': await until(() => { try { return sessionToken(o.r.sessionId); } catch (e) { return null; } }, 'its token') };
  assert.strictEqual((await o.R.call('POST', '/autopilot/verdict', { kind: 'fix' }, token)).status, 200);
  await o.say(o.r, 'UserPromptSubmit');
  await o.say(o.r, 'PostToolUse', { tool_name: 'Bash', posted: { pr: 7, repo: 'acme/widgets', kind: 'comment', url: PR + '#issuecomment-101' } });
  await o.say(o.r, 'Stop');
  await until(async () => !(await o.terminals()).some((y) => y.id === o.r.id), 'the reviewer to end');
}
async function fillDesks(o) {
  for (let i = 0; i < 12 && (await o.R.call('POST', '/terminals', { cwd: o.repo })).status < 400; i++);
  assert.ok((await o.R.call('POST', '/terminals', { cwd: o.repo })).status >= 400, 'every desk is taken');
}

test('a task owed a fix keeps its slot: no new ticket starts first, and the Dev comes back on the freed desk', async (t) => {
  const o = await office(t, NEVER_STALLS_MS);
  await o.R.call('POST', '/autopilot', { on: false });
  await fixVerdict(o);
  await fillDesks(o);
  const second = (await o.R.call('POST', '/tickets', { title: 'New work', repo: o.repo })).body.ticket;
  await o.R.call('POST', '/autopilot', { on: true, only: null });
  const a = await until(async () => { const y = await o.ap(); return /^Waiting to bring back/.test(y.idle || '') && y; }, 'the wait to bring back').catch(async (e) => { throw new Error(e.message + ' ' + JSON.stringify(await o.ap())); });
  assert.ok(!a.notes.some((n) => n.text.includes(second.id + ' starts once one is free')), 'no start is queued for the new ticket: ' + JSON.stringify(a.notes));
  assert.match(a.idle, new RegExp('^Waiting to bring back the Dev of ' + o.first.id + ' for fixes first: All \\d+ worker desks are taken'));
  const free = (await o.terminals()).find((y) => !y.task && !y.role && !y.lead);
  await o.R.call('POST', '/terminals/' + free.id + '/stop', {});
  const back = await until(async () => { const y = (await o.tasks())[0]; return y.worker && y.worker.terminal !== o.dev.id && y; }, 'the Dev back on the freed desk');
  assert.ok(back.history.some((h) => h.type === 'resumed' && h.by === 'Autopilot'));
  const all = await o.tasks();
  assert.strictEqual(all.length, 1, 'the new ticket did not start: ' + JSON.stringify(all.map((x) => x.ticket)));
});

test('a task waiting only to be brought back is not handed over as stalled, and Needs you says why once it waits too long', async (t) => {
  const o = await office(t, STALL_MS);
  await o.R.call('POST', '/autopilot', { on: false });
  await fixVerdict(o);
  await fillDesks(o);
  await o.R.call('POST', '/autopilot', { on: true, only: null });
  const line = await until(async () => ((await o.R.call('GET', '/needs-you')).body.items || []).find((i) => i.task && /bring back/i.test(i.line)), 'the Needs you line', 15000);
  assert.match(line.line, /All \d+ worker desks are taken/);
  const x = (await o.tasks())[0];
  assert.notStrictEqual(x.state, 'waiting_on_you');
  assert.ok(!x.history.some((h) => h.type === 'moved' && h.to === 'waiting_on_you'), 'never handed over');
});

test('a look that is reading the PR when Autopilot is turned off does not bring the Dev back', async (t) => {
  const o = await office(t);
  await o.R.call('POST', '/autopilot', { on: false });
  await fixVerdict(o);
  const answers = path.join(o.ghDir, 'answers.json'), gate = path.join(o.ghDir, 'gate'), FILES = 'repos/acme/widgets/pulls/7/files';
  const held = JSON.parse(fs.readFileSync(answers, 'utf8'));
  held.gateApi = { [FILES]: gate };
  writeAnswers(path.dirname(answers), JSON.stringify(held));
  const asked = () => fs.readFileSync(path.join(o.ghDir, 'calls.log'), 'utf8').split('\n').filter((c) => c.includes(FILES)).length;
  const before = asked();
  await o.R.call('POST', '/autopilot', { on: true, only: null });
  await until(() => asked() > before, 'a look to wait at the gate');
  await o.R.call('POST', '/autopilot', { on: false });
  fs.writeFileSync(gate, '');
  await sleep(2500);
  const x = (await o.tasks())[0];
  assert.strictEqual(x.worker, null, 'the Dev was not brought back');
  assert.ok(!x.history.some((h) => h.type === 'resumed'), 'nothing resumed it: ' + JSON.stringify(x.history.map((h) => h.type)));
});

// 812: PRs 794 and 803 went red on main's old tests after their Dev had ended, and the Lead brought each Dev back by hand.
test('CI goes red on a PR whose Dev ended: Autopilot brings the Dev back once and tells it the check failed', async (t) => {
  const o = await office(t);
  await o.R.call('POST', '/autopilot', { on: false });
  const answers = path.join(o.ghDir, 'answers.json'), held = JSON.parse(fs.readFileSync(answers, 'utf8'));
  held.prs[PR].statusCheckRollup = [{ name: 'browser', status: 'COMPLETED', conclusion: 'FAILURE' }];
  writeAnswers(path.dirname(answers), JSON.stringify(held));
  await o.R.call('POST', '/autopilot', { on: true, only: null });
  const back = await until(async () => { const y = (await o.tasks())[0]; return y.worker && y.worker.terminal !== o.dev.id && y; }, 'the Dev back');
  assert.ok(back.history.some((h) => h.type === 'resumed' && h.by === 'Autopilot'));
  const a = await o.ap();
  assert.ok(a.notes.some((n) => /brought it back for the failed check/.test(n.text)), JSON.stringify(a.notes));
  assert.notStrictEqual(back.state, 'waiting_on_you');
});

// 924: the review said fix at one commit, the Dev ended, and a newer head went red. The stale verdict does not
// ask for a fix; the failed check does, and Autopilot brings the Dev back for it once.
test('a stale fix verdict, a red newer head and a gone Dev: Autopilot brings the Dev back for the failed check, not for the old fixes', async (t) => {
  const o = await office(t);
  await o.R.call('POST', '/autopilot', { on: false });
  await fixVerdict(o);
  const answers = path.join(o.ghDir, 'answers.json'), NEWER = 'f'.repeat(40);
  const set = (rollup) => {
    const held = JSON.parse(fs.readFileSync(answers, 'utf8'));
    Object.assign(held.prs[PR], { headRefOid: NEWER, statusCheckRollup: rollup });
    held.logs = { 61: 'browser-test-log-line' };
    writeAnswers(path.dirname(answers), JSON.stringify(held));
  };
  set(GREEN);
  await o.R.call('POST', '/autopilot', { on: true, only: null });
  const seen = async () => JSON.stringify(await o.ap());
  await until(async () => /follow-up review/.test(await seen()), 'a look at the green newer head', 20).catch(async (e) => { throw new Error(e.message + ' ' + await seen()); });
  assert.strictEqual((await o.tasks())[0].worker, null, 'a green newer head does not bring the Dev back');
  assert.ok(!(await o.ap()).notes.some((n) => /brought it back/.test(n.text)), 'no bring-back note while CI is green');
  set([{ name: 'browser', status: 'COMPLETED', conclusion: 'FAILURE', detailsUrl: 'https://github.com/acme/widgets/actions/runs/61/job/2' }, { name: 'stopped', status: 'COMPLETED', conclusion: 'CANCELLED', detailsUrl: 'https://github.com/acme/widgets/actions/runs/62/job/2' }]);
  const back = await until(async () => { const y = (await o.tasks())[0]; return y.worker && y.worker.terminal !== o.dev.id && y; }, 'the Dev back for the red head');
  assert.ok(back.history.some((h) => h.type === 'resumed' && h.by === 'Autopilot'));
  const notes = (await o.ap()).notes.map((n) => n.text);
  assert.strictEqual(notes.filter((n) => /brought it back for the failed check/.test(n)).length, 1, JSON.stringify(notes));
  assert.ok(!notes.some((n) => /brought it back for the fixes the last review asks for/.test(n)), JSON.stringify(notes));
  await o.say((await o.terminals()).find((y) => y.id === back.worker.terminal), 'Stop');
  await until(async () => (await o.R.screen(back.worker.terminal)).includes('browser-test-log-line'), 'the Dev told the check failed with its log tail').catch(async (e) => { throw new Error(e.message + ' ' + (await o.R.screen(back.worker.terminal)).slice(-600)); });
  assert.notStrictEqual(back.state, 'waiting_on_you');
});

// 1777: a Dev that ends again after its bring-back is brought back twice more, with the PR, the review and the reason in the prompt, then the task goes to the person.
test('a Dev that keeps ending is brought back twice with its findings in the prompt, then handed over with both reasons', async (t) => {
  const o = await office(t);
  await o.R.call('POST', '/autopilot', { on: false });
  await fixVerdict(o);
  await o.R.call('POST', '/autopilot', { on: true, only: null });
  const backOf = (was) => until(async () => { const y = (await o.tasks())[0]; return y.worker && y.worker.terminal !== was && y; }, 'the Dev back');
  const exit = async (id) => { await o.R.call('POST', '/terminals/' + id + '/stop', {}); await until(async () => !(await o.terminals()).some((y) => y.id === id), 'the Dev to end'); };
  const one = await backOf(o.dev.id);
  await exit(one.worker.terminal);
  const two = await backOf(one.worker.terminal);
  await o.say((await o.terminals()).find((y) => y.id === two.worker.terminal), 'Stop');
  await until(async () => { const screen = await o.R.screen(two.worker.terminal); return /issuecomment-101/.test(screen) && /Why it stopped/.test(screen); }, 'the prompt with the review and the reason');
  await exit(two.worker.terminal);
  const three = await backOf(two.worker.terminal);
  await exit(three.worker.terminal);
  const handed = await until(async () => { const y = (await o.tasks())[0]; return y.state === 'waiting_on_you' && y; }, 'the task to go to the person');
  assert.match(handed.history.filter((h) => h.type === 'moved').pop().note, /First: .*Second: /);
  const jams = (await o.R.call('GET', '/jams')).body.jams.filter((j) => j.by === 'the relay' && /restart/.test(j.fix));
  assert.strictEqual(jams.length, 2, JSON.stringify(jams));
});
