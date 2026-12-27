// 1969 part 2: the work table (relay/waits.ts) has a row, with an owner, a reason, a code, since and a look again time, for each other
// place that makes work wait: a task in review, queued or in changes requested, a ticket the PM is asked to check, a proposal that waits
// for the PM, and a paused room. Each has an allowed case (the row is written with the state) and a refused one (the state ends, the row goes).
// The walk at the end goes over every task state and every hand-over reason and fails when one can wait with no row. The ticket holds and the
// update that waits go through a real relay in relay/test/waits-states-relay.test.ts. Time is the fake clock (relay/test/fake-clock.ts).
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import fs from 'fs';
import os from 'os';
import path from 'path';
import test, { mock } from 'node:test';
import assert from 'node:assert';
import { fakeClock } from './fake-clock.ts';

const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'waits-states-')));
Object.assign(process.env, { RELAY_STATE_DIR: dir, RELAY_PAUSE_FILE: path.join(dir, 'pause.json'), RELAY_JAMS_FILE: path.join(dir, 'jams.json'), RELAY_PROPOSALS: '1', RELAY_PROPOSAL_LIMIT_MS: String(30 * 60000) });
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
const { swappable, fake } = require('./fake-module.ts');
const terminal = swappable('terminal.ts');
const waits = require('../waits.ts');
const tasks = require('../tasks.ts');
const runs = require('../autopilot-runs.ts');
const pause = require('../pause.ts');
const proposals = require('../proposals.ts');
const pmCheck = require('../pm-check.ts');
const code = require('../pm-check-code.ts');
const prsModule = require('../pm-check-prs.ts');

const clock = fakeClock(Date.parse('2026-12-27T10:00:00Z'));
waits.setClock(clock);
const CH = 'room';
const onDisk = () => JSON.parse(fs.readFileSync(path.join(dir, 'waits.json'), 'utf8'));
const make = (id) => { const t: any = { id, ticket: 'T-' + id, title: id, state: 'building', by: 'Autopilot', pr: 'https://github.com/acme/widgets/pull/7', repo: dir, worktree: dir, base: 'main', owner: null, history: [] }; (tasks.list(CH) as any[]).push(t); return t; };
const complete = (row) => {
  assert.ok(row, 'a row');
  assert.ok(row.owner && row.code && row.reason && row.step >= 1 && row.step <= 4, JSON.stringify(row));
  assert.ok(Date.parse(row.lookAt) > Date.parse(row.since), 'look again is after since: ' + JSON.stringify(row));
};

test('a task in review, queued or in changes requested has a row with the state, and a task that goes to building or done has none', () => {
  const t = make('walk');
  const want = { in_review: ['review', 'relay', 1], queued: ['queued', 'relay', 1], changes_requested: ['changes-requested', 'dev', 3] };
  for (const [state, [codeOf, owner, step]] of Object.entries(want)) {
    clock.advance(1000);
    tasks.setState(CH, t, state, 'Autopilot', 'Because of ' + state + '.');
    const row = waits.get(CH, t);
    complete(row);
    assert.deepStrictEqual([row.state, row.code, row.owner, row.step, row.reason, row.since], [state, codeOf, owner, step, 'Because of ' + state + '.', new Date(clock.now()).toISOString()]);
    assert.deepStrictEqual(onDisk()[CH + ' task walk'], row, 'on disk');
  }
  for (const state of ['building', 'in_review', 'done']) {
    tasks.setState(CH, t, 'in_review' === state ? 'in_review' : state, 'Autopilot', 'x');
    assert.strictEqual(!!waits.get(CH, t), state === 'in_review', state);
  }
});

test('a task that stays in review keeps its since, and the look again time follows the clock', () => {
  const t = make('keep');
  tasks.setState(CH, t, 'in_review', 'Autopilot', 'one');
  const first = waits.get(CH, t);
  clock.advance(60000);
  waits.put(CH, t, 'in_review', 'review', 'two');
  const second = waits.get(CH, t);
  assert.strictEqual(second.since, first.since);
  assert.strictEqual(Date.parse(second.lookAt) - clock.now(), waits.RELAY_LOOK_MS);
});

test('at start a task found in review with no row gets one', () => {
  const t: any = { id: 'found', state: 'in_review', history: [{ at: '2026-12-26T08:00:00.000Z', type: 'moved', from: 'building', to: 'in_review', note: 'Review began.' }] };
  assert.deepStrictEqual(waits.reconcile({ [CH]: [t] }).added, 1);
  const row = waits.get(CH, t);
  assert.deepStrictEqual([row.code, row.since, row.reason], ['review', '2026-12-26T08:00:00.000Z', 'Review began.']);
  assert.deepStrictEqual(waits.reconcile({ [CH]: [Object.assign({}, t, { state: 'done' })] }), { added: 0, dropped: 1 });
  assert.strictEqual(waits.get(CH, t), null);
});

test('a proposal that waits for the PM has a row until it is decided', () => {
  const made = proposals.add(CH, { title: 'Radio clips', text: 'x', by: 'Dev', source: 'dev', terminal: 't1', priority: 'normal', fromPr: null });
  const row = waits.getItem(CH, 'proposal', made.proposal.id);
  complete(row);
  assert.deepStrictEqual([row.owner, row.code, row.state, row.step], ['pm', 'proposal-wait', 'waiting', 3]);
  assert.strictEqual(Date.parse(row.lookAt) - Date.parse(row.since), 30 * 60000, 'it looks again at the limit');
  assert.ok(proposals.decide(CH, made.proposal.id, { outcome: 'dropped', why: 'no' }));
  assert.strictEqual(waits.getItem(CH, 'proposal', made.proposal.id), null);
  assert.strictEqual(proposals.decide(CH, made.proposal.id, { outcome: 'nonsense', why: 'no' }), null, 'a refused decision changes nothing');
});

