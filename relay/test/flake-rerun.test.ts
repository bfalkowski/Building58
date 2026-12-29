// T-500: a PR red only on a known flaky test gets one rerun by the relay, a note on the flaky ticket and a flake-blocks
// jam. A second red on the same head is not rerun: it goes to Needs you, or to a shared failure channel while the
// Lead may unstick the board. Through a real relay with a fake `claude` and a fake `gh` (relay/flake.ts,
// relay/flake-plan.ts).
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
const { relay, makeRepo, removeDir, until, writeAnswers } = require('./helpers.ts');
const plan = require('../flake-plan.ts');
const { heldBy } = require('../held-words.ts');

const url = (n) => 'https://github.com/acme/widgets/pull/' + n;
const run = (n) => 'https://github.com/acme/widgets/actions/runs/' + n + '/job/1';
const failed = (name, id) => ({ __typename: 'CheckRun', name, status: 'COMPLETED', conclusion: 'FAILURE', detailsUrl: run(id) });
const RUNNING = { __typename: 'CheckRun', name: 'browser', status: 'IN_PROGRESS', conclusion: '' };
const TEST = 'the trailer\'s ping pong cue clears a game already going';
const LOG = (file) => '✖ ' + TEST + ' (30001.2ms)\n    at ' + file + ':40:3\n';

test('testsOf reads the failing tests and files of a job log, spec and TAP', () => {
  const spec = plan.testsOf(LOG('relay/test/browser/pingpong.test.ts') + '✔ a test that passed (5ms)\n');
  assert.deepStrictEqual(spec, { names: [TEST], files: ['pingpong.test.ts'] });
  const tap = plan.testsOf('not ok 3 - ' + TEST + '\nnot ok 4 - tests\n');
  assert.deepStrictEqual(tap.names, [TEST]);
  assert.deepStrictEqual(plan.testsOf(''), { names: [], files: [] });
});

test('knownBy needs an open ticket that names the failing test, as a flaky one or in its title', () => {
  const tests = { names: [TEST], files: ['pingpong.test.ts'] };
  const flaky = { id: '368', status: 'ready', labels: ['flaky'], title: 'Ping pong flake', body: 'The test "' + TEST + '" times out.' };
  assert.strictEqual(plan.knownBy([flaky], tests).id, '368');
  assert.strictEqual(plan.knownBy([Object.assign({}, flaky, { status: 'done' })], tests), null, 'a closed ticket owns no flake');
  assert.strictEqual(plan.knownBy([Object.assign({}, flaky, { labels: [], body: 'mentions ' + TEST })], tests), null, 'a body alone, on a ticket that is not flaky, does not count');
  assert.strictEqual(plan.knownBy([{ id: '413', status: 'ready', title: 'pingpong.test.ts fails in the browser job', body: '' }], tests).id, '413', 'its title names the file');
  assert.strictEqual(plan.knownBy([flaky], { names: [TEST, 'another test that fails'], files: [] }), null, 'every failing test must be known');
  assert.strictEqual(plan.knownBy([flaky], { names: [], files: [] }), null);
});

test('a .test.ts file is read from a log, and a ticket that names its .js name still owns it', () => {
  const spec = plan.testsOf('✖ relay/test/browser/pingpong.test.ts\n' + LOG('relay/test/browser/pingpong.test.ts'));
  assert.deepStrictEqual(spec, { names: [TEST], files: ['pingpong.test.ts'] }, 'the file is a file, not a test name');
  const tests = { names: [TEST], files: ['pingpong.test.ts'] };
  assert.strictEqual(plan.knownBy([{ id: '413', status: 'ready', title: 'pingpong.test.ts fails in the browser job', body: '' }], tests).id, '413', 'a ticket filed before the move to .ts');
  assert.strictEqual(plan.knownBy([{ id: '414', status: 'ready', title: 'pingpong.test.ts fails', body: '' }], { names: [TEST], files: ['pingpong.test.ts'] }).id, '414');
  assert.strictEqual(plan.knownBy([{ id: '415', status: 'ready', title: 'trailer.test.ts fails in the browser job', body: '' }], tests), null, 'a ticket for another file does not own it');
});

