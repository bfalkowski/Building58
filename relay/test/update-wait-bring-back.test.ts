// 584: While an update waits for a quiet moment, Autopilot starts no new ticket (PR 579). A Dev owed a fix is
// work already started, so it is brought back in that wait and does not wait on the update. The hold is only
// on new tasks, and the 30 minute limit still ends the wait.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
const { pushHead, relay, makeRepo, removeDir, until, sessionToken, writeAnswers } = require('./helpers.js');

const sh = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t'].concat(args), { cwd, encoding: 'utf8' }).trim();
const PR = 'https://github.com/acme/widgets/pull/7';
const GREEN = [{ name: 'pipeline', status: 'COMPLETED', conclusion: 'SUCCESS' }];
const HOLD = /^An update waits for a quiet moment, so Autopilot starts no new task/;

test('a Dev owed a fix is brought back while an update waits, and no new ticket starts', async (t) => {
  const ghDir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-gh-'));
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-test-')));
  const src = makeRepo(home, 'src'), relayOrigin = path.join(home, 'relay-origin.git'), dir = path.join(home, 'relay-folder');
  fs.mkdirSync(path.join(src, 'relay'), { recursive: true });
  fs.writeFileSync(path.join(src, 'relay/x.js'), '1\n'); sh(src, 'add', '.'); sh(src, 'commit', '-qm', 'relay file');
  sh(home, 'clone', '-q', '--bare', src, relayOrigin); sh(home, 'clone', '-q', relayOrigin, dir); sh(src, 'remote', 'add', 'origin', relayOrigin);
  const R = await relay({ GH_CMD: path.join(import.meta.dirname, 'fake-gh.js'), FAKE_GH_DIR: ghDir, RELAY_UPDATE_DIR: dir, RELAY_AUTOPILOT_TICK_MS: '300', RELAY_AUTOPILOT_STALL_MS: '600000', RELAY_REVIEW_GRACE_MS: '200', RELAY_REVIEW_POLL_SECONDS: '3600', RELAY_WIP_LIMIT: "1" }, home, { autoReview: true });
  t.after(async () => { try { await R.stop(); } finally { removeDir(ghDir); removeDir(home); } });
  const repo = makeRepo(home), origin = path.join(home, 'origin.git');
  sh(home, 'init', '-q', '--bare', origin);
  fs.writeFileSync(path.join(home, '.gitconfig'), '[url "' + origin + '"]\n\tinsteadOf = https://github.com/acme/widgets.git\n');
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
  await R.call('POST', '/autopilot', { on: false });

  const busy = (await R.call('POST', '/terminals', { cwd: repo })).body;
  await say(busy, 'UserPromptSubmit');
  fs.writeFileSync(path.join(src, 'relay/x.js'), '2\n'); sh(src, 'commit', '-qam', 'relay change'); sh(src, 'push', '-q', 'origin', 'main');
  assert.strictEqual((await R.call('POST', '/update', {})).status, 202);

  const token = { 'X-Office-Token': await until(() => { try { return sessionToken(r.sessionId); } catch (e) { return null; } }, 'its token') };
  assert.strictEqual((await R.call('POST', '/autopilot/verdict', { kind: 'fix' }, token)).status, 200);
  await say(r, 'UserPromptSubmit');
  await say(r, 'PostToolUse', { tool_name: 'Bash', posted: { pr: 7, repo: 'acme/widgets', kind: 'comment', url: PR + '#issuecomment-101' } });
  await say(r, 'Stop');
  await until(async () => !(await terminals()).some((y) => y.id === r.id), 'the reviewer to end');

  const second = (await R.call('POST', '/tickets', { title: 'New work', repo })).body.ticket;
  await R.call('POST', '/autopilot', { on: true, only: null });
  const back = await until(async () => { const y = (await tasks())[0]; return y.worker && y.worker.terminal !== dev.id && y; }, 'the Dev back during the update wait');
  assert.ok(back.history.some((h) => h.type === 'resumed' && h.by === 'Autopilot'));
  assert.ok((await R.call('GET', '/update')).body.update, 'the update still waits');
  await until(async () => HOLD.test((await ap()).idle || ''), 'Autopilot to say it holds new starts');
  assert.deepStrictEqual((await tasks()).filter((y) => y.ticket === second.id), [], 'the new ticket did not start');
});
