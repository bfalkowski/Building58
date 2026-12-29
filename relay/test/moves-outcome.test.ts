// The 14-day outcome post of a ticket with a Moves line (relay/moves-outcome-plan.ts): the Moves line read from a
// ticket, which tickets are due 14 days after the merge, the before and after numbers from the Improving rows,
// and the words.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import test from 'node:test';
import assert from 'node:assert';
import * as plan from '../moves-outcome-plan.ts';
import * as improving from '../improving-plan.ts';

const DAY = 86400000;
const NOW = Date.parse('2026-12-20T12:00:00.000Z');
const ticket = (id, body, status?) => ({ id, title: 'T ' + id, status: status || 'done', body });
const merged = (id, daysAgo) => ({ ticket: id, at: NOW - daysAgo * DAY });

test('the Moves line is read from the ticket body, by a tile name or key, and nothing else is read', () => {
  const tickets = [ticket('1', 'Why.\nMoves: Review rounds per PR, down'), ticket('2', 'Moves: fixNowPerPr'), ticket('3', 'No line here.'), ticket('4', 'Moves: Happiness')];
  const out = plan.due({ tickets, merged: ['1', '2', '3', '4'].map((id) => merged(id, 15)), posted: {}, now: NOW });
  assert.deepStrictEqual(out.map((x) => [x.ticket, x.measure]), [['1', 'roundsPerPr'], ['2', 'fixNowPerPr']]);
});

test('a ticket is due from 14 days after the merge, until 28, once, and only while it is done', () => {
  const body = 'Moves: Tickets merged';
  const tickets = ['a', 'b', 'c', 'd', 'e'].map((id) => ticket(id, body)).concat(ticket('f', body, 'started'));
  const list = [merged('a', 13.9), merged('b', 14), merged('c', 27), merged('d', 28), merged('e', 20), merged('f', 20)];
  const out = plan.due({ tickets, merged: list, posted: { e: 'earlier' }, now: NOW });
  assert.deepStrictEqual(out.map((x) => x.ticket), ['b', 'c']);
});

function store(rowsByDay) {
  const s = improving.blank();
  s.days.room = {};
  for (const [day, row] of Object.entries(rowsByDay)) s.days.room[day] = Object.assign({ merged: 0, minutes: [], prs: 0, rounds: 0, firstTry: 0, fixNow: 0, jams: 0, reds: 0, labels: {} }, row);
  return s;
}
const week = (endDay, row) => Object.fromEntries(Array.from({ length: 7 }, (_, i) => [new Date(Date.parse(endDay + 'T00:00:00Z') - i * DAY).toISOString().slice(0, 10), row]));

test('the number before is the week ending the day before the merge, the number after is the last 7 days: kept, or no change', () => {
  const mergedAt = Date.parse('2026-12-05T12:00:00.000Z');
  const rows = Object.assign(week('2026-12-04', { prs: 1, rounds: 3 }), week('2026-12-20', { prs: 1, rounds: 1 }));
  const s = store(rows);
  const before = improving.view(s, 'room', mergedAt - DAY).measures, after = improving.view(s, 'room', NOW).measures;
  const item = { ticket: '9', measure: 'roundsPerPr', at: mergedAt };
  const kept = plan.judge(item, before, after);
  assert.deepStrictEqual([kept.was, kept.now, kept.outcome], [3, 1, 'kept']);
  assert.match(plan.postText(item, kept), /^Ticket 9 said it would move "Review rounds per PR"\. It merged 14 days ago\. The week before the merge: 3\. The last week: 1\. Kept\.$/);
  const worse = plan.judge({ ticket: '9', measure: 'merged', at: mergedAt }, before, after);
  assert.strictEqual(worse.outcome, 'no change');
  assert.match(plan.postText(item, worse), /No change\.$/);
});

test('with no number for a week the post says so, and does not judge', () => {
  const s = store(week('2026-12-20', { prs: 1, rounds: 1 }));
  const item = { ticket: '9', measure: 'roundsPerPr', at: Date.parse('2026-12-05T12:00:00.000Z') };
  const r = plan.judge(item, improving.view(s, 'room', item.at - DAY).measures, improving.view(s, 'room', NOW).measures);
  assert.strictEqual(r.outcome, null);
  assert.match(plan.postText(item, r), /no number for one of the two weeks/);
  assert.doesNotMatch(plan.postText(item, r), /Kept|No change/);
});