test('a timeout log that names a file and no test is known by the ticket that names the file', () => {
  const tests = plan.testsOf('Error: test timed out after 30000ms\n    at relay/test/browser/pingpong.test.ts:40:3\n');
  assert.deepStrictEqual(tests, { names: [], files: ['pingpong.test.ts'] });
  const flaky = { id: '9', status: 'triage', kind: 'flaky', title: 'pingpong.test.ts times out', body: '' };
  assert.strictEqual(plan.knownBy([flaky], tests).id, '9');
  assert.strictEqual(plan.knownBy([{ id: '8', status: 'ready', title: 'other.test.ts', body: '' }], tests), null);
  assert.strictEqual(plan.changesFlake(flaky, ['relay/test/browser/pingpong.test.ts']), true);
  assert.strictEqual(plan.changesFlake(flaky, ['relay/flake.ts', 'relay/test/other.test.ts']), false);
});

test('heldBy says which checks hold the review', () => {
  assert.strictEqual(heldBy(['browser']), 'held: check browser failed');
  assert.strictEqual(heldBy(['browser', 'lint', 'browser']), 'held: checks browser and lint failed');
  assert.strictEqual(heldBy([]), null);
});

test('Autopilot and the Floor say what holds the review', () => {
  const autopilot = require('../autopilot-plan.ts'), { deskOf } = require('../desk.ts');
  const pr = { state: 'OPEN', headRefOid: 'a'.repeat(40), mergeStateStatus: 'BLOCKED', statusCheckRollup: [failed('browser', 1)] };
  assert.strictEqual(autopilot.forReviewed(pr, null, 0, 3, false, undefined, null).why, 'held: check browser failed.');
  assert.strictEqual(autopilot.forReviewed(Object.assign({}, pr, { statusCheckRollup: [RUNNING] }), null, 0, 3, false, undefined, null).why, autopilot.WAITS_FOR_REVIEW);
  const t = { id: 't1', role: 'Dev', state: 'idle', hooked: true, lastActAt: Date.now(), cwd: '/x' };
  const task = { id: 'k1', state: 'in_review', pr: url(31), ticket: '31', title: 'x' };
  const desk = deskOf({ t, role: 'Dev', task, now: Date.now(), work: { pr: url(31) }, pipeline: { state: 'red' }, failed: ['browser'], review: { count: 0, held: true }, verdict: { safe: false, canStop: false, reason: 'x' } });
  assert.strictEqual(desk.review, 'held: check browser failed');
});

const red = (head, extra?) => Object.assign({ open: true, head, state: 'red', failed: [{ name: 'browser' }] }, extra);

test('decide: a red head is checked once, a second red after a not-red run is the second, a new head starts over', () => {
  const rec = { head: 'a', seenNotRed: false, second: false };
  assert.deepStrictEqual(plan.decide({ p: red('a'), rec: undefined }), { act: 'check' });
  assert.deepStrictEqual(plan.decide({ p: red('a'), rec }), { act: 'wait' }, 'rerun and nothing new shows yet');
  assert.deepStrictEqual(plan.decide({ p: red('a', { state: 'running' }), rec }), { act: 'mark' });
  assert.deepStrictEqual(plan.decide({ p: red('a'), rec: Object.assign({}, rec, { seenNotRed: true }) }), { act: 'second' });
  assert.deepStrictEqual(plan.decide({ p: red('b'), rec }), { act: 'forget' }, 'a new head gets its own rerun');
  assert.deepStrictEqual(plan.decide({ p: red('a'), rec: Object.assign({}, rec, { refused: true, seenNotRed: true }) }), { act: 'tell' }, 'a refused rerun is not tried again, and its red head is told to the Dev');
});

test('decide: nothing to do for a PR that is not red, closed or has no head', () => {
  assert.deepStrictEqual(plan.decide({ p: red('a', { state: 'green' }), rec: undefined }), { act: 'wait' });
  assert.deepStrictEqual(plan.decide({ p: red('a', { failed: [] }), rec: undefined }), { act: 'tell' }, 'red with no failed check named has no rerun, so its Dev is told');
  assert.deepStrictEqual(plan.decide({ p: undefined, rec: undefined }), { act: 'wait' });
  assert.deepStrictEqual(plan.decide({ p: red('a', { open: false }), rec: { head: 'a' } }), { act: 'forget' });
  assert.deepStrictEqual(plan.decide({ p: red(''), rec: { head: 'a' } }), { act: 'forget' });
});

test('red on a test no flaky ticket names is known by none, so it is not rerun', () => {
  const flaky = { id: '368', status: 'ready', labels: ['flaky'], title: 'Ping pong flake', body: 'The test "' + TEST + '" times out.' };
  assert.strictEqual(plan.knownBy([flaky], plan.testsOf('✖ some other test that fails (10ms)\n')), null);
  assert.strictEqual(plan.knownBy([flaky], plan.testsOf(LOG('relay/test/browser/pingpong.test.ts'))).id, '368');
});

