// 897: A ticket the person started and that fell to changes_requested with no Dev waited, with its desk held. Autopilot now brings
// that Dev back for a review's fixes, and still never merges the PR.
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

const STALL_MS = 2000;
const NEVER_STALLS_MS = 600000;

async function office(t, stallMs = STALL_MS) {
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
  const first = (await R.call('POST', '/tickets', { title: 'Person started', repo })).body.ticket;
  await R.call('POST', '/tickets/' + first.id + '/start', {});
  await R.call('POST', '/autopilot', { on: true, only: 'none' });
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
  await R.call('POST', '/terminals/' + dev.id + '/stop', {});
  await until(async () => !(await terminals()).some((y) => y.id === dev.id), 'the Dev to stop');
  return { first, R, repo, dev, r, say, tasks, ap, terminals, ghDir };
}
async function verdict(o, kind) {
  const token = { 'X-Office-Token': await until(() => { try { return sessionToken(o.r.sessionId); } catch (e) { return null; } }, 'its token') };
  assert.strictEqual((await o.R.call('POST', '/autopilot/verdict', { kind }, token)).status, 200);
  await o.say(o.r, 'UserPromptSubmit');
  await o.say(o.r, 'PostToolUse', { tool_name: 'Bash', posted: { pr: 7, repo: 'acme/widgets', kind: 'comment', url: PR + '#issuecomment-101' } });
  await o.say(o.r, 'Stop');
  await until(async () => !(await o.terminals()).some((y) => y.id === o.r.id), 'the reviewer to end');
}

const views = (o) => fs.readFileSync(path.join(o.ghDir, 'calls.log'), 'utf8').split('\n').filter((c) => /^pr view/.test(c)).length;
const merges = (o) => fs.readFileSync(path.join(o.ghDir, 'calls.log'), 'utf8').split('\n').filter((c) => /pr merge/.test(c)).length;
const looked = async (o) => { const from = views(o); await until(() => views(o) >= from + 3, 'Autopilot to look again'); };
const backOf = (o) => until(async () => { const y = (await o.tasks())[0]; return y.worker && y.worker.terminal !== o.dev.id && y; }, 'the Dev back');
const resumes = (task) => task.history.filter((h) => h.type === 'resumed' && h.by === 'Autopilot').length;
const setPr = (o, change) => {
  const answers = path.join(o.ghDir, 'answers.json'), held = JSON.parse(fs.readFileSync(answers, 'utf8'));
  Object.assign(held.prs[PR], change);
  writeAnswers(path.dirname(answers), JSON.stringify(held));
};

test('a task the person started, with no Dev and a fix verdict, gets its Dev back once, and is not handed over when it ends again', async (t) => {
  const o = await office(t, NEVER_STALLS_MS);
  await o.R.call('POST', '/autopilot', { on: false });
  await verdict(o, 'fix');
  assert.strictEqual((await o.tasks())[0].by, 'you');
  await o.R.call('POST', '/autopilot', { on: true, only: 'none' });
  const back = await backOf(o);
  assert.strictEqual(resumes(back), 1);
  await o.R.call('POST', '/terminals/' + back.worker.terminal + '/stop', {});
  await until(async () => !(await o.terminals()).some((y) => y.id === back.worker.terminal), 'the Dev to stop');
  await looked(o);
  const x = (await o.tasks())[0];
  assert.strictEqual(resumes(x), 1, 'not brought back twice for the same commit');
  assert.notStrictEqual(x.state, 'waiting_on_you');
  assert.ok(!x.history.some((h) => h.type === 'moved' && h.to === 'waiting_on_you'), 'never handed over');
});

test('a task the person started, with a merge verdict, green checks and a clean PR, is not merged by Autopilot', async (t) => {
  const o = await office(t, NEVER_STALLS_MS);
  await o.R.call('POST', '/autopilot', { on: false });
  await verdict(o, 'merge');
  await o.R.call('POST', '/autopilot', { on: true, only: 'none' });
  await looked(o);
  assert.strictEqual(merges(o), 0);
  const x = (await o.tasks())[0];
  assert.notStrictEqual(x.state, 'done');
  assert.ok(!x.history.some((h) => h.type === 'moved' && h.by === 'Autopilot'), 'Autopilot moved nothing');
});

test('a task the person started, whose PR conflicts with main and has no Dev, gets its Dev back', async (t) => {
  const o = await office(t, NEVER_STALLS_MS);
  await o.R.call('POST', '/autopilot', { on: false });
  await verdict(o, 'merge');
  setPr(o, { mergeStateStatus: 'DIRTY' });
  await o.R.call('POST', '/autopilot', { on: true, only: 'none' });
  const back = await backOf(o);
  assert.strictEqual(resumes(back), 1);
  assert.strictEqual(merges(o), 0);
});