test('a ticket the PM is asked to check has a row until the ask ends', () => {
  const PM = { id: 'pm1', role: 'pm', startedAt: '2026-11-25T10:00:00Z', sessionId: 's1' };
  const A = { id: '225', createdAt: '2026-11-25T09:00:00Z', title: 'Ticket', status: 'ready', body: 'Do it.' };
  code.seed(A, { merged: [], log: [] });
  const real = terminal.all;
  terminal.all = () => [PM];
  fake('delivery.ts', { save: () => {}, drop: () => {} });
  pmCheck.forget(); prsModule.seed([]);
  try {
    assert.ok(pmCheck.consult(CH, A, [A]).wait);
    const row = waits.getItem(CH, 'pm-check', '225');
    complete(row);
    assert.deepStrictEqual([row.owner, row.code, row.step], ['pm', 'pm-check', 3]);
    pmCheck.forget();
    assert.strictEqual(waits.getItem(CH, 'pm-check', '225'), null, 'the ask ended');
  } finally { terminal.all = real; fake('delivery.ts', {}); pmCheck.forget(); }
});

test('a paused room has a row with its kind of pause until it resumes, and a pause with a time looks again then', () => {
  assert.strictEqual(waits.getItem('*', 'room', 'pause'), null);
  assert.strictEqual(pause.resume('x').status, 409, 'resuming a room that is not paused changes nothing');
  assert.strictEqual(waits.getItem('*', 'room', 'pause'), null);
  mock.timers.enable({ apis: ['Date'], now: clock.now() });
  assert.strictEqual(pause.pause({}, CH).status, 200);
  const person = waits.getItem('*', 'room', 'pause');
  complete(person);
  assert.deepStrictEqual([person.code, person.owner, person.state, person.step], ['pause-person', 'you', 'paused', 4]);
  pause.resume('the person', CH);
  assert.strictEqual(waits.getItem('*', 'room', 'pause'), null);
  const until = clock.now() + 3 * 3600000;
  assert.strictEqual(pause.pause({ until, why: 'usage-limit' }, CH).status, 200);
  const limit = waits.getItem('*', 'room', 'pause');
  assert.deepStrictEqual([limit.code, limit.owner, Date.parse(limit.lookAt)], ['pause-usage-limit', 'relay', until]);
  mock.timers.tick(11 * 60000);
  assert.ok(pause.fromSignIn(CH, 'a session'));
  assert.strictEqual(waits.getItem('*', 'room', 'pause').code, 'pause-sign-in', 'a sign-in failure changes the kind');
  pause.resume('the person', CH);
  mock.timers.reset();
  assert.strictEqual(waits.getItem('*', 'room', 'pause'), null);
});

test('the walk: every task state, every hand-over reason and every kind of row has an owner and a look again time, or is a state that does not wait', () => {
  const known = [...Object.keys(waits.TASK_CODES), 'waiting_on_you', ...waits.NOT_WAITING].sort();
  assert.deepStrictEqual([...tasks.STATES].sort(), known, 'a new task state must say whether it waits');
  for (const state of tasks.STATES) {
    const t = make('s-' + state);
    clock.advance(1000);
    tasks.setState(CH, t, state, 'Autopilot', 'x', undefined, state === 'waiting_on_you' ? { code: 'ci-red', why: 'CI failed.' } : undefined);
    if (waits.NOT_WAITING.includes(state)) assert.strictEqual(waits.get(CH, t), null, state);
    else complete(waits.get(CH, t));
  }
  for (const reason of Object.keys(runs.REASONS)) {
    const t = make('r-' + reason);
    tasks.setState(CH, t, 'waiting_on_you', 'Autopilot', 'x', undefined, { code: reason, why: reason });
    complete(waits.get(CH, t));
  }
  for (const c of Object.keys(waits.WAITS)) assert.ok(waits.WAITS[c][1] >= 1 && waits.WAITS[c][1] <= 4, c);
  for (const row of waits.list()) complete(row);
});

test('every ticket hold the code can produce has a row with an owner and a look again time, and a ticket that no longer holds has none', () => {
  const holds = {
    'pm-check-held': { id: 'H1', status: 'triage', proposal: { action: 'close', ids: [], why: 'On main.', by: 'relay' } },
    'proposal-open': { id: 'H2', status: 'ready', proposal: { action: 'merge', ids: ['H1'], why: 'Same work.', by: 'PM' } },
    'marked-hold': { id: 'H3', status: 'ready', mark: 'hold' }
  };
  assert.deepStrictEqual(Object.keys(holds).sort(), ['marked-hold', 'pm-check-held', 'proposal-open'], 'a new hold code needs a fixture here');
  for (const [codeOf, ticket] of Object.entries(holds)) {
    assert.strictEqual(waits.ticketHold(ticket).code, codeOf);
    const row = waits.syncTicket(CH, ticket);
    complete(row);
    assert.deepStrictEqual([row.code, row.owner, row.state, row.item], [codeOf, 'you', 'held', { kind: 'ticket', id: ticket.id }]);
    const ended = Object.assign({}, ticket, { proposal: null, mark: null });
    assert.strictEqual(waits.syncTicket(CH, ended), null, codeOf + ' ended');
    assert.strictEqual(waits.getItem(CH, 'ticket', ticket.id), null);
  }
  assert.strictEqual(waits.ticketHold({ id: 'H4', status: 'started', mark: 'hold' }), null, 'a mark on a ticket that started holds nothing');
});
