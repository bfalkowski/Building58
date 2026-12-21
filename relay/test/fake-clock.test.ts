// relay/test/fake-clock.ts moves only when advance is called, and runs a timer when its time comes, not before.
import test from 'node:test';
import assert from 'node:assert';
import { fakeClock } from './fake-clock.ts';

test('a timeout runs at its time and not a millisecond before, an interval each period, and clear stops one', () => {
  const clock = fakeClock(1000);
  const seen: string[] = [];
  clock.setTimeout(() => seen.push('t@' + clock.now()), 600);
  const every = clock.setInterval(() => seen.push('i@' + clock.now()), 250);
  const cleared = clock.setTimeout(() => seen.push('never'), 100);
  clock.clear(cleared);
  clock.advance(599);
  assert.deepStrictEqual(seen, ['i@1250', 'i@1500']);
  clock.advance(1);
  assert.deepStrictEqual(seen, ['i@1250', 'i@1500', 't@1600']);
  clock.clear(every);
  clock.advance(1000);
  assert.strictEqual(seen.length, 3);
  assert.strictEqual(clock.now(), 2600);
  assert.strictEqual(clock.pending(), 0);
});