test('ownFailure: a PR that changes the failing test file owns the failure, one that does not does not', () => {
  const tests = { names: [TEST], files: ['pingpong.test.ts'] };
  assert.strictEqual(plan.ownFailure(tests, ['relay/test/browser/pingpong.test.ts']), true);
  assert.strictEqual(plan.ownFailure(tests, ['docs/openapi.json', 'relay/flake.ts']), false);
  assert.strictEqual(plan.ownFailure({ names: [TEST], files: [] }, ['relay/test/browser/pingpong.test.ts']), false, 'a log that names no file');
});

test('a PR red only on a known flake is rerun once, noted and logged, a second red goes to Needs you or the failure channel, and a refused rerun is tried once', async (t) => {
  const gh = fs.mkdtempSync(path.join(os.tmpdir(), 'office-gh-'));
  const R = await relay({ RELAY_WIP_LIMIT: '8', RELAY_REVIEW_GRACE_MS: '600000', RELAY_CHAT_POLL_SECONDS: '1', RELAY_PIPELINE_POLL_SECONDS: '1', GH_CMD: path.join(import.meta.dirname, 'fake-gh.ts'), FAKE_GH_DIR: gh });
  t.after(async () => { try { await R.kill().catch(() => {}); await R.remove(); } finally { removeDir(gh); } });
  const repo = makeRepo(R.home), origin = path.join(R.home, 'origin.git');
  const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t'].concat(args), { cwd, encoding: 'utf8' }).trim();
  git(R.home, 'init', '-q', '--bare', origin);
  git(repo, 'config', 'url.' + origin + '.insteadOf', 'https://github.com/acme/widgets.git');
  git(repo, 'remote', 'add', 'origin', 'https://github.com/acme/widgets.git');
  git(repo, 'push', '-q', 'origin', 'main');
  await R.call('POST', '/reviews', { auto: false });
  const logs = {}, files = {};
  const answers = (prs) => writeAnswers(gh, JSON.stringify({ prs, logs, api: files, failRerun: { 4: 'HTTP 403: Resource not accessible by integration' } }));
  const pr = (n, checks, head) => ({ [url(n)]: { state: 'OPEN', headRefOid: head, statusCheckRollup: checks } });
  const ticket = (await R.call('POST', '/tickets', { title: 'Unrelated change', body: 'Do it.', repo })).body.ticket;
  const task = (await R.call('POST', '/tickets/' + ticket.id + '/start', {})).body.task;
  await until(async () => (await R.screen(task.owner.terminal)).includes('fake claude'), 'the Dev session to start');
  await R.hook({ session_id: task.owner.sessionId.slice(0, 12), hook_event_name: 'PostToolUse', tool_name: 'Bash', pr_url: url(1) });
  await until(async () => (await R.call('GET', '/tasks/' + task.id)).body.task.pr === url(1), 'the PR link');
  const flaky = (await R.call('POST', '/tickets', { title: 'pingpong.test.ts fails in the browser job on a PR that does not touch office/', body: 'The test "' + TEST + '" times out.', repo, labels: ['flaky'] })).body.ticket;
  files['repos/acme/widgets/pulls/1/files'] = [{ filename: 'docs/openapi.json' }];
  logs['1'] = LOG('relay/test/browser/pingpong.test.ts');
  const reruns = () => (fs.existsSync(path.join(gh, 'rerun.log')) ? fs.readFileSync(path.join(gh, 'rerun.log'), 'utf8').split('\n').filter(Boolean) : []);
  const needs = async () => (await R.call('GET', '/needs-you')).body.items.filter((i) => i.kind === 'flake');
  const notes = async () => (await R.call('GET', '/tickets/' + flaky.id)).body.ticket.notes || [];
  const swept = () => R.settled('flake:sweep', { fresh: true });

  await t.test('red only on the known flake is rerun once, noted on the flaky ticket, and logged as a jam', async () => {
    answers(pr(1, [failed('browser', 1)], 'b'.repeat(40)));
    await until(() => reruns().length === 1, 'the rerun');
    assert.strictEqual(reruns()[0], '1 --failed -R acme/widgets');
    await until(async () => (await notes()).length === 1, 'the note');
    assert.strictEqual((await notes())[0].by, 'the relay');
    assert.match((await notes())[0].text, /PR #1 went red on bbbbbbb only on this known flake: check browser/);
    const jam = (await R.call('GET', '/jams')).body.jams.find((j) => j.kind === 'flake-blocks');
    assert.deepStrictEqual([jam.pr, jam.ticket, jam.by], [url(1), flaky.id, 'the relay']);
    await swept(); await swept();
    assert.strictEqual(reruns().length, 1, 'not again on the next looks');
    assert.deepStrictEqual(await needs(), [], 'nothing for the person yet');
  });

  await t.test('a second red on the same head is not rerun, and goes to Needs you', async () => {
    const seen = R.settled('flake:seen-not-red', { fresh: true });
    answers(pr(1, [RUNNING], 'b'.repeat(40)));
    await seen;
    answers(pr(1, [failed('browser', 1)], 'b'.repeat(40)));
    await until(async () => (await needs()).length === 1, 'the Needs you item');
    assert.strictEqual((await needs())[0].pr, url(1));
    assert.match((await needs())[0].line, /^Look at PR #1: the check browser failed again on the same commit after the relay reran it once, so it does not rerun it again\. It matches the known flake on ticket /);
    await swept(); await swept();
    assert.strictEqual(reruns().length, 1, 'no second rerun');
    assert.strictEqual((await notes()).length, 2, 'the failure is noted too');
  });

  await t.test('a new head gets its own single rerun', async () => {
    answers(pr(1, [failed('browser', 1)], 'c'.repeat(40)));
    await until(() => reruns().length === 2, 'the rerun of the new head');
    assert.deepStrictEqual(await needs(), []);
  });

  await t.test('with Let the Lead unstick the board on, a second red opens the shared failure channel', async () => {
    assert.strictEqual((await R.call('POST', '/settings', { values: { leadUnstick: true } })).status, 200);
    const seen = R.settled('flake:seen-not-red', { fresh: true });
    answers(pr(1, [RUNNING], 'c'.repeat(40)));
    await seen;
    answers(pr(1, [failed('browser', 1)], 'c'.repeat(40)));
    await until(async () => (await R.call('GET', '/chat')).body.rooms.some((r) => r.name === 'failure-browser'), 'the failure channel');
    assert.strictEqual(reruns().length, 2, 'no third rerun');
    assert.deepStrictEqual(await needs(), [], 'it is in the channel, not on Needs you');
  });

  await t.test('a rerun gh refuses is tried once, not on the next looks', async () => {
    const dev = (await R.call('POST', '/tickets', { title: 'A rerun gh refuses', body: 'Do it.', repo })).body.ticket;
    const other = (await R.call('POST', '/tickets/' + dev.id + '/start', {})).body.task;
    await until(async () => (await R.screen(other.owner.terminal)).includes('fake claude'), 'the Dev session to start');
    await R.hook({ session_id: other.owner.sessionId.slice(0, 12), hook_event_name: 'PostToolUse', tool_name: 'Bash', pr_url: url(4) });
    await until(async () => (await R.call('GET', '/tasks/' + other.id)).body.task.pr === url(4), 'the PR link');
    files['repos/acme/widgets/pulls/4/files'] = [{ filename: 'docs/openapi.json' }];
    logs['4'] = LOG('relay/test/browser/pingpong.test.ts');
    answers(Object.assign(pr(1, [RUNNING], 'c'.repeat(40)), pr(4, [failed('browser', 4)], 'd'.repeat(40))));
    const tries = () => (fs.existsSync(path.join(gh, 'calls.log')) ? fs.readFileSync(path.join(gh, 'calls.log'), 'utf8').split('\n').filter((l) => /^run rerun 4 /.test(l)).length : 0);
    await until(() => tries() === 1, 'the attempt');
    await swept(); await swept(); await swept();
    assert.strictEqual(tries(), 1, 'not tried again on the next looks');
    answers(Object.assign(pr(1, [RUNNING], 'c'.repeat(40)), pr(4, [RUNNING], 'd'.repeat(40))));
    await swept(); await swept(); await swept();
    answers(Object.assign(pr(1, [RUNNING], 'c'.repeat(40)), pr(4, [failed('browser', 4)], 'd'.repeat(40))));
    await swept(); await swept(); await swept();
    assert.deepStrictEqual((await notes()).filter((n) => /PR #4/.test(n.text)), [], 'a refused rerun is not a rerun, so a later red is not its second');
    assert.strictEqual(tries(), 1);
  });
});

const BOARD = 'a Board that cannot be read says so in #board-status';
const BROWSER_LOG = [
  '# alarm.test.ts (12s, ok)', '# board-first-read.test.ts (33s, FAIL)', '# chat.test.ts (9s, ok)',
  '(fail) ' + BOARD + ' [30012.40ms]', '# 53 test files, 52 passed, failed: board-first-read.test.ts',
].join('\n');

test('testsOf reads only the failed file and test of a browser log (run 50260050246), not the passed files', () => {
  assert.deepStrictEqual(plan.testsOf(BROWSER_LOG), { names: [BOARD], files: ['board-first-read.test.ts'] });
  const allPassed = '# alarm.test.ts (12s, ok)\n# chat.test.ts (9s, ok)\n# 2 test files, 2 passed\n✔ alarm.test.ts (5ms)\n';
  assert.deepStrictEqual(plan.testsOf(allPassed), { names: [], files: [] });
});

test('testsOf still reads a unit job failure as its file and name', () => {
  assert.deepStrictEqual(plan.testsOf('(pass) fine one here [1ms]\n(fail) ' + TEST + ' [9.1ms]\n    at relay/test/pingpong.test.ts:40:3\n'), { names: [TEST], files: ['pingpong.test.ts'] });
});

test('a red with no readable failed test files a ticket that says so, with the run link', () => {
  const mainRed = require('../main-red-plan.ts');
  const red = { tests: { names: [], files: [] }, url: 'https://github.com/acme/widgets/actions/runs/1', workflow: 'CI', branch: 'main' };
  const filed = mainRed.filing(red, false);
  assert.match(filed.title, /the relay could not read which test failed/);
  assert.match(filed.text, /actions\/runs\/1/);
  assert.match(mainRed.filing(Object.assign({}, red, { tests: { names: [TEST], files: [] } }), false).title, /^Main is red on /);
});

test('testsOf reads the prefixed lines of gh run view --log-failed the same way', () => {
  const real = (l) => 'the office page in a browser\tRun bun run test:browser\t\uFEFF2026-12-18T08:49:16.2814062Z ' + l;
  const prefixed = (log) => log.split('\n').map(real).join('\n');
  assert.deepStrictEqual(plan.testsOf(prefixed(BROWSER_LOG)), { names: [BOARD], files: ['board-first-read.test.ts'] });
  assert.deepStrictEqual(plan.testsOf(prefixed('# alarm.test.ts (12s, ok)\n# chat.test.ts (9s, ok)\n# 2 test files, 2 passed')), { names: [], files: [] });
});

const NAME = 'a PR red only on a GitHub network failure is rerun once per head';
const UNIT_LOG = (extra) => [
  '##[group]relay/test/alarm.test.ts:', '# alarm.test.ts (3s, pass)', '##[endgroup]',
  '##[group]relay/test/chat.test.ts:', '# chat.test.ts (9s, pass)', '##[endgroup]',
  '--- relay/test/chat.test.ts in /tmp/controls-test-ONGVrN/repo failed, run 1 of 3:',
  '##[group]relay/test/network-rerun.test.ts:', '(pass) fine one here [1ms]', extra,
].filter((l) => l !== undefined).map((l) => 'lint and bun run test\tUNKNOWN STEP\t﻿2026-12-20T16:13:55.8594684Z ' + l).join('\n');

test('testsOf reads only the failed file of a unit log, not group headers or nested run lines (run 50648783308)', () => {
  const failing = UNIT_LOG('(fail) ' + NAME + ' [30012.40ms]\n    at /home/runner/work/B/B/relay/test/network-rerun.test.ts:40:3');
  assert.deepStrictEqual(plan.testsOf(failing), { names: [NAME], files: ['network-rerun.test.ts'] });
  assert.deepStrictEqual(plan.testsOf(UNIT_LOG(undefined)), { names: [], files: [] }, 'a log with no failure names no file');
});

test('a log that names many files and no test is read as unreadable, so a ticket for the run is filed, not matched to another ticket', () => {
  const mainRed = require('../main-red-plan.ts');
  const many = { names: [], files: Array.from({ length: 212 }, (_, i) => 'f' + i + '.test.ts') };
  assert.deepStrictEqual(plan.readable(many), { names: [], files: [] });
  assert.deepStrictEqual(plan.readable({ names: [], files: ['a.test.ts'] }), { names: [], files: ['a.test.ts'] }, 'one failing file stays');
  assert.deepStrictEqual(plan.readable(Object.assign({}, many, { names: [NAME] })).names, [NAME], 'a read name stays');
  const owner = { id: '1017', status: 'ready', kind: 'bug', title: 'A check', body: 'f5.test.ts' };
  const red = { tests: plan.readable(many), url: 'https://github.com/acme/widgets/actions/runs/50648783308', workflow: 'CI', branch: 'main' };
  assert.strictEqual(mainRed.fixOf([owner], red), null);
  assert.match(mainRed.filing(red, false).text, /runs\/50648783308/);
  assert.strictEqual(mainRed.fixOf([owner], Object.assign({}, red, { tests: many })).id, '1017', 'unguarded, the unrelated ticket matched');
});
