// The Lobby look of the Metrics page (office/metrics-dials.js): the zone limits, where the needle points
// at the minimum, the maximum and inside each zone, the arcs that draw the zones, the 8 readings made from
// a GET /metrics answer, and that the floors hold every card of the Plain page and that a dollar amount shows only in the cards labeled as estimates.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import path from 'path';
import vm from 'vm';

const OFFICE = path.join(import.meta.dirname, '..', '..', 'office');
const read = (f) => fs.readFileSync(path.join(OFFICE, f), 'utf8');
const win: Record<string, any> = {};
vm.runInThisContext('(function (window) {' + read('metrics-dials.js') + '\n})')(win);
const D = win.MetricsDials;

test('the zone limits are the ones in the ticket', () => {
  const z = D.ZONES;
  assert.deepStrictEqual([z.review.green, z.review.red, z.review.better], [40, 60, 'low']);
  assert.deepStrictEqual([z.failure.green, z.failure.red, z.failure.better], [15, 22, 'low']);
  assert.deepStrictEqual([z.desks.red, z.desks.green, z.desks.better], [2, 5, 'high']);
  assert.deepStrictEqual([z.restore.green, z.restore.red, z.restore.better], [15, 30, 'low']);
  assert.deepStrictEqual([z.nohelp.red, z.nohelp.green, z.nohelp.better], [30, 60, 'high']);
  assert.match(z.nohelp.reads, /merged tickets/);
  assert.doesNotMatch(z.nohelp.reads, /started/);
  assert.deepStrictEqual([z.lead.green, z.lead.red, z.lead.better], [8, 16, 'low']);
  assert.deepStrictEqual([z.deploys.red, z.deploys.green, z.deploys.better], [1, 3, 'high']);
  assert.deepStrictEqual([z.merges.amber, z.merges.red, z.merges.better], [0.75, 0.92, 'cap']);
  assert.deepStrictEqual(D.ORDER, ['merges', 'deploys', 'review', 'failure', 'desks', 'lead', 'restore', 'nohelp']);
  const speed = ['merges', 'deploys', 'desks', 'lead'], gauge = ['review', 'failure', 'restore', 'nohelp'];
  assert.deepStrictEqual(speed.map((k) => z[k].style), speed.map(() => 'speedometer'));
  assert.deepStrictEqual(gauge.map((k) => z[k].style), gauge.map(() => 'gauge'));
});

test('the needle sits at the start of the sweep at the minimum, at the end at the maximum, and stops there past either', () => {
  for (const key of D.ORDER) {
    const s = D.scale(key, { cap: 10 });
    assert.strictEqual(D.angle(key, s.min, { cap: 10 }), -135, key + ' minimum');
    assert.strictEqual(D.angle(key, s.max, { cap: 10 }), 135, key + ' maximum');
    assert.strictEqual(D.angle(key, s.min - 5, { cap: 10 }), -135, key + ' below the minimum');
    assert.strictEqual(D.angle(key, s.max * 3, { cap: 10 }), 135, key + ' past the maximum');
    assert.strictEqual(D.angle(key, (s.min + s.max) / 2, { cap: 10 }), 0, key + ' halfway points up');
    assert.strictEqual(D.angle(key, null, { cap: 10 }), -135, key + ' with no reading rests at the start');
    assert.strictEqual(D.zoneOf(key, null, { cap: 10 }), 'none', key + ' with no reading has no zone');
  }
});

const CASES = {
  review: [[0, 'green'], [39.9, 'green'], [40, 'amber'], [60, 'amber'], [60.1, 'red'], [100, 'red']],
  failure: [[0, 'green'], [14.9, 'green'], [15, 'amber'], [22, 'amber'], [22.1, 'red'], [40, 'red']],
  desks: [[0, 'red'], [1.9, 'red'], [2, 'amber'], [5, 'amber'], [5.1, 'green'], [9, 'green']],
  restore: [[0, 'green'], [14.9, 'green'], [15, 'amber'], [30, 'amber'], [30.1, 'red'], [60, 'red']],
  nohelp: [[0, 'red'], [29.9, 'red'], [30, 'amber'], [60, 'amber'], [60.1, 'green'], [100, 'green']],
  lead: [[0, 'green'], [7.9, 'green'], [8, 'amber'], [16, 'amber'], [16.1, 'red'], [24, 'red']],
  deploys: [[0, 'red'], [0.9, 'red'], [1, 'amber'], [3, 'amber'], [3.1, 'green'], [6, 'green']]
};
test('each dial reads green, amber or red on each side of its limits', () => {
  for (const key of Object.keys(CASES)) for (const [v, zone] of CASES[key]) assert.strictEqual(D.zoneOf(key, v), zone, key + ' at ' + v);
});

