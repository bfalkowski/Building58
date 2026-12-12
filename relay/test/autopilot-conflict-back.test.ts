// 813: A Dev that heard the conflict ask and ended is brought back by Autopilot. This guards the whole bring-back
// path: the ask reaches the Dev that came back once, each ask has one note, and the task is not handed over.
// It does not isolate the conflict branch of tellAgain (ticket 838).
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
const { pushHead, relay, makeRepo, removeDir, sleep, until, writeAnswers } = require('./helpers.ts');

const sh = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t'].concat(args), { cwd, encoding: 'utf8' }).trim();
const PR = 'https://github.com/acme/widgets/pull/7';
const GREEN = [{ name: 'pipeline', status: 'COMPLETED', conclusion: 'SUCCESS' }];
const asks = (screen) => (screen.match(/GOT\[[^\]]*conflicts with main/g) || []).length;

test('a Dev brought back for a conflict after it heard the ask is asked once, and the count and the note stay single', async (t) => {
  const ghDir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-gh-')), traceFile = path.join(ghDir, 'trace.log');
  const R = await relay({ GH_CMD: path.join(import.meta.dirname, 'fake-gh.ts'), FAKE_GH_DIR: ghDir, RELAY_AUTOPILOT_TICK_MS: '300', RELAY_AUTOPILOT_STALL_MS: '600000', RELAY_WIP_LIMIT: '2', GIT_TRACE: traceFile });
  t.after(async () => { try { await R.stop(); } finally { removeDir(ghDir); } });
  const repo = makeRepo(R.home), origin = path.join(R.home, 'origin.git');
  sh(R.home, 'init', '-q', '--bare', origin);
  fs.writeFileSync(path.join(R.home, '.gitconfig'), '[url "' + origin + '"]\n\tinsteadOf = https://github.com/acme/widgets.git\n');
  sh(repo, 'remote', 'add', 'origin', 'https://github.com/acme/widgets.git');
  sh(repo, 'push', '-q', origin, 'HEAD:refs/heads/' + sh(repo, 'symbolic-ref', '--short', 'HEAD'));
  const terminals = async () => (await R.call('GET', '/terminals')).body.terminals;
  const tasks = async () => (await R.call('GET', '/tasks')).body.tasks;
  const say = (s, event, extra?) => R.hook(Object.assign({ hook_event_name: event, session_id: s.sessionId.slice(0, 12) }, extra));
  const ap = async () => (await R.call('GET', '/autopilot')).body;
  const ticket = (await R.call('POST', '/tickets', { title: 'Merge main when asked', repo })).body.ticket;
  await R.call('POST', '/autopilot', { on: true, only: ticket.id });
  const x = await until(async () => (await tasks())[0], 'the task'), wt = x.worktree;
  const dev = (await terminals()).find((y) => y.id === x.worker.terminal);
  await until(async () => /GOT\[Your task is to build/.test(await R.screen(dev.id)), 'the brief');
  await say(dev, 'UserPromptSubmit');
  await until(async () => (await tasks())[0].history.some((h) => h.type === 'briefed'), 'the brief to land');
  fs.writeFileSync(path.join(wt, 'a.txt'), 'change\n');
  sh(wt, 'commit', '-qam', 'change');
  pushHead(wt, origin); sh(wt, 'update-ref', 'refs/remotes/origin/pr', 'HEAD');
  const head = sh(wt, 'rev-parse', 'HEAD');
  writeAnswers(ghDir, JSON.stringify({ prs: { [PR]: { state: 'OPEN', headRefOid: head, mergeStateStatus: 'DIRTY', statusCheckRollup: GREEN } }, api: { 'repos/acme/widgets/pulls/7/files': [{ filename: 'a.txt' }] } }));
  await say(dev, 'PostToolUse', { pr_url: PR, cwd: wt });
  await say(dev, 'Stop');
  await until(async () => asks(await R.screen(dev.id)) === 1, 'the first ask to reach the Dev', 60).catch(async (e) => { throw new Error(e.message + ' ' + JSON.stringify((await ap()).notes) + ' ' + (await R.screen(dev.id)).slice(-600)); });
  await until(async () => (await ap()).notes.some((n) => /conflicts with main, so its Dev was asked to merge main/.test(n.text)), 'the first note');

  await R.call('POST', '/terminals/' + dev.id + '/stop', {});
  const back = await until(async () => { const y = (await tasks())[0]; return y.worker && y.worker.terminal !== dev.id && y; }, 'the Dev back');
  assert.ok(back.history.some((h) => h.type === 'resumed' && h.by === 'Autopilot'), JSON.stringify(back.history));
  const fresh = (await terminals()).find((y) => y.id === back.worker.terminal);
  await say(fresh, 'Stop');
  await until(async () => asks(await R.screen(fresh.id)) >= 1, 'the ask on the Dev that came back', 80).catch(async (e) => { throw new Error(e.message + ' ' + JSON.stringify((await ap()).notes) + ' ' + (await R.screen(fresh.id)).slice(-800)); });
  await until(async () => (await ap()).notes.some((n) => /its Dev was not running, so Autopilot brought it back for a merge of main/.test(n.text)), 'the bring-back note');
  await sleep(1500);

  const fetches = fs.readFileSync(traceFile, 'utf8').split('\n').filter((l) => /built-in: git fetch -q origin/.test(l)).length;
  assert.strictEqual(fetches, 1, 'the conflict files were read once for the head, not on each pending tick: ' + fetches + ' fetches');
  assert.strictEqual(asks(await R.screen(back.worker.terminal)), 1, 'the ask was typed once');
  const notes = (await ap()).notes.map((n) => n.text);
  assert.strictEqual(notes.filter((n) => /conflicts with main, so its Dev was asked to merge main/.test(n)).length, 1, JSON.stringify(notes));
  assert.strictEqual(notes.filter((n) => /still conflicts with main after its Dev's turn ended, so its Dev was asked once more/.test(n)).length, 1, 'the second ask is noted once: ' + JSON.stringify(notes));
  assert.ok(!notes.some((n) => /conflicts again/.test(n)), JSON.stringify(notes));
  assert.match(await R.screen(back.worker.terminal), new RegExp('GOT\\[Your PR ' + PR + ' still conflicts with main at ' + head.slice(0, 7) + ', and your last turn ended without a merge of main\\.'));
  assert.notStrictEqual((await tasks())[0].state, 'waiting_on_you', 'a second ask is not a hand-over: the count stayed at 2, not 3');
});
