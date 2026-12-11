// A hook's PR link becomes a task's PR only when the PR's head is the task's branch. A second gh pr create
// from another branch, or a link to someone else's PR that the session prints, is left to findPrs (718).
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import test from 'node:test';
import assert from 'node:assert';

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-hook-pr-branch-')));
const ghDir = path.join(home, 'gh');
fs.mkdirSync(ghDir);
Object.assign(process.env, {
  RELAY_TASKS_FILE: path.join(home, 'tasks.json'), RELAY_TICKET_HISTORY_FILE: path.join(home, 'ticket-history.json'), RELAY_DELIVERIES_FILE: path.join(home, 'deliveries.json'),
  RELAY_SETTINGS_FILE: path.join(home, 'settings.json'), RELAY_REVIEW_POLL_SECONDS: '0', GH_CMD: path.join(import.meta.dirname, 'fake-gh.js'), FAKE_GH_DIR: ghDir, RELAY_GH_BUDGET: 'off',
});
const repo = path.join(home, 'repo');
fs.mkdirSync(repo);
execFileSync('git', ['init', '-q'], { cwd: repo });
const task = (id) => ({ id, title: 'Work', state: 'building', pr: null, repo, branch: 'task/mine', owner: { terminal: 't-' + id, sessionId: 'session-' + id }, history: [] });
fs.writeFileSync(process.env.RELAY_TASKS_FILE, JSON.stringify({ test: [task('aaaaaa'), task('bbbbbb'), task('cccccc'), task('dddddd'), task('eeeeee'), task('ffffff')] }));
const tasks = require('../tasks.ts');
const { writeAnswers } = require('./helpers.js');
const link = (n) => 'https://github.com/o/r/pull/' + n;
writeAnswers(ghDir, JSON.stringify({ prs: {
  [link(1)]: { headRefName: 'task/mine', isCrossRepository: false },
  [link(2)]: { headRefName: 'task/other', isCrossRepository: false },
  [link(3)]: { headRefName: 'task/mine', isCrossRepository: true },
  [link(5)]: { headRefName: 'task/mine', isCrossRepository: false },
  [link(7)]: { headRefName: 'task/mine', isCrossRepository: false },
  [link(6)]: { headRefName: 'task/mine', isCrossRepository: false },
} }));
const prOf = (id) => tasks.list('test').find((t) => t.id === id).pr;
const hook = (id, pr) => tasks.noteHook('test', { session_id: 'session-' + id, pr_url: pr });

test('a PR whose head is the task\'s branch is recorded', async () => {
  await hook('aaaaaa', link(1));
  assert.strictEqual(prOf('aaaaaa'), link(1));
});

test('a PR from another branch does not change task.pr', async () => {
  await hook('bbbbbb', link(2));
  assert.strictEqual(prOf('bbbbbb'), null);
});

test('a PR from a fork with the same branch name is not recorded', async () => {
  await hook('cccccc', link(3));
  assert.strictEqual(prOf('cccccc'), null);
});

test('a PR that gh cannot read cannot be told apart, so the link is recorded', async () => {
  await hook('dddddd', link(4));
  assert.strictEqual(prOf('dddddd'), link(4));
});

test('two links in a row, both on the branch, end on the second', async () => {
  await Promise.all([hook('eeeeee', link(5)), hook('eeeeee', link(6))]);
  assert.strictEqual(prOf('eeeeee'), link(6));
  assert.deepStrictEqual(tasks.list('test').find((t) => t.id === 'eeeeee').history.filter((h) => h.type === 'pr').map((h) => h.pr), [link(5), link(6)]);
});

test('a failure while taking a link does not reject the hook', async () => {
  const boom = () => { throw new Error('listener failed'); };
  tasks.events.on('pr', boom);
  try {
    await assert.doesNotReject(hook('ffffff', link(7)));
  } finally { tasks.events.off('pr', boom); }
});