test('merges today is amber from 75% of the cap and red from 92%, whatever the cap', () => {
  for (const cap of [10, 12, 200]) {
    const at = (share) => D.zoneOf('merges', share * cap, { cap });
    assert.strictEqual(at(0), 'green');
    assert.strictEqual(at(0.74), 'green');
    assert.strictEqual(at(0.75), 'amber');
    assert.strictEqual(at(0.91), 'amber');
    assert.strictEqual(at(0.92), 'red');
    assert.strictEqual(at(1), 'red');
  }
  assert.strictEqual(D.scale('merges', { cap: 25 }).max, 25, 'the scale is the cap');
  assert.strictEqual(D.scale('merges', {}).max, 10, 'the cap is 10 until the setting is read');
});

test('the zone arcs cover the whole scale in order, and are drawn the right way round', () => {
  for (const key of D.ORDER) {
    const arcs = D.zoneArcs(key, { cap: 10 });
    assert.strictEqual(arcs[0].from, 0);
    assert.strictEqual(arcs[2].to, 1);
    assert.strictEqual(arcs[0].to, arcs[1].from);
    assert.strictEqual(arcs[1].to, arcs[2].from);
    assert.deepStrictEqual(arcs.map((a) => a.zone), D.ZONES[key].better === 'high' ? ['red', 'amber', 'green'] : ['green', 'amber', 'red'], key);
    for (const a of arcs) assert.ok(a.to >= a.from, key + ' ' + a.zone + ' does not run backwards');
  }
  const review = D.zoneArcs('review');
  assert.deepStrictEqual(review.map((a) => [a.from, a.to]), [[0, 0.4], [0.4, 0.6], [0.6, 1]]);
  assert.ok(D.zoneArcs('desks', { desks: 12 }).every((a) => a.to <= 1), 'a room with more desks than 9 widens the scale');
  assert.strictEqual(D.scale('desks', { desks: 12 }).max, 12);
});

test('an arc path starts and ends at the sweep angles, and flags a long arc as large', () => {
  const start = D.point(100, 100, 70, -135), end = D.point(100, 100, 70, 135);
  assert.ok(start.x < 100 && start.y > 100 && end.x > 100 && end.y > 100, 'the sweep opens at the bottom');
  const whole = D.arcPath(100, 100, 70, 0, 1), small = D.arcPath(100, 100, 70, 0, 0.1);
  assert.match(whole, /^M[\d.]+,[\d.]+ A70,70 0 1 1 [\d.]+,[\d.]+$/);
  assert.match(small, / 0 0 1 /);
  const top = D.point(100, 100, 70, 0);
  assert.ok(Math.abs(top.x - 100) < 1e-9 && Math.abs(top.y - 30) < 1e-9, 'zero degrees points up');
});

const SAMPLE = {
  numbers: { noHelpShare: 75 },
  merged: { days: [{ day: '2026-12-05', autopilot: 1, person: 0 }, { day: '2026-12-06', autopilot: 8, person: 2 }] },
  where: { minutes: { building: 300, waiting_review: 100, in_review: 200, fixing: 0, waiting_you: 0 } },
  desks: { points: [{ working: 4, idle: 2, waiting: 0, stuck: 0, free: 3 }, { working: 6, idle: 0, waiting: 0, stuck: 0, free: 3 }] },
  dora: { enough: true, deployment: { perDay: 2.5 }, leadTime: { count: 3, medianMinutes: 600 }, changeFailure: { ratePercent: 33.3 }, restore: { count: 1, open: 0, medianMinutes: 60 } }
};
test('the eight readings come from the numbers GET /metrics already gives', () => {
  const list = D.dials(SAMPLE, { cap: 10 }), by = Object.fromEntries(list.map((x) => [x.key, x]));
  assert.deepStrictEqual(list.map((x) => x.key), D.ORDER);
  assert.deepStrictEqual([by.merges.text, by.merges.zone, by.merges.sub], ['8', 'amber', 'of 10 a day']);
  assert.deepStrictEqual([by.deploys.text, by.deploys.zone], ['2.5', 'amber']);
  assert.deepStrictEqual([by.review.text, by.review.zone], ['50%', 'amber']);
  assert.deepStrictEqual([by.failure.text, by.failure.zone], ['33.3%', 'red']);
  assert.deepStrictEqual([by.desks.text, by.desks.zone, by.desks.sub], ['5', 'amber', 'idle 17% of staffed desks']);
  assert.deepStrictEqual([by.lead.text, by.lead.zone], ['10 h', 'amber']);
  assert.deepStrictEqual([by.restore.text, by.restore.zone], ['1 h', 'red']);
  assert.deepStrictEqual([by.nohelp.text, by.nohelp.zone], ['75%', 'green']);
  for (const x of list) assert.ok(x.text.length && x.limits.green && x.limits.amber && x.limits.red && x.reads, x.key + ' says its number, its limits and what it reads');
});

