// relay/hooks.ts holds the callbacks modules add for each other, so a module can add one while the module that
// calls it has not finished loading. A list keeps every callback in order, a slot keeps the last one (its
// default until then), and deliveryDrop drops held deliveries whether delivery.ts loaded before or after.
import test from 'node:test';
import assert from 'node:assert';
import * as hooks from '../hooks.ts';

test('a list keeps each callback in order, and one never added is not there', () => {
  const ends = hooks.list();
  const a = () => 'a', b = () => 'b';
  ends(a); ends(b);
  assert.deepStrictEqual(ends.fns, [a, b]);
  assert.ok(!ends.fns.includes(() => 'a'), 'a function that was not added is not in it');
  assert.deepStrictEqual(hooks.list().fns, [], 'a new list starts empty');
});

test('a slot gives its default until a callback is set, and then only the last one set', () => {
  const work = hooks.slot<Function>(() => 'default');
  assert.strictEqual(work.fn(1), 'default');
  work((n) => 'first ' + n);
  work((n) => 'second ' + n);
  assert.strictEqual(work.fn(2), 'second 2');
});

test('a module adds its callback before or after the module that calls it loads, and both are called', () => {
  const told = [];
  hooks.sessionEnd((channel) => told.push('early ' + channel));
  const enders = hooks.sessionEnd.fns;
  hooks.sessionEnd((channel) => told.push('late ' + channel));
  for (const fn of enders) fn('room', {}, 0, false);
  assert.deepStrictEqual(told.slice(-2), ['early room', 'late room']);
});

test('a drop rule runs on the held deliveries whether it comes before delivery.ts loads or after', async () => {
  const before = (key) => key.startsWith('old ');
  hooks.deliveryDrop(before);
  const dropped = [];
  const keys = ['old one', 'new one', 'review-start 7'];
  await import('../delivery.ts');
  hooks.deliveryDropper((test) => { for (const k of keys) if (test(k)) dropped.push(k); });
  assert.deepStrictEqual(dropped.filter((k) => k === 'old one'), ['old one'], 'the rule added first runs when the dropper comes');
  hooks.deliveryDrop((key) => key.startsWith('review-start '));
  assert.ok(dropped.includes('review-start 7'), 'a rule added after runs at once');
  assert.ok(!dropped.includes('new one'), 'a key no rule matches stays');
});

test('the tasks events are one emitter, the same one relay/tasks.ts gives', async () => {
  const tasks = await import('../tasks.ts');
  assert.strictEqual(tasks.events, hooks.taskEvents);
  let heard = null;
  hooks.taskEvents.once('state', (channel, task) => { heard = [channel, task.id]; });
  tasks.events.emit('state', 'room', { id: 'T-1' });
  assert.deepStrictEqual(heard, ['room', 'T-1']);
});
