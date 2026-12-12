// A hooked PR link starts a first review only when the PR's head is the task's branch, as it becomes
// the task's PR only then (757, after 718). A link from another branch or a fork starts no reviewer.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
const { relay, makeRepo, removeDir, until, writeAnswers } = require('./helpers.ts');

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const PR = (n) => 'https://github.com/acme/widgets/pull/' + n;

test('a review starts for a hooked link on the task\'s branch, not for one from another branch or a fork', async (t) => {
  const ghDir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-gh-'));
  const R = await relay({ GH_CMD: path.join(import.meta.dirname, 'fake-gh.ts'), FAKE_GH_DIR: ghDir, RELAY_REVIEW_RETRY_MS: '300' }, null, { autoReview: true });
  t.after(async () => { try { await R.stop(); } finally { removeDir(ghDir); } });
  const repo = makeRepo(R.home), origin = path.join(R.home, 'origin.git');
  sh(R.home, 'init', '-q', '--bare', origin);
  fs.writeFileSync(path.join(R.home, '.gitconfig'), '[url "' + origin + '"]\n\tinsteadOf = https://github.com/acme/widgets.git\n');
  sh(repo, 'remote', 'add', 'origin', 'https://github.com/acme/widgets.git');
  for (const n of [1, 2, 3]) sh(repo, 'push', '-q', origin, 'HEAD:refs/pull/' + n + '/head');
  const ticket = (await R.call('POST', '/tickets', { title: 'Make a.txt say hello', repo })).body.ticket;
  await R.call('POST', '/autopilot', { on: true, only: ticket.id });
  const x = await until(async () => (await R.call('GET', '/tasks')).body.tasks[0], 'the task');
  const terminals = async () => (await R.call('GET', '/terminals')).body.terminals;
  const dev = (await terminals()).find((y) => y.id === x.worker.terminal);
  writeAnswers(ghDir, JSON.stringify({ prs: {
    [PR(1)]: { headRefName: x.branch, isCrossRepository: false },
    [PR(2)]: { headRefName: 'task/other', isCrossRepository: false },
    [PR(3)]: { headRefName: x.branch, isCrossRepository: true },
  } }));
  const opens = (pr) => R.hook({ hook_event_name: 'PostToolUse', session_id: dev.sessionId.slice(0, 12), pr_url: pr, cwd: dev.cwd });
  const reviewersOf = async (pr) => (await terminals()).filter((y) => y.role === 'reviewer' && y.pr === pr);

  await opens(PR(2));
  await until(() => R.output().includes('No review of ' + PR(2)), 'the relay to say it left the link');
  await opens(PR(3));
  await until(() => R.output().includes('No review of ' + PR(3)), 'the relay to say it left the fork link');
  assert.deepStrictEqual(await reviewersOf(PR(2)), [], 'no reviewer for another branch');
  assert.deepStrictEqual(await reviewersOf(PR(3)), [], 'no reviewer for a fork');
  assert.strictEqual((await R.call('GET', '/reviews')).body.prs.find((y) => y.pr === PR(2) || y.pr === PR(3)), undefined, 'no review is queued or kept');

  await opens(PR(1));
  await until(async () => (await reviewersOf(PR(1)))[0], 'a review of the link on the task\'s branch');
});
