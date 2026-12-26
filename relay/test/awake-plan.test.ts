// What keeps the computer awake and which sessions a sleep cut off (relay/awake-plan.ts), decided from data.
import test from 'node:test';
import assert from 'node:assert';
import { holds, woke, toolFor, cutBySleep, countOf, SLEPT } from '../awake-plan.ts';

const task = (extra?) => ({ state: 'building', running: true, ...extra });
const room = (extra?) => ({ keepAwake: true, autopilotOn: false, tasks: [task()], ...extra });

test('a running task that works holds the computer awake, and the same task with its worker gone holds nothing', () => {
  assert.strictEqual(holds(room()), true);
  assert.strictEqual(holds(room({ tasks: [task({ running: false })] })), false, 'a worker that has stopped holds nothing');
});
test('every state that works holds, and a task waiting on the person does not', () => {
  for (const state of ['building', 'changes_requested', 'in_review', 'queued']) assert.strictEqual(holds(room({ tasks: [task({ state })] })), true, state);
  for (const state of ['waiting_on_you', 'done', 'backlog']) assert.strictEqual(holds(room({ tasks: [task({ state })] })), false, state);
});
test('Autopilot on holds with no task, and no work holds nothing', () => {
  assert.strictEqual(holds(room({ tasks: [], autopilotOn: true })), true);
  assert.strictEqual(holds(room({ tasks: [] })), false);
});
test('the switch off holds nothing, whatever the work', () => {
  assert.strictEqual(holds(room({ keepAwake: false, autopilotOn: true })), false);
  assert.strictEqual(holds(room({ keepAwake: false })), false);
});
test('a gap past the limit is a wake, and a gap at the limit is not', () => {
  assert.strictEqual(woke(1000, 1000 + 30001, 30000), true);
  assert.strictEqual(woke(1000, 1000 + 30000, 30000), false);
  assert.strictEqual(woke(1000, 1000 + 5000, 30000), false);
});
test('a Mac uses caffeinate, another system uses only the tool it is told, and none holds nothing', () => {
  assert.strictEqual(toolFor('darwin', undefined), 'caffeinate');
  assert.strictEqual(toolFor('darwin', '/x/fake'), '/x/fake');
  assert.strictEqual(toolFor('linux', '/x/fake'), '/x/fake');
  assert.strictEqual(toolFor('linux', undefined), null);
  assert.strictEqual(toolFor('linux', ''), null);
});

const screenOf = (n) => 'x\n' + (SLEPT + '\n').repeat(n);
const idle = (extra?) => ({ exited: false, stopped: false, state: 'idle', round: null, screen: screenOf(1), ...extra });
test('a session whose screen shows one new sleep message is cut, and a session that is not cut is left alone', () => {
  assert.strictEqual(cutBySleep(idle(), 0), true);
  assert.strictEqual(cutBySleep(idle({ screen: 'nothing here' }), 0), false);
  assert.strictEqual(cutBySleep(null, 0), false);
});
test('a message from an earlier sleep is not new, and a second one is', () => {
  assert.strictEqual(countOf(screenOf(2)), 2);
  assert.strictEqual(cutBySleep(idle({ screen: screenOf(1) }), 1), false, 'the one before the wake does not count');
  assert.strictEqual(cutBySleep(idle({ screen: screenOf(2) }), 1), true);
});
test('a session that waits, works, runs a round, or has ended is not cut', () => {
  for (const extra of [{ state: 'waiting' }, { state: 'working' }, { round: { n: 1 } }, { exited: true }, { stopped: true }]) {
    assert.strictEqual(cutBySleep(idle(extra), 0), false, JSON.stringify(extra));
  }
});
test('a message far up the screen is not a cut, only one in the last lines', () => {
  assert.strictEqual(cutBySleep(idle({ screen: SLEPT + '\n' + 'y'.repeat(3000) }), 0), false);
});
