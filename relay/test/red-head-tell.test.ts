// A red newest commit on a task PR is told to its Dev once per head by the flake sweep (relay/flake.ts), with the PR watch off:
// a plain red head at once, a red merge commit only after its one rerun is red again.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
const { relay, makeRepo, removeDir, until, writeAnswers } = require('./helpers.ts');
const flakePlan = require('../flake-plan.ts');
const watch = require('../pr-watch-plan.ts');

const url = (n) => 'https://github.com/acme/widgets/pull/' + n;
const run = (n) => 'https://github.com/acme/widgets/actions/runs/' + n + '/job/1';
const failed = (name, id) => ({ __typename: 'CheckRun', name, status: 'COMPLETED', conclusion: 'FAILURE', detailsUrl: run(id) });
const LOG = '✖ the handoff of a host survives a restart (30001.2ms)\n    at relay/test/host-handoff.test.ts:40:3\n';
const head = (c) => c.repeat(40);

test('decide asks for a tell when a rerun was refused and the head is still red, and for none when it is not red', () => {
  const p = { open: true, head: head('b'), state: 'red', failed: [{ name: 'unit' }] };
  assert.strictEqual(flakePlan.decide({ p, rec: { head: head('b'), refused: true } }).act, 'tell');
  assert.strictEqual(flakePlan.decide({ p: Object.assign({}, p, { state: 'green' }), rec: { head: head('b'), refused: true } }).act, 'wait');
});

test('a plain red head is told once at once, and a red merge commit is rerun first and told only after a second red', async (t) => {
  const gh = fs.mkdtempSync(path.join(os.tmpdir(), 'office-gh-'));
  const R = await relay({ RELAY_WIP_LIMIT: '8', RELAY_REVIEW_GRACE_MS: '600000', RELAY_CHAT_POLL_SECONDS: '1', RELAY_PIPELINE_POLL_SECONDS: '1', GH_CMD: path.join(import.meta.dirname, 'fake-gh.ts'), FAKE_GH_DIR: gh });
  t.after(async () => { try { await R.kill().catch(() => {}); await R.remove(); } finally { removeDir(gh); } });
  const repo = makeRepo(R.home);
  await R.call('POST', '/reviews', { auto: false });
  const api = {}, logs = { 1: LOG, 2: LOG };
  const answers = (prs) => writeAnswers(gh, JSON.stringify({ prs, logs, api }));
  const tasks = {};
  const open = async (n, title) => {
    const ticket = (await R.call('POST', '/tickets', { title, body: 'Do it.', repo })).body.ticket;
    const task = (await R.call('POST', '/tickets/' + ticket.id + '/start', {})).body.task;
    await until(async () => (await R.screen(task.owner.terminal)).includes('GOT['), 'the brief');
    const sid = task.owner.sessionId.slice(0, 12);
    await R.hook({ session_id: sid, hook_event_name: 'UserPromptSubmit' });
    await R.hook({ session_id: sid, hook_event_name: 'Stop' });
    await until(async () => (await R.call('GET', '/tasks/' + task.id)).body.task.briefed, 'the brief to be in');
    await R.hook({ session_id: task.owner.sessionId.slice(0, 12), hook_event_name: 'PostToolUse', tool_name: 'Bash', pr_url: url(n) });
    await until(async () => (await R.call('GET', '/tasks/' + task.id)).body.task.pr === url(n), 'the PR link');
    tasks[n] = task;
  };
  await open(1, 'Merge head');
  await open(2, 'Plain head');
  api['repos/acme/widgets/pulls/1/files'] = [{ filename: 'docs/openapi.json' }];
  api['repos/acme/widgets/pulls/2/files'] = [{ filename: 'docs/openapi.json' }];
  api['repos/acme/widgets/commits/' + head('b')] = { parents: [{ sha: head('1') }, { sha: head('2') }] };
  api['repos/acme/widgets/commits/' + head('c')] = { parents: [{ sha: head('1') }] };
  const all = (one) => ({ [url(1)]: { state: 'OPEN', headRefOid: head('b'), statusCheckRollup: one }, [url(2)]: { state: 'OPEN', headRefOid: head('c'), statusCheckRollup: [failed('unit', 2)] } });
  const told = async (n) => ((await R.screen(tasks[n].owner.terminal)).match(/GOT\[[^\]]*A check failed on your PR/g) || []).length;
  const swept = () => R.settled('flake:sweep', { fresh: true });
  answers(all([failed('unit', 1)]));
  await until(() => fs.existsSync(path.join(gh, 'rerun.log')), 'the rerun of the merge commit');
  await until(async () => (await told(2)) === 1, 'the tell of the plain red head');
  const screen = (await R.screen(tasks[2].owner.terminal)).replace(/\s+/g, '');
  assert.match(screen, /unit\(https:\/\/github\.com\/acme\/widgets\/actions\/runs\/2\/job\/1\)/, 'the tell names the check with its link');
  assert.match(screen, /host-handoff\.test\.ts:40/, 'and holds the log tail');
  await swept(); await swept();
  assert.strictEqual(await told(1), 0, 'the merge commit is rerun first, so its Dev is not told yet');
  assert.strictEqual(await told(2), 1, 'once for the head');
  const kept = () => JSON.parse(fs.readFileSync(path.join(R.home, '.office-world', 'flake-reruns.json'), 'utf8'))['told ' + url(2)];
  await until(() => kept() && kept().delivered === true, 'the tell marked delivered ');
  const seen = R.settled('flake:seen-not-red', { fresh: true });
  answers(all([{ __typename: 'CheckRun', name: 'unit', status: 'IN_PROGRESS', conclusion: '' }]));
  await seen;
  assert.strictEqual(await told(1), 0, 'a run that is not red tells nothing');
  answers(all([failed('unit', 1)]));
  await until(async () => (await told(1)) === 1, 'the tell after the second red');
  await swept(); await swept();
  assert.strictEqual(await told(1), 1, 'once for the head');
});