test('merges today counts only Autopilot merges against the cap, not the ones a person made', () => {
  const day = (autopilot, person) => ({ ...SAMPLE, merged: { days: [{ day: '2026-12-06', autopilot, person }] } });
  const merges = (data) => D.dials(data, { cap: 10 }).find((x) => x.key === 'merges');
  assert.deepStrictEqual([merges(day(6, 5)).text, merges(day(6, 5)).zone], ['6', 'green'], 'under the cap whatever a person merged');
  assert.deepStrictEqual([merges(day(10, 0)).text, merges(day(10, 0)).zone], ['10', 'red'], 'at the cap is red');
  assert.deepStrictEqual([merges(day(0, 12)).text, merges(day(0, 12)).zone], ['0', 'green'], 'person merges alone never turn it red');
});

test('with no data every dial says so and shows no zone, rather than a false zero', () => {
  const empty = { numbers: { noHelpShare: null }, merged: { days: [] }, where: { minutes: {} }, desks: { points: [] }, dora: { enough: false, deployment: { perDay: 0 }, leadTime: {}, changeFailure: {}, restore: {} } };
  const by = Object.fromEntries(D.dials(empty, {}).map((x) => [x.key, x]));
  assert.deepStrictEqual([by.merges.text, by.merges.zone], ['0', 'green'], 'no merges today is a true zero');
  for (const k of ['deploys', 'review', 'failure', 'desks', 'lead', 'restore', 'nohelp']) assert.deepStrictEqual([by[k].text, by[k].zone, by[k].angle], ['no data', 'none', -135], k);
});

const metricsJs = read('metrics.js');
const plainIds = [...metricsJs.matchAll(/\bcard\('([a-z-]+)'/g)].map((m) => m[1]);
test('every card of the Plain page is on a floor of the Lobby, once', () => {
  assert.ok(plainIds.length >= 21, 'the test found the cards: ' + plainIds.join(', '));
  const placed = Object.values(D.LAYOUT).flat();
  for (const id of plainIds) assert.strictEqual(placed.filter((p) => p === id).length, 1, id + ' is on exactly one floor');
  assert.deepStrictEqual([...new Set(placed)].sort(), [...new Set(plainIds)].sort(), 'the floors hold no id the page cannot draw');
  assert.deepStrictEqual(D.FLOORS.map((f) => f.id), ['1', '2', '3', '4', 'h', 'b']);
  assert.strictEqual(D.FLOORS[4].name, 'Health');
  assert.strictEqual(D.FLOORS[5].name, 'Plant room');
});

test('every card id on a floor has a drawing function', () => {
  const draw = metricsJs.slice(metricsJs.indexOf('var DRAW = {'), metricsJs.indexOf('function drawCards'));
  for (const id of Object.values(D.LAYOUT).flat()) assert.ok(draw.includes(id + ':') || draw.includes("'" + id + "':"), id + ' has a drawing function');
});

test('the cache hit dial reads cache reads over input, cache writes and cache reads, for each role', () => {
  const role = (turns, input, cacheWrite, cacheRead) => ({ sessions: 1, turns, input, cacheWrite, cacheRead, output: 7, tokens: input + cacheWrite + cacheRead + 7 });
  const spend = { roles: { dev: role(10, 1000, 4000, 95000), reviewer: role(5, 2000, 8000, 40000), lead: role(3, 3000, 0, 1000), manager: role(0, 0, 0, 0), pm: role(2, 0, 0, 0) } };
  const by = Object.fromEntries(D.cacheDials({ spend }).map((x) => [x.role, x]));
  assert.deepStrictEqual([by.dev.value, by.dev.text, by.dev.zone, by.dev.title], [95, '95%', 'green', 'Dev']);
  assert.deepStrictEqual([by.reviewer.value, by.reviewer.text, by.reviewer.zone], [80, '80%', 'amber']);
  assert.deepStrictEqual([by.lead.value, by.lead.text, by.lead.zone], [25, '25%', 'red']);
  assert.strictEqual(D.angle('cache', 50), 0, 'half the scale points straight up');
  assert.strictEqual(by.dev.angle, D.angle('cache', 95));
  for (const k of ['manager', 'pm']) {
    assert.deepStrictEqual([by[k].value, by[k].text, by[k].zone, by[k].angle], [null, 'no turns', 'none', -135], k + ' is empty, not NaN');
  }
  assert.deepStrictEqual(D.cacheDials({}), [], 'no spend, no dials');
  assert.deepStrictEqual(D.ORDER.includes('cache'), false, 'the top panel keeps its 8 dials');
  assert.ok(D.CACHE_GOOD.length && D.ZONES.cache.reads.length);
});

test('a dollar amount shows only in the two cards labeled as estimated at API prices', () => {
  for (const f of ['metrics-dials.js', 'metrics.html']) assert.ok(!/\busd\b(?!-)|Est\. cost|'\$'|\\\$/i.test(read(f)), f + ' has no dollar amount');
  const text = read('metrics.js');
  assert.match(text, /Estimated at API prices\. A plan with a flat fee is not a bill\./);
});

test('flip letters split a reading into one tile for each character', () => {
  assert.deepStrictEqual(D.flipText('12.5%'), ['1', '2', '.', '5', '%']);
  assert.deepStrictEqual(D.flipText('3 h'), ['3', ' ', 'h']);
});
