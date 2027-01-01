// A red main (relay/main-red.ts, relay/main-red-plan.ts): a known flake on main is rerun once and not twice, Autopilot starts
// the ticket that names the failing test before the next ticket in order and then the next one too (a red main does not stop starts, ticket 2027), every red run is rerun once whatever ticket names it, with no such ticket one is filed high, and a second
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
const ready = (id, extra?) => Object.assign({ id, status: 'ready', kind: 'bug', repo: '/r', createdBy: 'you', title: 'Ticket ' + id, body: '' }, extra);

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
  assert.strictEqual(plan.filing(Object.assign({}, red, { tests: { names: [], files: [] } }), false).title, 'Main is red on CI (run 42): the relay could not read which test failed', 'a red with no test named gets a title of its own for each run, so it is never filed as a note on an older ticket');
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
  assert.strictEqual(autopilot.fixTicket(all, none, ['focus'], fixes).id, '1167', 'the only list does not hold back the fix of a red main');
  assert.strictEqual(autopilot.fixTicket(all, none, ['focus'], (x) => x.id === '9'), null, 'a ticket that does not fix the red is not started');
  assert.strictEqual(autopilot.nextTicket(all, none, ['focus'], null), null, 'and the only list still holds for the next ticket');
  assert.strictEqual(autopilot.fixTicket([ready('1167', { body: TEST, status: 'triage' })], none, null, fixes), null, 'a ticket in Triage is not started');
});

test('a PR that waits only on a red main is not stalled, a PR that waits on another thing is', () => {
  const idle = { devBusy: false, reviewing: false, waitsOnCi: false, waitsForDesk: false, waitsOnPerson: false, bringBack: false };
  const why = plan.mergeGate(red, false, []);
  assert.strictEqual(autopilot.waitsOnRedMain(why), true);
  assert.strictEqual(autopilot.waitsOnRedMain('Waiting for a review'), false);
  assert.strictEqual(autopilot.stalls(Object.assign({ waitsOnMain: autopilot.waitsOnRedMain(why) }, idle)), false);
  assert.strictEqual(autopilot.stalls(Object.assign({ waitsOnMain: autopilot.waitsOnRedMain('Waiting for a review') }, idle)), true);
});

