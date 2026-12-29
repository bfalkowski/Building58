// A permission prompt that waits for the limit is refused, never approved (relay/prompt-limit.ts).
import test from 'node:test';
import assert from 'node:assert';
import { REFUSAL, asksPermission, due, noteWait, refuse, refuseAll } from '../prompt-limit.ts';

const MIN = 60 * 1000;
const desk = (o?) => Object.assign({ state: 'waiting', waitKind: 'permission', waitingAt: 1000, refusedAt: 0 }, o);
const settings = { on: true, minutes: 15 };

test('a permission prompt is refused at the limit, not before, and the rule off refuses nothing', () => {
  const t = desk();
  assert.strictEqual(due(t, 1000 + 15 * MIN - 1, settings), false);
  assert.strictEqual(due(t, 1000 + 15 * MIN, settings), true);
  assert.strictEqual(due(t, 1000 + 15 * MIN, { on: false, minutes: 15 }), false);
  assert.strictEqual(due(t, 1000 + 15 * MIN, { on: true, minutes: 30 }), false);
  assert.strictEqual(due(t, 1000 + 30 * MIN, { on: true, minutes: 30 }), true);
});

test('a question, a working session and an ended desk are left alone', () => {
  const late = 1000 + 60 * MIN;
  assert.strictEqual(due(desk({ waitKind: 'question' }), late, settings), false);
  assert.strictEqual(due(desk({ state: 'working' }), late, settings), false);
  assert.strictEqual(due(desk({ exited: true }), late, settings), false);
  assert.strictEqual(due(desk({ stopped: true }), late, settings), false);
});

test('the same wait is refused once, a new wait again', () => {
  const t = desk();
  const late = 1000 + 20 * MIN;
  const refused = [];
  refuseAll([t], late, settings, (x) => { x.refusedAt = late; refused.push(x); });
  refuseAll([t], late + MIN, settings, (x) => refused.push(x));
  assert.strictEqual(refused.length, 1);
  t.waitingAt = late + 2 * MIN;
  assert.strictEqual(due(t, late + 2 * MIN + 15 * MIN, settings), true);
});

test('the relay only refuses: it writes Escape and nothing else, and tells the session the refusal text', () => {
  const written = [], told = [];
  const t = desk({ io: { write: (d) => written.push(d) } });
  refuse(t, 5000, (text) => told.push(text));
  assert.deepStrictEqual(written, ['\x1b']);
  assert.deepStrictEqual(told, ['No person is here. Do this another way, or stop and say what you could not do.']);
  assert.strictEqual(told[0], REFUSAL);
  assert.strictEqual(t.refusedAt, 5000);
});

test('a person who answered, or a tool that ended, is not interrupted', () => {
  const late = 1000 + 60 * MIN;
  assert.strictEqual(due(desk({ answeredAt: 2000 }), late, settings), false);
  assert.strictEqual(due(desk({ answeredAt: 500 }), late, settings), true);
  assert.strictEqual(due(desk({ waitKind: null }), late, settings), false);
});

test('a Notification sets the wait, and a permission prompt after a question restarts the clock', () => {
  const t: Record<string, any> = { state: 'idle' };
  noteWait(t, { notification_type: 'elicitation_dialog', message: 'q' }, 1000);
  assert.deepStrictEqual([t.state, t.waitKind, t.waitingAt], ['waiting', 'question', 1000]);
  noteWait(t, { notification_type: 'elicitation_dialog' }, 2000);
  assert.strictEqual(t.waitingAt, 1000);
  noteWait(t, { notification_type: 'permission_prompt' }, 1000 + 20 * MIN);
  assert.deepStrictEqual([t.waitKind, t.waitingAt], ['permission', 1000 + 20 * MIN]);
  assert.strictEqual(due(t, 1000 + 21 * MIN, settings), false);
  assert.strictEqual(due(t, 1000 + 35 * MIN, settings), true);
});

test('a Notification asks permission by its type, or by its words when it has no type', () => {
  assert.strictEqual(asksPermission({ notification_type: 'permission_prompt' }), true);
  assert.strictEqual(asksPermission({ notification_type: 'elicitation_dialog' }), false);
  assert.strictEqual(asksPermission({ message: 'Claude needs your permission to use Bash' }), true);
  assert.strictEqual(asksPermission({ message: 'Claude has a question' }), false);
});

