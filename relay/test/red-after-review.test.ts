// A PR whose newest commit has a red pipeline says so, whether or not its Dev runs (relay/autopilot-plan.ts), and a red newest commit
// that only merges the base, on a test the PR does not change, is rerun once without a flaky ticket (relay/flake.ts, relay/flake-plan.ts).
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import * as plan from '../autopilot-plan.ts';
const { relay, makeRepo, removeDir, until, writeAnswers } = require('./helpers.ts');
const flakePlan = require('../flake-plan.ts');
import * as watch from '../pr-watch-plan.ts';

const OLD = 'a'.repeat(40), NEW = 'b'.repeat(40);
const red = [{ name: 'pipeline', status: 'COMPLETED', conclusion: 'FAILURE' }];
const green = [{ name: 'pipeline', status: 'COMPLETED', conclusion: 'SUCCESS' }];
const pr = (rollup) => ({ state: 'OPEN', headRefOid: NEW, mergeStateStatus: 'CLEAN', statusCheckRollup: rollup, body: 'x'.repeat(plan.MIN_BODY) });

test('a red newest commit after a merge verdict says the pipeline is red, with the Dev idle or gone, and a green one still says it waits for a review', () => {
  const merge = { kind: 'merge', commit: OLD, posted: true };
  const idle = plan.forReviewed(pr(red), merge, 1, 2, false, undefined, undefined, 'main');
  assert.strictEqual(idle.act, 'wait');
  assert.strictEqual(idle.cond, 'review-not-on-head');
  assert.match(idle.why, /pipeline is red on the newest commit/);
  assert.doesNotMatch(idle.why, /follow-up review checks them first/);
  assert.strictEqual(plan.forReviewed(pr(red), merge, 1, 2, true, undefined, undefined, 'main').act, 'bring-back');
  const ok = plan.forReviewed(pr(green), merge, 1, 2, false, undefined, undefined, 'main');
  assert.match(ok.why, /follow-up review checks them first/);
});

test('mergeOnly is true for a commit with two parents and refuses one parent or none', () => {
  assert.strictEqual(flakePlan.mergeOnly({ parents: [{ sha: OLD }, { sha: NEW }] }), true);
  assert.strictEqual(flakePlan.mergeOnly({ parents: [{ sha: OLD }] }), false);
  assert.strictEqual(flakePlan.mergeOnly({}), false);
  assert.strictEqual(flakePlan.mergeOnly(null), false);
});

const url = (n) => 'https://github.com/acme/widgets/pull/' + n;
const run = (n) => 'https://github.com/acme/widgets/actions/runs/' + n + '/job/1';
const failed = (name, id) => ({ __typename: 'CheckRun', name, status: 'COMPLETED', conclusion: 'FAILURE', detailsUrl: run(id) });
const LOG = '✖ the handoff of a host survives a restart (30001.2ms)\n    at relay/test/host-handoff.test.ts:40:3\n';

