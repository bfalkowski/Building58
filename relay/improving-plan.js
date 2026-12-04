// The Improving card of the Metrics page (office/metrics.html), as plain functions, so the tests can run them
// on made-up data. It keeps one small row for each UTC day of each channel: the tickets merged, their
// minutes, the review rounds, the fix-now findings, the jams fixed by hand and the times main went red.
// relay/metrics.js saves the rows in RELAY_IMPROVING_FILE, and they are never pruned, so the history
// outlives the 90 days the run records and the findings are kept, and a restart. A day older than the
// last two is frozen: a later record does not change it. A week is 7 days of rows. view() compares this week,
// the week before and the first week recorded, which stays the baseline. What each number counts is in
// docs/manual/how-it-works.html#metrics-improving. Only counts, minutes and labels go in a row.
'use strict';
const plan = require('./metrics-plan.js');
const findings = require('./findings-plan.js');

const DAY = 24 * 60 * 60 * 1000;
const WEEK = 7;
const LIVE_DAYS = 2;
const BACKFILL_DAYS = plan.KEEP_DAYS;
const iso = (at) => new Date(at).toISOString();
const dayOf = (at) => iso(at).slice(0, 10);
const startOf = (day) => Date.parse(day + 'T00:00:00.000Z');
const round1 = (n) => Math.round(n * 10) / 10;
const COUNTS = ['merged', 'jamsByHand', 'mainRed'];
const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;

const MEASURES = [
  { key: 'merged', name: 'Tickets merged', better: 'up', unit: '' },
  { key: 'medianMinutes', name: 'Median minutes from start to merge', better: 'down', unit: ' minutes' },
  { key: 'roundsPerPr', name: 'Review rounds per PR', better: 'down', unit: '' },
  { key: 'fixNowPerPr', name: 'Fix-now findings per PR', better: 'down', unit: '' },
  { key: 'firstTryShare', name: 'Merged on the first try', better: 'up', unit: '%' },
  { key: 'jamsByHand', name: 'Jams fixed by hand', better: 'down', unit: '' },
  { key: 'mainRed', name: 'Times main went red', better: 'down', unit: '' }
];

function blank() { return { days: {} }; }
function shape(store) {
  const out = blank(), days = store && typeof store === 'object' && store.days && typeof store.days === 'object' ? store.days : {};
  for (const [channel, rows] of Object.entries(days)) {
    if (!rows || typeof rows !== 'object') continue;
    out.days[channel] = {};
    for (const [day, row] of Object.entries(rows)) if (DAY_KEY.test(day) && row && typeof row === 'object') out.days[channel][day] = row;
  }
  return out;
}

const emptyRow = () => ({ merged: 0, minutes: [], prs: 0, rounds: 0, firstTry: 0, fixNow: 0, jams: 0, reds: 0, labels: {} });
const isEmpty = (r) => !(r.merged || r.fixNow || r.jams || r.reds);

function rowsOf(input, fromDay, toDay) {
  const from = startOf(fromDay), out = {};
  for (let at = from; at <= startOf(toDay); at += DAY) out[dayOf(at)] = emptyRow();
  const row = (at) => out[dayOf(at)];
  for (const x of plan.shipped(input, from)) {
    const r = row(x.at);
    if (!r) continue;
    r.merged++; r.minutes.push(x.minutes);
    if (x.hasPr) { r.prs++; r.rounds += x.rounds; if (x.rounds === 1) r.firstTry++; }
  }
  for (const f of input.findings || []) {
    const r = Number.isFinite(f.at) && f.at >= from ? row(f.at) : null;
    if (!r || !findings.NAMES.includes(f.label)) continue;
    const l = r.labels[f.label] || (r.labels[f.label] = { fixNow: 0, falseAlarms: 0 });
    if (f.weight === 'fix-now') { r.fixNow++; l.fixNow++; }
    if (f.state === 'false-alarm') l.falseAlarms++;
  }
  for (const j of input.jams || []) {
    const at = Date.parse(j.at), r = Number.isFinite(at) && at >= from ? row(at) : null;
    if (r && plan.byHand(j)) r.jams++;
  }
  for (const d of input.reds || []) {
    const at = Date.parse(d.since), r = Number.isFinite(at) && at >= from ? row(at) : null;
    if (r) r.reds++;
  }
  return out;
}

function record(store, channel, input, now) {
  const days = store.days[channel] || (store.days[channel] = {});
  const today = dayOf(now), stored = Object.keys(days).sort();
  const first = stored.length ? stored[0] : dayOf(now - BACKFILL_DAYS * DAY);
  const fresh = rowsOf(input, first, today);
  const live = dayOf(now - (LIVE_DAYS - 1) * DAY);
  let changed = false, started = stored.length > 0;
  for (const day of Object.keys(fresh).sort()) {
    const row = fresh[day];
    if (!started && isEmpty(row)) continue;
    started = true;
    if (days[day] && day < live) continue;
    if (JSON.stringify(days[day]) !== JSON.stringify(row)) { days[day] = row; changed = true; }
  }
  return changed;
}