test('a rerun that still shows red 15 minutes on counts as red again, and a fix that no task builds for 15 minutes is on Needs you', () => {
  const at = Date.parse('2026-11-20T12:00:00Z');
  assert.strictEqual(plan.rerunStale({ rerunAt: at }, at + plan.RERUN_STALE_MS), true);
  assert.strictEqual(plan.rerunStale({ rerunAt: at }, at + plan.RERUN_STALE_MS - 1), false);
  assert.strictEqual(plan.rerunStale({}, at + plan.RERUN_STALE_MS), false);
  const line = plan.unbuiltLine(Object.assign({ idleSince: at }, red), '1167', at + plan.UNBUILT_MS);
  assert.ok(line.line.includes('1167') && line.line.includes('15 minutes') && line.line.includes(RUN), line.line);
  assert.strictEqual(plan.unbuiltLine(Object.assign({ idleSince: at }, red), '1167', at + plan.UNBUILT_MS - 1), null);
  assert.strictEqual(plan.unbuiltLine(red, '1167', at + plan.UNBUILT_MS), null, 'a fix that has a task has no idleSince');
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
  await t.test('Autopilot starts the fix first, and then the next ticket, so a red main does not stop the room', async () => {
    await until(async () => (await taskTickets()).includes(flaky.id), 'the fix to start');
    await until(async () => (await taskTickets()).includes(next.id), 'the next ticket to start');
    const order = (await R.call('GET', '/tasks')).body.tasks.slice().sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt)).map((x) => x.ticket);
    assert.deepStrictEqual(order, [flaky.id, next.id]);
    assert.doesNotMatch((await ap()).idle || '', /^Main is red, so /);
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

const passes = (answer, id = 43) => answer({ runs: [run({ databaseId: id, status: 'in_progress', conclusion: '', createdAt: '2026-11-20T12:00:00Z' })] });
const ticketsOf = async (R) => (await R.call('GET', '/tickets')).body.tickets;

test('a red whose failing test no ticket names is rerun once and files nothing until the rerun settles; it passes, so the ticket is flaky', async (t) => {
  const { R, answer, reruns, ticket } = await room(t);
  const next = await ticket({ title: 'Next work' });
  answer({ runs: [FAILED, run()], logs: { 42: LOG } });
  assert.strictEqual((await R.call('POST', '/autopilot', { on: true })).status, 200);
  await until(() => reruns().length === 1, 'the rerun');
  assert.strictEqual(reruns()[0], '42 --failed -R acme/widgets');
  assert.deepStrictEqual((await ticketsOf(R)).map((x) => x.id), [next.id], 'no ticket while the rerun runs');
  passes(answer);
  await until(async () => (await R.call('GET', '/needs-you')).body.items.every((i) => i.kind !== 'main'), 'a run that is not red');
  answer({ runs: [run({ databaseId: 43, createdAt: '2026-11-20T12:00:00Z' }), FAILED], logs: { 42: LOG } });
  const filed = await until(async () => (await ticketsOf(R)).find((x) => x.id !== next.id), 'the filed ticket');
  assert.strictEqual(filed.title, 'Main is red on ' + TEST);
  assert.deepStrictEqual([filed.priority, filed.kind, filed.createdBy], ['high', 'flaky', 'you']);
  assert.strictEqual(reruns().length, 1, 'never a second rerun');
});

test('a red whose failing test no ticket names is rerun once, fails again, and the ticket is a bug that Needs you shows and Autopilot starts', async (t) => {
  const { R, answer, reruns, ticket, taskTickets } = await room(t, { RELAY_AUTOPILOT_AT_ONCE: '3', RELAY_WIP_LIMIT: '8' });
  const next = await ticket({ title: 'Next work' });
  answer({ runs: [FAILED, run()], logs: { 42: LOG } });
  assert.strictEqual((await R.call('POST', '/autopilot', { on: true })).status, 200);
  await until(() => reruns().length === 1, 'the rerun');
  passes(answer);
  await until(async () => (await R.call('GET', '/needs-you')).body.items.every((i) => i.kind !== 'main'), 'a run that is not red');
  answer({ runs: [FAILED, run()], logs: { 42: LOG } });
  const filed = await until(async () => (await ticketsOf(R)).find((x) => x.id !== next.id), 'the filed ticket');
  assert.deepStrictEqual([filed.priority, filed.kind], ['high', 'bug']);
  const item = await until(async () => (await R.call('GET', '/needs-you')).body.items.find((i) => i.kind === 'main-fix'), 'the Needs you item');
  assert.ok(item.line.includes(filed.id), item.line);
  await until(async () => (await taskTickets()).includes(filed.id), 'the filed ticket to start');
  assert.strictEqual(reruns().length, 1, 'never a second rerun');
});

test('a fix ticket that no task builds shows on Needs you after the wait, and the item goes when a task starts', async (t) => {
  const { R, answer, ticket, taskTickets } = await room(t, { RELAY_MAIN_RED_UNBUILT_MS: '1500', RELAY_AUTOPILOT_AT_ONCE: '8', RELAY_WIP_LIMIT: '1' });
  const busy = await ticket({ title: 'Busy work' });
  answer({ runs: [run()] });
  assert.strictEqual((await R.call('POST', '/autopilot', { on: true })).status, 200);
  await until(async () => (await taskTickets()).includes(busy.id), 'the first task, which fills the one WIP slot');
  const fix = await ticket({ title: 'Fix coffee', body: 'Run: ' + RUN });
  answer({ runs: [FAILED, run()], logs: { 42: LOG } });
  const item = async () => (await R.call('GET', '/needs-you')).body.items.find((i) => i.kind === 'main-fix');
  const line = await until(async () => (await item()) && (await item()).line, 'the unbuilt item');
  assert.ok(line.includes(fix.id) && line.includes('no task has built it'), line);
  assert.deepStrictEqual(await taskTickets(), [busy.id], 'no task builds the fix');
  assert.strictEqual((await R.call('POST', '/settings', { values: { wipLimit: 2 } })).status, 200);
  await until(async () => (await taskTickets()).includes(fix.id), 'the fix to start');
  await until(async () => !(await item()), 'the item to go');
});

test('a fix ticket starts first while Tickets at once is full', async (t) => {
  const { R, answer, ticket, taskTickets, ap } = await room(t, { RELAY_AUTOPILOT_AT_ONCE: '1', RELAY_WIP_LIMIT: '8' });
  const busy = await ticket({ title: 'Busy work' });
  answer({ runs: [run()] });
  assert.strictEqual((await R.call('POST', '/autopilot', { on: true })).status, 200);
  await until(async () => (await taskTickets()).includes(busy.id), 'the first task, which fills the one slot');
  const other = await ticket({ title: 'Other work' });
  await until(async () => /^Tickets at once is full/.test((await ap()).idle || ''), 'the full line');
  const fix = await ticket({ title: 'Fix coffee', body: 'Run: ' + RUN });
  answer({ runs: [FAILED, run()], logs: { 42: LOG } });
  await until(async () => (await taskTickets()).includes(fix.id), 'the fix to start');
  assert.ok(!(await taskTickets()).includes(other.id), 'only the fix goes past the limit');
});

test('the fix ticket without a focus label starts while only holds the others back', async (t) => {
  const { R, answer, ticket, taskTickets } = await room(t);
  const labelled = await ticket({ title: 'Focus work', labels: ['focus'] });
  const other = await ticket({ title: 'Other work' });
  const fix = await ticket({ title: 'Fix coffee', body: 'The test "' + TEST + '" times out.', kind: 'bug' });
  answer({ runs: [FAILED, run()], logs: { 42: LOG } });
  assert.strictEqual((await R.call('POST', '/autopilot', { on: true, only: ['focus'] })).status, 200);
  await until(async () => (await taskTickets()).includes(fix.id), 'the fix to start');
  assert.ok(!(await taskTickets()).includes(other.id), 'a ticket outside only that does not fix the red waits');
  assert.ok(labelled.id);
});

test('a red whose failing file is named by an open ticket that is not a flaky ticket is still rerun once (ticket 2027)', async (t) => {
  const { R, answer, reruns, ticket } = await room(t);
  const list = await ticket({ title: 'Follow-ups', body: 'coffee.test.js widens a wait instead of waiting on an event.', kind: 'tests', priority: 'low' });
  answer({ runs: [FAILED, run()], logs: { 42: LOG } });
  assert.strictEqual((await R.call('POST', '/autopilot', { on: true })).status, 200);
  await until(() => reruns().length === 1, 'the rerun');
  assert.strictEqual(reruns()[0], '42 --failed -R acme/widgets');
  assert.ok(!((await R.call('GET', '/tickets/' + list.id)).body.ticket.notes || []).some((n) => /known flake/.test(n.text)), 'a ticket of another kind is not noted as a known flake');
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
  await until(() => reruns().length === 1, 'the rerun of a red no open ticket names');
  assert.deepStrictEqual((await ticketsOf(R)).map((x) => x.id).sort(), [flaky.id, next.id].sort(), 'the fix is filed after the rerun settles, not before');
  assert.ok(!(await R.call('GET', '/tickets/' + flaky.id)).body.ticket.notes.some((n) => n.by === 'the relay'), 'a closed ticket is no known flake');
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

const NET = '1\tCheckout\t2026-11-20T11:00:00.0000000Z fatal: unable to access \'https://github.com/acme/widgets/\': Failed to connect to github.com port 443 after 133 ms\n';

test('a main run that failed only on a GitHub network error is rerun once with no ticket and a network-rerun jam; the same run is not rerun again', async (t) => {
  const { R, answer, reruns, ticket } = await room(t);
  const next = await ticket({ title: 'Next work' });
  answer({ runs: [FAILED, run()], logs: { 42: NET } });
  assert.strictEqual((await R.call('POST', '/autopilot', { on: true })).status, 200);
  await until(() => reruns().length === 1, 'the rerun');
  assert.strictEqual(reruns()[0], '42 --failed -R acme/widgets');
  const jam = await until(async () => (await R.call('GET', '/jams')).body.jams.find((j) => j.kind === 'network-rerun'), 'the jam');
  assert.strictEqual(jam.by, 'the relay');
  assert.strictEqual((await R.call('GET', '/jams')).body.jams.filter((j) => j.kind === 'main-red').length, 0);
  await until(async () => (await R.call('GET', '/needs-you')).body.items.some((i) => i.kind === 'main'), 'the plain red line');
  assert.strictEqual(reruns().length, 1, 'the same run is not rerun again');
  assert.deepStrictEqual((await ticketsOf(R)).map((x) => x.id), [next.id], 'no fix ticket while the rerun runs');
  passes(answer);
  await until(async () => (await R.call('GET', '/needs-you')).body.items.every((i) => i.kind !== 'main'), 'a run that is not red');
  assert.deepStrictEqual((await ticketsOf(R)).map((x) => x.id), [next.id], 'a passing rerun files nothing');
});

test('a main run that failed on a network error and is red again after the rerun gets a fix ticket and no second rerun', async (t) => {
  const { R, answer, reruns, ticket } = await room(t);
  const next = await ticket({ title: 'Next work' });
  answer({ runs: [FAILED, run()], logs: { 42: NET } });
  assert.strictEqual((await R.call('POST', '/autopilot', { on: true })).status, 200);
  await until(() => reruns().length === 1, 'the rerun');
  passes(answer);
  await until(async () => (await R.call('GET', '/needs-you')).body.items.every((i) => i.kind !== 'main'), 'a run that is not red');
  answer({ runs: [FAILED, run()], logs: { 42: NET } });
  const filed = await until(async () => (await ticketsOf(R)).find((x) => x.id !== next.id), 'the filed ticket');
  assert.strictEqual(filed.kind, 'bug');
  assert.strictEqual(reruns().length, 1);
});

test('a main run with a real failure beside a network line is not a network rerun', async (t) => {
  const { R, answer, reruns, ticket } = await room(t);
  await ticket({ title: 'Next work' });
  answer({ runs: [FAILED, run()], logs: { 42: LOG + 'Failed to connect to github.com port 443\n' } });
  assert.strictEqual((await R.call('POST', '/autopilot', { on: true })).status, 200);
  await until(() => reruns().length === 1, 'the flake rerun');
  assert.strictEqual((await R.call('GET', '/jams')).body.jams.filter((j) => j.kind === 'network-rerun').length, 0);
});

const SEEDED = 'Main went red on #7 only on this known flake: ' + TEST + '. The relay reran the failed jobs once: https://github.com/acme/widgets/actions/runs/7.';

test('the rerun note says the count so far, and only the third raises the ticket to high, not one already high or set by the person', () => {
  const noted = (n) => ({ notes: Array.from({ length: n }, () => ({ text: SEEDED })) });
  assert.strictEqual(plan.rerunsOf({}), 0);
  assert.strictEqual(plan.rerunsOf(Object.assign(noted(2), { notes: [...noted(2).notes, { text: 'Main is red again: x' }] })), 2, 'other notes are not counted');
  assert.match(plan.rerunNote(RUN, TEST, 2), /Rerun 2 of main on this ticket\.$/);
  assert.match(plan.rerunNote(RUN, TEST, 3), /raised to high/);
  assert.strictEqual(plan.raiseTo({ priority: 'normal' }, 1), null);
  assert.strictEqual(plan.raiseTo({ priority: 'normal' }, 2), null);
  assert.strictEqual(plan.raiseTo({ priority: 'normal' }, 3), 'high');
  assert.strictEqual(plan.raiseTo({}, 3), 'high', 'no priority is normal');
  assert.strictEqual(plan.raiseTo({ priority: 'high' }, 3), null);
  assert.strictEqual(plan.raiseTo({ priority: 'low', orderedBy: 'you', orderedWhat: 'priority' }, 3), null, 'the person set it');
  assert.strictEqual(plan.raiseTo({ priority: 'low', orderedBy: 'you', orderedWhat: 'place' }, 3), 'high', 'a place the person set is not a priority');
});

test('the second rerun note says so and leaves the priority alone', async (t) => {
  const { R, answer, reruns, ticket } = await room(t);
  const flaky = await ticket({ title: 'Coffee flake', body: 'The test "' + TEST + '" times out in coffee.test.js.', labels: ['flaky'], priority: 'normal' });
  await R.call('POST', '/tickets/' + flaky.id + '/note', { text: SEEDED });
  answer({ runs: [FAILED, run()], logs: { 42: LOG } });
  await R.call('POST', '/autopilot', { on: true });
  await until(() => reruns().length === 1, 'the rerun');
  const got = await until(async () => { const x = (await R.call('GET', '/tickets/' + flaky.id)).body.ticket; return x.notes.some((n) => n.by === 'the relay') ? x : null; }, 'the note');
  assert.match(got.notes[got.notes.length - 1].text, /Rerun 2 of main on this ticket\.$/);
  assert.strictEqual(got.priority, 'normal');
});

test('the third rerun note raises the ticket that names the red to high', async (t) => {
  const { R, answer, reruns, ticket } = await room(t);
  const flaky = await ticket({ title: 'Coffee flake', body: 'The test "' + TEST + '" times out in coffee.test.js.', labels: ['flaky'], priority: 'normal' });
  for (let i = 0; i < 2; i++) await R.call('POST', '/tickets/' + flaky.id + '/note', { text: SEEDED });
  answer({ runs: [FAILED, run()], logs: { 42: LOG } });
  await R.call('POST', '/autopilot', { on: true });
  await until(() => reruns().length === 1, 'the rerun');
  const got = await until(async () => { const x = (await R.call('GET', '/tickets/' + flaky.id)).body.ticket; return x.priority === 'high' ? x : null; }, 'the ticket raised to high');
  assert.match(got.notes[got.notes.length - 1].text, /Rerun 3 of main on this ticket\. It has been rerun 3 times, so its priority is raised to high\./);
});

test('a ticket already high or whose priority the person set is not changed by the third rerun note', async (t) => {
  for (const [label, set] of [['high', 'high'], ['set by the person', 'low']]) {
    const { R, answer, reruns, ticket } = await room(t);
    const flaky = await ticket({ title: 'Coffee flake', body: 'The test "' + TEST + '" times out in coffee.test.js.', labels: ['flaky'], priority: 'normal' });
    await R.call('POST', '/tickets/' + flaky.id + '/edit', { priority: set });
    for (let i = 0; i < 2; i++) await R.call('POST', '/tickets/' + flaky.id + '/note', { text: SEEDED });
    answer({ runs: [FAILED, run()], logs: { 42: LOG } });
    await R.call('POST', '/autopilot', { on: true });
    await until(() => reruns().length === 1, 'the rerun');
    await until(async () => (await R.call('GET', '/tickets/' + flaky.id)).body.ticket.notes.some((n) => n.by === 'the relay'), 'the note');
    assert.strictEqual((await R.call('GET', '/tickets/' + flaky.id)).body.ticket.priority, set, label);
  }
});

const SLOW_LOG = 'error: Test "slow" timed out after 5000ms\n' + LOG;
const COMPARE = 'repos/acme/widgets/compare/' + 'b'.repeat(40) + '~1...' + 'b'.repeat(40);
const redRecord = (R) => {
  const file = path.join(R.home, '.office-world', 'updates.json');
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')).reds.find((r) => r.sha === 'b'.repeat(40)) : null;
};

test('a new red whose log says a test timed out in a file the merge did not change is marked a timeout, and one whose merge changed it is not', async (t) => {
  const { R, answer, ticket } = await room(t);
  await ticket({ title: 'Next work' });
  answer({ runs: [FAILED, run()], logs: { 42: SLOW_LOG }, api: { [COMPARE]: { files: [{ filename: 'relay/other.ts' }] } } });
  assert.strictEqual((await R.call('POST', '/autopilot', { on: true })).status, 200);
  await until(() => redRecord(R) && redRecord(R).timeout === true, 'the red marked a timeout');
  await until(async () => (await R.call('GET', '/tasks')).body.tasks.length === 1, 'the next ticket to start');
});

test('a new red whose compare gh refused stays unmarked, so it counts as red only', async (t) => {
  const { R, answer, ticket, reruns } = await room(t);
  await ticket({ title: 'Next work' });
  answer({ runs: [FAILED, run()], logs: { 42: SLOW_LOG }, failApi: { [COMPARE]: 'HTTP 404' } });
  assert.strictEqual((await R.call('POST', '/autopilot', { on: true })).status, 200);
  await until(() => reruns().length === 1, 'the red looked at');
  assert.strictEqual(redRecord(R).timeout, undefined);
  await until(async () => (await R.call('GET', '/tasks')).body.tasks.length === 1, 'the next ticket to start');
});

const PURE_AT = Date.parse('2026-11-20T12:00:00Z');
const gate = (startedAt, conclusion?) => ({ name: 'pipeline', status: 'COMPLETED', conclusion: conclusion || 'SUCCESS', startedAt, completedAt: startedAt });

test('a red whose log names no test or file files a high bug with the run and the workflow, and a red with only a file files the normal ticket', () => {
  const none = { tests: { names: [], files: [] }, url: RUN, workflow: 'Nightly', at: '2026-11-20T11:00:00Z', branch: 'release' };
  const got = plan.filing(none, false);
  assert.strictEqual(got.title, 'Main is red on Nightly (run 42): the relay could not read which test failed');
  assert.deepStrictEqual([got.priority, got.kind], ['high', 'bug']);
  assert.strictEqual(got.text.split('\n')[0], plan.FILED_BY);
  assert.ok(got.text.includes('Run: ' + RUN + '\nWorkflow: Nightly on release\n'), got.text);
  assert.ok(got.text.endsWith('Autopilot starts no other ticket on this branch until main is green.'), got.text);
  const fileOnly = plan.filing({ ...none, tests: { names: [], files: ['coffee.test.js'] } }, false);
  assert.strictEqual(fileOnly.title, 'Main is red on Nightly');
  assert.ok(fileOnly.text.includes('Main went red and no open ticket names why.'), fileOnly.text);
  assert.ok(!fileOnly.text.includes('Failing tests:'), 'no test name to list');
  assert.strictEqual(plan.filing({ ...none, tests: undefined, workflow: '' }, false).title, 'Main is red on CI (run 42): the relay could not read which test failed');
});

test('a red filed to replace a ticket that cannot start says which, and the text says the rerun passed or what to do', () => {
  const replaced = { ...red, replaces: '1167' };
  const bug = plan.filing(replaced, false), flaky = plan.filing(replaced, true);
  assert.strictEqual(bug.title, 'Main is red on ' + TEST + ' (run 42, not 1167)');
  assert.strictEqual(plan.filing(red, false).title, 'Main is red on ' + TEST);
  assert.deepStrictEqual(bug.text.split('\n'), [plan.FILED_BY, 'Main went red and 1167, the only ticket that names why, cannot start.', '', 'Run: ' + RUN, 'Workflow: CI on main', 'Failing tests:', '- ' + TEST, '', 'Find the cause and fix it. Autopilot starts this ticket first, and merges only the fix into this branch until main is green.']);
  assert.ok(flaky.text.endsWith('The relay reran the failed jobs once and they passed, so this is a flake. Find the cause. Do not skip the test, add a sleep or retry it.'), flaky.text);
  assert.ok(!flaky.text.includes('Autopilot starts this ticket first'));
  const many = plan.filing({ ...red, tests: { names: ['a', 'b', 'c', 'd'], files: [] } }, false);
  assert.deepStrictEqual(many.text.split('\n').filter((l) => /^- /.test(l)), ['- a', '- b', '- c'], 'at most three tests are listed');
  assert.strictEqual(plan.filing({ ...red, workflow: '', branch: '' }, false).text.split('\n')[4], 'Workflow: CI on main');
});

test('needsLine leaves out the since when the red has no start time', () => {
  assert.strictEqual(plan.needsLine({ ...red, at: '' }, '7'), 'Main is red on ' + TEST + ': 7 is the fix. ' + RUN);
});

test('the refused line gives the rerun command, with the fix when a ticket is named, and no command for an address that is not a run', () => {
  assert.deepStrictEqual(plan.refusedLine(red, '1167'), { url: RUN, line: 'Main is red on ' + TEST + ' and gh refused the rerun of ' + RUN + '. Run it yourself: gh run rerun 42 --failed -R acme/widgets The fix is 1167. Giving the room\'s App Actions read and write permission lets the relay do it.' });
  assert.strictEqual(plan.refusedLine(red, null).line, 'Main is red on ' + TEST + ' and gh refused the rerun of ' + RUN + '. Run it yourself: gh run rerun 42 --failed -R acme/widgets Giving the room\'s App Actions read and write permission lets the relay do it.');
  assert.ok(plan.refusedLine({ ...red, url: 'https://example.com/x' }, null).line.includes('Run it yourself:  Giving'), 'an address that is not a run gives an empty command');
  assert.strictEqual(plan.runOf('https://github.com/acme/widgets/actions/runs/42/job/9').id, '42');
  assert.strictEqual(plan.runOf(undefined), null);
});

test('the stuck line comes after 30 minutes with no task, counts from the later of the red and the time it was seen, and names the fix', () => {
  const at = Date.parse(red.at);
  const stuck = at + plan.STUCK_MS;
  assert.strictEqual(plan.stuckLine(red, stuck - 1), null);
  assert.deepStrictEqual(plan.stuckLine(red, stuck), { url: RUN, line: 'Main has been red on ' + TEST + ' for 30 minutes and no task builds a fix. ' + RUN });
  assert.strictEqual(plan.stuckLine({ ...red, fix: '1167' }, stuck + 61000).line, 'Main has been red on ' + TEST + ' for 31 minutes and no task builds a fix (1167 is named). ' + RUN);
  assert.strictEqual(plan.stuckLine({ ...red, working: true }, stuck + 1), null, 'a task builds a fix');
  assert.strictEqual(plan.stuckLine({ ...red, at: 'not a date' }, stuck), null, 'a red with no start time and nothing seen has no age');
  assert.strictEqual(plan.stuckLine({ ...red, at: 'not a date', seen: at }, stuck), null, 'an unreadable start gives no age even when seen');
  assert.strictEqual(plan.stuckLine({ ...red, seen: at + 600000 }, stuck), null, 'a red seen later is younger');
  assert.strictEqual(plan.stuckLine({ ...red, seen: at - 600000 }, stuck) !== null, true, 'a seen time before the red does not make it younger');
});

test('only a jam or flaky ticket that names a failing test or file is named by it, and the approval note names the test and the run', () => {
  const both = { ...red, tests: { names: [TEST], files: ['coffee.test.js'] } };
  assert.strictEqual(plan.namedBy(ready('1', { kind: 'jam', body: TEST }), both), TEST);
  assert.strictEqual(plan.namedBy(ready('1', { kind: 'flaky', title: 'coffee.test.js hangs' }), both), 'coffee.test.js');
  assert.strictEqual(plan.namedBy(ready('1', { kind: 'bug', body: TEST }), both), null, 'a bug ticket is not a jam or flaky one');
  assert.strictEqual(plan.namedBy(ready('1', { kind: 'jam', body: 'nothing' }), both), null);
  assert.strictEqual(plan.namedBy(ready('1', { kind: 'jam', body: 'x' }), { ...both, tests: { names: [''], files: [] } }), null, 'an empty name matches nothing');
  assert.strictEqual(plan.namedBy(ready('1', { kind: 'jam', body: TEST }), { ...both, tests: undefined }), null);
  assert.strictEqual(plan.approval('t', 'u'), 'Approved by the red-main rule: it names t, failing on main in u.');
});

test('a PR waits unless it fixes the red or every check started after the red run and the pipeline is green', () => {
  const line = 'Waiting: main is red (' + TEST + '), only its fix merges';
  const at = '2026-11-20T11:00:00Z';
  assert.strictEqual(plan.mergeGate(red, false, [gate(at)]), null, 'a check that started exactly when the red run did counts');
  assert.strictEqual(plan.mergeGate(red, false, [gate('2026-11-20T10:59:59Z')]), line, 'one second before does not');
  assert.strictEqual(plan.mergeGate(red, false, [{ name: 'pipeline', status: 'IN_PROGRESS', conclusion: '', startedAt: '2026-11-20T12:00:00Z' }]), line, 'a pending pipeline is not a pass');
  assert.strictEqual(plan.mergeGate({ ...red, at: 'not a date' }, false, [gate(at)]), line);
  assert.strictEqual(plan.mergeGate(red, true, []), null);
  assert.strictEqual(plan.mergeGate(red, false, [gate('2026-11-20T12:00:00Z'), { ...gate('2026-11-20T10:00:00Z'), name: 'lint' }]), line);
  assert.strictEqual(plan.mergeGate(red, false, [gate('2026-11-20T12:00:00Z'), { ...gate('2026-11-20T12:00:00Z', 'FAILURE'), name: 'lint' }]), line);
});

test('the unbuilt line counts whole minutes from the idle time, and takes its own wait', () => {
  const idle = { ...red, idleSince: PURE_AT };
  assert.strictEqual(plan.unbuiltLine(idle, '7', PURE_AT + 20 * 60000 + 59000).line, 'Main is red on ' + TEST + ' and 7 is the fix, but no task has built it for 20 minutes. ' + RUN);
  assert.strictEqual(plan.unbuiltLine(idle, '7', PURE_AT + 5 * 60000, 5 * 60000).line.includes('for 5 minutes'), true, 'a shorter wait is honored');
  assert.strictEqual(plan.unbuiltLine(idle, '7', PURE_AT + 5 * 60000), null);
  assert.strictEqual(plan.unbuiltLine({ ...red, idleSince: 'x' }, '7', PURE_AT + 99 * 60000), null);
  assert.strictEqual(plan.rerunStale({ rerunAt: 'x' }, PURE_AT + 99 * 60000), false);
});

test('fixes needs the ticket open, and a flaky label counts as a flaky kind', () => {
  assert.strictEqual(plan.fixes(ready('1', { kind: 'tests', labels: ['flaky'], body: TEST }), red), true);
  assert.strictEqual(plan.fixes(ready('1', { kind: 'tests', body: TEST }), red), false, 'a tests ticket that names the test is not the fix');
  assert.strictEqual(plan.fixes(ready('1', { kind: 'bug', notes: [{ text: TEST }] }), red), true, 'a note names it');
  assert.strictEqual(plan.fixes(ready('1', { kind: 'bug', notes: [null, { text: 'nothing' }] }), red), false);
  assert.strictEqual(plan.fixes(ready('1', { kind: 'bug', body: RUN, status: 'done' }), red), false);
  assert.strictEqual(plan.fixes(ready('1', { kind: 'bug', body: RUN }), { ...red, url: '' }), false, 'no address, no match on it');
  assert.strictEqual(plan.fixes(ready('1', { kind: 'bug', body: 'coffee.test.js' }), { ...red, url: '', tests: { names: [], files: ['coffee.test.js'] } }), true);
  assert.strictEqual(plan.fixOf([ready('1', { title: TEST }), ready('2', { title: TEST })], red, (t) => t.id === '2').id, '2');
  assert.strictEqual(plan.fixOf([ready('1', { title: TEST })], red, () => false), null);
  assert.strictEqual(plan.fixOf(undefined, red), null);
  assert.strictEqual(plan.startsFirst(3, 3, false), false);
  assert.strictEqual(plan.startsFirst(2, 3, false), true);
  assert.strictEqual(plan.startsFirst(9, 3, true), true);
});

test('the rerun note and the raise to high count from the notes on the ticket', () => {
  const note = (text) => ({ text });
  assert.strictEqual(plan.rerunsOf({ notes: [note('Main went red on #1 only on this known flake: t.'), note('Main went red on #2 but not a flake'), note('Not main went red on #3 known flake')] }), 1);
  assert.strictEqual(plan.rerunsOf({}), 0);
  assert.strictEqual(plan.rerunNote(RUN, 't', 2), 'Main went red on #42 only on this known flake: t. The relay reran the failed jobs once: ' + RUN + '. A second failure of the same run is not rerun. Rerun 2 of main on this ticket.');
  assert.ok(plan.rerunNote(RUN, 't', 3).endsWith(' Rerun 3 of main on this ticket. It has been rerun 3 times, so its priority is raised to high.'));
  assert.strictEqual(plan.raiseTo({ priority: 'low' }, 3), 'high');
  assert.strictEqual(plan.raiseTo({}, 2), null);
  assert.strictEqual(plan.raiseTo({ priority: 'high' }, 3), null);
  assert.strictEqual(plan.raiseTo({ orderedBy: 'you', orderedWhat: 'priority' }, 3), null);
  assert.strictEqual(plan.raiseTo({ orderedBy: 'you', orderedWhat: 'rank' }, 3), 'high');
  assert.strictEqual(plan.raiseTo({ orderedBy: 'pm', orderedWhat: 'priority' }, 3), 'high');
});

test('ownTicket is a ticket the relay filed with its opening line, and testOf falls back to the workflow and then CI', () => {
  assert.strictEqual(plan.ownTicket({ createdBy: 'you', body: plan.FILED_BY + '\nmore' }), true);
  assert.strictEqual(plan.ownTicket({ createdBy: 'you', body: 'A very long title the relay cut at a word\n\n' + plan.FILED_BY + '\nmore' }), true, 'a cut title leads the body');
  assert.strictEqual(plan.ownTicket({ createdBy: 'you', body: 'A person wrote this.' }), false);
  assert.strictEqual(plan.ownTicket({ createdBy: 'pm', body: plan.FILED_BY }), false);
  assert.strictEqual(plan.ownTicket({ createdBy: 'you', body: 'other' }), false);
  assert.strictEqual(plan.ownTicket(null), false);
  assert.strictEqual(plan.testOf({ tests: { names: [] }, workflow: 'Nightly' }), 'Nightly');
  assert.strictEqual(plan.testOf({}), 'CI');
  assert.strictEqual(plan.testOf({ tests: { names: ['x'.repeat(200)] } }).length, 120);
});

test('Audit and CI both fail on one push: stateOf lists each failed workflow, and the relay reruns the CI run once while Audit is red', async (t) => {
  const { stateOf } = require('../main-ci.ts');
  const AUDIT_URL = 'https://github.com/acme/widgets/actions/runs/50';
  const AUDIT = run({ databaseId: 50, workflowName: 'Audit', conclusion: 'failure', url: AUDIT_URL, headSha: 'b'.repeat(40), createdAt: '2026-11-20T11:01:00Z' });
  const both = stateOf([AUDIT, FAILED]);
  assert.deepStrictEqual(both.runs.map((r) => r.workflow), ['Audit', 'CI']);
  assert.strictEqual(both.run.url, AUDIT_URL);
  assert.strictEqual(stateOf([FAILED]).runs.length, 1);
  const { R, answer, reruns, ticket } = await room(t);
  await ticket({ title: 'Next work' });
  answer({ runs: [AUDIT, FAILED], logs: { 42: LOG, 50: 'Found 1 advisory in js-yaml\n' } });
  assert.strictEqual((await R.call('POST', '/autopilot', { on: true })).status, 200);
  await until(() => reruns().includes('42 --failed -R acme/widgets'), 'the rerun of the CI run');
  await until(async () => (await R.call('GET', '/needs-you')).body.items.length > 0, 'the room to settle');
  assert.strictEqual(reruns().filter((x) => x.startsWith('42 ')).length, 1, 'the CI run is rerun once');
});
