// GET /metrics on a real relay, seeded with made-up run records, COO data, tasks and samples
// (relay/metrics.ts, with the numbers made by relay/metrics-plan.ts: see relay/test/metrics-plan.test.ts).
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
const { relay, sessionToken, until } = require('./helpers.ts');
const runs = require('../autopilot-runs.ts');

const HOUR = 3600000, NOW = Date.now();
const ago = (h) => NOW - h * HOUR;
const iso = (at) => new Date(at).toISOString();
const PR = 'https://github.com/o/r/pull/1';

function seeded() {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-metrics-')));
  const dir = path.join(home, '.office-world');
  fs.mkdirSync(dir, { recursive: true });
  const run = Object.assign(runs.start({ task: 'a1b2c3', ticket: 'T-1', kind: 'bug', at: ago(30) }), { prAt: iso(ago(29)), mergedAt: iso(ago(26)), mergedBy: 'Autopilot', pr: PR });
  const run2 = Object.assign(runs.start({ task: 'a1b2c4', ticket: 'T-2', kind: 'bug', at: ago(6) }), { prAt: iso(ago(5)), mergedAt: iso(ago(1)), mergedBy: 'Autopilot', pr: PR });
  const task = (id, ticket, from, to) => ({ id, ticket, title: 'SECRET TITLE', brief: 'SECRET BRIEF', state: 'done', pr: PR, createdAt: iso(ago(from)), history: [{ at: iso(ago(from)), type: 'created' }, { at: iso(ago(to)), type: 'merged', pr: PR }, { at: iso(ago(to)), type: 'moved', to: 'done', by: 'Autopilot' }] });
  fs.writeFileSync(path.join(dir, 'tasks.json'), JSON.stringify({ t: [task('a1b2c3', 'T-1', 30, 26), task('a1b2c4', 'T-2', 6, 1)] }));
  fs.writeFileSync(path.join(dir, 'autopilot.json'), JSON.stringify({ t: { on: false, only: null, day: null, merged: 0, prs: {}, notes: [], runs: { a1b2c3: run, a1b2c4: run2 } } }));
  fs.writeFileSync(path.join(dir, 'coo.json'), JSON.stringify({ t: { hands: [], events: [{ kind: 'stall', who: 'SECRET NAME', task: null, at: iso(ago(3)), endedAt: iso(ago(2)), ended: 'went on' }], reports: [] } }));
  const at = Math.floor(NOW / 300000) * 300000;
  fs.writeFileSync(path.join(dir, 'metrics.json'), JSON.stringify({ desks: { t: [[at - 600000, 3, 1, 1, 0, 4, 0], [at - 300000, 4, 1, 0, 0, 4, 0]] }, room: [[at - 600000, 40, 1048576 * 200, 1048576 * 2000, 30]], reviews: [], pm: [], at: 0 }));
  return home;
}

