// A red main (relay/main-red.ts, relay/main-red-plan.ts): a known flake on main is rerun once and not twice, Autopilot starts
// the ticket that names the failing test and not the next ticket in order, with no such ticket one is filed high, and a second
// red after the rerun keeps the fix first and shows the Needs you item. Pure parts on made-up data, then through a real relay
// with a fake `claude` and a fake `gh`.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
process.env.RELAY_MAIN_CI_POLL_SECONDS = '0';
const fs = require('fs');
const os = require('os');
const path = require('path');
const test = require('node:test');
const assert = require('node:assert');
const { relay, makeRepo, removeDir, until, writeAnswers } = require('./helpers.ts');
const plan = require('../main-red-plan.ts');
const autopilot = require('../autopilot-plan.ts');

const RUN = 'https://github.com/acme/widgets/actions/runs/42';
const TEST = 'the first coffee after the swap compiles no shader';
const run = (o?) => Object.assign({ databaseId: 1, workflowName: 'CI', status: 'completed', conclusion: 'success', url: 'https://github.com/acme/widgets/actions/runs/1', headSha: 'a'.repeat(40), event: 'push', createdAt: '2026-11-20T10:00:00Z' }, o);
const FAILED = run({ databaseId: 42, conclusion: 'failure', url: RUN, headSha: 'b'.repeat(40), createdAt: '2026-11-20T11:00:00Z' });
const LOG = '✖ ' + TEST + ' (30001.2ms)\n    at relay/test/browser/coffee.test.js:40:3\n';
const red = { tests: { names: [TEST], files: ['coffee.test.js'] }, url: RUN, workflow: 'CI', at: '2026-11-20T11:00:00Z', branch: 'main' };
const ready = (id, extra?) => Object.assign({ id, status: 'ready', repo: '/r', createdBy: 'you', title: 'Ticket ' + id, body: '' }, extra);

test('a ticket fixes the red when it names a failing test, its file or the run, and is open', () => {
  assert.strictEqual(plan.fixes(ready('1167', { kind: 'flaky', body: 'The test "' + TEST + '" fails.' }), red), true);
  assert.strictEqual(plan.fixes(ready('9', { title: 'coffee.test.js hangs' }), red), true, 'its file');
  assert.strictEqual(plan.fixes(ready('9', { body: 'See ' + RUN }), red), true, 'the run, for a red whose log names no test');
  assert.strictEqual(plan.fixes(ready('7', { kind: 'flaky' }), red), false, 'a flaky ticket that names nothing of this red fixes nothing');
  assert.strictEqual(plan.fixes(ready('9', { title: TEST, status: 'done' }), red), false);
  assert.strictEqual(plan.fixes(ready('9', { title: 'Main is red on CI', notes: [{ text: 'Main is red again: ' + RUN }] }), red), true, 'a note of the run counts, for a second red with no test named');
  assert.strictEqual(plan.fixOf([ready('7'), ready('9', { title: TEST })], red).id, '9');
  assert.strictEqual(plan.fixOf([ready('7')], red), null);
});

test('the ticket filed for a red names the run and the test, is high, and is a bug unless a rerun passed', () => {
  const bug = plan.filing(red, false), flaky = plan.filing(red, true);
  assert.deepStrictEqual([bug.priority, bug.kind, flaky.priority, flaky.kind], ['high', 'bug', 'high', 'flaky']);
  assert.strictEqual(bug.title, 'Main is red on ' + TEST);
  assert.ok(bug.text.includes(RUN) && bug.text.includes('- ' + TEST), bug.text);
  assert.ok(plan.fixes({ status: 'ready', title: bug.title, body: bug.text }, red), 'the filed ticket is the fix');
  assert.strictEqual(plan.filing(Object.assign({}, red, { tests: { names: [], files: [] } }), false).title, 'Main is red on CI: the relay could not read which test failed');
});

