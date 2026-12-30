// The bar of a rung (ticket 1381): before shadow evidence comes in, the person writes down how much agreement
// is enough, so the go or no-go is a reading and nobody moves the bar to fit the result. Rungs 3, 4 and 5 each
// have a bar of three parts, the Settings on the Trust tab: a share of agreement (percent of cases that matched),
// the least number of cases, and the least number of days the shadow has run. Each part has a default.
// A BAR NEVER TURNS A RUNG ON. A met bar only puts one item on Needs you (kind shadow-bar) while that rung's
// shadow is active, with the numbers. The person alone sets a bar: Settings answers a session's token with 403.
//
//   read(shadow records of one rung, bar, run start, now)   met, not-yet or none, with share, cases and days
//   A cases count below the bar is "not yet" whatever the share. No shadow run (no switch and no record) is "none".
//   The bar is saved with the time it was set (shadow-bars.json, RELAY_SHADOW_BARS_FILE). A change is allowed while shadow
//   runs, and is recorded with its time; the view marks changedDuringRun when a change came at or after the run began.
//
//   barOf(rung)                       { share, cases, days, setAt, changes }
//   readOf(rung, records, since, now) the reading, from the records of that rung on one channel and the time the run began
//   standOf(channel, rung, records, since, now)  what GET /shadow shows for the rung
//   needsOf(items)                    the Needs you items, from the readings of rungs whose shadow is active
import * as config from './config.ts';
import * as state from './state.ts';
import * as files from './store.ts';
import { RUNGS, NAMES } from './shadow-plan.ts';

const FILE = state.file('shadow-bars.json', 'RELAY_SHADOW_BARS_FILE');
const DAY = 24 * 60 * 60 * 1000;
const KEEP = 50;
const nameOf = (rung, part) => 'bar' + part + rung;
const PARTS = ['Share', 'Cases', 'Days'];

let saved: Record<string, any> = files.load(FILE, {}, files.isRecord);

function keep(): boolean {
  try { files.save(FILE, saved, { compact: true }); return true; } catch (e) { console.error('Could not save the shadow bars to ' + FILE + ': ' + e.message); return false; }
}
const partsOf = (rung) => ({ share: config.get(nameOf(rung, 'Share')), cases: config.get(nameOf(rung, 'Cases')), days: config.get(nameOf(rung, 'Days')) });
function barOf(rung) {
  const mine = saved[rung] || {};
  return { ...partsOf(rung), setAt: mine.setAt || null, changes: Array.isArray(mine.changes) ? mine.changes : [] };
}
function onChange(names: string[]) {
  const before = JSON.stringify(saved);
  const at = new Date().toISOString();
  for (const rung of RUNGS) {
    if (!PARTS.some((p) => names.includes(nameOf(rung, p)))) continue;
    const mine = saved[rung] || {};
    saved[rung] = { ...partsOf(rung), setAt: at, changes: (mine.changes || []).concat({ at, ...partsOf(rung) }).slice(-KEEP) };
  }
  if (!keep()) saved = JSON.parse(before);
}
config.onChange(onChange);

function readOf(rung, records, since, now) {
  const bar = barOf(rung);
  const mine = records.filter((r) => r.rung === rung);
  const times = mine.map((r) => Date.parse(r.at)).concat(since === null ? [] : [since]);
  if (!times.length) return { state: 'none', share: 0, cases: 0, matches: 0, days: 0, bar };
  const cases = mine.filter((r) => r.k === 'case'), matches = cases.filter((r) => r.result === 'match').length;
  const days = Math.max(0, Math.floor((now - Math.min(...times)) / DAY));
  const met = cases.length >= bar.cases && days >= bar.days && matches * 100 >= bar.share * cases.length;
  return { state: met ? 'met' : 'not-yet', share: cases.length ? Math.round((matches * 1000) / cases.length) / 10 : 0, cases: cases.length, matches, days, bar };
}
function standOf(channel, rung, records, since, now) {
  const reading = readOf(rung, records.filter((r) => r.channel === channel), since, now);
  const changed = since !== null ? reading.bar.changes.some((c) => Date.parse(c.at) >= since) : false;
  return { rung, state: reading.state, share: reading.share, cases: reading.cases, matches: reading.matches, days: reading.days,
    bar: { share: reading.bar.share, cases: reading.bar.cases, days: reading.bar.days, setAt: reading.bar.setAt }, changedDuringRun: changed };
}
function needsOf(stands) {
  return stands.filter((s) => s.state === 'met').map((s) => ({ id: 'shadow-bar ' + s.rung,
    line: 'The bar for rung ' + s.rung + ' (' + NAMES[s.rung] + ') is met: ' + s.share + '% agreement over ' + s.cases + ' cases in ' + s.days + ' days. The bar was ' + s.bar.share + '%, ' + s.bar.cases + ' cases and ' + s.bar.days + ' days.'
      + (s.changedDuringRun ? ' The bar changed during the run.' : '') + ' Nothing was turned on: the rung stays off until you turn it on.' }));
}

export { barOf, readOf, standOf, needsOf, PARTS, nameOf };
