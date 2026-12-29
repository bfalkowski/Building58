// The PR watch opens the PR of a task whose Dev ended its turn with the branch pushed and no PR (relay/pr-watch.ts, relay/pr-open.ts), through a
// real relay, a fake claude and a fake gh: one gh pr create from the Dev's body file, and the task holds the link, so no second PR follows.
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import { relay, makeRepo, removeDir, until, writeAnswers } from './helpers.ts';

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

const OPENS = 'the watch opens the PR of a task whose idle Dev pushed its branch and made none, and links it';
async function opensPr(t, denial) {
  const ghDir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-gh-'));
  const R = await relay({ GH_CMD: path.join(import.meta.dirname, 'fake-gh.ts'), FAKE_GH_DIR: ghDir, RELAY_PR_WATCH_SECONDS: '1', RELAY_PR_OPEN_IDLE_MS: '0', RELAY_RESUME: '1' }, undefined, { autoReview: true });
  t.after(async () => { try { await R.kill().catch(() => {}); await R.remove(); } finally { removeDir(ghDir); } });
  writeAnswers(ghDir, '{}');
  const repo = makeRepo(R.home), origin = path.join(R.home, 'origin.git');
  sh(R.home, 'init', '-q', '--bare', origin);
  sh(repo, 'remote', 'add', 'origin', 'https://github.com/acme/widgets.git');
  sh(repo, 'push', '-q', origin, 'HEAD:refs/heads/main');
  const ticket = (await R.call('POST', '/tickets', { title: 'Make a.txt say hello', body: 'Change a.txt.', repo })).body.ticket;
  const task = (await R.call('POST', '/tickets/' + ticket.id + '/start', {})).body.task;
  const dev = (await R.call('GET', '/terminals')).body.terminals.find((x) => x.id === task.worker.terminal);
  const say = (event) => R.hook({ hook_event_name: event, session_id: dev.sessionId.slice(0, 12) });
  await until(async () => (await R.screen(dev.id)).includes('GOT['), 'the brief');
  await say('UserPromptSubmit');
  if (denial) await R.hook({ hook_event_name: 'PermissionDenied', session_id: dev.sessionId.slice(0, 12), denied: { tool: 'Bash', command: denial, reason: 'Auto mode denied the call.' } });
  await say('Stop');
  await until(async () => (await R.call('GET', '/tasks/' + task.id)).body.task.briefed, 'the brief to be in');
  fs.writeFileSync(path.join(task.worktree, 'a.txt'), 'change\n');
  sh(task.worktree, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qam', 'change');
  fs.writeFileSync(path.join(task.worktree, '.pr-body.md'), 'Written with the Write tool.\n');
  const created = () => { const f = path.join(ghDir, 'created.log'); return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n---\n').filter(Boolean) : []; };
  assert.strictEqual(created().length, 0, 'an unpushed branch has no PR');
  assert.strictEqual((await R.call('POST', '/settings', { values: { prWatch: true } })).status, 200);
  sh(task.worktree, 'push', '-q', origin, 'HEAD:refs/heads/' + task.branch);
  sh(task.worktree, 'update-ref', 'refs/remotes/origin/' + task.branch, 'HEAD');
  await until(() => created().length === 1, 'the relay to open the PR');
  assert.ok(created()[0].includes('Written with the Write tool.') && created()[0].includes('--title ' + ticket.id + ': Make a.txt say hello'));
  await until(async () => (await R.call('GET', '/tasks/' + task.id)).body.task.pr === 'https://github.com/acme/widgets/pull/101', 'the task to hold the PR link');
  assert.strictEqual(created().length, 1, 'the linked task gets no second PR');
  return (await R.call('GET', '/jams')).body.jams.filter((j) => j.kind === 'pr-create-refused');
}

test(OPENS + ', and logs no refused-create jam', async (t) => {
  assert.deepStrictEqual(await opensPr(t, null), []);
});

test(OPENS + ', and logs a pr-create-refused jam when auto mode refused its gh pr create', async (t) => {
  const jams = await opensPr(t, 'gh pr create --title x --body-file .pr-body.md');
  assert.strictEqual(jams.length, 1);
  assert.strictEqual(jams[0].by, 'the relay');
  assert.ok(jams[0].pr.endsWith('/pull/101'));
});

test(OPENS + ', and logs no refused-create jam when auto mode refused another command', async (t) => {
  assert.deepStrictEqual(await opensPr(t, 'git push --force'), []);
});
