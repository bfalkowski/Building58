import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import * as pressure from '../room-pressure.ts';
import * as plan from '../metrics-plan.ts';

const MB = 1048576;
function folder(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pressure-'));
  for (const [name, text] of Object.entries<any>(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), text);
  }
  return dir;
}
const PSI = (total) => 'some avg10=0.00 avg60=0.00 avg300=0.00 total=' + total + '\nfull avg10=0.00 avg60=0.00 avg300=0.00 total=1\n';

test('pressure reads the some total from the cgroup, then from /proc/pressure, and is null with neither', () => {
  const cg = folder({ 'memory.pressure': PSI(500), 'cpu.pressure': PSI(900) });
  assert.deepStrictEqual(pressure.readPressure(cg, cg + '-none'), { memory: 500, cpu: 900 });
  const proc = folder({ 'pressure/memory': PSI(70), 'pressure/cpu': PSI(80) });
  assert.deepStrictEqual(pressure.readPressure(cg + '-none', proc), { memory: 70, cpu: 80 });
  assert.deepStrictEqual(pressure.readPressure(cg + '-none', proc + '-none'), { memory: null, cpu: null });
});

test('the share is the time work waited over the time passed, and null when it cannot be told', () => {
  assert.strictEqual(pressure.pressureShare(1000000, 1600000, 10000), 0.06);
  assert.strictEqual(pressure.pressureShare(0, 99999999, 1000), 1);
  assert.strictEqual(pressure.pressureShare(null, 5, 1000), null);
  assert.strictEqual(pressure.pressureShare(5, null, 1000), null);
  assert.strictEqual(pressure.pressureShare(9, 5, 1000), null);
  assert.strictEqual(pressure.pressureShare(1, 5, 0), null);
});

test('cpus is the cgroup quota over its period, capped at the host, and the host count when unlimited', () => {
  const host = os.cpus().length;
  assert.strictEqual(pressure.readCpus(folder({ 'cpu.max': 'max 100000\n' })), host);
  assert.strictEqual(pressure.readCpus(folder({ 'cpu.max': '50000 100000\n' })), 0.5);
  assert.strictEqual(pressure.readCpus(folder({ 'cpu.max': (host + 4) * 100000 + ' 100000\n' })), host);
  assert.strictEqual(pressure.readCpus(folder({})), host);
});

test('shares are use over the machine own limits, so two machines compare', () => {
  assert.deepStrictEqual(pressure.shares({ used: 4 * 1024 * MB, limit: 8 * 1024 * MB, cpu: 200, cpus: 4 }), { memory: 0.5, cpu: 0.5 });
  assert.deepStrictEqual(pressure.shares({ used: 2 * 1024 * MB, limit: 4 * 1024 * MB, cpu: 50, cpus: 1 }), { memory: 0.5, cpu: 0.5 });
  assert.deepStrictEqual(pressure.shares({ used: 1, limit: 0, cpu: 1, cpus: 0 }), { memory: null, cpu: null });
});

test('a sample row keeps pressure, cpus and the shares, and the points average them per bucket', () => {
  const t = Date.parse('2026-12-01T12:00:00Z'), step = 5 * 60 * 1000;
  const store = plan.blank();
  const sample = (anon, file, mp, cp, cpu) => ({ cpu, memory: anon + file, limit: 8192 * MB, delayMs: 5, parts: { anon, file, oomKill: 0, max: 0 }, memoryPressure: mp, cpuPressure: cp, cpus: 4, memoryShare: anon / (8192 * MB), cpuShare: cpu / 400 });
  plan.take(store, t, {}, sample(2048 * MB, 4096 * MB, 0, 0.2, 100));
  plan.take(store, t + step, {}, sample(4096 * MB, 3000 * MB, 0.02, 0.4, 300));
  const points = plan.build({ range: '7d', now: t + 2 * step, room: store.room, desks: [] }).load.points;
  assert.strictEqual(points.length, 1);
  assert.deepStrictEqual([points[0].memoryShare, points[0].cpuShare, points[0].memoryPressure, points[0].cpuPressure], [0.375, 0.5, 0.01, 0.3]);
});

test('the memory share counts program memory, never the file cache', () => {
  const t = Date.parse('2026-12-01T12:00:00Z');
  const store = plan.blank();
  plan.take(store, t, {}, { cpu: 10, memory: 7000 * MB, limit: 8000 * MB, delayMs: 1, parts: { anon: 2000 * MB, file: 5000 * MB, oomKill: 0, max: 0 }, memoryPressure: null, cpuPressure: null, cpus: 2, memoryShare: 2000 / 8000, cpuShare: 0.05 });
  const p = plan.build({ range: '1d', now: t + 1000, room: store.room, desks: [] }).load.points[0];
  assert.strictEqual(p.memoryShare, 0.25);
  assert.strictEqual(p.programMb, 2000);
  assert.strictEqual(p.cacheMb, 5000);
});

test('a sample without pressure files keeps null pressure, and old rows still read', () => {
  const t = Date.parse('2026-12-01T12:00:00Z');
  const store = plan.blank();
  plan.take(store, t, {}, { cpu: 10, memory: 100 * MB, limit: 1000 * MB, delayMs: 1, memoryPressure: null, cpuPressure: null, cpus: 8, memoryShare: 0.1, cpuShare: 0.0125 });
  assert.strictEqual(store.room[0].length, 14);
  assert.strictEqual(store.room[0][5], null);
  store.room.push([t + 300000, 5, 100 * MB, 1000 * MB, 1]);
  const pts = plan.build({ range: '1d', now: t + 600000, room: store.room, desks: [] }).load.points;
  assert.deepStrictEqual([pts[0].memoryPressure, pts[0].cpuPressure, pts[0].memoryShare], [null, null, 0.1]);
});