test('a red merge of the base on a test the PR does not change is rerun once with no flaky ticket, and one that changes the test is not', async (t) => {
  const gh = fs.mkdtempSync(path.join(os.tmpdir(), 'office-gh-'));
  const R = await relay({ RELAY_WIP_LIMIT: '8', RELAY_REVIEW_GRACE_MS: '600000', RELAY_CHAT_POLL_SECONDS: '1', RELAY_PIPELINE_POLL_SECONDS: '1', GH_CMD: path.join(import.meta.dirname, 'fake-gh.ts'), FAKE_GH_DIR: gh });
  t.after(async () => { try { await R.kill().catch(() => {}); await R.remove(); } finally { removeDir(gh); } });
  const repo = makeRepo(R.home);
  await R.call('POST', '/reviews', { auto: false });
  const logs = { 1: LOG, 2: LOG, 3: LOG }, api = {};
  const head = (c) => c.repeat(40);
  const answers = (prs) => writeAnswers(gh, JSON.stringify({ prs, logs, api }));
  const open = async (n, title) => {
    const ticket = (await R.call('POST', '/tickets', { title, body: 'Do it.', repo })).body.ticket;
    const task = (await R.call('POST', '/tickets/' + ticket.id + '/start', {})).body.task;
    await until(async () => (await R.screen(task.owner.terminal)).includes('fake claude'), 'the Dev session to start');
    await R.hook({ session_id: task.owner.sessionId.slice(0, 12), hook_event_name: 'PostToolUse', tool_name: 'Bash', pr_url: url(n) });
    await until(async () => (await R.call('GET', '/tasks/' + task.id)).body.task.pr === url(n), 'the PR link');
  };
  await open(1, 'Merge only change');
  await open(2, 'Own test change');
  await open(3, 'Plain commit');
  api['repos/acme/widgets/pulls/1/files'] = [{ filename: 'docs/openapi.json' }];
  api['repos/acme/widgets/pulls/2/files'] = [{ filename: 'relay/test/host-handoff.test.ts' }];
  api['repos/acme/widgets/pulls/3/files'] = [{ filename: 'docs/openapi.json' }];
  api['repos/acme/widgets/commits/' + head('b')] = { parents: [{ sha: head('1') }, { sha: head('2') }] };
  api['repos/acme/widgets/commits/' + head('c')] = { parents: [{ sha: head('1') }, { sha: head('2') }] };
  api['repos/acme/widgets/commits/' + head('d')] = { parents: [{ sha: head('1') }] };
  const all = (checks) => ({ [url(1)]: { state: 'OPEN', headRefOid: head('b'), statusCheckRollup: checks(1) }, [url(2)]: { state: 'OPEN', headRefOid: head('c'), statusCheckRollup: checks(2) }, [url(3)]: { state: 'OPEN', headRefOid: head('d'), statusCheckRollup: checks(3) } });
  answers(all((n) => [failed('unit', n)]));
  const reruns = () => (fs.existsSync(path.join(gh, 'rerun.log')) ? fs.readFileSync(path.join(gh, 'rerun.log'), 'utf8').split('\n').filter(Boolean) : []);
  await until(() => reruns().length === 1, 'the rerun of the merge of the base');
  assert.strictEqual(reruns()[0], '1 --failed -R acme/widgets');
  const swept = () => R.settled('flake:sweep', { fresh: true });
  await swept(); await swept(); await swept();
  assert.deepStrictEqual(reruns(), ['1 --failed -R acme/widgets'], 'PR 2 changes the failing test and PR 3 is not a merge of the base: no rerun, and PR 1 is not rerun again');
  const jam = (await R.call('GET', '/jams')).body.jams.find((j) => j.kind === 'flake-blocks');
  assert.deepStrictEqual([jam.pr, jam.by], [url(1), 'the relay']);
  const seen = R.settled('flake:seen-not-red', { fresh: true });
  answers(Object.assign(all((n) => [failed('unit', n)]), { [url(1)]: { state: 'OPEN', headRefOid: head('b'), statusCheckRollup: [{ __typename: 'CheckRun', name: 'unit', status: 'IN_PROGRESS', conclusion: '' }] } }));
  await seen;
  answers(all((n) => [failed('unit', n)]));
  await until(async () => (await R.call('GET', '/needs-you')).body.items.some((i) => i.kind === 'flake' && i.pr === url(1)), 'the second red with no ticket on Needs you');
  const item = (await R.call('GET', '/needs-you')).body.items.find((i) => i.kind === 'flake' && i.pr === url(1));
  assert.doesNotMatch(item.line, /known flake on ticket/);
  assert.strictEqual(reruns().length, 1, 'no second rerun');
});

test('the PR watch tells an idle Dev once about a red newest commit, whether or not the PR changes the failing test', () => {
  const move = (rollup) => watch.nextMove({ pr: { headRefOid: NEW, mergeStateStatus: 'CLEAN', mergeable: 'MERGEABLE', statusCheckRollup: rollup }, task: { state: 'started', autopilot: false }, dev: { state: 'idle' }, unpushed: null, review: null, verdict: null, files: ['relay/test/host-handoff.test.ts'], own: false });
  const told = move(red);
  assert.deepStrictEqual([told.owner, told.act, told.cause], ['Dev', 'tell-dev', 'red']);
  assert.strictEqual(watch.keyOf(told, NEW, null), watch.keyOf(move(red), NEW, null), 'the same head and cause is one key, so one tell');
  assert.strictEqual(move(green).act, 'review', 'a green head is not told as red');
});