test('Needs you says the test, since when, the fix and the run', () => {
  assert.strictEqual(plan.needsLine(red, '1167'), 'Main is red on ' + TEST + ' since 2026-11-20 11:00 UTC: 1167 is the fix. ' + RUN);
});

test('Autopilot picks the ticket that fixes the red, not the next in order, and only one', () => {
  const all = [ready('1', { rank: 1 }), ready('1167', { body: TEST, rank: 2 }), ready('1168', { body: TEST, rank: 3 })];
  const fixes = (t) => plan.fixes(t, red), none = () => false;
  assert.strictEqual(autopilot.nextTicket(all, none, null, null).id, '1');
  assert.strictEqual(autopilot.fixTicket(all, none, null, fixes).id, '1167');
  assert.strictEqual(autopilot.fixTicket(all, (t) => t.id === '1167', null, fixes), null, 'while one fix has a task no other ticket jumps the queue');
  assert.strictEqual(autopilot.fixTicket(all, none, ['1'], fixes), null, 'the only list still holds');
  assert.strictEqual(autopilot.fixTicket([ready('1167', { body: TEST, status: 'triage' })], none, null, fixes), null, 'a ticket in Triage is not started');
});

test('Needs you shows the fix line in place of the plain main line for the same run', () => {
  const { listOf } = require('../needs-you-plan.ts');
  const mains = [{ name: 'widgets', branch: 'main', run: { url: RUN, workflow: 'CI', sha: 'b'.repeat(40), conclusion: 'failure' } }];
  const items = listOf({ mains, mainFixes: [{ url: RUN, line: plan.needsLine(red, '1167') }] });
  assert.deepStrictEqual(items.map((i) => [i.kind, i.link]), [['main-fix', { url: RUN }]]);
  assert.deepStrictEqual(listOf({ mains }).map((i) => i.kind), ['main']);
});

async function room(t, extra?) {
  const ghDir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-main-red-'));
  const answers = { runs: [], logs: {} };
  const answer = (o) => { Object.assign(answers, o); writeAnswers(ghDir, JSON.stringify(answers)); };
  answer({});
  const R = await relay(Object.assign({ GH_CMD: path.join(import.meta.dirname, 'fake-gh.ts'), FAKE_GH_DIR: ghDir, RELAY_AUTOPILOT_TICK_MS: '300', RELAY_MAIN_CI_POLL_SECONDS: '1', RELAY_CHAT_POLL_SECONDS: '1' }, extra));
  t.after(async () => { try { await R.stop(); } finally { removeDir(ghDir); } });
  const repo = makeRepo(R.home);
  const reruns = () => (fs.existsSync(path.join(ghDir, 'rerun.log')) ? fs.readFileSync(path.join(ghDir, 'rerun.log'), 'utf8').split('\n').filter(Boolean) : []);
  const ticket = async (body) => (await R.call('POST', '/tickets', Object.assign({ body: 'Do it.', repo }, body))).body.ticket;
  const ap = async () => (await R.call('GET', '/autopilot')).body;
  const taskTickets = async () => (await R.call('GET', '/tasks')).body.tasks.map((x) => x.ticket);
  return { R, answer, repo, reruns, ticket, ap, taskTickets, ghDir };
}

