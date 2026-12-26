// Autopilot's run records (relay/autopilot.ts keeps them in RELAY_AUTOPILOT_FILE). One record for each
// ticket Autopilot starts: when it started, when its Dev got the brief, when its PR opened, each posted
// verdict, when it merged or went to the person, and its outcome. A record holds only ids, times,
// verdicts and reason words from REASONS, and for a blocked run the kind of stop (relay/stop-reason.ts), never a key, a prompt or a ticket's words. Plain functions with
// exhibitWaits counts the nights Autopilot waited on an inconclusive Exhibit verdict (exhibitWait). Plain functions with
// no side effects, so the tests load them without a relay.

const KEEP_DAYS = 90;
const KEEP_MOVES_DAYS = 30, MAX_MOVES = 100;
const OUTCOMES = ['success', 'flawed', 'blocked', 'manual'];
const BLOCKED = {
  question: 'a session was at a question',
  silent: 'a session sent no hook and printed nothing',
  'reviewer-not-started': 'a reviewer did not start on its brief',
  stalled: 'nothing moved it',
  'brief-not-delivered': 'its Dev did not get the brief',
  'dev-gone': 'its Dev was not running and could not be brought back',
  'conflict-dropped': 'its Dev did not merge main after two asks'
};
const MANUAL = {
  'protected-file': 'it changes a file only a person merges',
  'pr-closed': 'the PR was closed without merging',
  rounds: 'review rounds still asked for fixes at the limit',
  'ci-red': 'CI failed on the reviewed commit',
  exhibit: 'Exhibit\'s evidence did not pass',
  'merge-failed': 'gh pr merge failed',
  'update-workflow': 'main\'s new commits change a workflow file, which the App may not push, so a person updates the PR',
  'update-failed': 'gh could not update the PR with main',
  'update-stuck': 'the update of the PR with main never changed its head',
  'work-left-out': 'its Dev left work out of the PR',
  'no-self-review': 'its Dev ran no code-review on its own diff within 30 minutes',
  'news-untold': 'its Dev never heard the latest review',
  'review-unlisted': 'the review it posted was never listed on the PR',
  'dev-says-bug': 'its Dev said a non-blocking finding is a bug',
  'main-kept-moving': 'main kept moving: its Dev merged it as asked and the PR conflicted again each time',
  'queue-removed-twice': 'the merge queue removed it twice in a row for the same check',
  'merged-by-person': 'a person merged it'
};
const REASONS = Object.assign({}, BLOCKED, MANUAL);
const FIELDS = ['task', 'ticket', 'kind', 'pr', 'startedAt', 'briefedAt', 'prAt', 'verdicts', 'mergedAt', 'mergedBy', 'handed', 'selfSkipped', 'blocked', 'fixAfter', 'moves', 'exhibitWaits'];

