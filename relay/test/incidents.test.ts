// A rollback, a merged revert PR and main red for over an hour each log one jam and put one line on Needs you,
// however many times and by whatever path the room sees the same failure (relay/incidents.ts).
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-incidents-')));
process.env.RELAY_STATE_DIR = home;
process.env.RELAY_MAIN_CI_POLL_SECONDS = '1';
const test = require('node:test');
const assert = require('node:assert');
const door = require('./fake-module.ts').swappable('gh.ts');
const tasks = require('./fake-module.ts').swappable('tasks.ts');
const incidentsSwap = require('./fake-module.ts').swappable('incidents.ts');
const mainCi = require('../main-ci.ts');
const updates = require('../updates.ts');
const incidents = incidentsSwap;
const jams = require('../jams.ts');
const plan = require('../incident-plan.ts');
const { listOf } = require('../needs-you-plan.ts');

tasks.channels = () => ['c'];
tasks.list = () => [{ repo: '/nowhere/r', base: 'main', state: 'building' }];
const realNow = Date.now;
const run = (createdAt) => JSON.stringify([{ databaseId: 1, workflowName: 'CI', status: 'completed', conclusion: 'failure', url: 'https://example.test/run/1', headSha: 'a'.repeat(40), event: 'push', createdAt }]);
door.exec = async () => ({ stdout: run(new Date(realNow() - 20 * 60000).toISOString()) });
const SHA = 'a'.repeat(40), GOOD = 'b'.repeat(40);
const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', env: Object.assign({}, process.env, { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' }) }).trim();
const jamsOf = (kind) => jams.listOf('c').filter((j) => j.kind === kind);
const linesOf = (kind) => listOf({ incidents: incidents.needsOf('c', Date.now()) }).filter((i) => i.kind === 'incident' && new RegExp(kind === 'rollback' ? 'rolled back' : kind === 'revert' ? 'reverts' : 'Main has been red').test(i.line));

test('the plan words each failure and tells a long red from a short one', () => {
  assert.match(plan.lineOf({ kind: 'rollback', commit: SHA, pr: '12' }), /^The relay rolled back: aaaaaaa \(PR 12\) failed its health check\. A review of how it got through is under way\.$/);
  assert.match(plan.lineOf({ kind: 'revert', revert: '14', pr: '12', commit: SHA }), /^PR 14 reverts PR 12 \(aaaaaaa\)/);
  assert.match(plan.lineOf({ kind: 'main-red-long', minutes: 75, commit: SHA }), /^Main has been red for 75 minutes since aaaaaaa\./);
  const now = Date.parse('2026-12-03T12:00:00Z');
  const red = (since) => [{ repo: 'r', branch: 'main', sha: SHA, since, restoredAt: null }];
  assert.strictEqual(plan.longRed(red('2026-12-03T11:00:00Z'), 'r', 'main', now), null, 'exactly 60 minutes is not over 60');
  assert.strictEqual(plan.longRed(red('2026-12-03T10:59:00Z'), 'r', 'main', now).minutes, 61);
  assert.strictEqual(plan.longRed([Object.assign(red('2026-12-03T08:00:00Z')[0], { restoredAt: '2026-12-03T09:00:00Z' })], 'r', 'main', now), null, 'a red that ended');
});

test('a rollback seen by the Update record and again by the relay that came back is one incident', async () => {
  await updates.note(home, { startedAt: Date.now() - 60000, from: GOOD, to: SHA, result: 'rolled_back' });
  await updates.note(home, { startedAt: Date.now() - 60000, from: GOOD, to: SHA, result: 'rolled_back' });
  incidents.reportAll({ kind: 'rollback', id: SHA, commit: SHA, why: 'it did not answer /health', since: new Date().toISOString() });
  assert.strictEqual(jamsOf('rollback').length, 1);
  assert.strictEqual(linesOf('rollback').length, 1);
  assert.deepStrictEqual([jamsOf('rollback')[0].by, jamsOf('rollback')[0].fix.includes('aaaaaaa')], ['room', true]);
  assert.match(linesOf('rollback')[0].line, /review of how it got through is under way/);
});

