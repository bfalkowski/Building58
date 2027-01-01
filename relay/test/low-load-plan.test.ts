// The rules of low-load mode (relay/low-load-plan.ts) from made-up readings: on after 5 minutes above the normal top tenth, off after 10 minutes
// back inside the normal range, off with a reason while the baseline learns, and never on from a guess.
import test from 'node:test';
import assert from 'node:assert';
import * as plan from '../low-load-plan.ts';

const MIN = 60 * 1000, T0 = Date.parse('2026-01-01T00:00:00.000Z');
const READY = { id: 'k', state: 'ready', days: 4, needsDays: 3, samples: 900, median: { memoryPressure: 0.01, cpuPressure: 0.02 }, top: { memoryPressure: 0.05, cpuPressure: 0.1 } };
const look = (room, extra = {}) => plan.readingOf({ enabled: true, room, baseline: READY, others: 0, ...extra });
const HIGH = { memoryPressure: 0.2, cpuPressure: 0.01 }, CALM = { memoryPressure: 0.02, cpuPressure: 0.03 };

function run(state, readings) {
  const said = [], marks = [];
  for (const [minute, reading] of readings) {
    const out = plan.step(state, reading, T0 + minute * MIN);
    state = out.state;
    if (out.said) said.push([minute, out.said]);
    if (out.mark) marks.push(out.mark);
  }
  return { state, said, marks };
}
const every = (from, to, reading) => { const out = []; for (let m = from; m <= to; m++) out.push([m, reading]); return out; };

test('pressure above the top tenth for 5 minutes turns the mode on once, with the numbers and the normal range', () => {
  const early = run(plan.blank(), every(0, 4, look(HIGH)));
  assert.strictEqual(early.state.on, false, 'not yet after 4 minutes');
  const got = run(plan.blank(), every(0, 7, look(HIGH)));
  assert.strictEqual(got.state.on, true);
  assert.strictEqual(got.said.length, 1, 'one line for the change, not one a minute');
  assert.strictEqual(got.said[0][0], 5);
  assert.match(got.said[0][1], /Low-load mode is on/);
  assert.match(got.said[0][1], /memory pressure 20% \(normal top tenth 5%, median 1%\)/);
  assert.doesNotMatch(got.said[0][1], /CPU pressure/, 'only the value that is high is named');
  assert.deepStrictEqual(got.marks.map((m) => [m.at, m.on]), [[T0 + 5 * MIN, true]]);
});

test('CPU pressure alone also counts, and a value at its top tenth is not above it', () => {
  const cpu = run(plan.blank(), every(0, 5, look({ memoryPressure: 0, cpuPressure: 0.3 })));
  assert.strictEqual(cpu.state.on, true);
  assert.match(cpu.said[0][1], /CPU pressure 30%/);
  const at = run(plan.blank(), every(0, 30, look({ memoryPressure: 0.05, cpuPressure: 0.1 })));
  assert.strictEqual(at.state.on, false, 'equal to the top tenth is inside the range');
});

test('a dip inside the range restarts the 5 minutes', () => {
  const got = run(plan.blank(), [...every(0, 3, look(HIGH)), [4, look(CALM)], ...every(5, 8, look(HIGH))]);
  assert.strictEqual(got.state.on, false, 'only 4 minutes in a row after the dip');
  assert.strictEqual(run(got.state, every(9, 10, look(HIGH))).state.on, true);
});

test('back inside the normal range for 10 minutes turns it off, and a spike inside those 10 minutes starts the count again', () => {
  const on = run(plan.blank(), every(0, 5, look(HIGH))).state;
  assert.strictEqual(on.on, true);
  const nine = run(on, every(6, 15, look(CALM)));
  assert.strictEqual(nine.state.on, true, '9 minutes inside the range is not enough');
  const off = run(on, every(6, 16, look(CALM)));
  assert.strictEqual(off.state.on, false);
  assert.match(off.said[0][1], /Low-load mode is off\. Back inside the normal range for 10 minutes: memory pressure 2%/);
  assert.deepStrictEqual(off.marks.map((m) => m.on), [false]);
  const spike = run(on, [...every(6, 12, look(CALM)), [13, look(HIGH)], ...every(14, 22, look(CALM))]);
  assert.strictEqual(spike.state.on, true, 'the spike reset the count');
});

