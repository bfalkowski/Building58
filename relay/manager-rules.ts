// The manager's rows (ticket 1941, Ladder 3 of epic 1931, part 3): the signs that work is stuck (relay/manager-watch.ts), as
// rows of the rule table, read from a board the watch builds from what the relay already keeps. They replace the old plan module
// (manager-watch-plan, a file that no longer exists), deleted in the pull request that added this file. A new sign is a new row, never a new watcher.
// A row: { id, jam, owner, step, next, wait, check }.
//   id    the row's name, and the kind of each finding it makes (the brief row makes brief and prompt).
//   jam   the jam kind the watch logs, by 'room' (a stall the room detected; never a kind of relay/failures-plan.ts, which Metrics counts as a failure channel), when the row's finding first opens, so the jam
//         log and Metrics count it (relay/metrics-plan.ts JAM_KINDS). relay/test/manager-rules.test.ts keeps it a counted kind.
//   owner the manager notes it (step 3 of the ladder, relay/waits.ts) and next is 4: the person, on Needs you.
//   wait  the name in board.limits of the time or count the row waits for before it acts. Each is on by default: no row is off.
//   check (board, wait) => findings.
// Plain functions with no side effects, so the tests can give each row a fake board.
//
//   findings(board, rows = ROWS) -> [{ key, kind, row, jam, ticket, task, terminal, repo, title, reason, say, about: { tasks, tickets, prs } }]
//
// board:
//   now, limits { buildingMs, checkFails, briefMs, slotMs, handoffs, skipMs, waitingMs, behindMs }
//   tasks   [{ id, ticket, title, repo, pr, state, slot, terminal, dev: 'live' | 'waiting' | 'gone' | null, movedAt, since, checks: [{ name, heads }], ciGreen }]
//           slot: the task counts toward the WIP limit. movedAt: the latest hook, push or PR change. since: when the task last changed.
//           waiting: for a task in waiting_on_you, { reason, since, verdict: 'merge' | 'fix' | null }; the reason is the hand-over's, from autopilot
//   seats   [{ terminal, role: 'Dev' | 'reviewer', task, ticket, repo, who, startedAt, briefed }]
//   runs    [{ task, ticket, repo, outcome: 'handed' | 'merged' }], oldest first
//   ready   [{ id, title, repo, rejected: [ids], since }]
//   waiting-long: a task in waiting_on_you past limits.waitingMs, whose hand-over reason is in CHECKABLE (the relay's own belief, not
//   the person's decision) or whose last review says merge with green CI. BY_DESIGN reasons (protected-file, merged-by-person) never count.
//   behind: board.behind { merges, since, says } is set while the relay runs code behind main (relay/relay-behind.ts lineOf). It is a sign
//   once now - since passes limits.behindMs. One sign for the relay, key 'behind'.
// key says which problem it is, so a problem that lasts is one problem: the same key on the next look is the
// same finding. reason is the full words for Activity and the ticket, say is the short line in the manager's bubble.

import { classify } from './ci-conclusion.ts';

const minutes = (ms) => Math.max(1, Math.round(ms / 60000));
const who = (t) => t.ticket || 'Task ' + t.id;
const finding = (key, kind, t, reason, say, about?) => ({
  key, kind, ticket: t.ticket || null, task: t.id || t.task || null, terminal: t.terminal || null, repo: t.repo || null, title: t.title || null, reason, say,
  about: about || { tasks: t.id || t.task ? [t.id || t.task] : [], tickets: t.ticket ? [t.ticket] : [], prs: t.pr ? [t.pr] : [] }
});

