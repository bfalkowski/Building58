// Each wait on a session moves up one step when its limit passes, and an answer inside the limit stops it (ticket 1942).
import test from 'node:test';
import assert from 'node:assert';
import { WAITS, LIMITS, ASK_MS, REMIND_MS, stepOf } from '../wait-ladder.ts';
import { fakeClock } from './fake-clock.ts';

const T0 = 1_000_000;

test('the table lists the PM check, a proposal, the round-3 gate, a Lead stuck item, a review and a manager sign', () => {
  assert.deepStrictEqual(WAITS.map((w) => w.id), ['pm-check', 'proposal', 'round-gate', 'lead-stuck', 'review', 'red-idle', 'manager-sign']);
  assert.ok(WAITS.every((w) => w.why && w.on && w.limit(LIMITS) > 0));
});

for (const w of WAITS.filter((x) => x.ask)) {
  test(w.id + ': inside the limit it waits and an answer ends it; at the limit one fresh session is asked, once', () => {
    const limit = w.limit(LIMITS);
    assert.strictEqual(stepOf(w.id, { since: T0, now: T0 + limit - 1 }).step, 'wait');
    assert.strictEqual(stepOf(w.id, { since: T0, now: T0 + limit * 5, answered: true }).step, 'done', 'an answer stops every step');
    assert.strictEqual(stepOf(w.id, { since: T0, now: T0 + limit }).step, 'ask-session');
    assert.strictEqual(stepOf(w.id, { since: T0, now: T0 + limit + 1, askedAt: T0 + limit }).step, 'wait', 'asked once, it is not asked again');
  });
}

for (const w of WAITS.filter((x) => x.fallback)) {
  test(w.id + ': the safe default runs once the fresh session had its time, then the person hears once and is reminded', () => {
    const clock = fakeClock(T0), limit = w.limit(LIMITS), f: any = { since: T0 };
    const at = (ms) => { clock.advance(ms); f.now = clock.now(); return stepOf(w.id, f); };
    if (w.ask) {
      assert.strictEqual(at(limit).step, 'ask-session');
      f.askedAt = clock.now();
      assert.strictEqual(at(ASK_MS - 1).step, 'wait', 'the fresh session still has time');
      assert.deepStrictEqual(at(1), { step: 'relay-default', action: w.fallback });
    } else assert.deepStrictEqual(at(limit), { step: 'relay-default', action: w.fallback });
    f.defaultAt = clock.now();
    assert.strictEqual(at(0).step, 'person');
    assert.strictEqual(stepOf(w.id, f).push, true);
    f.pushedAt = clock.now();
    assert.strictEqual(at(REMIND_MS - 1).step, 'wait', 'one push, then quiet');
    assert.strictEqual(at(1).remind, true);
  });
}

for (const w of WAITS.filter((x) => !x.fallback)) {
  test(w.id + ': with no safe default the person comes after the fresh session had its time, and not before', () => {
    const limit = w.limit(LIMITS), askedAt = T0 + limit;
    if (!w.ask) {
      assert.strictEqual(stepOf(w.id, { since: T0, now: askedAt - 1 }).step, 'wait');
      assert.strictEqual(stepOf(w.id, { since: T0, now: askedAt }).push, true, 'no session is asked, so the person comes at the limit');
      return;
    }
    assert.strictEqual(stepOf(w.id, { since: T0, now: askedAt + ASK_MS - 1, askedAt }).step, 'wait');
    assert.deepStrictEqual(stepOf(w.id, { since: T0, now: askedAt + ASK_MS, askedAt }).push, true);
  });
}

test('a limit from the room settings moves the step, and an unknown wait runs nothing', () => {
  assert.strictEqual(stepOf('pm-check', { since: T0, now: T0 + 60000 }, { pmCheckMs: 60000 }).step, 'relay-default');
  assert.strictEqual(stepOf('pm-check', { since: T0, now: T0 + 60000 }).step, 'wait');
  assert.strictEqual(stepOf('nope', { since: T0, now: T0 }).step, 'none');
});

test('red-idle: no session is asked and no default runs, so the person is told once at the limit and not before', () => {
  const clock = fakeClock(T0), limit = LIMITS.redIdleMs;
  clock.advance(limit - 1);
  assert.strictEqual(stepOf('red-idle', { since: T0, now: clock.now() }).step, 'wait');
  clock.advance(1);
  const s = stepOf('red-idle', { since: T0, now: clock.now() });
  assert.deepStrictEqual([s.step, s.push], ['person', true]);
});