function sum(rows, k) { return rows.reduce((a, r) => a + (Number(r[k]) || 0), 0); }
function medianOf(list) {
  if (!list.length) return null;
  const s = [...list].sort((a, b) => a - b), m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : round1((s[m - 1] + s[m]) / 2);
}
function weekOf(rows) {
  if (!rows.length) return null;
  const prs = sum(rows, 'prs'), per = (n) => (prs ? round1(n / prs) : null);
  const labels = {};
  for (const r of rows) for (const [name, l] of Object.entries(r.labels || {})) {
    const t = labels[name] || (labels[name] = { fixNow: 0, falseAlarms: 0 });
    t.fixNow += Number(l.fixNow) || 0; t.falseAlarms += Number(l.falseAlarms) || 0;
  }
  return {
    days: rows.length, prs, labels,
    merged: sum(rows, 'merged'),
    medianMinutes: medianOf(rows.flatMap((r) => r.minutes || [])),
    roundsPerPr: per(sum(rows, 'rounds')),
    fixNowPerPr: per(sum(rows, 'fixNow')),
    firstTryShare: prs ? Math.round((sum(rows, 'firstTry') / prs) * 100) : null,
    jamsByHand: sum(rows, 'jams'),
    mainRed: sum(rows, 'reds')
  };
}

function verdictOf(measure, was, now) {
  if (was === null || now === null) return 'unknown';
  if (was === now) return 'same';
  return (now < was) === (measure.better === 'down') ? 'better' : 'worse';
}
const arrowOf = (was, now) => (was === null || now === null || was === now ? '→' : now > was ? '↑' : '↓');
const text = (m, v) => (v === null ? 'no number' : v + m.unit);
function lineOf(m, last, now, verdict) {
  if (last === null) return m.name + ': ' + (now === null ? 'no number yet.' : text(m, now) + ' now, and no number a week ago yet.');
  if (now === null) return m.name + ': ' + text(m, last) + ' a week ago, no number now.';
  return m.name + ': ' + text(m, last) + ' a week ago, ' + text(m, now) + ' now, ' + (verdict === 'same' ? 'no change' : verdict) + '.';
}

function noteOf(m, firstDays, lastDays, nowDays) {
  const out = [];
  if (firstDays && firstDays < WEEK) out.push('The first week recorded has only ' + firstDays + ' days kept.');
  if (COUNTS.includes(m.key) && (lastDays < WEEK || nowDays < WEEK)) out.push('A count needs 7 days in a week: this week has ' + nowDays + ', the week before has ' + lastDays + '.');
  return out.join(' ');
}

function view(store, channel, now) {
  const rows = store.days[channel] || {}, keys = Object.keys(rows).sort();
  const today = dayOf(now);
  const span = (endDay, n) => { const end = startOf(endDay), out = []; for (let i = n - 1; i >= 0; i--) { const k = dayOf(end - i * DAY); if (rows[k]) out.push(rows[k]); } return out; };
  const firstDay = keys[0] || null;
  const windows = {
    thisWeek: weekOf(span(today, WEEK)),
    lastWeek: weekOf(span(dayOf(now - WEEK * DAY), WEEK)),
    firstWeek: firstDay ? weekOf(keys.slice(0, WEEK).map((k) => rows[k])) : null
  };
  const get = (w, k) => (w && w[k] !== undefined && (w.days >= WEEK || !COUNTS.includes(k)) ? w[k] : null);
  const daysOf = (w) => (w ? w.days : 0);
  const measures = MEASURES.map((m) => {
    const last = get(windows.lastWeek, m.key), cur = get(windows.thisWeek, m.key), first = get(windows.firstWeek, m.key);
    const days = [daysOf(windows.firstWeek), daysOf(windows.lastWeek), daysOf(windows.thisWeek)];
    const verdict = verdictOf(m, last, cur), sinceFirst = verdictOf(m, first, cur);
    return { key: m.key, name: m.name, better: m.better, unit: m.unit, firstDays: daysOf(windows.firstWeek), lastDays: daysOf(windows.lastWeek), nowDays: daysOf(windows.thisWeek), note: noteOf(m, days[0], days[1], days[2]), first, last, now: cur, arrow: arrowOf(last, cur), verdict, sinceFirst, line: lineOf(m, last, cur, verdict) };
  });
  const names = findings.NAMES, label = (w, n, k) => (w && w.labels[n] ? w.labels[n][k] : 0);
  const per = (w, n) => (w && w.prs ? round1(label(w, n, 'fixNow') / w.prs) : null);
  const labels = names.map((n) => ({ label: n, fixNowPerPr: per(windows.thisWeek, n), lastFixNowPerPr: per(windows.lastWeek, n), falseAlarms: label(windows.thisWeek, n, 'falseAlarms'), lastFalseAlarms: label(windows.lastWeek, n, 'falseAlarms') }))
    .filter((l) => l.fixNowPerPr || l.lastFixNowPerPr || l.falseAlarms || l.lastFalseAlarms);
  return { available: keys.length > 0, since: firstDay, daysKept: keys.length, weeks: { thisWeek: windows.thisWeek && { days: windows.thisWeek.days }, lastWeek: windows.lastWeek && { days: windows.lastWeek.days }, firstWeek: windows.firstWeek && { days: windows.firstWeek.days } }, measures, labels };
}

module.exports = { MEASURES, blank, shape, record, view, weekOf, rowsOf, LIVE_DAYS };