test('a known flake on main is rerun once, noted and logged, and its ticket starts before the next in order', async (t) => {
  const { R, answer, reruns, ticket, ap, taskTickets } = await room(t, { RELAY_AUTOPILOT_AT_ONCE: '3', RELAY_WIP_LIMIT: '8' });
  const next = await ticket({ title: 'Next work' });
  const flaky = await ticket({ title: 'Coffee flake', body: 'The test "' + TEST + '" times out in coffee.test.js.', labels: ['flaky'] });
  const needs = async () => (await R.call('GET', '/needs-you')).body.items.filter((i) => i.kind === 'main-fix');
  answer({ runs: [FAILED, run()], logs: { 42: LOG } });
  assert.strictEqual((await R.call('POST', '/autopilot', { on: true })).status, 200);

  await t.test('the rerun, the note and the jam', async () => {
    await until(() => reruns().length === 1, 'the rerun');
    assert.strictEqual(reruns()[0], '42 --failed -R acme/widgets');
    await until(async () => ((await R.call('GET', '/tickets/' + flaky.id)).body.ticket.notes || []).length === 1, 'the note');
    const note = (await R.call('GET', '/tickets/' + flaky.id)).body.ticket.notes[0];
    assert.strictEqual(note.by, 'the relay');
    assert.ok(note.text.includes(TEST) && note.text.includes(RUN), note.text);
    const jam = (await R.call('GET', '/jams')).body.jams.find((j) => j.kind === 'main-red');
    assert.deepStrictEqual([jam.ticket, jam.by], [flaky.id, 'the relay']);
  });
  await t.test('Autopilot starts the fix and the next ticket waits', async () => {
    await until(async () => (await taskTickets()).includes(flaky.id), 'the fix to start');
    assert.deepStrictEqual(await taskTickets(), [flaky.id]);
    const idle = await until(async () => { const a = await ap(); return /^Main is red, so /.test(a.idle || '') && a.idle; }, 'the others to wait');
    assert.ok(idle.startsWith('Main is red, so ' + next.id + ' waits'), idle);
    assert.deepStrictEqual(await taskTickets(), [flaky.id]);
  });
  await t.test('the same run is not rerun again, and a plain red shows the usual Needs you line', async () => {
    assert.strictEqual(reruns().length, 1);
    assert.deepStrictEqual(await needs(), []);
  });
  await t.test('red again after a run that was not red: no second rerun, and Needs you names the fix', async () => {
    answer({ runs: [run({ databaseId: 43, status: 'in_progress', conclusion: '', createdAt: '2026-11-20T12:00:00Z' })] });
    await until(async () => (await R.call('GET', '/needs-you')).body.items.every((i) => i.kind !== 'main'), 'a run that is not red');
    answer({ runs: [FAILED, run()] });
    const item = await until(async () => (await needs())[0], 'the Needs you item');
    assert.strictEqual(item.line, 'Main is red on ' + TEST + ' since 2026-11-20 11:00 UTC: ' + flaky.id + ' is the fix. ' + RUN);
    assert.deepStrictEqual(item.link, { url: RUN });
    assert.strictEqual(reruns().length, 1, 'no second rerun');
    assert.strictEqual((await R.call('GET', '/needs-you')).body.items.filter((i) => i.kind === 'main').length, 0, 'it replaces the plain line');
    assert.strictEqual((await R.call('GET', '/tickets/' + flaky.id)).body.ticket.notes.length, 2, 'the failure is noted too');
  });
});

test('with no ticket that names the failing test, one is filed high, and it starts first', async (t) => {
  const { R, answer, reruns, ticket, taskTickets } = await room(t);
  const next = await ticket({ title: 'Next work' });
  answer({ runs: [FAILED, run()], logs: { 42: LOG } });
  assert.strictEqual((await R.call('POST', '/autopilot', { on: true })).status, 200);
  const filed = await until(async () => (await R.call('GET', '/tickets')).body.tickets.find((x) => x.id !== next.id), 'the filed ticket');
  assert.strictEqual(filed.title, 'Main is red on ' + TEST);
  assert.deepStrictEqual([filed.priority, filed.kind, filed.createdBy], ['high', 'bug', 'you']);
  assert.ok(filed.body.includes(RUN) && filed.body.includes(TEST), filed.body);
  await until(async () => (await taskTickets()).includes(filed.id), 'the filed ticket to start');
  assert.deepStrictEqual(await taskTickets(), [filed.id], 'the next ticket waits');
  assert.deepStrictEqual(reruns(), [], 'a test no flaky ticket names is not rerun');
  assert.strictEqual((await R.call('GET', '/tickets')).body.tickets.length, 2, 'filed once');
});