test('a learning baseline keeps the mode off and says why, also after the machine key changed, and turns an on mode off at once', () => {
  const learning = { ...READY, state: 'learning', days: 1.2, median: null, top: null };
  const first = run(plan.blank(), every(0, 20, plan.readingOf({ enabled: true, room: HIGH, baseline: learning, others: 0 })));
  assert.strictEqual(first.state.on, false, 'high pressure on a learning baseline is never acted on');
  assert.match(first.state.why, /still learning \(1\.2 of 3 days\)/);
  const changed = run(plan.blank(), every(0, 20, plan.readingOf({ enabled: true, room: HIGH, baseline: learning, others: 1 })));
  assert.strictEqual(changed.state.on, false);
  assert.match(changed.state.why, /machine key changed/);
  const none = run(plan.blank(), every(0, 20, plan.readingOf({ enabled: true, room: HIGH, baseline: null, others: 0 })));
  assert.match(none.state.why, /no baseline/);
  const on = run(plan.blank(), every(0, 5, look(HIGH))).state;
  const dropped = run(on, [[6, plan.readingOf({ enabled: true, room: HIGH, baseline: learning, others: 1 })]]);
  assert.strictEqual(dropped.state.on, false);
  assert.match(dropped.said[0][1], /^Low-load mode is off: The machine key changed/);
  assert.strictEqual(dropped.marks[0].on, false);
});

test('the setting off and a machine with no pressure reading both keep it off with a reason', () => {
  assert.match(plan.readingOf({ enabled: false, room: HIGH, baseline: READY, others: 0 }).unknown, /setting Low-load mode is off/);
  const on = run(plan.blank(), every(0, 5, look(HIGH))).state;
  const off = run(on, [[6, plan.readingOf({ enabled: false, room: HIGH, baseline: READY, others: 0 })]]);
  assert.strictEqual(off.state.on, false);
  assert.match(off.said[0][1], /setting Low-load mode is off/);
  const mac = look({ memoryPressure: null, cpuPressure: null });
  assert.match(mac.unknown, /no pressure reading/);
  assert.strictEqual(run(plan.blank(), every(0, 20, mac)).state.on, false);
});

test('holdLine speaks only while the mode is on, and shape drops what is not a state', () => {
  const on = run(plan.blank(), every(0, 5, look(HIGH))).state;
  assert.match(plan.holdLine(on), /^Not starting: low-load mode is on\./);
  assert.strictEqual(plan.holdLine(plan.blank()), null);
  assert.deepStrictEqual(plan.shape('junk').on, false);
  assert.strictEqual(plan.shape({ on: true, aboveSince: 'x' }).aboveSince, null);
});

test('a gap of more than 3 minutes between looks, or a first look after a start, does not join old minutes to new ones', () => {
  const stale = run(plan.blank(), every(0, 3, look(HIGH))).state;
  assert.strictEqual(stale.aboveSince, T0);
  const after = run(stale, [[60, look(HIGH)]]);
  assert.strictEqual(after.state.on, false, 'an hour later is one reading, not 5 minutes');
  assert.strictEqual(after.state.aboveSince, T0 + 60 * MIN);
  const restarted = run(plan.shape({ on: false, aboveSince: T0, insideSince: null }), [[5, look(HIGH)]]);
  assert.strictEqual(restarted.state.on, false, 'the first look after a start begins the count');
  const steady = run(stale, every(4, 5, look(HIGH)));
  assert.strictEqual(steady.state.on, true, 'minute by minute it still turns on at 5');
  const wasOn = run(plan.shape({ on: true }), [[0, look(CALM)], [30, look(CALM)]]);
  assert.strictEqual(wasOn.state.on, true, 'a gap in the calm minutes does not turn it off either');
});
