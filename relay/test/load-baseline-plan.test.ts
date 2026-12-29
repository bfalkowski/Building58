// The machine key and the learned baseline of each load value (relay/load-baseline-plan.ts), from made-up samples.
import test from 'node:test';
import assert from 'node:assert';
import * as plan from '../load-baseline-plan.ts';
import * as metrics from '../metrics-plan.ts';

const DAY = 24 * 60 * 60 * 1000, START = Date.parse('2026-01-01T00:00:00.000Z');
const A = plan.keyOf({ host: 'alpha', cpus: 4, limit: 8 * 1073741824, container: true });
const B = plan.keyOf({ host: 'beta', cpus: 8, limit: 8 * 1073741824, container: true });
function row(at, id, memory, cpu, memoryPressure = 0, cpuPressure = 0) {
  const r = new Array(15).fill(null);
  r[0] = at; r[9] = memoryPressure; r[10] = cpuPressure; r[12] = memory; r[13] = cpu; r[14] = id;
  return r;
}
const working = (rows) => new Set(rows.map((r) => r[0]));
function span(id, days, step = 6 * 60 * 60 * 1000, from = START) {
  const out = [];
  for (let t = 0; t <= days * DAY; t += step) out.push(row(from + t, id, 0.1 + (out.length % 10) / 100, 0.2 + (out.length % 10) / 50, out.length % 10 / 100, 0));
  return out;
}

test('the key is the host, the CPU count, the memory limit in MB and the container, and it differs when any one does', () => {
  assert.strictEqual(A.id, 'alpha|4|8192|container');
  assert.notStrictEqual(plan.keyOf({ host: 'alpha', cpus: 4, limit: 8 * 1073741824, container: false }).id, A.id);
  assert.notStrictEqual(plan.keyOf({ host: 'alpha', cpus: 4, limit: 4 * 1073741824, container: true }).id, A.id);
  assert.strictEqual(plan.keyOf({ host: 'alpha', cpus: 4, limit: 8 * 1073741824 + 5, container: true }).id, A.id, 'a few bytes of jitter is the same machine');
});

test('the baseline is the median and the top tenth of each value, from 3 days or more of working samples', () => {
  const rows = [];
  for (let i = 0; i < 100; i++) rows.push(row(START + i * (3.5 * DAY / 99), A.id, (i + 1) / 100, 0.5, i < 85 ? 0 : 0.5, null));
  const got = plan.baselineOf(rows, working(rows), A.id);
  assert.strictEqual(got.state, 'ready');
  assert.strictEqual(got.days, 3.5);
  assert.strictEqual(got.samples, 100);
  assert.strictEqual(got.median.memory, 0.505);
  assert.strictEqual(got.top.memory, 0.9, 'the 90th of 100 sorted values');
  assert.strictEqual(got.median.cpu, 0.5);
  assert.strictEqual(got.median.memoryPressure, 0);
  assert.strictEqual(got.top.memoryPressure, 0.5);
  assert.strictEqual(got.median.cpuPressure, null, 'a value that was never read has no baseline');
});

test('a sample taken while no desk worked, or on another key, is not counted', () => {
  const mine = span(A.id, 4), other = span(B.id, 4, 6 * 60 * 60 * 1000, START + 1000);
  const idle = mine.slice(0, 5);
  const set = working(mine.filter((r) => !idle.includes(r)).concat(other));
  const got = plan.baselineOf(mine.concat(other), set, A.id);
  assert.strictEqual(got.samples, mine.length - 5);
  assert.strictEqual(plan.baselineOf(mine.concat(other), set, B.id).samples, other.length);
  assert.strictEqual(plan.baselineOf(mine, new Set(), A.id).samples, 0, 'a room that never worked has learned nothing');
  assert.strictEqual(plan.baselineOf(mine, new Set(), A.id).state, 'learning');
});

test('under 3 days it is still learning, with the days so far, and no values', () => {
  const rows = span(A.id, 2.5);
  const got = plan.baselineOf(rows, working(rows), A.id);
  assert.strictEqual(got.state, 'learning');
  assert.strictEqual(got.days, 2.5);
  assert.strictEqual(got.needsDays, 3);
  assert.strictEqual(got.median, null);
  assert.strictEqual(got.top, null);
  const edge = span(A.id, 3);
  assert.strictEqual(plan.baselineOf(edge, working(edge), A.id).state, 'ready', 'exactly 3 days is enough');
});

test('a changed key starts a new baseline, keeps the old one apart, and says so once', () => {
  const state = plan.blank();
  const old = span(A.id, 4);
  assert.strictEqual(plan.follow(state, A, START, old, working(old)), null, 'the first key is only recorded');
  assert.strictEqual(plan.follow(state, A, START + DAY, old, working(old)), null, 'the same key says nothing');
  const frozen = plan.baselineOf(old, working(old), A.id);
  assert.strictEqual(frozen.state, 'ready');
  const at = START + 5 * DAY;
  const fresh = [row(at, B.id, 0.9, 0.9)];
  const rows = old.concat(fresh);
  const said = plan.follow(state, B, at, rows, working(rows));
  assert.match(said, /^The machine key changed \(host name alpha to beta, CPUs 4 to 8\)\./);
  assert.strictEqual(plan.follow(state, B, at + 1000, rows, working(rows)), null, 'it is said once');
  const seen = plan.view(state, rows, working(rows));
  assert.strictEqual(seen.current.key.id, B.id);
  assert.strictEqual(seen.current.baseline.state, 'learning');
  assert.strictEqual(seen.current.baseline.samples, 1);
  assert.strictEqual(seen.others.length, 1);
  assert.deepStrictEqual(seen.others[0].baseline, frozen, 'the old baseline stands as it was');
  const pruned = plan.view(state, fresh, working(fresh));
  assert.deepStrictEqual(pruned.others[0].baseline, frozen, 'it stays when its samples are pruned');
  const back = plan.follow(state, A, at + DAY, rows, working(rows));
  assert.match(back, /host name beta to alpha/);
  assert.strictEqual(plan.view(state, rows, working(rows)).others[0].key.id, B.id);
});

test('the room sample carries the key id, and a sample without one stays as before', () => {
  const store = metrics.blank();
  const room = { cpu: 1, memory: 1, limit: 2, delayMs: 3, cpus: 4, memoryShare: 0.1, cpuShare: 0.2, machine: A };
  metrics.take(store, START, {}, room);
  assert.strictEqual(store.room[0][14], A.id);
  metrics.take(store, START + 5 * 60000, {}, { ...room, machine: undefined });
  assert.strictEqual(store.room[1].length, 14);
});

test('a container id as host name is one name, and a saved state that names no machine reads as empty', () => {
  const one = plan.keyOf({ host: 'a1b2c3d4e5f6', cpus: 4, limit: 1073741824, container: true });
  assert.strictEqual(one.id, plan.keyOf({ host: '0f9e8d7c6b5a', cpus: 4, limit: 1073741824, container: true }).id);
  assert.notStrictEqual(one.id, plan.keyOf({ host: 'alpha', cpus: 4, limit: 1073741824, container: true }).id);
  const broken = plan.shape({ current: 'x', machines: {} });
  assert.strictEqual(broken.current, null);
  assert.deepStrictEqual(plan.view(broken, [], new Set()), { current: null, others: [] });
});
