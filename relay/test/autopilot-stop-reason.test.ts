// A Dev that stops with no PR is parked as stalled, and the run's blocked outcome says why it stopped
// (relay/stop-reason.ts): the API error on its screen is named network, and a Dev with nothing on its
// screen carries no kind. Through a real relay, with a fake claude and a fake gh.
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import { pushHead, relay, makeRepo, removeDir, until, writeAnswers } from './helpers.ts';

const PR = 'https://github.com/acme/widgets/pull/7';
const GREEN = [{ name: 'pipeline', status: 'COMPLETED', conclusion: 'SUCCESS' }];
const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

async function stalledDev(t, typed, withPr?) {
  const gh = fs.mkdtempSync(path.join(os.tmpdir(), 'office-gh-'));
  const R = await relay({ GH_CMD: path.join(import.meta.dirname, 'fake-gh.ts'), FAKE_GH_DIR: gh, RELAY_AUTOPILOT_TICK_MS: '300', RELAY_AUTOPILOT_STALL_MS: '2000' });
  t.after(async () => { try { await R.stop(); } finally { removeDir(gh); } });
  const repo = makeRepo(R.home), origin = path.join(R.home, 'origin.git');
  sh(R.home, 'init', '-q', '--bare', origin);
  fs.writeFileSync(path.join(R.home, '.gitconfig'), '[url "' + origin + '"]\n\tinsteadOf = https://github.com/acme/widgets.git\n');
  sh(repo, 'remote', 'add', 'origin', 'https://github.com/acme/widgets.git');
  sh(repo, 'push', '-q', origin, 'HEAD:refs/heads/main');
  sh(repo, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  const ticket = (await R.call('POST', '/tickets', { title: 'Make a.txt say hello', repo })).body.ticket;
  const taskOf = async () => (await R.call('GET', '/tasks')).body.tasks.find((x) => x.ticket === ticket.id);
  await R.call('POST', '/autopilot', { on: true, only: [ticket.id] });
  const task = await until(taskOf, 'the ticket to start');
  const dev = task.owner.sessionId;
  await until(async () => (await R.screen(task.owner.terminal)).includes('GOT['), 'the brief');
  const say = (event) => R.hook({ hook_event_name: event, session_id: dev.slice(0, 12) });
  await say('UserPromptSubmit');
  if (typed) {
    await R.call('POST', '/terminals/' + task.owner.terminal + '/input', { data: typed + '\r' });
    await until(async () => (await R.screen(task.owner.terminal)).includes(typed), 'the error on its screen');
  }
  if (withPr) {
    const wt = task.worktree;
    fs.writeFileSync(path.join(wt, 'a.txt'), 'hello\n');
    sh(wt, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qam', 'hello');
    pushHead(wt, origin);
    sh(wt, 'update-ref', 'refs/remotes/origin/pr', 'HEAD');
    writeAnswers(gh, JSON.stringify({ prs: { [PR]: { state: 'OPEN', headRefOid: sh(wt, 'rev-parse', 'HEAD'), mergeStateStatus: 'CLEAN', statusCheckRollup: GREEN } }, api: { 'repos/acme/widgets/pulls/7/files': [{ filename: 'a.txt' }] } }));
    await R.hook({ hook_event_name: 'PostToolUse', session_id: dev.slice(0, 12), tool_name: 'Bash', pr_url: PR, cwd: wt });
  }
  await say('Stop');
  await until(async () => (await taskOf()).state === 'waiting_on_you', 'the task to wait on you');
  return (await R.call('GET', '/autopilot')).body.runs.recent.find((x) => x.task === task.id);
}

test('a stalled Dev whose screen shows a dropped connection is blocked as stalled, with the stop kind network', async (t) => {
  const run = await stalledDev(t, 'API Error: Connection error. (ECONNRESET)');
  assert.deepStrictEqual([run.blocked.reason, run.blocked.stop, run.outcome], ['stalled', 'network', 'blocked']);
});

test('a stalled Dev with nothing on its screen to name carries no stop kind', async (t) => {
  const run = await stalledDev(t, null);
  assert.deepStrictEqual([run.blocked.reason, run.blocked.stop], ['stalled', undefined]);
});

test('a stalled Dev with an open PR carries the stop kind too', async (t) => {
  const run = await stalledDev(t, 'API Error: 529 {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}', true);
  assert.deepStrictEqual([run.blocked && run.blocked.reason, run.blocked && run.blocked.stop], ['stalled', 'overloaded']);
});

async function idleDev(t, typed, stall = '1500') {
  const R = await relay({ RELAY_AUTOPILOT_TICK_MS: '300', RELAY_AUTOPILOT_STALL_MS: stall });
  t.after(() => R.stop());
  const repo = makeRepo(R.home);
  const ticket = (await R.call('POST', '/tickets', { title: 'Make a.txt say hello', repo })).body.ticket;
  const taskOf = async () => (await R.call('GET', '/tasks')).body.tasks.find((x) => x.ticket === ticket.id);
  await R.call('POST', '/autopilot', { on: true, only: [ticket.id] });
  const task = await until(taskOf, 'the ticket to start');
  await until(async () => (await R.screen(task.owner.terminal)).includes('GOT['), 'the brief');
  const fail = async () => {
    const before = (await R.screen(task.owner.terminal)).split(typed).length;
    await R.hook({ hook_event_name: 'UserPromptSubmit', session_id: task.owner.sessionId.slice(0, 12) });
    await R.call('POST', '/terminals/' + task.owner.terminal + '/input', { data: typed + '\r' });
    await until(async () => (await R.screen(task.owner.terminal)).split(typed).length > before, 'the error on its screen');
    await R.hook({ hook_event_name: 'Stop', session_id: task.owner.sessionId.slice(0, 12) });
  };
  await fail();
  const after = async () => { const screen = await R.screen(task.owner.terminal); return screen.slice(screen.lastIndexOf('GOT[' + typed + ']')); };
  return { R, task, taskOf, fail, continues: async () => (((await after()).match(/GOT\[continue\]/g)) || []).length };
}

test('a Dev stopped by a dropped network gets one continue per stop, none after the ceiling, and is then handed over', async (t) => {
  const { taskOf, continues, fail } = await idleDev(t, 'API Error: Connection error. (ECONNRESET)');
  for (let n = 1; n <= 3; n++) {
    await until(async () => (await continues()) === 1, 'continue number ' + n, 300);
    await fail();
  }
  await until(async () => (await taskOf()).state === 'waiting_on_you', 'the task to wait on you', 400);
  assert.strictEqual(await continues(), 0, 'no fourth continue after the last error');
});

test('a Dev whose transcript the API refused is ended and started again with the brief, never resumed and never sent continue', async (t) => {
  const { R, task, taskOf } = await idleDev(t, 'API Error: 400 invalid_request_error: prompt is too long');
  const was = task.owner.sessionId;
  const again = await until(async () => { const x = await taskOf(); return x && x.owner && x.owner.sessionId !== was ? x : null; }, 'a new session', 400);
  await until(async () => (await R.screen(again.owner.terminal)).includes('GOT[Your task is to build this now'), 'the brief in the new session');
  const screen = await R.screen(again.owner.terminal);
  assert.ok(!screen.includes('--resume'), 'a fresh session, not a resume');
  assert.ok(!screen.includes('GOT[continue]'));
});

test('a Dev that went on after a continue and stalled later with no error on its screen is handed over with no stop kind', async (t) => {
  const { R, task, taskOf, continues } = await idleDev(t, 'API Error: Connection error. (ECONNRESET)', '6000');
  await until(async () => (await continues()) === 1, 'the continue', 300);
  await R.hook({ hook_event_name: 'UserPromptSubmit', session_id: task.owner.sessionId.slice(0, 12) });
  for (let i = 0; i < 4; i++) await R.call('POST', '/terminals/' + task.owner.terminal + '/input', { data: 'all quiet ' + i + '\r' });
  await R.hook({ hook_event_name: 'Stop', session_id: task.owner.sessionId.slice(0, 12) });
  await until(async () => (await taskOf()).state === 'waiting_on_you', 'the task to wait on you', 400);
  const run = (await R.call('GET', '/autopilot')).body.runs.recent.find((x) => x.task === task.id);
  assert.deepStrictEqual([run.blocked.reason, run.blocked.stop], ['stalled', undefined]);
});