test('the route answers each chart\'s numbers for 1, 7 and 30 days, and the CSV, for the person on this computer only', async (t) => {
  const home = seeded();
  const R = await relay({}, home);
  t.after(async () => { await R.kill(); await R.remove(); });

  const week = await R.call('GET', '/metrics');
  assert.strictEqual(week.status, 200);
  assert.strictEqual(week.body.range, '7d');
  assert.strictEqual(week.body.numbers.merged, 2);
  assert.strictEqual(week.body.numbers.medianMinutes, 270, 'the median of 4 hours and 5 hours');
  assert.strictEqual(week.body.numbers.noHelpShare, 100);
  assert.strictEqual(week.body.numbers.stalledHours, 1);
  assert.strictEqual(week.body.merged.days.reduce((a, d) => a + d.autopilot, 0), 2);
  assert.ok(week.body.desks.points.length > 0);
  assert.strictEqual(week.body.load.points[0].limitMb, 2000);

  const day = await R.call('GET', '/metrics?range=1d');
  assert.strictEqual(day.body.numbers.merged, 1, 'only the merge from 1 hour ago is in a day');
  assert.strictEqual(day.body.desks.points.length, 2, 'a day shows each 5 minutes');
  const month = await R.call('GET', '/metrics?range=30d');
  assert.strictEqual(month.body.numbers.merged, 2);

  assert.strictEqual((await R.call('GET', '/metrics?range=2d')).status, 400);
  assert.strictEqual((await R.call('GET', '/metrics?format=xml')).status, 400);

  const csv = await fetch(R.base + '/metrics?range=7d&format=csv', { headers: { Authorization: 'Bearer test-key-for-the-relay-tests' } });
  assert.strictEqual(csv.status, 200);
  assert.match(csv.headers.get('content-type'), /^text\/csv/);
  assert.match(csv.headers.get('content-disposition'), /attachment; filename="building58-metrics-7d\.csv"/);
  const text = await csv.text();
  assert.match(text, /^chart,when,label,series,value\n/);
  assert.ok(text.includes('numbers,,,merged,2'));

  assert.ok(!/SECRET/.test(JSON.stringify(week.body) + text), 'no ticket title, brief or session name in the answer or the CSV');

  const other = await fetch(R.base + '/metrics', { headers: { Authorization: 'Bearer test-key-for-the-relay-tests', Host: 'example.com', Origin: 'https://evil.example' } });
  assert.strictEqual(other.status, 403, 'a page from another site gets nothing');
  const s = (await R.call('POST', '/terminals', { cwd: home })).body;
  const token = await until(() => { try { return sessionToken(s.sessionId); } catch (e) { return null; } }, 'the token');
  assert.strictEqual((await R.call('GET', '/metrics', null, { 'X-Office-Token': token })).status, 401, 'a session\'s own token does not read it');
});

test('the route answers the four DORA measures, and the CSV has them, with the same access as the rest', async (t) => {
  const home = seeded();
  const dir = path.join(home, '.office-world');
  const entry = (endedAt, pr, first?, extra?) => Object.assign({ startedAt: iso(Date.parse(endedAt) - 60000), endedAt, from: 'a'.repeat(40), to: 'b'.repeat(40), waitedMs: 0, result: 'done', commits: pr ? [pr.sha] : [], prs: pr ? [pr] : [] }, extra || {});
  const pr = (n, mergedAt, firstCommitAt) => ({ pr: n, sha: String(n).repeat(40).slice(0, 40), mergedAt, firstCommitAt, revert: null });
  const p1 = pr(1, iso(ago(30)), iso(ago(34))), p2 = pr(2, iso(ago(20)), iso(ago(21))), p3 = pr(3, iso(ago(10)), iso(ago(12)));
  fs.writeFileSync(path.join(dir, 'updates.json'), JSON.stringify({
    updates: [entry(iso(ago(29)), p1), entry(iso(ago(19)), p2), entry(iso(ago(9)), p3), entry(iso(ago(5)), null, null, { result: 'refused' })],
    reds: [{ repo: '/r', branch: 'main', sha: p2.sha, since: iso(ago(20)), restoredAt: iso(ago(19)) }]
  }));
  fs.writeFileSync(path.join(dir, 'tasks.json'), JSON.stringify({ t: [{ id: 'a1b2c3', ticket: 'T-1', title: 'SECRET TITLE', brief: 'SECRET BRIEF', state: 'done', pr: PR, repo: '/r', createdAt: iso(ago(30)), history: [{ at: iso(ago(30)), type: 'created' }, { at: iso(ago(26)), type: 'merged', pr: PR }] }] }));
  const R = await relay({}, home);
  t.after(async () => { await R.kill(); await R.remove(); });

  const week = (await R.call('GET', '/metrics')).body.dora;
  assert.strictEqual(week.enough, true);
  assert.strictEqual(week.deployment.count, 3);
  assert.strictEqual(week.leadTime.count, 3);
  assert.strictEqual(week.leadTime.medianMinutes, 180, 'the median of 300, 120 and 180 minutes');
  assert.strictEqual(week.changeFailure.failed, 1);
  assert.strictEqual(week.changeFailure.ratePercent, 33.3);
  assert.strictEqual(week.restore.medianMinutes, 60);
  const day = (await R.call('GET', '/metrics?range=1d')).body.dora;
  assert.strictEqual(day.deployment.count, 2, 'the Updates 19 and 9 hours ago are in a day, the one 29 hours ago is not');
  const csv = await (await fetch(R.base + '/metrics?range=7d&format=csv', { headers: { Authorization: 'Bearer test-key-for-the-relay-tests' } })).text();
  assert.ok(csv.includes('dora,,deployment_frequency,updates,3'));
  assert.ok(csv.includes('dora,,time_to_restore,median_minutes,60'));
  assert.ok(csv.includes('dora,,change_failure_rate,percent,33.3'));
  assert.ok(!/SECRET/.test(JSON.stringify(week) + csv));
  const s = (await R.call('POST', '/terminals', { cwd: home })).body;
  const token = await until(() => { try { return sessionToken(s.sessionId); } catch (e) { return null; } }, 'the token');
  assert.strictEqual((await R.call('GET', '/metrics', null, { 'X-Office-Token': token })).status, 401, 'a session\'s own token does not read the DORA measures either');
});

