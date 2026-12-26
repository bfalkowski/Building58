// Mechanic row stalled-gone (relay/mechanic-plan.ts) through a real relay, with a fake claude and a fake gh: a task
// Autopilot handed over as stalled stays with the person while its Dev runs, and once the Dev's session ends the mechanic
// brings the Dev back (autopilot.restartHanded) and the task goes back to where it was, with one restart counted as one
// dev-idle jam by the relay. The restart limit is tested in relay/test/mechanic-plan.test.ts.
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import { pushHead, relay, makeRepo, removeDir, until, writeAnswers } from './helpers.ts';

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const PR = 'https://github.com/acme/widgets/pull/7';
const GREEN = [{ name: 'pipeline', status: 'COMPLETED', conclusion: 'SUCCESS' }];

async function rig(t) {
  const gh = fs.mkdtempSync(path.join(os.tmpdir(), 'office-gh-'));
  const env = { GH_CMD: path.join(import.meta.dirname, 'fake-gh.ts'), FAKE_GH_DIR: gh, RELAY_AUTOPILOT_TICK_MS: '300', RELAY_AUTOPILOT_STALL_MS: '2000', RELAY_PR_WATCH_SECONDS: '1', RELAY_RESUME: '1' };
  const R = await relay(env, undefined, { autoReview: false, mechanic: false });
  t.after(async () => { try { await R.stop(); } finally { removeDir(gh); } });
  const repo = makeRepo(R.home), origin = path.join(R.home, 'origin.git');
  sh(R.home, 'init', '-q', '--bare', origin);
  fs.writeFileSync(path.join(R.home, '.gitconfig'), '[url "' + origin + '"]\n\tinsteadOf = https://github.com/acme/widgets.git\n');
  sh(repo, 'remote', 'add', 'origin', 'https://github.com/acme/widgets.git');
  sh(repo, 'push', '-q', origin, 'HEAD:refs/heads/main');
  sh(repo, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  const ticket = (await R.call('POST', '/tickets', { title: 'Make a.txt say hello', repo })).body.ticket;
  const taskOf = async () => (await R.call('GET', '/tasks')).body.tasks.find((x) => x.ticket === ticket.id);
  const say = (sessionId, event, extra?) => R.hook(Object.assign({ hook_event_name: event, session_id: sessionId.slice(0, 12) }, extra));
  await R.call('POST', '/autopilot', { on: true, only: [ticket.id] });
  const task = await until(taskOf, 'the ticket to start');
  const wt = task.worktree;
  await until(async () => (await R.screen(task.owner.terminal)).includes('GOT['), 'the brief');
  await say(task.owner.sessionId, 'UserPromptSubmit');
  fs.writeFileSync(path.join(wt, 'a.txt'), 'hello\n');
  sh(wt, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qam', 'hello');
  pushHead(wt, origin);
  sh(wt, 'update-ref', 'refs/remotes/origin/pr', 'HEAD');
  const head = sh(wt, 'rev-parse', 'HEAD');
  writeAnswers(gh, JSON.stringify({ prs: { [PR]: { state: 'OPEN', headRefOid: head, mergeStateStatus: 'CLEAN', statusCheckRollup: GREEN } }, api: { 'repos/acme/widgets/pulls/7/files': [{ filename: 'a.txt' }] } }));
  await say(task.owner.sessionId, 'PostToolUse', { tool_name: 'Bash', pr_url: PR, cwd: wt });
  await say(task.owner.sessionId, 'Stop');
  const calls = () => { try { return fs.readFileSync(path.join(gh, 'calls.log'), 'utf8'); } catch (e) { return ''; } };
  return { R, task, taskOf, calls, jams: async () => (await R.call('GET', '/jams')).body.jams.filter((j) => j.pr === PR) };
}

test('stalled-gone: a stalled hand-over waits while its Dev runs, and goes back once the Dev has ended, with one restart counted', async (t) => {
  const { R, task, taskOf, jams, calls } = await rig(t);
  await until(async () => (await taskOf()).state === 'waiting_on_you', 'the task to be handed over as stalled');
  await R.call('POST', '/autopilot', { on: false });
  assert.strictEqual((await R.call('POST', '/settings', { values: { mechanic: true } })).status, 200);
  const looks = () => calls().split('\n').filter((l) => /^pr view /.test(l)).length;
  const before = looks();
  await until(() => looks() >= before + 3, 'the mechanic to look');
  assert.strictEqual((await taskOf()).state, 'waiting_on_you', 'negative: its Dev still runs, so the person keeps it');
  assert.deepStrictEqual((await jams()).filter((j) => j.kind === 'dev-idle'), []);
  await R.call('POST', '/terminals/' + task.owner.terminal + '/stop', {});
  const back = await until(async () => { const x = await taskOf(); return x.state !== 'waiting_on_you' && x; }, 'positive: the task to go back');
  assert.strictEqual(back.state, 'building');
  await until(async () => (await R.call('GET', '/terminals')).body.terminals.some((x) => x.id === back.owner.terminal && x.state !== 'gone'), 'its Dev to run again');
  await until(async () => (await jams()).filter((j) => j.kind === 'dev-idle').length === 1, 'the jam');
  assert.deepStrictEqual((await jams()).filter((j) => j.kind === 'dev-idle').map((j) => j.by), ['the relay']);
});