import { oneLine } from './clean.ts';
import { isKind } from './stop-reason.ts';
const iso = (at) => new Date(at).toISOString();
const id = (x) => (typeof x === 'string' && /^[\w.:/#-]{1,200}$/.test(x) ? x : null);

function start({ task, ticket, kind, at }) {
  return { task: id(task), ticket: id(ticket), kind: id(kind), pr: null, startedAt: iso(at), briefedAt: null, prAt: null, verdicts: [], mergedAt: null, mergedBy: null, handed: null, selfSkipped: null, blocked: null, fixAfter: null, moves: null, exhibitWaits: 0 };
}
function once(run, field, value) {
  if (run[field] !== null && run[field] !== undefined) return false;
  run[field] = value;
  return true;
}
function fromTask(run, task, byAutopilot) {
  if (typeof byAutopilot !== 'boolean') throw new TypeError('fromTask needs byAutopilot as true or false');
  const h = (task && task.history) || [];
  const first = (test) => h.find(test);
  let changed = false;
  const briefed = first((x) => x.type === 'briefed');
  if (briefed) changed = once(run, 'briefedAt', iso(briefed.at)) || changed;
  const pr = first((x) => x.type === 'pr');
  if (pr) { changed = once(run, 'prAt', iso(pr.at)) || changed; changed = once(run, 'pr', id(pr.pr)) || changed; }
  const merged = first((x) => x.type === 'merged' && x.pr === task.pr);
  if (merged) changed = mergedBy(run, merged.at, byAutopilot ? 'Autopilot' : 'person') || changed;
  const lost = first((x) => x.type === 'note' && /was not delivered/.test(x.note || ''));
  if (lost) changed = block(run, 'brief-not-delivered', lost.at) || changed;
  return changed;
}
function keepMoves(run, task) {
  const moves = ((task && task.history) || []).filter((x) => x.type === 'moved' && x.to && !isNaN(Date.parse(x.at)))
    .slice(-MAX_MOVES).map((x) => ({ state: oneLine(x.to, 40), at: iso(x.at), by: oneLine(x.by, 40), note: oneLine(x.note, 200) }));
  if (!moves.length) return false;
  run.moves = moves;
  return true;
}
function verdict(run, v) {
  if (!v || !['merge', 'fix'].includes(v.kind) || !v.at) return false;
  const commit = String(v.commit || '').slice(0, 12), at = iso(v.at);
  if (run.verdicts.some((x) => x.at === at && x.commit === commit)) return false;
  run.verdicts.push({ kind: v.kind, commit, at });
  return true;
}
function exhibitWait(run) {
  run.exhibitWaits = (run.exhibitWaits || 0) + 1;
  return true;
}
function mergedBy(run, at, by) {
  const a = once(run, 'mergedAt', iso(at));
  return once(run, 'mergedBy', by === 'Autopilot' ? 'Autopilot' : 'person') || a;
}
function block(run, reason, at, stop?) {
  return BLOCKED[reason] ? once(run, 'blocked', isKind(stop) ? { reason, at: iso(at), stop } : { reason, at: iso(at) }) : false;
}
function hand(run, reason, at, stop?) {
  if (BLOCKED[reason]) return block(run, reason, at, stop);
  const missed = reason === 'no-self-review' && once(run, 'selfSkipped', iso(at));
  return (MANUAL[reason] ? once(run, 'handed', { reason, at: iso(at) }) : false) || missed;
}
function fixAfter(run, ticket, at) {
  if (!run.mergedAt || Date.parse(at) < Date.parse(run.mergedAt)) return false;
  return once(run, 'fixAfter', { ticket: id(ticket), at: iso(at) });
}
function names(text, run) {
  if (run.ticket && new RegExp('\\b' + run.ticket + '\\b').test(text)) return true;
  return !!run.pr && String(text).split(run.pr).slice(1).some((after) => !/^\d/.test(after));
}

function outcomeOf(run) {
  if (run.handed || (run.mergedAt && run.mergedBy === 'person')) return 'manual';
  if (run.blocked) return 'blocked';
  if (run.verdicts.some((v) => v.kind === 'fix') || run.fixAfter) return 'flawed';
  if (run.mergedBy === 'Autopilot') return 'success';
  return null;
}

const minutes = (a, b) => Math.max(0, Math.round((Date.parse(b) - Date.parse(a)) / 60000));
function median(list) {
  if (!list.length) return null;
  const s = [...list].sort((a, b) => a - b), m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
}
const emptyCounts = () => ({ success: 0, flawed: 0, blocked: 0, manual: 0, open: 0 });
function dayOf(runs, day) {
  const mine = runs.filter((r) => String(r.startedAt).slice(0, 10) === day);
  const byOutcome = emptyCounts(), byKind: Record<string, any> = {};
  for (const r of mine) {
    const o = outcomeOf(r) || 'open', k = r.kind || 'none';
    byOutcome[o]++;
    (byKind[k] || (byKind[k] = emptyCounts()))[o]++;
  }
  const merges = mine.filter((r) => r.mergedAt).map((r) => minutes(r.startedAt, r.mergedAt));
  return { day, runs: mine.length, byOutcome, byKind, medianStartToMergeMinutes: median(merges) };
}

function prune(store: Record<string, any>, now) {
  const from = now - KEEP_DAYS * 24 * 60 * 60 * 1000;
  let changed = false;
  const movesFrom = now - KEEP_MOVES_DAYS * 24 * 60 * 60 * 1000;
  for (const [k, r] of Object.entries<any>(store)) {
    if (!(Date.parse(r.startedAt) >= from)) { delete store[k]; changed = true; }
    else if (r.moves && !(Date.parse(r.startedAt) >= movesFrom)) { r.moves = null; changed = true; }
  }
  return changed;
}

const viewOf = (run) => { const { moves, ...rest } = run; return Object.assign(rest, { outcome: outcomeOf(run) }); };

export { start, fromTask, keepMoves, verdict, exhibitWait, mergedBy as merged, names, hand, block, fixAfter, outcomeOf, dayOf, prune, viewOf, minutes, KEEP_DAYS, OUTCOMES, REASONS, BLOCKED, MANUAL, FIELDS };