test('with fewer than three Updates kept, the route says there is not enough data', async (t) => {
  const home = seeded();
  const R = await relay({}, home);
  t.after(async () => { await R.kill(); await R.remove(); });
  const dora = (await R.call('GET', '/metrics')).body.dora;
  assert.strictEqual(dora.enough, false);
  assert.strictEqual(dora.deployment.available, false);
  const csv = await (await fetch(R.base + '/metrics?range=7d&format=csv', { headers: { Authorization: 'Bearer test-key-for-the-relay-tests' } })).text();
  assert.ok(csv.includes('dora,,deployment_frequency,updates,not enough data'));
});

test('the relay delay of each room sample comes back on load.delay and in the CSV', async (t) => {
  const home = seeded();
  const R = await relay({}, home);
  t.after(async () => { await R.kill(); await R.remove(); });
  assert.deepStrictEqual((await R.call('GET', '/metrics?range=1d')).body.load.delay.points.map((p) => p.delayMs), [30]);
  const csv = await (await fetch(R.base + '/metrics?range=1d&format=csv', { headers: { Authorization: 'Bearer test-key-for-the-relay-tests' } })).text();
  assert.ok(csv.includes('relay_delay,') && csv.includes(',p99_ms,30'));
});

test('the event-loop delay takes the timer\'s own 10 ms off, and a blocked loop shows', async () => {
  const { loopDelay, resetLoopDelay, late } = require('../loop-delay.ts');
  assert.deepStrictEqual([late(10e6), late(110e6), late(3e6)], [0, 100, 0], 'a timer that fired on time is 0, and never below 0');
  resetLoopDelay();
  await new Promise<any>((r) => setTimeout(r, 100));
  const end = Date.now() + 200;
  while (Date.now() < end);
  for (let i = 0; i < 50 && loopDelay().max <= 100; i++) await new Promise<any>((r) => setTimeout(r, 20));
  assert.ok(loopDelay().max > 100, 'blocked max was ' + loopDelay().max);
});

test('the route lists every ticket with a Moves line and its outcome, kept in the state folder, and the CSV has them', async (t) => {
  const home = seeded();
  const dir = path.join(home, '.office-world');
  fs.writeFileSync(path.join(dir, 'moves-outcome.json'), JSON.stringify({ posted: { t: { 'T-1': iso(ago(1)) } }, results: { t: { 'T-1': { name: 'Review rounds per PR', unit: '', was: 3, now: 1, outcome: 'kept', at: iso(ago(1)) } } } }));
  const R = await relay({}, home);
  t.after(async () => { await R.kill(); await R.remove(); });
  const repo = require('./helpers.ts').makeRepo(R.home);
  for (const [title, body] of [['Fewer rounds', 'Why.\nMoves: Review rounds per PR'], ['Later one', 'Moves: Tickets merged'], ['Plain', 'No line.']]) assert.strictEqual((await R.call('POST', '/tickets', { title, body, repo })).status, 201);

  const list = (await R.call('GET', '/metrics')).body.moves;
  assert.deepStrictEqual(list.map((x) => [x.title, x.outcome]), [['Later one', 'not yet'], ['Fewer rounds', 'kept']]);
  assert.deepStrictEqual([list[1].was, list[1].now], [3, 1]);
  const csv = await fetch(R.base + '/metrics?range=7d&format=csv', { headers: { Authorization: 'Bearer test-key-for-the-relay-tests' } });
  const lines = (await csv.text()).split('\n');
  assert.ok(lines.includes('improvement_tickets,' + list[1].ticket + ',Review rounds per PR,kept,1'));
  assert.ok(lines.includes('improvement_tickets,' + list[0].ticket + ',Tickets merged,not yet,'));
});

