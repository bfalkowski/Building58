'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { readCgroup } = require('../room-memory.js');
const plan = require('../metrics-plan.js');
const needs = require('../needs-you-plan.js');

const MB = 1048576;
function cgroup(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cgroup-'));
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), text);
  return dir;
}

test('the sample reads program memory, cache, kills and limit hits from made-up cgroup files', () => {
  const dir = cgroup({
    'memory.current': '8219000000\n', 'memory.max': '8589934592\n',
    'memory.stat': 'anon 2445000000\nfile 4579000000\ninactive_file 3653000000\nkernel 1\n',
    'memory.events': 'low 0\nhigh 0\nmax 9257\noom 0\noom_kill 3\n',
  });
  assert.deepStrictEqual(readCgroup(dir), { current: 8219000000, limit: 8589934592, anon: 2445000000, file: 4579000000, oomKill: 3, max: 9257 });
});

test('a folder without memory.stat or memory.events gives nulls, and max unlimited gives no limit', () => {
  const dir = cgroup({ 'memory.current': '100\n', 'memory.max': 'max\n' });
  assert.deepStrictEqual(readCgroup(dir), { current: 100, limit: null, anon: null, file: null, oomKill: null, max: null });
  assert.strictEqual(readCgroup(dir + '-missing').current, null);
});

test('load points split program memory from cache, mark a rise in oom_kill, and keep old total-only samples', () => {
  const t = Date.parse('2026-11-29T12:00:00Z'), step = 5 * 60 * 1000;
  const rows = [
    [t, 10, 7000 * MB, 8192 * MB, 5],
    [t + step, 10, 7000 * MB, 8192 * MB, 5, 2000 * MB, 4000 * MB, 0, 10],
    [t + 2 * step, 10, 7100 * MB, 8192 * MB, 5, 2100 * MB, 4100 * MB, 1, 11],
  ];
  const points = plan.build({ range: '1d', now: t + 3 * step, room: rows, desks: [] }).load.points;
  assert.deepStrictEqual(points.map((p) => [p.programMb, p.cacheMb, p.killed]), [[null, null, false], [2000, 4000, false], [2100, 4100, true]]);
  assert.ok(points.every((p) => Number.isFinite(p.memoryMb) && p.limitMb === 8192));
  const old = plan.build({ range: '1d', now: t + step, room: [rows[0]], desks: [] }).load.points[0];
  assert.deepStrictEqual([old.programMb, old.cacheMb, old.killed, old.memoryMb], [null, null, false, 7000]);
});

test('oomKillsOf names the samples where oom_kill went up, and skips old samples with no count', () => {
  const rows = [[1000, 1, 1, 1, 1], [2000, 1, 1, 1, 1, 1, 1, 0, 0], [3000, 1, 1, 1, 1, 1, 1, 0, 0], [4000, 1, 1, 1, 1, 1, 1, 2, 0]];
  assert.deepStrictEqual(plan.oomKillsOf(rows, 0), [4000]);
  assert.deepStrictEqual(plan.oomKillsOf(rows, 5000), []);
});

test('Needs you gets one line naming the time of the last kill, and none without one', () => {
  const at = Date.parse('2026-11-29T20:55:00Z');
  const list = needs.listOf({ seats: [], tasks: [], oomKills: [at - 600000, at] });
  const lines = list.filter((x) => x.kind === 'oom');
  assert.strictEqual(lines.length, 1);
  assert.ok(lines[0].line.includes('2026-11-29 20:55 UTC'));
  assert.strictEqual(needs.listOf({ seats: [], tasks: [], oomKills: [] }).filter((x) => x.kind === 'oom').length, 0);
});