test('decide tells at once a red head with no failed check named, and one that was rerun and waits is not told', () => {
  const p = { open: true, head: head('b'), state: 'red', failed: [] };
  assert.strictEqual(flakePlan.decide({ p, rec: null }).act, 'tell');
  assert.strictEqual(flakePlan.decide({ p, rec: { head: head('b'), seenNotRed: false } }).act, 'wait');
});

test('the PR watch leaves a red head to the flake sweep only when the pipeline read names its failed checks', () => {
  const p = { head: head('b'), state: 'red', failed: [{ name: 'unit' }] };
  assert.strictEqual(watch.sweepTells(p, head('b')), true);
  assert.strictEqual(watch.sweepTells(null, head('b')), false, 'no pipeline data: the watch tells');
  assert.strictEqual(watch.sweepTells(Object.assign({}, p, { failed: [] }), head('b')), false, 'no failed check named: the watch tells');
  assert.strictEqual(watch.sweepTells(p, head('c')), false, 'another head: the watch tells');
});

test('a rerun that is still red past the wait, with no run seen that was not red, is a second red; before the wait it is not', () => {
  const p = { open: true, head: head('b'), state: 'red', failed: [{ name: 'unit' }] };
  const rec = { head: head('b'), at: new Date(1000000).toISOString(), seenNotRed: false };
  assert.strictEqual(flakePlan.decide({ p, rec, now: 1000000 + flakePlan.RERUN_WAIT_MS - 1 }).act, 'wait');
  assert.strictEqual(flakePlan.decide({ p, rec, now: 1000000 + flakePlan.RERUN_WAIT_MS }).act, 'second');
  assert.strictEqual(flakePlan.decide({ p: Object.assign({}, p, { state: 'pending' }), rec, now: 1000000 + flakePlan.RERUN_WAIT_MS }).act, 'mark');
});

test('a tell that expired unread is made again for the head; one delivered, queued, or not yet expired is not', () => {
  const h = head('b'), now = 5000000;
  const rec = (o) => Object.assign({ head: h, at: 'x', expiresAt: now - 1, delivered: false }, o);
  assert.strictEqual(flakePlan.told(undefined, h, now, false), false, 'never told');
  assert.strictEqual(flakePlan.told(rec({}), h, now, false), false, 'expired unread');
  assert.strictEqual(flakePlan.told(rec({ delivered: true }), h, now, false), true, 'delivered');
  assert.strictEqual(flakePlan.told(rec({}), h, now, true), true, 'still queued');
  assert.strictEqual(flakePlan.told(rec({ expiresAt: now + 1 }), h, now, false), true, 'not expired yet');
  assert.strictEqual(flakePlan.told(rec({ expiresAt: undefined }), h, now, false), true, 'told by the review, nothing queued');
  assert.strictEqual(flakePlan.told(rec({}), head('c'), now, false), false, 'another head');
});

test('a delivery that ends marks the tell delivered, and one that ends any other way clears it so the head is told again', () => {
  const rec = { head: head('b'), expiresAt: 1, delivered: false };
  assert.strictEqual(flakePlan.after(rec, head('b'), 'delivered').delivered, true);
  assert.strictEqual(flakePlan.after(rec, head('b'), 'expired'), null, 'removed before its time');
  assert.strictEqual(flakePlan.after(rec, head('c'), 'expired'), rec, 'a record of another head is kept');
});
