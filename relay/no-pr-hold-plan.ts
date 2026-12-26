// The line stops after two tasks in a row end with no PR (ticket 1902). A plain function with no side effects and no clock of its own,
// so the tests run it with a time they hand it. relay/autopilot.ts gathers the facts, keeps the state and acts.
//
//   stepOf(state, event) -> { state, changed }
//   state    { streak: [{ task, ticket, at, last }], prs: [task ids that made a PR], hold: null | { since, ends: [...] } }, kept by the caller.
//   event    { kind: 'ended', task, ticket, at, last, commits }  a task's Dev ended its turn with no PR. A task with commits made
//                                                                progress, so it clears the streak and holds nothing.
//            { kind: 'pr', task }                                  a task has a PR: clears the streak and the hold, once for each task.
//            { kind: 'answered' }                                  the person answered the item: clears the streak and the hold.
//   itemOf(hold) -> { id, kind: 'no-pr-hold', line } for Needs you, or null with no hold. The line carries the last message of each Dev.
//   holdsStarts(state) -> true while the hold stands. The hold needs STREAK no-PR ends in a row: one no-PR end between two tasks
//   that made a PR holds nothing.
// The messages come from relay/last-said.ts, already on one line; the line cuts each again so both fit on one item.
import { oneLine } from './clean.ts';

const STREAK = 2;
const SAID_CUT = 240;
const PRS_KEPT = 50;

const fresh = () => ({ streak: [], prs: [], hold: null });
const clear = (s) => ({ streak: [], prs: s.prs, hold: null });

function stepOf(state, event) {
  const s = state && Array.isArray(state.streak) ? state : fresh();
  if (event.kind === 'answered') return { state: clear(s), changed: s.streak.length > 0 || !!s.hold };
  if (event.kind === 'pr') {
    if (s.prs.includes(event.task)) return { state: s, changed: false };
    return { state: { streak: [], prs: s.prs.concat(event.task).slice(-PRS_KEPT), hold: null }, changed: true };
  }
  if (event.kind !== 'ended') return { state: s, changed: false };
  if (event.commits > 0) return { state: clear(s), changed: s.streak.length > 0 || !!s.hold };
  if (s.hold || s.streak.some((x) => x.task === event.task)) return { state: s, changed: false };
  const streak = s.streak.concat({ task: event.task, ticket: event.ticket || null, at: event.at, last: event.last || '' }).slice(-STREAK);
  const hold = streak.length >= STREAK ? { since: event.at, ends: streak } : null;
  return { state: { streak, prs: s.prs, hold }, changed: true };
}

const holdsStarts = (state) => !!(state && state.hold);

function itemOf(hold) {
  if (!hold) return null;
  const said = hold.ends.map((e) => (e.ticket || 'Task ' + e.task) + ': "' + (oneLine(e.last, SAID_CUT) || 'no message found') + '"').join(' ');
  const line = oneLine('Autopilot starts nothing: ' + hold.ends.length + ' tasks in a row ended with no PR and no new commit. Last message of each Dev: ' + said + ' Answer this item to start again. A task that makes a PR lifts it too.', 900);
  return { id: 'no-pr-hold|' + hold.since, kind: 'no-pr-hold', line };
}

const idleOf = (hold) => 'Held: ' + hold.ends.length + ' tasks in a row ended with no PR and no new commit (' + hold.ends.map((e) => e.ticket || 'task ' + e.task).join(', ') + '). Answer the item on Needs you to start again.';

export { stepOf, itemOf, idleOf, holdsStarts, fresh, STREAK };
