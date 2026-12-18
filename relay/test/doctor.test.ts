// The relay doctor through a real relay, with a fake gh (relay/doctor.ts): off by default, it does nothing; with the switch on, a task in
// review whose PR merged is marked Done and the jam log says the relay fixed it, and a session's token cannot turn the switch on.
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import { pushHead, relay, makeRepo, removeDir, until, sleep, sessionToken, writeAnswers } from './helpers.ts';

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const PR = 'https://github.com/acme/widgets/pull/7';
const GREEN = [{ name: 'pipeline', status: 'COMPLETED', conclusion: 'SUCCESS' }];

test('the doctor marks a merged PR\'s task done, by the relay, and only while its switch is on', async (t) => {
  const ghDir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-gh-'));
  const R = await relay({ GH_CMD: path.join(import.meta.dirname, 'fake-gh.ts'), FAKE_GH_DIR: ghDir, RELAY_PR_WATCH_SECONDS: '1', RELAY_RESUME: '1' }, undefined, { autoReview: false });
  t.after(async () => { try { await R.kill().catch(() => {}); await R.remove(); } finally { removeDir(ghDir); } });
  const repo = makeRepo(R.home), origin = path.join(R.home, 'origin.git');
  sh(R.home, 'init', '-q', '--bare', origin);
  fs.writeFileSync(path.join(R.home, '.gitconfig'), '[url "' + origin + '"]\n\tinsteadOf = https://github.com/acme/widgets.git\n');
  sh(repo, 'remote', 'add', 'origin', 'https://github.com/acme/widgets.git');
  sh(repo, 'push', '-q', origin, 'HEAD:refs/heads/main');
  const answer = (pr) => writeAnswers(ghDir, JSON.stringify({ prs: { [PR]: Object.assign({ state: 'OPEN', mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', statusCheckRollup: GREEN }, pr) }, api: {} }));
  const ticket = (await R.call('POST', '/tickets', { title: 'Make a.txt say hello', body: 'Change a.txt.', repo })).body.ticket;
  const started = await R.call('POST', '/tickets/' + ticket.id + '/start', {});
  const task = started.body.task;
  const dev = (await R.call('GET', '/terminals')).body.terminals.find((x) => x.id === task.worker.terminal);
  const say = (event, extra?) => R.hook(Object.assign({ hook_event_name: event, session_id: dev.sessionId.slice(0, 12) }, extra));
  await until(async () => (await R.screen(dev.id)).includes('GOT['), 'the brief');
  await say('UserPromptSubmit');
  await say('Stop');
  await until(async () => (await R.call('GET', '/tasks/' + task.id)).body.task.briefed, 'the brief to be in');
  fs.writeFileSync(path.join(task.worktree, 'a.txt'), 'change\n');
  sh(task.worktree, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qam', 'change');
  pushHead(task.worktree, origin);
  const head = sh(task.worktree, 'rev-parse', 'HEAD');
  answer({ headRefOid: head });
  await say('PostToolUse', { pr_url: PR, cwd: task.worktree });
  await until(async () => (await R.call('GET', '/tasks/' + task.id)).body.task.pr === PR, 'the task to have its PR');
  assert.strictEqual((await R.call('POST', '/tasks/' + task.id + '/move', { to: 'in_review' })).status, 200);
  const state = async () => (await R.call('GET', '/tasks/' + task.id)).body.task.state;
  const jamsOf = async () => (await R.call('GET', '/jams')).body.jams.filter((j) => j.pr === PR);

  const setting = (await R.call('GET', '/settings')).body.settings.find((s) => s.name === 'doctor');
  assert.deepStrictEqual([setting.value, setting.def], [false, false]);
  assert.strictEqual((await R.call('POST', '/settings', { values: { doctor: true } }, { 'X-Office-Token': sessionToken(dev.sessionId) })).status, 403, 'a session cannot turn it on');
  await until(async () => (await state()) === 'in_review', 'the task to be in review');
  answer({ state: 'MERGED', headRefOid: head });
  await sleep(2500);
  assert.strictEqual(await state(), 'in_review', 'off: it does nothing');
  assert.deepStrictEqual(await jamsOf(), []);

  assert.strictEqual((await R.call('POST', '/settings', { values: { doctor: true } })).status, 200);
  await until(async () => (await state()) === 'done', 'the task to be marked done');
  const jam = (await jamsOf())[0];
  assert.deepStrictEqual([jam.kind, jam.by], ['merged-not-done', 'the relay']);
  assert.match(R.output(), /Doctor: PR #7 \(merged-not-done\)/);
});
