// Relay actions a person undid (relay/undone-plan.ts): the three undo cases, the 24 hour limit, and the Needs you and Metrics views.
import test from 'node:test';
import assert from 'node:assert';
import { undoneOf, summary, needsOf, DAY } from '../undone-plan.ts';
import { listOf } from '../needs-you-plan.ts';

const T0 = Date.parse('2026-12-17T10:00:00Z');
const at = (min) => new Date(T0 + min * 60000).toISOString();
const task = (history, o?) => Object.assign({ id: 't1', ticket: '1791', history }, o);

test('a task the relay moved and a person moved back is counted, and the same move by the person is not', () => {
  const moved = [{ type: 'moved', from: 'in_review', to: 'waiting_on_you', by: 'Autopilot', at: at(0) }, { type: 'moved', from: 'waiting_on_you', to: 'in_review', by: 'you', at: at(12) }];
  const [u] = undoneOf({ tasks: [task(moved)] });
  assert.deepStrictEqual([u.kind, u.worker, u.minutes, u.what, u.undid], ['move', 'Autopilot', 12, 'moved ticket 1791 from in review to waiting on you', 'moved it back to in review']);
  const own = [{ type: 'moved', from: 'in_review', to: 'waiting_on_you', by: 'you', at: at(0) }, { type: 'moved', from: 'waiting_on_you', to: 'in_review', by: 'you', at: at(12) }];
  assert.deepStrictEqual(undoneOf({ tasks: [task(own)] }), []);
  const elsewhere = [moved[0], { type: 'moved', from: 'waiting_on_you', to: 'done', by: 'you', at: at(12) }];
  assert.deepStrictEqual(undoneOf({ tasks: [task(elsewhere)] }), [], 'a move to another state is not a move back');
  const again = [moved[0], { type: 'moved', from: 'waiting_on_you', to: 'building', by: 'relay', at: at(5) }, moved[1]];
  assert.deepStrictEqual(undoneOf({ tasks: [task(again)] }), [], 'the relay moved it again first');
});

test('a ticket the relay rejected or closed as a duplicate and a person brought back is counted', () => {
  const back = { stage: 'moved', from: 'rejected', to: 'triage', by: 'you', at: at(30) };
  const rejected = undoneOf({ tickets: [{ id: '55', entries: [{ stage: 'moved', from: 'ready', to: 'rejected', by: 'relay', at: at(0) }, back] }] });
  assert.deepStrictEqual(rejected.map((u) => [u.kind, u.worker, u.what, u.minutes]), [['ticket', 'the relay', 'rejected ticket 55', 30]]);
  const dup = undoneOf({ tickets: [{ id: '56', entries: [{ stage: 'proposal-approved', action: 'merge', by: 'Lead', at: at(0) }, back] }] });
  assert.deepStrictEqual(dup.map((u) => [u.worker, u.what]), [['Lead', 'closed as a duplicate ticket 56']]);
  const own = undoneOf({ tickets: [{ id: '57', entries: [{ stage: 'moved', from: 'ready', to: 'rejected', by: 'you', at: at(0) }, back] }] });
  assert.deepStrictEqual(own, [], 'a ticket the person rejected is theirs');
  const declined = undoneOf({ tickets: [{ id: '58', entries: [{ stage: 'proposal-approved', action: 'blockers', by: 'relay', at: at(0) }, back] }] });
  assert.deepStrictEqual(declined, [], 'a change of blockers is not a close');
});

test('a Dev the relay restarted and a person stopped is counted, and a stop by the Lead is not', () => {
  const [u] = undoneOf({ tasks: [task([{ type: 'restarted', by: 'relay', at: at(0) }, { type: 'stopped', by: 'you', at: at(3) }])] });
  assert.deepStrictEqual([u.kind, u.worker, u.what, u.undid, u.minutes], ['restart', 'the relay', 'restarted the Dev of ticket 1791', 'stopped it', 3]);
  assert.deepStrictEqual(undoneOf({ tasks: [task([{ type: 'resumed', by: 'you', at: at(0) }, { type: 'stopped', by: 'you', at: at(3) }])] }), []);
  assert.deepStrictEqual(undoneOf({ tasks: [task([{ type: 'restarted', by: 'relay', at: at(0) }, { type: 'stopped', by: 'Lead', at: at(3) }])] }), []);
});

test('a change by the person after 24 hours is not counted, and one just inside it is', () => {
  const pair = (min) => task([{ type: 'moved', from: 'in_review', to: 'waiting_on_you', by: 'relay', at: at(0) }, { type: 'moved', from: 'waiting_on_you', to: 'in_review', by: 'you', at: at(min) }]);
  assert.strictEqual(undoneOf({ tasks: [pair(DAY / 60000)] }).length, 1);
  assert.strictEqual(undoneOf({ tasks: [pair(DAY / 60000 + 1)] }).length, 0);
  const late = [{ type: 'restarted', by: 'relay', at: at(0) }, { type: 'stopped', by: 'you', at: at(DAY / 60000 + 1) }];
  assert.deepStrictEqual(undoneOf({ tasks: [task(late)] }), []);
  const lateTicket = [{ stage: 'moved', to: 'rejected', by: 'relay', at: at(0) }, { stage: 'moved', from: 'rejected', to: 'triage', by: 'you', at: at(DAY / 60000 + 1) }];
  assert.deepStrictEqual(undoneOf({ tickets: [{ id: '9', entries: lateTicket }] }), []);
});

test('the summary counts by worker for the range, and Needs you names the action, who undid it and drops old ones', () => {
  const tasks = [task([{ type: 'moved', from: 'in_review', to: 'waiting_on_you', by: 'Autopilot', at: at(0) }, { type: 'moved', from: 'waiting_on_you', to: 'in_review', by: 'you', at: at(12) }, { type: 'restarted', by: 'relay', at: at(20) }, { type: 'stopped', by: 'you', at: at(21) }])];
  const list = undoneOf({ tasks });
  const s = summary(list, T0 - DAY);
  assert.deepStrictEqual(s.workers.map((w) => [w.worker, w.count]), [['Autopilot', 1], ['the relay', 1]]);
  assert.strictEqual(summary(list, T0 + DAY).total, 0, 'older than the range');
  const [n] = needsOf(list, T0 + 3600000).filter((x) => x.worker === 'Autopilot');
  assert.strictEqual(n.line, 'Autopilot moved ticket 1791 from in review to waiting on you. You moved it back to in review 12 minutes later.');
  assert.deepStrictEqual(needsOf(list, T0 + 4 * DAY), []);
  const items = listOf({ undone: needsOf(list, T0 + 3600000) });
  assert.deepStrictEqual(items.map((i) => [i.kind, i.who, i.ticket]), [['undone', 'the relay', '1791'], ['undone', 'Autopilot', '1791']]);
});