const fs = require('fs');
const os = require('os');
const path = require('path');
const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'moves-')), 'moves-outcome.json');
process.env.RELAY_MOVES_OUTCOME_FILE = file;
const outcome = require('../moves-outcome-run.ts');

function deps(log, tickets, mergedList, extra?) {
  const rows = Object.assign(week('2026-12-04', { prs: 1, rounds: 1 }), week('2026-12-20', { prs: 1, rounds: 3 }));
  const s = store(rows);
  return Object.assign({
    merged: () => mergedList,
    listAll: async () => tickets,
    measures: (channel, at) => improving.view(s, 'room', at).measures,
    note: async (channel, id, text) => { log.push(['note', id, text]); },
    announce: (channel, text, id) => { log.push(['announce', id, text]); },
    file: async () => 'T-0'
  }, extra);
}

test('tick posts once for a due ticket, skips tickets that are missing or have no Moves line, and a second tick posts nothing', async () => {
  const log = [], tickets = [ticket('1', 'Moves: Review rounds per PR'), ticket('2', 'No line.')];
  const list = [merged('1', 15), merged('2', 15), merged('ghost', 15)];
  const d = deps(log, tickets, list);
  assert.strictEqual(await outcome.tick('room', NOW, d), 1);
  assert.deepStrictEqual(log.map((x) => x.slice(0, 2)), [['note', '1'], ['announce', '1']]);
  assert.match(log[0][2], /The week before the merge: 1\. The last week: 3\. No change\.$/, 'a number that got worse is no change');
  assert.strictEqual(await outcome.tick('room', NOW + 1000, d), 0);
  assert.strictEqual(log.length, 2);
  assert.ok(JSON.parse(fs.readFileSync(file, 'utf8')).posted.room['1']);
});

test('a failing post is not repeated, and does not stop the tickets after it', async () => {
  const log = [], tickets = [ticket('a', 'Moves: Review rounds per PR'), ticket('b', 'Moves: Review rounds per PR')];
  const d = deps(log, tickets, [merged('a', 16), merged('b', 16)], { announce: (channel, text, id) => { if (id === 'a') throw new Error('boom'); log.push(['announce', id, text]); } });
  const quiet = console.error;
  console.error = () => {};
  try {
    assert.strictEqual(await outcome.tick('other', NOW, d), 1);
    assert.strictEqual(await outcome.tick('other', NOW + 1000, d), 0);
  } finally { console.error = quiet; }
  assert.deepStrictEqual(log.filter((x) => x[0] === 'note').map((x) => x[1]), ['a', 'b']);
  assert.deepStrictEqual(log.filter((x) => x[0] === 'announce').map((x) => x[1]), ['b']);
});

test('a note that throws is not repeated, keeps its outcome, skips the chat line, and does not stop the tickets after it', async () => {
  const log = [], tickets = [ticket('n1', 'Moves: Review rounds per PR'), ticket('n2', 'Moves: Review rounds per PR')];
  const d = deps(log, tickets, [merged('n1', 16), merged('n2', 16)], { note: async (channel, id, text) => { if (id === 'n1') throw new Error('no ticket'); log.push(['note', id, text]); } });
  const quiet = console.error, said = [];
  console.error = (m) => { said.push(m); };
  try {
    assert.strictEqual(await outcome.tick('noted', NOW, d), 1);
    assert.strictEqual(await outcome.tick('noted', NOW + 1000, d), 0);
  } finally { console.error = quiet; }
  assert.deepStrictEqual(log.map((x) => x.slice(0, 2)), [['note', 'n2'], ['announce', 'n2']], 'n1 posted nothing and is not tried again, n2 posted');
  assert.match(said.join(''), /ticket n1 failed: no ticket/);
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.ok(saved.posted.noted.n1 && saved.results.noted.n1.outcome === 'no change', 'the outcome of the lost note is kept');
});