test('when the tickets cannot be read, moves is null and the rest of the numbers still come back', async (t) => {
  const home = seeded();
  const gh = path.join(home, 'gh-fails.js');
  fs.writeFileSync(gh, '#!/usr/bin/env bun\nconsole.error("no login");process.exit(1);\n', { mode: 0o755 });
  const R = await relay({ RELAY_TICKET_STORE: path.join(import.meta.dirname, '..', 'ticket-stores', 'github.js'), RELAY_TICKET_REPO: 't=o/r', GH_CMD: gh }, home);
  t.after(async () => { await R.kill(); await R.remove(); });
  const answer = await R.call('GET', '/metrics');
  assert.strictEqual(answer.status, 200);
  assert.strictEqual(answer.body.moves, null);
  assert.strictEqual(answer.body.numbers.merged, 2);
});

test('when the tickets are not read within the limit, moves is null and the rest of the numbers still come back', async (t) => {
  const home = seeded();
  const gh = path.join(home, 'gh-hangs.js');
  fs.writeFileSync(gh, '#!/usr/bin/env bun\nsetInterval(() => {}, 1000);\n', { mode: 0o755 });
  const R = await relay({ RELAY_TICKET_STORE: path.join(import.meta.dirname, '..', 'ticket-stores', 'github.js'), RELAY_TICKET_REPO: 't=o/r', GH_CMD: gh, RELAY_METRICS_MOVES_LIMIT_MS: '300' }, home);
  t.after(async () => { await R.kill(); await R.remove(); });
  const answer = await R.call('GET', '/metrics');
  assert.strictEqual(answer.status, 200);
  assert.strictEqual(answer.body.moves, null);
  assert.strictEqual(answer.body.numbers.merged, 2);
});

test('when the tickets are not read within the limit, the gh child that read them is killed', async (t) => {
  const home = seeded();
  const gh = path.join(home, 'gh-records.js');
  const marks = path.join(home, 'marks');
  fs.mkdirSync(marks);
  fs.writeFileSync(gh, '#!/usr/bin/env bun\nconst fs = require("fs"), path = require("path");\nconst dir = ' + JSON.stringify(marks) + ';\nfs.writeFileSync(path.join(dir, "started"), "1");\nprocess.on("SIGTERM", () => { fs.writeFileSync(path.join(dir, "killed"), "1"); process.exit(143); });\nsetInterval(() => {}, 1000);\n', { mode: 0o755 });
  const R = await relay({ RELAY_TICKET_STORE: path.join(import.meta.dirname, '..', 'ticket-stores', 'github.js'), RELAY_TICKET_REPO: 't=o/r', GH_CMD: gh, RELAY_METRICS_MOVES_LIMIT_MS: '300' }, home);
  t.after(async () => { await R.kill(); await R.remove(); });
  const killed = path.join(marks, 'killed');
  const seen = new Promise<any>((resolve) => { const w = fs.watch(marks, () => { if (fs.existsSync(killed)) { w.close(); resolve(true); } }); t.after(() => w.close()); if (fs.existsSync(killed)) resolve(true); });
  const answer = await R.call('GET', '/metrics');
  assert.strictEqual(answer.body.moves, null);
  assert.ok(fs.existsSync(path.join(marks, 'started')), 'the stub ran');
  let deadline;
  const late = new Promise<any>((resolve) => { deadline = setTimeout(() => resolve(false), 10000); });
  assert.strictEqual(await Promise.race([seen, late]), true, 'the child was killed at the limit, not by the 30 second gh timeout');
  clearTimeout(deadline);
});