import { ANSWERED, ENTER, noteAsk, askDue, answerFirst, answerAll } from '../prompt-limit.ts';
import { listOf, severityOf } from '../needs-you-plan.ts';
import { planOf } from '../needs-alert-plan.ts';

const ask = (question, labels, extra?) => ({ hook_event_name: 'PreToolUse', tool_name: 'AskUserQuestion', tool_input: { questions: [Object.assign({ question, options: labels.map((label) => ({ label })) }, extra)] } });
const waiter = (ev, o?) => { const t: Record<string, any> = Object.assign({ state: 'waiting', waitKind: 'question', waitingAt: 1000, refusedAt: 0, writes: [], io: { write: (d) => t.writes.push(d) } }, o); noteAsk(t, ev); return t; };

test('a question waits for the limit and gets its first option; a one-way door is refused and goes to Needs you at high severity with one push', () => {
  const late = 1000 + 15 * MIN;
  const reversible = waiter(ask('Which name for the helper?', ['parse (Recommended)', 'read']));
  const door = waiter(ask('Merge the PR now?', ['Yes', 'No']));
  const optionDoor = waiter(ask('What next?', ['Delete the branch', 'Keep it']));
  assert.strictEqual(askDue(reversible, late - 1, settings), false);
  assert.strictEqual(askDue(reversible, late, settings), true);
  assert.strictEqual(askDue(reversible, late, { on: false, minutes: 15 }), false);
  assert.strictEqual(askDue(door, late, settings), false);
  assert.strictEqual(askDue(optionDoor, late, settings), false);
  const told = [];
  const done = answerAll([reversible, door, optionDoor], late, settings, (t) => answerFirst(t, late, (x) => told.push(x)));
  assert.deepStrictEqual(done, [reversible]);
  assert.deepStrictEqual(reversible.writes, [ENTER]);
  assert.deepStrictEqual(told, [ANSWERED + 'parse (Recommended). Go on with it, or change it another way.']);
  assert.deepStrictEqual([door.writes, optionDoor.writes], [[], []]);
  assert.strictEqual(askDue(reversible, late + MIN, settings), false);

  assert.strictEqual(severityOf('one-way-door'), 'high');
  const seat = { terminal: 'a', who: 'Dev', role: 'Dev', live: 'waiting', message: 'Claude needs your input', oneWay: door.ask.oneWay, askText: door.ask.text };
  const items = listOf({ seats: [seat], tasks: [], waits: [], relays: [], desks: [], mains: [], mainFixes: [], writes: [] }).map((i) => Object.assign({}, i, { severity: severityOf(i.kind), id: 'seat a' }));
  assert.deepStrictEqual(items.map((i) => [i.kind, i.severity]), [['one-way-door', 'high']]);
  const plan = planOf({ items, track: { 'seat a': { due: 0, sent: 0 } }, now: 10, waitMs: 5, leased: false });
  assert.strictEqual(plan.send.length, 1);
  assert.strictEqual(listOf({ seats: [{ ...seat, oneWay: false }], tasks: [], waits: [], relays: [], desks: [], mains: [], mainFixes: [], writes: [] })[0].kind, 'question');
});

test('a question of several parts or multiple choice, and a tool that ended, are left alone', () => {
  const late = 1000 + 60 * MIN;
  assert.strictEqual(askDue(waiter(ask('Pick any', ['a', 'b'], { multiSelect: true })), late, settings), false);
  const two = ask('One?', ['a']); (two.tool_input.questions as any[]).push({ question: 'Two?', options: [{ label: 'b' }] });
  assert.strictEqual(askDue(waiter(two), late, settings), false);
  assert.strictEqual(askDue(waiter(ask('Name?', ['a']), { answeredAt: 2000 }), late, settings), false);
  const t = waiter(ask('Name?', ['a']));
  noteAsk(t, { hook_event_name: 'PreToolUse', tool_name: 'Bash' });
  assert.strictEqual(askDue(t, late, settings), false);
});