function quiet(board, wait) {
  return board.tasks.filter((t) => t.state === 'building' && t.dev !== 'waiting' && t.movedAt && board.now - t.movedAt >= wait).map((t) => {
    const m = minutes(board.now - t.movedAt);
    return finding('quiet ' + t.id, 'quiet', t, who(t) + ' is in Building, and no hook, push or PR change came for ' + m + ' minutes.', who(t) + ' has not moved in ' + m + ' minutes.');
  });
}
function checks(board, wait) {
  const out = [];
  for (const t of board.tasks) {
    for (const c of t.checks || []) {
      if (c.heads < wait) continue;
      out.push(finding('check ' + t.id + ' ' + c.name, 'check', t, 'The check ' + c.name + ' failed on ' + c.heads + ' commits of the PR of ' + who(t) + ', one after the other.', 'The ' + c.name + ' check keeps failing on ' + who(t) + '.'));
    }
  }
  return out;
}
function unbriefed(board, wait) {
  return board.seats.filter((s) => !s.briefed && s.startedAt && board.now - s.startedAt >= wait).map((s) => {
    const m = minutes(board.now - s.startedAt), name = s.ticket || (s.task ? 'Task ' + s.task : s.who);
    const reason = s.role === 'reviewer'
      ? 'The reviewer ' + s.who + ' of ' + (name || 'a PR') + ' never got its first prompt, ' + m + ' minutes after it started.'
      : 'The Dev ' + s.who + ' of ' + name + ' never got its brief, ' + m + ' minutes after it started.';
    return finding('brief ' + s.terminal, s.role === 'reviewer' ? 'prompt' : 'brief', Object.assign({}, s, { id: s.task }), reason, s.role === 'reviewer' ? s.who + ' has not been given the review.' : s.who + ' never got the brief for ' + name + '.');
  });
}
function slots(board, wait) {
  return board.tasks.filter((t) => t.slot && (t.dev === 'gone' || t.dev === null) && t.since && board.now - t.since >= wait).map((t) => {
    const m = minutes(board.now - t.since);
    return finding('slot ' + t.id, 'slot', t, who(t) + ' holds a building slot with no Dev, for ' + m + ' minutes.', who(t) + ' holds a slot and has no Dev.');
  });
}
function handoffs(board, wait) {
  const streak = [];
  for (const r of board.runs.slice().reverse()) {
    if (r.outcome !== 'handed') break;
    streak.unshift(r);
  }
  if (streak.length < wait) return [];
  const names = streak.map((r) => r.ticket || 'Task ' + r.task);
  const last = streak[streak.length - 1];
  return [finding('handoffs', 'handoffs', { ticket: null, id: last.task, repo: last.repo }, 'Autopilot handed ' + streak.length + ' tasks in a row to Waiting on you: ' + names.join(', ') + '.', 'Autopilot has given ' + streak.length + ' tasks in a row to you.', {
    tasks: streak.map((r) => r.task).filter(Boolean), tickets: streak.map((r) => r.ticket).filter(Boolean), prs: []
  })];
}
function skipped(board, wait) {
  return board.ready.filter((r) => r.rejected.length && r.since && board.now - r.since >= wait).map((r) => {
    const them = r.rejected.join(', ');
    return finding('skip ' + r.id, 'skip', { ticket: r.id, repo: r.repo, title: r.title }, r.id + ' is in Ready, and Autopilot skips it because ' + them + ' ' + (r.rejected.length === 1 ? 'was' : 'were') + ' rejected.', r.id + ' waits on ' + them + ', which was rejected.');
  });
}

const CHECKABLE = ['silent', 'stalled', 'news-untold', 'rounds'];
const BY_DESIGN = ['protected-file', 'merged-by-person'];
function waitingLong(board, wait) {
  return board.tasks.filter((t) => {
    const w = t.state === 'waiting_on_you' && t.waiting;
    if (!w || !w.since || board.now - w.since < wait || BY_DESIGN.includes(w.reason)) return false;
    return CHECKABLE.includes(w.reason) || (w.verdict === 'merge' && !!t.ciGreen);
  }).map((t) => {
    const m = minutes(board.now - t.waiting.since), r = t.waiting.reason;
    const why = CHECKABLE.includes(r) ? 'handed over as ' + r + ', which the relay can check again' : 'its last review says merge and CI is green';
    return finding('waiting-long ' + t.id, 'waiting-long', t, who(t) + ' has waited on you for ' + m + ' minutes: ' + why + '.', who(t) + ' has waited on you for ' + m + ' minutes.');
  });
}

function behind(board, wait) {
  const b = board.behind;
  if (!b || !b.since || board.now - b.since <= wait) return [];
  const m = minutes(board.now - b.since);
  return [finding('behind', 'behind', { ticket: null, repo: null }, 'The relay has run code ' + b.says + ', ' + m + ' minutes, and has not updated.', 'The relay is ' + b.says + '.')];
}

const ROWS = [
  { id: 'quiet', jam: 'dev-idle', owner: 'manager', step: 3, next: 4, wait: 'buildingMs', check: quiet },
  { id: 'check', jam: 'other', owner: 'manager', step: 3, next: 4, wait: 'checkFails', check: checks },
  { id: 'brief', jam: 'other', owner: 'manager', step: 3, next: 4, wait: 'briefMs', check: unbriefed },
  { id: 'slot', jam: 'dev-idle', owner: 'manager', step: 3, next: 4, wait: 'slotMs', check: slots },
  { id: 'handoffs', jam: 'handed-over', owner: 'manager', step: 3, next: 4, wait: 'handoffs', check: handoffs },
  { id: 'skip', jam: 'other', owner: 'manager', step: 3, next: 4, wait: 'skipMs', check: skipped },
  { id: 'waiting-long', jam: 'handed-over', owner: 'manager', step: 3, next: 4, wait: 'waitingMs', check: waitingLong },
  { id: 'behind', jam: 'update-waits', owner: 'manager', step: 3, next: 4, wait: 'behindMs', check: behind }
];
const jamOf = (id) => (ROWS.find((r) => r.id === id) || { jam: 'other' }).jam;

function findings(board, rows = ROWS) {
  const made = rows.map((r) => r.check(board, board.limits[r.wait]).map((f) => Object.assign(f, { row: r.id, jam: r.jam })));
  const held = new Set(made.flat().filter((f) => f.kind === 'slot').map((f) => f.task));
  return made.flat().filter((f) => !(f.kind === 'quiet' && held.has(f.task)));
}

const green = (rollup, failing, head) => !!head && failing === 0 && rollup.length > 0 && rollup.every((x) => ['pass', 'skipped'].includes(classify(x)));
export { findings, green, jamOf, ROWS, CHECKABLE };
