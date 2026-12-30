// Epics (relay/epic-plan.ts, relay/epic-store.ts, relay/blockers.ts): who may join, when a blocker is settled, when the landing PR opens,
// that the Lead never merges it, and that the tickets stay out of Done until it merges.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import * as plan from '../epic-plan.ts';
import { unsettled } from '../blockers.ts';
import { statusOf } from '../ticket-follow-plan.ts';
import { canStart, nextTicket } from '../autopilot-plan.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'epic-store-'));
process.env.RELAY_STATE_DIR = dir;
for (const k of ['RELAY_TICKET_MIRROR', 'RELAY_TICKET_REPO', 'RELAY_STORE', 'RELAY_TICKET_FOLDER', 'RELAY_JIRA_URL', 'RELAY_JIRA_USER', 'RELAY_JIRA_TOKEN']) delete process.env[k];
process.env.RELAY_TICKET_STORE = 'local';
const { taskBody } = await import('../tickets.ts');
const store = await import('../epic-store.ts');

const tk = (id, extra?) => Object.assign({ id, title: 'T ' + id, body: 'Do it.', status: 'ready', repo: '/r', base: 'main', blockedBy: [], approvedBy: 'you', createdBy: 'PM', kind: 'bug' }, extra);
const epic = (extra?) => Object.assign({ id: 'E1', name: 'Pair', branch: 'epic/E1-pair', repo: '/r', from: 'main', tickets: ['1', '2'], state: 'open', landing: null, conflict: null, red: null }, extra);

test('who may join an epic: two open tickets of one repo and base, in no other open epic', () => {
  const all = [tk('1'), tk('2'), tk('3', { status: 'started' }), tk('4', { repo: '/other' }), tk('5', { base: 'dev' }), tk('6', { status: 'triage' })];
  assert.strictEqual(plan.createProblem('Pair', ['1', '2'], [], all), null);
  assert.strictEqual(plan.createProblem('Pair', ['1', '6'], [], all), null, 'Triage and Ready both join');
  assert.strictEqual(plan.createProblem('', ['1', '2'], [], all).error, 'bad_name');
  assert.strictEqual(plan.createProblem('Pair', ['1'], [], all).error, 'bad_tickets');
  assert.strictEqual(plan.createProblem('Pair', ['1', '9'], [], all).error, 'no_ticket');
  assert.strictEqual(plan.createProblem('Pair', ['1', '3'], [], all).error, 'not_open', 'a started ticket has a base already');
  assert.strictEqual(plan.createProblem('Pair', ['1', '4'], [], all).error, 'bad_repo');
  assert.strictEqual(plan.createProblem('Pair', ['1', '5'], [], all).error, 'bad_base');
  assert.strictEqual(plan.createProblem('Pair', ['1', '2'], [epic({ tickets: ['2', '7'] })], all).error, 'in_epic', 'at most one epic');
  assert.strictEqual(plan.createProblem('Pair', ['1', '2'], [epic({ tickets: ['2', '7'], state: 'landed' })], all), null, 'a landed epic frees its tickets');
});

test('the branch is named from the id and the name, with letters, digits and dashes only', () => {
  assert.strictEqual(plan.branchOf('E3', 'Epics: a/b  c!'), 'epic/E3-epics-a-b-c');
  assert.match(plan.branchOf('E3', 'x'.repeat(200)), /^epic\/E3-x{40}$/);
});

