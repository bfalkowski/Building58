// The main-red rows (ticket 1941, Ladder 3 of epic 1931, part 5): what relay/main-red.ts decides about a red main, as rows of the
// rule table. They replace the if and else chains the watcher kept in judge, after, watchFix and needsOf, deleted in the pull request
// that added this file. A new case is a new row, never a new watcher. No row is off: a red main is always watched.
// A row: { id, jam, owner, step, next, wait, pr, phase, check }.
//   id     the row's name.
//   jam    the jam kind the relay logs when the row acts or raises its item, a key of JAM_KINDS (relay/metrics-plan.ts), so the jam
//          log and Metrics count it as before. Only the known-flake rerun and the network rerun log a jam today (kinds main-red, network-rerun).
//   owner  who acts: 'relay' for the rows that act (step 1, a known fix, 'rerun' a retry), 'person' for the Needs you rows (step 4).
//   next   the step after the row's own: 4, the person, for a row the relay acts on. A Needs you row has none.
//   wait   for a Needs you row, the name in facts.waits of the time the case must hold first: 'now' (0), 'stuckMs' (30 minutes) or 'unbuiltMs' (15 minutes).
//   pr     'none': a row about a red main never needs a PR to exist.
//   phase  'look' (a red main the relay sees), 'watch' (a record whose main is still red) or 'after' (a record the relay reran), the three passes of the sweep.
//   check  (facts) => a hit { act, passed? } or null. facts { rec, red, fresh, network, known, fix, now }.
//          rec is the record the relay keeps for the run (relay/main-red.ts). red is whether the run still shows red. fresh is
//          whether the relay reads the run's log in this pass for the first time. network is whether the log shows only a failure to reach
//          GitHub. known is the open flaky ticket that names every failed test, or null. fix is the fix ticket of the record
//          as { working, status, own, canStart }, or null.
// nextMove(facts, phase, skip) returns the first row of the phase that hits, never a row in skip, as { row, act, passed }, or null.
// A rec with mergePr (the fix ticket's PR, with a merge verdict, waiting only on the person's merge) raises the item 'fix-waits-on-you', which names the PR.
// needsOf(rec, facts) returns the one Needs you item of the record, from the first Needs you row that has one, or null.
// Plain functions with no side effects, so relay/test/main-red-rules.test.ts can give each row a made-up record.
import * as plan from './main-red-plan.ts';

const waiting = (r) => !!r.reran && !r.ticket && !r.refused;
const fresh = (f) => !!f.fresh && !f.rec.reran;
const settled = (r) => !r.refused && !(r.second && r.fix);

const ROWS = [
  { id: 'rerun-network', jam: 'network-rerun', owner: 'relay', step: 2, next: 4, pr: 'none', phase: 'look',
    check: (f) => (fresh(f) && f.network ? { act: 'rerun-network' } : null) },
  { id: 'rerun-known', jam: 'main-red', owner: 'relay', step: 2, next: 4, pr: 'none', phase: 'look',
    check: (f) => (fresh(f) && !f.network && f.known ? { act: 'rerun-known' } : null) },
  { id: 'rerun-unknown', jam: 'main-red', owner: 'relay', step: 2, next: 4, pr: 'none', phase: 'look',
    check: (f) => (fresh(f) && !f.network && !f.known ? { act: 'rerun-unknown' } : null) },
  { id: 'file-fix', jam: 'main-red', owner: 'relay', step: 1, next: 4, pr: 'none', phase: 'look',
    check: (f) => (!f.rec.fix && !waiting(f.rec) ? { act: 'ensure-fix', passed: false } : null) },
  { id: 'replace-fix', jam: 'main-red', owner: 'relay', step: 1, next: 4, pr: 'none', phase: 'watch',
    check: (f) => (f.rec.fix && f.fix && !f.fix.working && ['ready', 'triage'].includes(f.fix.status) && !f.fix.own && !f.fix.canStart ? { act: 'replace-fix' } : null) },
  { id: 'file-fix-passed', jam: 'main-red', owner: 'relay', step: 1, next: 4, pr: 'none', phase: 'after',
    check: (f) => (!f.red && settled(f.rec) && f.rec.passed && !f.rec.fix && !f.rec.network ? { act: 'ensure-fix', passed: true } : null) },
  { id: 'red-again', jam: 'main-red', owner: 'relay', step: 1, next: 4, pr: 'none', phase: 'after',
    check: (f) => (f.red && settled(f.rec) && !f.rec.second && (f.rec.seenNotRed || plan.rerunStale(f.rec, f.now)) ? { act: 'second' } : null) },
  { id: 'file-fix-again', jam: 'main-red', owner: 'relay', step: 1, next: 4, pr: 'none', phase: 'after',
    check: (f) => (f.red && settled(f.rec) && f.rec.second && !f.rec.fix ? { act: 'ensure-fix', passed: false } : null) },
  { id: 'rerun-refused', jam: 'main-red', owner: 'person', step: 4, wait: 'now', pr: 'none', phase: 'needs',
    check: (f) => (f.rec.refused ? plan.refusedLine(f.rec, f.rec.fix) : null) },
  { id: 'fix-waits-on-you', jam: 'main-red', owner: 'person', step: 4, wait: 'now', pr: 'none', phase: 'needs',
    check: (f) => (f.rec.fix && f.rec.mergePr ? plan.mergeLine(f.rec, f.rec.fix, f.rec.mergePr) : null) },
  { id: 'red-again-needs', jam: 'main-red', owner: 'person', step: 4, wait: 'now', pr: 'none', phase: 'needs',
    check: (f) => (f.rec.fix && f.rec.second ? { url: f.rec.url, line: plan.needsLine(f.rec, f.rec.fix) } : null) },
  { id: 'fix-unbuilt', jam: 'main-red', owner: 'person', step: 4, wait: 'unbuiltMs', pr: 'none', phase: 'needs',
    check: (f) => (f.rec.fix ? plan.unbuiltLine(f.rec, f.rec.fix, f.now, f.waits.unbuiltMs) : null) },
  { id: 'no-fix-named', jam: 'main-red', owner: 'person', step: 4, wait: 'stuckMs', pr: 'none', phase: 'needs',
    check: (f) => (!f.rec.fix ? plan.stuckLine(f.rec, f.now) : null) }
];

const ROW = Object.fromEntries(ROWS.map((r) => [r.id, r]));
const jamOf = (id) => (ROW[id] ? ROW[id].jam : 'other');

function nextMove(f, phase, skip = new Set<string>()) {
  for (const row of ROWS) {
    if (row.phase !== phase || skip.has(row.id)) continue;
    const hit = row.check(f);
    if (hit) return { row: row.id, act: (hit as any).act, passed: !!(hit as any).passed };
  }
  return null;
}

function needsOf(f): any {
  for (const row of ROWS) {
    if (row.phase !== 'needs') continue;
    const hit = row.check(f);
    if (hit) return hit;
  }
  return null;
}

export { nextMove, needsOf, jamOf, ROWS, waiting };