test('listOf names every ticket with a Moves line but a rejected one, in the store order, the latest first, with kept, no change, no number or not yet', () => {
  const tickets = [ticket('1', 'Moves: Jams fixed by hand'), ticket('2', 'Moves: Tickets merged', 'rejected'), ticket('3', 'Moves: fixNowPerPr'), ticket('7', 'No line.'), ticket('5', 'Moves: Review rounds per PR'), ticket('9', 'Moves: Tickets merged', 'started')];
  const r = (outcome, was, now) => ({ name: 'N', unit: '%', was, now, outcome, at: '2026-12-20T00:00:00.000Z' });
  const list = plan.listOf({ tickets, results: { 5: r('kept', 3, 1), 3: r(null, null, 2), 1: r('no change', 1, 4) } });
  assert.deepStrictEqual(list.map((x) => [x.ticket, x.outcome]), [['9', 'not yet'], ['5', 'kept'], ['3', 'no number'], ['1', 'no change']]);
  assert.deepStrictEqual([list[1].was, list[1].now, list[1].unit], [3, 1, '%']);
  assert.deepStrictEqual([list[0].was, list[0].at], [null, null]);
});

test('the outcome of a post is kept in the file and read back by a relay that starts later', async () => {
  const log = [], tickets = [ticket('1', 'Moves: Review rounds per PR')];
  assert.strictEqual(await outcome.tick('keep', NOW, deps(log, tickets, [merged('1', 15)])), 1);
  const saved = JSON.parse(fs.readFileSync(file, 'utf8')).results.keep['1'];
  assert.deepStrictEqual([saved.was, saved.now, saved.outcome], [1, 3, 'no change']);
  delete require.cache[require.resolve('../moves-outcome-store.ts')];
  const restarted = require('../moves-outcome-store.ts').resultsOf('keep');
  assert.deepStrictEqual(restarted['1'], saved);
});

test('a file from before the list, with only posted and no results, loads, is not posted again, and lists not yet', async () => {
  const old = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'moves-old-')), 'moves-outcome.json');
  fs.writeFileSync(old, JSON.stringify({ posted: { room: { 1: '2026-12-01T00:00:00.000Z' } } }));
  const child = require('child_process').spawnSync(process.execPath, ['-e', `
    const o = require(${JSON.stringify(require.resolve('../moves-outcome-run.ts'))});
    const store = require(${JSON.stringify(require.resolve('../moves-outcome-store.ts'))});
    const plan = require(${JSON.stringify(require.resolve('../moves-outcome-plan.ts'))});
    const log = [];
    const now = Date.now();
    const d = { merged: () => [{ ticket: '1', at: now - 15 * 86400000 }], listAll: async () => [{ id: '1', title: 'T', status: 'done', body: 'Moves: Tickets merged' }], measures: () => [], note: async () => log.push('note'), announce: () => log.push('announce') };
    o.tick('room', now, d).then((done) => {
      const list = plan.listOf({ tickets: [{ id: '1', title: 'T', status: 'done', body: 'Moves: Tickets merged' }], results: store.resultsOf('room') });
      process.stdout.write(JSON.stringify([done, log, store.resultsOf('room'), list.map((x) => x.outcome)]));
    });
  `], { env: Object.assign({}, process.env, { RELAY_MOVES_OUTCOME_FILE: old }), encoding: 'utf8' });
  assert.strictEqual(child.status, 0, child.stderr);
  assert.deepStrictEqual(JSON.parse(child.stdout), [0, [], {}, ['not yet']]);
});

function filer(log, extra?) {
  return Object.assign({ file: async (channel, made) => { log.push(made); return 'T-' + log.length; } }, extra);
}
const withFile = (log, tickets, list, filedLog, extra?) => deps(log, tickets, list, filer(filedLog, extra));