test('a blocker merged to the epic is settled for a sibling, and a blocker outside the epic still waits for main', () => {
  const first = tk('1', { status: 'started', epic: 'E1', mergedToEpic: 'E1' });
  const second = tk('2', { blockedBy: ['1'], epic: 'E1' });
  assert.deepStrictEqual(unsettled(second, [first, second]), [], 'the sibling merged to the epic: startable');
  const open = { ...first, mergedToEpic: undefined };
  assert.deepStrictEqual(unsettled(second, [open, second]), ['1'], 'the sibling is not merged to the epic yet: waits');
  const outside = tk('9', { status: 'started', epic: 'E2', mergedToEpic: 'E2' });
  const blockedOnOutside = tk('2', { blockedBy: ['9'], epic: 'E1' });
  assert.deepStrictEqual(unsettled(blockedOnOutside, [outside, blockedOnOutside]), ['9'], 'merged to another epic is not done on main');
  const notInEpic = tk('3', { blockedBy: ['1'] });
  assert.deepStrictEqual(unsettled(notInEpic, [first, notInEpic]), ['1'], 'a ticket outside the epic waits for main');
  const doneOnMain = tk('9', { status: 'done' });
  assert.deepStrictEqual(unsettled(blockedOnOutside, [doneOnMain, blockedOnOutside]), [], 'done on main still settles');
});

test('Autopilot may start the blocked sibling once the first merges to the epic, not before', () => {
  const second = tk('2', { blockedBy: ['1'], epic: 'E1' });
  const waiting = tk('1', { status: 'started', epic: 'E1' });
  const merged = tk('1', { status: 'started', epic: 'E1', mergedToEpic: 'E1' });
  assert.strictEqual(canStart(second, [waiting, second]), false);
  assert.strictEqual(canStart(second, [merged, second]), true);
  assert.strictEqual(nextTicket([merged, second], () => false, null, 0).id, '2');
});

test('a ticket of an epic has the epic branch as the base of its task', () => {
  const based = tk('2', { base: 'epic/E1-pair', epic: 'E1' });
  assert.strictEqual(taskBody('c', based, 'Autopilot').base, 'epic/E1-pair');
});

test('a merged task is merged to the epic only when its base is the epic branch and its PR merged', () => {
  const e = epic();
  assert.strictEqual(plan.mergedTo(e, { state: 'done', pr: 'https://x/pull/3', base: 'epic/E1-pair' }), true);
  assert.strictEqual(plan.mergedTo(e, { state: 'done', pr: 'https://x/pull/3', base: 'main' }), false, 'merged to main is not merged to the epic');
  assert.strictEqual(plan.mergedTo(e, { state: 'in_review', pr: 'https://x/pull/3', base: 'epic/E1-pair' }), false);
  assert.strictEqual(plan.mergedTo(e, { state: 'done', pr: null, base: 'epic/E1-pair' }), false);
  assert.strictEqual(plan.mergedTo(e, null), false);
});

test('tickets stay out of Done until the landing PR merges', () => {
  const open = epic(), landed = epic({ state: 'landed' });
  const facts = (e) => ({ ticketStatus: 'started', hasTask: true, taskState: 'done', notNeeded: false, partsOwed: plan.holdsDone(e) });
  assert.strictEqual(statusOf(facts(open)), 'started', 'the task merged to the epic: the ticket stays Started');
  assert.strictEqual(statusOf(facts(landed)), 'done', 'the landing PR merged: it closes');
});

test('the landing PR opens once every ticket is merged to the epic, once, and is told apart when it merges or closes', () => {
  const e = epic();
  assert.strictEqual(plan.landingStep(e, { merged: { 1: true, 2: false } }).act, 'wait');
  assert.strictEqual(plan.landingStep(e, { merged: { 1: true, 2: true } }).act, 'open');
  const open = epic({ landing: { url: 'https://github.com/o/r/pull/9', number: 9 } });
  assert.strictEqual(plan.landingStep(open, { merged: { 1: true, 2: true }, landing: { state: 'OPEN' } }).act, 'wait', 'no second PR');
  assert.strictEqual(plan.landingStep(open, { merged: {}, landing: { state: 'MERGED' } }).act, 'landed');
  assert.strictEqual(plan.landingStep(open, { merged: {}, landing: { state: 'CLOSED' } }).act, 'closed');
  assert.strictEqual(plan.landingStep(epic({ state: 'landed' }), { merged: { 1: true, 2: true } }).act, 'none');
});