test('a second red with no test named in its log notes the open ticket of the first, instead of filing another', async (t) => {
  const { R, answer, ticket, taskTickets } = await room(t);
  const next = await ticket({ title: 'Next work' });
  answer({ runs: [FAILED, run()] });
  assert.strictEqual((await R.call('POST', '/autopilot', { on: true })).status, 200);
  const first = await until(async () => (await R.call('GET', '/tickets')).body.tickets.find((x) => x.id !== next.id), 'the filed ticket');
  assert.strictEqual(first.title, 'Main is red on CI: the relay could not read which test failed');
  await until(async () => (await taskTickets()).includes(first.id), 'the filed ticket to start');
  const again = 'https://github.com/acme/widgets/actions/runs/44';
  answer({ runs: [run({ databaseId: 44, conclusion: 'failure', url: again, createdAt: '2026-11-20T13:00:00Z' }), run()] });
  const note = await until(async () => ((await R.call('GET', '/tickets/' + first.id)).body.ticket.notes || [])[0], 'the note');
  assert.ok(note.text.includes(again), note.text);
  assert.strictEqual((await R.call('GET', '/tickets')).body.tickets.length, 2, 'no second ticket');
});

// Worker controls (1790): the same red run, with one fact changed, so the worker does nothing.
const looks = (ghDir) => fs.readFileSync(path.join(ghDir, 'calls.log'), 'utf8').split('\n').filter((l) => /^run list /.test(l)).length;

test('worker controls: the flaky ticket that names the failing test is closed, so the same red run is not rerun and the fix is filed', async (t) => {
  const { R, answer, reruns, ticket } = await room(t);
  const next = await ticket({ title: 'Next work' });
  const flaky = await ticket({ title: 'Coffee flake', body: 'The test "' + TEST + '" times out in coffee.test.js.', labels: ['flaky'] });
  assert.strictEqual((await R.call('POST', '/tickets/' + flaky.id + '/move', { to: 'done', pr: 'https://github.com/acme/widgets/pull/9' })).status, 200);
  answer({ runs: [FAILED, run()], logs: { 42: LOG } });
  assert.strictEqual((await R.call('POST', '/autopilot', { on: true })).status, 200);
  const filed = await until(async () => (await R.call('GET', '/tickets')).body.tickets.find((x) => x.id !== flaky.id && x.id !== next.id), 'the fix ticket to be filed');
  assert.strictEqual(filed.title, 'Main is red on ' + TEST);
  assert.deepStrictEqual(reruns(), [], 'a closed ticket is no known flake');
  assert.strictEqual((await R.call('GET', '/tickets/' + flaky.id)).body.ticket.notes.length || 0, 0, 'and it is not noted');
});

test('worker controls: the newest run of main is green, so the same failed run earlier on main starts no rerun, no ticket and no Needs you line', async (t) => {
  const { R, answer, reruns, ticket, ghDir } = await room(t);
  await ticket({ title: 'Next work' });
  await ticket({ title: 'Coffee flake', body: 'The test "' + TEST + '" times out in coffee.test.js.', labels: ['flaky'] });
  answer({ runs: [run({ databaseId: 43, createdAt: '2026-11-20T12:00:00Z' }), FAILED], logs: { 42: LOG } });
  assert.strictEqual((await R.call('POST', '/autopilot', { on: true })).status, 200);
  await until(() => fs.existsSync(path.join(ghDir, 'calls.log')), 'the first look');
  const before = looks(ghDir);
  await until(() => looks(ghDir) >= before + 3, 'three looks at the runs of main');
  assert.deepStrictEqual(reruns(), []);
  assert.strictEqual((await R.call('GET', '/tickets')).body.tickets.length, 2, 'no ticket filed');
  assert.deepStrictEqual((await R.call('GET', '/needs-you')).body.items.filter((i) => /^main/.test(i.kind)), []);
});