test('a no change outcome files one Triage ticket that names the ticket, the tile, the two numbers and what it tried; a second read files none', async () => {
  const log = [], filed = [], tickets = [ticket('f1', 'Why.\nTry a shorter brief.\nMoves: Review rounds per PR')];
  const d = withFile(log, tickets, [merged('f1', 15)], filed);
  assert.strictEqual(await outcome.tick('filing', NOW, d), 1);
  assert.strictEqual(filed.length, 1);
  assert.match(filed[0].title, /^Ticket f1 did not move "Review rounds per PR"$/);
  assert.match(filed[0].text, /Ticket f1 \("T f1"\).*week before the merge: 1.*last week: 3.*Try a shorter brief\./s);
  assert.doesNotMatch(filed[0].text, /^Moves:/m);
  assert.strictEqual(filed[0].priority, undefined, 'no priority is asked for');
  assert.notStrictEqual(filed[0].triage, false);
  assert.strictEqual(await outcome.tick('filing', NOW + 1000, d), 0);
  assert.strictEqual(filed.length, 1);
  assert.strictEqual(resultsOfChannel('filing').f1.filed, 'T-1');
});

const resultsOfChannel = (c) => JSON.parse(fs.readFileSync(file, 'utf8')).results[c];

test('kept and no number file nothing', async () => {
  const filed = [];
  const keptRows = Object.assign(week('2026-12-04', { prs: 1, rounds: 3 }), week('2026-12-20', { prs: 1, rounds: 1 }));
  const s = store(keptRows);
  const kept = { merged: () => [merged('k', 15)], listAll: async () => [ticket('k', 'Moves: Review rounds per PR')], measures: (c, at) => improving.view(s, 'room', at).measures, note: async () => {}, announce: () => {}, file: async (c, m) => { filed.push(m); return 'x'; } };
  assert.strictEqual(await outcome.tick('kept', NOW, kept), 1);
  const none = Object.assign({}, kept, { merged: () => [merged('n', 15)], listAll: async () => [ticket('n', 'Moves: Review rounds per PR')], measures: () => [] });
  assert.strictEqual(await outcome.tick('nonum', NOW, none), 1);
  assert.deepStrictEqual(filed, []);
  assert.strictEqual(resultsOfChannel('kept').k.outcome, 'kept');
  assert.strictEqual(resultsOfChannel('nonum').n.outcome, null);
});

test('a filing that fails or times out still posts the outcome, and is tried once more on the next read, then not again', async () => {
  const log = [], filed = [];
  let calls = 0;
  const d = withFile(log, [ticket('r1', 'Moves: Review rounds per PR')], [merged('r1', 15)], filed, {
    fileTimeoutMs: 20,
    file: async (channel, made) => { calls++; if (calls === 1) await new Promise(() => {}); filed.push(made); return 'T-9'; }
  });
  const quiet = console.error;
  console.error = () => {};
  try { assert.strictEqual(await outcome.tick('retry', NOW, d), 1); } finally { console.error = quiet; }
  assert.deepStrictEqual(log.map((x) => x[0]), ['note', 'announce'], 'the outcome was posted');
  assert.strictEqual(resultsOfChannel('retry').r1.filed, null);
  assert.strictEqual(await outcome.tick('retry', NOW + 1000, d), 0);
  assert.strictEqual(filed.length, 1);
  assert.strictEqual(resultsOfChannel('retry').r1.filed, 'T-9');
  assert.strictEqual(await outcome.tick('retry', NOW + 2000, d), 0);
  assert.strictEqual(calls, 2);
});

test('an outcome kept before filing existed, with no filed key, is not filed', async () => {
  const old = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'moves-nofile-')), 'moves-outcome.json');
  fs.writeFileSync(old, JSON.stringify({ posted: { room: { 1: 'x' } }, results: { room: { 1: { name: 'N', unit: '', was: 1, now: 3, outcome: 'no change', at: 'x' } } } }));
  const child = require('child_process').spawnSync(process.execPath, ['-e', `
    const o = require(${JSON.stringify(require.resolve('../moves-outcome-run.ts'))});
    const d = { merged: () => [], listAll: async () => [], measures: () => [], note: async () => {}, announce: () => {}, file: async () => { process.stdout.write('FILED'); return 'x'; } };
    o.tick('room', Date.now(), d).then((n) => process.stdout.write('done ' + n));
  `], { env: Object.assign({}, process.env, { RELAY_MOVES_OUTCOME_FILE: old }), encoding: 'utf8' });
  assert.strictEqual(child.stdout, 'done 0');
});