test('the landing PR is refused to everyone who asks, by number or link, and a task PR is not', () => {
  const epics = [epic({ landing: { url: 'https://github.com/o/r/pull/9', number: 9 } })];
  for (const ref of ['9', '#9', 'https://github.com/o/r/pull/9']) assert.strictEqual(plan.landingRefused(epics, ref), true, ref);
  for (const ref of ['10', '', 'https://github.com/o/r/pull/19']) assert.strictEqual(plan.landingRefused(epics, ref), false, ref);
  assert.strictEqual(plan.landingRefused([epic()], '9'), false, 'an epic with no landing PR refuses nothing');
});

test('the landing body lists each ticket and its PR, and Needs you shows the landing, a conflict and a red run', () => {
  const body = plan.landingBody(epic(), [{ id: '1', title: 'First', pr: 'https://github.com/o/r/pull/3' }, { id: '2', title: 'Second', pr: 'https://github.com/o/r/pull/4' }]);
  assert.match(body, /#1 First \(https:\/\/github.com\/o\/r\/pull\/3\)/);
  assert.match(body, /#2 Second \(https:\/\/github.com\/o\/r\/pull\/4\)/);
  assert.deepStrictEqual(plan.itemsOf([epic()]), [], 'nothing to show');
  const items = plan.itemsOf([epic({ landing: { url: 'https://github.com/o/r/pull/9', number: 9 }, conflict: { why: 'CONFLICT in a.ts' }, red: { workflow: 'CI', url: 'https://x/run/1' } }), epic({ id: 'E2', state: 'landed', landing: { url: 'u', number: 1 } })]);
  assert.deepStrictEqual(items.map((i) => i.id), ['epic-conflict E1', 'epic-red E1', 'epic-landing E1']);
  assert.ok(items.every((i) => i.kind === 'epic'));
  const rejected = plan.itemsOf([epic({ rejected: ['2'] })]);
  assert.deepStrictEqual(rejected.map((i) => i.id), ['epic-rejected E1']);
  assert.match(rejected[0].line, /2 was rejected/);
  assert.deepStrictEqual(plan.itemsOf([epic({ rejected: [] })]), []);
  const closed = plan.itemsOf([epic({ landing: { url: 'https://github.com/o/r/pull/9', number: 9 }, landingClosed: true })]);
  assert.match(closed[0].line, /closed without merging/);
  assert.doesNotMatch(items[2].line, /closed without merging/);
});

test('the base is merged into the branch only when the branch is behind it', () => {
  assert.strictEqual(plan.syncStep({ behind: true }).act, 'merge-main');
  assert.strictEqual(plan.syncStep({ behind: false }).act, 'none');
});

test('the store marks tickets of an open epic and the ones merged to it, and drops a landed epic', () => {
  store.add('c', epic());
  const merged = { state: 'done', pr: 'https://x/pull/3', base: 'epic/E1-pair' };
  const list = store.decorate('c', [tk('1'), tk('2'), tk('3')], (t) => (t.id === '1' ? merged : null));
  assert.deepStrictEqual(list.map((t) => [t.epic, t.mergedToEpic]), [['E1', 'E1'], ['E1', undefined], [undefined, undefined]]);
  assert.strictEqual(store.holds('c', '2'), true);
  assert.strictEqual(store.holds('c', '3'), false);
  assert.strictEqual(store.landingRefused('c', '9'), false);
  store.change('c', 'E1', { landing: { url: 'https://github.com/o/r/pull/9', number: 9 } });
  assert.strictEqual(store.landingRefused('c', '9'), true);
  store.change('c', 'E1', { state: 'landed' });
  assert.strictEqual(store.holds('c', '2'), false);
  assert.strictEqual(store.decorate('c', [tk('1', { epic: 'E1', mergedToEpic: 'E1' })], () => merged)[0].epic, undefined, 'a landed epic leaves no mark');
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dir, 'epics.json'), 'utf8')).c[0].state, 'landed', 'kept in the state folder');
});