test('a revert PR that merges is one incident, with the PR it reverts', async () => {
  const repo = path.join(home, 'repo');
  fs.mkdirSync(repo);
  sh(repo, 'init', '-q', '-b', 'main');
  const commit = (name) => { fs.writeFileSync(path.join(repo, name), name); sh(repo, 'add', name); sh(repo, 'commit', '-qm', name); };
  const merge = (n, branch) => { sh(repo, 'checkout', '-q', '-b', branch, 'main'); commit(branch.replace('/', '-')); sh(repo, 'checkout', '-q', 'main'); sh(repo, 'merge', '--no-ff', '-q', '-m', 'Merge pull request #' + n + ' from o/' + branch, branch); return sh(repo, 'rev-parse', 'HEAD'); };
  commit('start');
  const before = sh(repo, 'rev-parse', 'HEAD');
  const bad = merge(12, 'task/x');
  await updates.note(repo, { startedAt: Date.now() - 600000, from: before, to: bad, result: 'done' });
  assert.strictEqual(jamsOf('revert').length, 0, 'an ordinary PR is no failure');
  const back = merge(14, 'revert-12');
  await updates.note(repo, { startedAt: Date.now() - 60000, from: bad, to: back, result: 'done' });
  await updates.note(repo, { startedAt: Date.now() - 30000, from: before, to: back, result: 'done' });
  assert.strictEqual(jamsOf('revert').length, 1);
  assert.strictEqual(jamsOf('revert')[0].pr, '#12');
  assert.strictEqual(linesOf('revert').length, 1);
  assert.match(linesOf('revert')[0].line, new RegExp('^PR 14 reverts PR 12 \\(' + bad.slice(0, 7) + '\\)'));
});

test('main red for over 60 minutes is one incident, however often CI is asked', async () => {
  await mainCi.check('c', '/nowhere/r', 'main');
  assert.strictEqual(jamsOf('main-red-long').length, 0, 'red for 20 minutes is not long');
  try {
    Date.now = () => realNow() + 61 * 60000;
    await mainCi.poll();
    await mainCi.poll();
    await mainCi.check('c', '/nowhere/r', 'main');
  } finally { Date.now = realNow; }
  assert.strictEqual(jamsOf('main-red-long').length, 1);
  assert.strictEqual(linesOf('main-red-long').length, 1);
  assert.match(linesOf('main-red-long')[0].line, /^Main has been red for \d+ minutes since aaaaaaa\./);
});

test('an incident survives a restart without being raised again', () => {
  const saved = JSON.parse(fs.readFileSync(incidents.FILE, 'utf8'));
  assert.strictEqual(saved.c.length, 3, 'one for each kind');
  assert.strictEqual(incidents.report('c', { kind: 'rollback', id: SHA, commit: SHA }), null);
  assert.strictEqual(incidents.report('c', { kind: 'nonsense', id: 'x' }), null);
});

test('a revert with no PR number is one incident that says an earlier PR', async () => {
  const repo = path.join(home, 'repo-title');
  fs.mkdirSync(repo);
  sh(repo, 'init', '-q', '-b', 'main');
  const commit = (name, message = name) => { fs.writeFileSync(path.join(repo, name), name); sh(repo, 'add', name); sh(repo, 'commit', '-qm', message); };
  commit('start');
  const before = sh(repo, 'rev-parse', 'HEAD');
  commit('undo', 'Revert "Add a thing" (#41)');
  const back = sh(repo, 'rev-parse', 'HEAD');
  const entry = await updates.note(repo, { startedAt: realNow() - 60000, from: before, to: back, result: 'done' });
  assert.strictEqual(entry.prs[0].revert, true);
  const found = incidents.listOf('c').find((i) => i.kind === 'revert' && i.revert === '41');
  assert.strictEqual(found.pr, null);
  assert.match(found.line, /^PR 41 reverts an earlier PR, so that change failed\./);
  assert.doesNotMatch(found.line, /reverts PR /);
});

