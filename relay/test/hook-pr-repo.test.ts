// A hook's PR link becomes a task's PR only when its owner and repo are one of the task repo's GitHub
// remotes. A test that runs gh pr create against a fake gh, inside the Dev's session, prints
// https://github.com/acme/widgets/pull/7, and that is not the task's PR (T-266).
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import test from 'node:test';
import assert from 'node:assert';

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-hook-pr-repo-')));
Object.assign(process.env, {
  RELAY_TASKS_FILE: path.join(home, 'tasks.json'), RELAY_TICKET_HISTORY_FILE: path.join(home, 'ticket-history.json'), RELAY_DELIVERIES_FILE: path.join(home, 'deliveries.json'),
  RELAY_SETTINGS_FILE: path.join(home, 'settings.json'), RELAY_REVIEW_POLL_SECONDS: '0',
});
const git = (cwd, ...a) => execFileSync('git', a, { cwd, stdio: 'pipe' });
const repoWith = (name, ...remotes) => {
  const dir = path.join(home, name);
  fs.mkdirSync(dir);
  git(dir, 'init', '-q');
  remotes.forEach((url, i) => git(dir, 'remote', 'add', i ? 'upstream' : 'origin', url));
  return dir;
};
const task = (id, repo) => ({ id, title: 'Work', state: 'building', pr: null, repo, owner: { terminal: 't-' + id, sessionId: 'session-' + id }, history: [] });
const tasksOf = [
  task('aaaaaa', repoWith('a', 'git@github.com:bfalkowski/Building58.git')),
  task('bbbbbb', repoWith('b', 'https://github.com/other/thing.git', 'https://github.com/bfalkowski/Building58')),
  task('cccccc', repoWith('c')),
  task('dddddd', repoWith('d', 'widgets-mirror:main')),
  task('eeeeee', path.join(home, 'gone')),
  task('ffffff', repoWith('f', 'git@work-gh:bfalkowski/Building58.git')),
  task('gggggg', repoWith('g', 'git@github.com:bfalkowski/Building58.git')),
];
const fakeSsh = path.join(home, 'ssh');
fs.writeFileSync(fakeSsh, '#!/bin/sh\necho "hostname github.com"\n', { mode: 0o755 });
process.env.RELAY_SSH_CMD = fakeSsh;
git(tasksOf[3].repo, 'config', 'url.https://github.com/bfalkowski/Building58.git.insteadOf', 'widgets-mirror:main');
fs.writeFileSync(process.env.RELAY_TASKS_FILE, JSON.stringify({ test: tasksOf }));
const tasks = require('../tasks.ts');
const logged = [];
tasks.begin({ log: (m) => logged.push(m) });
const REAL = 'https://github.com/bfalkowski/Building58/pull/320';
const FAKE = 'https://github.com/acme/widgets/pull/7';
const prOf = (id) => tasks.list('test').find((t) => t.id === id).pr;
const hook = (id, pr) => tasks.noteHook('test', { session_id: 'session-' + id, pr_url: pr });

test('a PR of another repo is not the task\'s PR', async () => {
  await hook('aaaaaa', FAKE);
  assert.strictEqual(prOf('aaaaaa'), null);
});

test('a PR of the task\'s repo is recorded, by any of its remotes and in any case', async () => {
  const shouted = 'https://github.com/BFALKOWSKI/building58/pull/321';
  await hook('aaaaaa', shouted);
  assert.strictEqual(prOf('aaaaaa'), shouted);
  await hook('bbbbbb', REAL);
  assert.strictEqual(prOf('bbbbbb'), REAL);
});

test('a repo with no GitHub remote cannot tell, so the link is recorded', async () => {
  await hook('cccccc', FAKE);
  assert.strictEqual(prOf('cccccc'), FAKE);
});

test('a remote that git rewrites to a GitHub URL counts as that repo', async () => {
  await hook('dddddd', FAKE);
  assert.strictEqual(prOf('dddddd'), null);
  await hook('dddddd', REAL);
  assert.strictEqual(prOf('dddddd'), REAL);
});

test('a task repo folder that is gone cannot tell, so the link is recorded', async () => {
  await hook('eeeeee', FAKE);
  assert.strictEqual(prOf('eeeeee'), FAKE);
});

test('a remote on an SSH host alias that ssh resolves to github.com counts as that repo', async () => {
  await hook('ffffff', FAKE);
  assert.strictEqual(prOf('ffffff'), null);
  await hook('ffffff', REAL);
  assert.strictEqual(prOf('ffffff'), REAL);
});

test('a dropped link is logged once, and a repeat of it does not run git again', async () => {
  const before = logged.length;
  await hook('gggggg', FAKE);
  assert.strictEqual(prOf('gggggg'), null);
  assert.strictEqual(logged.length, before + 1);
  assert.match(logged[before], /Dropped the link .*acme\/widgets\/pull\/7/);
  fs.rmSync(path.join(tasksOf[6].repo, '.git'), { recursive: true });
  await hook('gggggg', FAKE);
  assert.strictEqual(prOf('gggggg'), null);
  assert.strictEqual(logged.length, before + 1);
});

test('the check does not block the event loop', async () => {
  let ticks = 0;
  const timer = setInterval(() => { ticks++; }, 1);
  await hook('aaaaaa', 'https://github.com/acme/widgets/pull/8');
  clearInterval(timer);
  assert.ok(ticks > 0);
});
