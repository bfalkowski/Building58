// Autopilot with the merge rung does not merge a PR in the relay's own repo that changes the room's setup
// (relay/setup-files.ts), such as package.json: it hands it to the person. It still merges one that changes the
// rest of the relay's code, such as relay/worker.ts.
// A pass that runs before the reviewer's verdict lands hands the task over with "Waiting for its review." first, so
// the test waits for the note that comes once the verdict is in, not for the first hand-over.
// Through a real relay with a fake claude and a fake gh, where the relay's folder is the repo of PR 7, as in
// relay/test/autopilot-stuck.test.ts.
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import { pushHead, relay, makeRepo, removeDir, until, sessionToken, writeAnswers } from './helpers.ts';

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const commit = (cwd, file, text, message) => {
  fs.mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
  fs.writeFileSync(path.join(cwd, file), text);
  sh(cwd, 'add', file);
  sh(cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', message);
};
const PR = 'https://github.com/acme/widgets/pull/7';
const GREEN = [{ name: 'pipeline', status: 'COMPLETED', conclusion: 'SUCCESS' }];

async function mergeAsked(t, file) {
  const gh = fs.mkdtempSync(path.join(os.tmpdir(), 'office-gh-'));
  const R0 = await relay({});
  const home = R0.home;
  await R0.kill();
  const src = makeRepo(home, 'src'), relayOrigin = path.join(home, 'relay-origin.git'), dir = path.join(home, 'relay-folder');
  commit(src, 'relay/worker.ts', '1\n', 'relay file');
  sh(home, 'clone', '-q', '--bare', src, relayOrigin); sh(home, 'clone', '-q', relayOrigin, dir); sh(src, 'remote', 'add', 'origin', relayOrigin);
  fs.writeFileSync(path.join(home, '.gitconfig'), '[url "' + relayOrigin + '"]\n\tinsteadOf = https://github.com/acme/widgets.git\n');
  sh(dir, 'remote', 'set-url', 'origin', 'https://github.com/acme/widgets.git');
  const R = await relay({ RELAY_UPDATE_DIR: dir, GH_CMD: path.join(import.meta.dirname, 'fake-gh.ts'), FAKE_GH_DIR: gh, RELAY_AUTOPILOT_TICK_MS: '300', RELAY_REVIEW_GRACE_MS: '200' }, home, { autoReview: true });
  t.after(async () => { try { await R.kill(); await R.remove(); } finally { removeDir(gh); } });
  await R.call('POST', '/reviews', { auto: true });
  const say = (sessionId, event, extra?) => R.hook(Object.assign({ hook_event_name: event, session_id: sessionId.slice(0, 12) }, extra));
  const ticket = (await R.call('POST', '/tickets', { title: 'Change ' + file, repo: dir })).body.ticket;
  await R.call('POST', '/autopilot', { on: true, only: ticket.id });
  const task = await until(async () => (await R.call('GET', '/tasks')).body.tasks.find((x) => x.ticket === ticket.id), 'Autopilot to start the ticket');
  assert.strictEqual(task.repo, dir, 'the task is in the relay\'s own repo');

  commit(task.worktree, file, 'changed\n', 'change ' + file);
  pushHead(task.worktree, relayOrigin);
  sh(task.worktree, 'update-ref', 'refs/remotes/origin/pr', 'HEAD');
  const head = sh(task.worktree, 'rev-parse', 'HEAD');
  writeAnswers(gh, JSON.stringify({ prs: { [PR]: { state: 'OPEN', headRefOid: head, mergeStateStatus: 'CLEAN', statusCheckRollup: GREEN } }, api: { 'repos/acme/widgets/pulls/7/files': [{ filename: file }] } }));
  await say(task.owner.sessionId, 'UserPromptSubmit');
  await say(task.owner.sessionId, 'PostToolUse', { pr_url: PR, cwd: task.worktree });
  await say(task.owner.sessionId, 'Stop');
  const r = await until(async () => (await R.call('GET', '/terminals')).body.terminals.find((x) => x.role === 'reviewer' && x.pr === PR), 'a reviewer');
  const token = { 'X-Office-Token': await until(() => { try { return sessionToken(r.sessionId); } catch (e) { return null; } }, 'its token') };
  assert.strictEqual((await R.call('POST', '/autopilot/verdict', { kind: 'merge' }, token)).status, 200);
  await say(r.sessionId, 'UserPromptSubmit');
  await say(r.sessionId, 'PostToolUse', { tool_name: 'Bash', posted: { pr: 7, repo: 'acme/widgets', kind: 'comment', url: PR + '#issuecomment-1' } });
  await say(r.sessionId, 'Stop');
  const merged = () => { try { return fs.readFileSync(path.join(gh, 'merged.log'), 'utf8'); } catch (e) { return ''; } };
  return { R, task, head, merged };
}

test('Autopilot with the merge rung does not merge a PR that changes package.json: the person merges it', async (t) => {
  const { R, task, merged } = await mergeAsked(t, 'package.json');
  const last = async () => { const x = (await R.call('GET', '/tasks/' + task.id)).body.task; return x.state === 'waiting_on_you' ? x.history.slice(-1)[0].note : ''; };
  await until(async () => /^Autopilot: Ready for your merge/.test(await last()), 'the task to wait on the person, ready for the merge');
  assert.strictEqual(merged(), '', 'Autopilot did not merge it');
  const run = (await R.call('GET', '/autopilot')).body.runs.recent.find((y) => y.task === task.id);
  assert.strictEqual(run.handed && run.handed.reason, 'protected-file');
});

test('Autopilot with the merge rung merges a PR in the relay\'s own repo that changes the relay\'s code by itself', async (t) => {
  const { head, merged } = await mergeAsked(t, 'relay/worker.ts');
  await until(() => merged().includes(PR + ' --merge --match-head-commit ' + head), 'Autopilot to merge it');
});
