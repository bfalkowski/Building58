// A review that cannot start does not hold every start (ticket 1971, part 2 of 1968). Autopilot waits for a review to start, and a PR
// whose review has waited longer than the review limit (the "review" row of relay/wait-ladder.ts, 10 minutes) no longer holds the next start
// (Autopilot's line "Waiting for the review of PR to start: it goes first"), so the next Ready ticket starts. A review that starts inside the limit still goes first.
// A plain function with no side effects and no clock of its own: the caller hands in the time, so the tests move it by hand.
//
//   stepOf(state, pending, now, limits?) -> { state, stuck: [pr], fresh: [pr] }
//   state    { since: { pr: ms }, jammed: { pr: ms } }, kept by the caller.
//   pending  the PRs whose review is owed and has not started. A PR that leaves the list (its review started, or the PR closed) is forgotten.
//   stuck    the pending PRs past the limit: they no longer hold the start. fresh: those not logged yet, one jam for each PR.
//   jamOf(pr, minutes) -> the relay jam to log. itemOf(pr, since, minutes) -> { id, kind: 'review-stuck', line, pr } for Needs you: one item for each stuck PR.
//   holdsOf(state, entries, now, limits?) -> stepOf's answer and holds: [pr]. entries are { pr, canStart }. A review that cannot start now (its Dev is in a turn, ticket 2229) is not pending: it holds no start, has no clock, and starts its count again when it can start. A review that can start holds the start for the review limit, 10 minutes, so the idle line never names one PR for longer.
// See docs/manual/review-wait.md and relay/test/review-wait-plan.test.ts.
import { oneLine } from './clean.ts';
import * as waitLadder from './wait-ladder.ts';

const fresh = () => ({ since: {}, jammed: {} });

function stepOf(state, pending, now, limits?) {
  const s = state && state.since && state.jammed ? state : fresh();
  const since = {}, jammed = {}, stuck = [], news = [];
  for (const pr of pending) {
    since[pr] = s.since[pr] === undefined ? now : s.since[pr];
    const late = waitLadder.stepOf('review', { since: since[pr], now }, limits).step !== 'wait';
    if (!late) continue;
    stuck.push(pr);
    if (s.jammed[pr] === undefined) { jammed[pr] = now; news.push(pr); } else jammed[pr] = s.jammed[pr];
  }
  return { state: { since, jammed }, stuck, fresh: news };
}

function holdsOf(state, entries, now, limits?) {
  const r = stepOf(state, entries.filter((e) => e.canStart).map((e) => e.pr), now, limits);
  return Object.assign(r, { holds: entries.filter((e) => e.canStart && !r.stuck.includes(e.pr)).map((e) => e.pr) });
}

const minutesOf = (ms) => Math.round(ms / 60000);
const jamOf = (pr, minutes) => ({ kind: 'no-first-review', pr, fix: oneLine('Autopilot went on to the next ticket: the review of ' + pr + ' did not start in ' + minutes + ' minutes.', 200), by: 'the relay', worker: 'autopilot' });
const itemOf = (pr, since, minutes) => ({ id: 'review-stuck|' + pr + '|' + since, kind: 'review-stuck', pr, line: oneLine('The review of ' + pr + ' has not started in ' + minutes + ' minutes. Autopilot no longer waits for it and starts the next Ready ticket. Press Get a review on the PR, or dismiss this item.', 400) });

export { stepOf, holdsOf, jamOf, itemOf, minutesOf, fresh };