test('a rollback names a PR only when the failed commit is that PR\'s merge', async () => {
  const repo = path.join(home, 'repo-step');
  fs.mkdirSync(repo);
  sh(repo, 'init', '-q', '-b', 'main');
  const commit = (name) => { fs.writeFileSync(path.join(repo, name), name); sh(repo, 'add', name); sh(repo, 'commit', '-qm', name); return sh(repo, 'rev-parse', 'HEAD'); };
  const merge = (n, branch) => { sh(repo, 'checkout', '-q', '-b', branch, 'main'); commit(branch.replace('/', '-')); sh(repo, 'checkout', '-q', 'main'); sh(repo, 'merge', '--no-ff', '-q', '-m', 'Merge pull request #' + n + ' from o/' + branch, branch); return sh(repo, 'rev-parse', 'HEAD'); };
  commit('start');
  const before = sh(repo, 'rev-parse', 'HEAD');
  merge(30, 'task/one');
  const second = merge(31, 'task/two');
  const direct = commit('direct');
  const entry = await updates.note(repo, { startedAt: realNow() - 60000, from: before, to: direct, result: 'rolled_back' });
  assert.strictEqual(entry.prs[0].pr, 31, 'the first PR of the step is not the failed commit');
  assert.strictEqual(updates.prOf(direct), null);
  assert.strictEqual(incidents.listOf('c').find((i) => i.kind === 'rollback' && i.commit === direct).pr, null);
  const merged = await updates.note(repo, { startedAt: realNow() - 60000, from: before, to: second, result: 'rolled_back' });
  assert.strictEqual(merged.prs[0].pr, 31);
  assert.strictEqual(updates.prOf(second), '31');
  assert.strictEqual(incidents.listOf('c').find((i) => i.kind === 'rollback' && i.commit === second).pr, '31');
});

test('an incident write that throws does not lose the Update entry', async () => {
  const realReport = incidentsSwap.reportAll;
  const errors = [];
  const realError = console.error;
  incidentsSwap.reportAll = () => { throw new Error('disk full'); };
  console.error = (m) => errors.push(String(m));
  try {
    const entry = await updates.note(home, { startedAt: realNow() - 60000, from: GOOD, to: 'c'.repeat(40), result: 'rolled_back' });
    assert.ok(entry, 'the entry is still returned');
    assert.ok(updates.updatesList().some((u) => u.to === 'c'.repeat(40)));
  } finally { incidentsSwap.reportAll = realReport; console.error = realError; }
  assert.ok(errors.some((m) => /Could not raise an incident/.test(m)));
  assert.ok(!errors.some((m) => /Could not note the Update/.test(m)));
});

test('the same commit going red again after a restore is raised again', async () => {
  const first = jamsOf('main-red-long').length;
  const mark = (state, createdAt) => JSON.stringify([{ databaseId: 2, workflowName: 'CI', status: 'completed', conclusion: state, url: 'https://example.test/run/2', headSha: SHA, event: 'push', createdAt }]);
  try {
    Date.now = () => realNow() + 200 * 60000;
    door.exec = async () => ({ stdout: mark('success', new Date(realNow() + 150 * 60000).toISOString()) });
    await mainCi.poll();
    Date.now = () => realNow() + 300 * 60000;
    door.exec = async () => ({ stdout: mark('failure', new Date(realNow() + 210 * 60000).toISOString()) });
    await mainCi.poll();
    await mainCi.poll();
  } finally { Date.now = realNow; }
  assert.strictEqual(jamsOf('main-red-long').length, first + 1);
});
