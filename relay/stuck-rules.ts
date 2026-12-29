// The stuck rows (ticket 1941, Ladder 3 of epic 1931, part 4): what relay/stuck-watch.ts raises on the stuck list, and what
// relay/lead-stuck.ts does with an item the Lead names, as rows of the rule table. They replace the cases the watch and the Lead's
// counter kept in their own code, deleted in the pull request that added this file. A new case is a new row, never a new watcher.
// A row: { id, jam, owner, step, next, wait, pr, check }.
//   id     the row's name, and the prefix of the id of each stuck item it raises ('menu aaaaaaaaaaaa'), so the watch clears only its own.
//   jam    the jam kind of the item, a key of JAM_KINDS (relay/metrics-plan.ts), so the stuck list, the jam log and Metrics count it as before.
//   owner  who the item is for, from relay/stuck.ts OWNERS: 'person', or 'lead' (the Lead acts first, step 3 of the ladder, relay/waits.ts).
//   next   the step after the row's own: 4, the person, for a row the Lead owns. A row the person owns has none.
//   wait   the name in limits of the time the case must hold before the row raises it. No row is off: the dev rows are watched only
//          while Let the Lead unstick the board is on, which is what that setting is for (relay/needs-you-plan.ts holds those back for the Lead).
//   pr     'none': a row about a seat never needs a PR to exist. The dev-stopped row needs the task to have none.
//   check  (seat, ctx) => a finding { text } or null. ctx { now, who, task, board, leadFirst, limits }.
// The Lead's rows (LEAD_ROWS) are counted by relay/lead-stuck.ts: lead-passes (the Lead named an item on PASSES passes in a row and did not act: it goes
// to the person, jam outcome passed) and lead-gone (it stopped naming an item for GONE_MS and never acted: jam outcome seen). Their jam kind is the
// one the Lead sends with the report, which relay/lead-stuck.ts requires, so jam here is only the kind when a report names none.
// Plain functions with no side effects, so the tests can give each row a fake seat.
//
//   wanted(seats, ctx, rows = ROWS) -> [{ row, kind, owner, wait, id, text }]
import { oneLine } from './clean.ts';
import { BUILDING } from './building-states.ts';

const setupHolds = (t) => !!(t.setup && (t.setup.state === 'running' || (t.setup.ok === false && t.briefed === false)));
const nameOf = (task) => oneLine(task.ticket, 20) || 'task ' + oneLine(task.id, 20);
const devIdle = (s, task, c) => !!(c.leadFirst && task && s.role === 'Dev' && s.live === 'idle' && !s.fresh && !s.continuing);

const ROWS = [
  { id: 'menu', jam: 'menu-open', owner: 'person', step: 4, wait: 'holdMs', pr: 'none',
    check: (s, c) => (s.screen === 'menu' || s.screen === 'trust'
      ? { text: c.who + ' waits behind ' + (s.screen === 'trust' ? 'the question whether it trusts its folder' : 'a menu on its screen') + ', and nothing can type into it until someone answers.' } : null) },
  { id: 'job', jam: 'stuck-job', owner: 'lead', step: 3, next: 4, wait: 'holdMs', pr: 'none',
    each: (s) => s.stuckJobs || [],
    check: (s, c, j) => ({ key: s.terminal + ' ' + j.pid, text: c.who + ' has a job that did nothing for ' + (Number(j.minutes) || 0) + ' min: ' + (oneLine(j.command, 120) || 'a command') + '. End it with End it or POST /floor/end-job.' }) },
  { id: 'idle-pm', jam: 'pm-idle', owner: 'person', step: 4, wait: 'holdMs', pr: 'none',
    check: (s, c) => (s.role === 'PM' && s.live === 'idle' && c.board.empty && c.now - Math.max(s.since || 0, s.typedAt || 0) >= c.limits.pmIdleMs
      ? { text: c.who + ' is idle, and no ticket waits in Triage or Ready. Talk to it or stop it.' } : null) },
  { id: 'dev-stopped', jam: 'dev-idle', owner: 'lead', step: 3, next: 4, wait: 'holdMs', pr: 'none',
    check: (s, c, _j, task) => (devIdle(s, task, c) && BUILDING.includes(task.state) && !task.pr && !setupHolds(task)
      ? { text: c.who + ' stopped on ' + nameOf(task) + ' with no PR. Prompt it, or bring back another Dev.' } : null) },
  { id: 'dev-waits', jam: 'waits-on-state', owner: 'lead', step: 3, next: 4, wait: 'holdMs', pr: 'none',
    check: (s, c, _j, task) => (devIdle(s, task, c) && task.state === 'waiting_on_you'
      ? { text: nameOf(task) + ' is in Waiting on you and ' + c.who + ' is idle. Find what it waits for and move it.' } : null) }
];

const PASSES = 3;
const GONE_MS = 60 * 60 * 1000;
const LEAD_ROWS = [
  { id: 'lead-passes', jam: 'other', owner: 'lead', step: 3, next: 4, wait: 'passes', limit: PASSES },
  { id: 'lead-gone', jam: 'other', owner: 'lead', step: 3, next: 4, wait: 'goneMs', limit: GONE_MS }
];

const WATCHED = new RegExp('^(' + ROWS.map((r) => r.id).join('|') + ') ');
const jamOf = (id) => ([...ROWS, ...LEAD_ROWS].find((r) => r.id === id) || { jam: 'other' }).jam;

function wanted(seats, ctx, rows = ROWS) {
  const out: any[] = [];
  for (const s of seats) {
    if (s.live === 'gone') continue;
    const c = Object.assign({}, ctx, { who: oneLine(s.who, 40) || 'a session' });
    const task = s.task ? (ctx.tasks || []).find((x) => x.id === s.task) : null;
    for (const row of rows as any[]) {
      for (const j of row.each ? row.each(s) : [null]) {
        const hit = row.check(s, c, j, task);
        if (hit) out.push({ row: row.id, kind: row.jam, owner: row.owner, wait: row.wait, id: row.id + ' ' + (hit.key || s.terminal), text: hit.text });
      }
    }
  }
  return out;
}

export { wanted, jamOf, ROWS, LEAD_ROWS, WATCHED, PASSES, GONE_MS };
