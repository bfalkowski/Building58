// The quiet-room rows (ticket 1941, Ladder 3 of epic 1931, part 7): what relay/quiet-room-plan.ts decides about a room that has stopped
// with work left, as rows of the rule table. They replace the if chain the plan kept in planOf, deleted in the pull request that added
// this file. A new case is a new row, never a new watcher. No row is off by default: only Settings > quietRoomMinutes 0, Autopilot off,
// a pause or the merge limit of the day turn the watch off (the 'off' guard in relay/quiet-room-plan.ts), and that is not a row.
// A row: { id, jam, owner, step, next, wait, pr, check }.
//   id     the row's name, kept in the plan's answer as row.
//   jam    the jam kind the relay logs when the row raises its jam, a key of JAM_KINDS (relay/metrics-plan.ts), so the jam log and Metrics count
//          it as before: kind other, "quiet-room: " and the reason. nothing-to-start logs none.
//   owner  who the row's item is for: 'person' (step 4), or 'relay' for the first pass of a quiet period, when the relay runs the fixes it
//          already knows (step 1, the mechanic's rows, relay/rule-table.ts) and the person is next (step 4).
//   next   the step after the row's own: 4, the person, for the relay's row.
//   wait   the name in waitsOf of the quiet time the row needs before it acts: 'heldMs' (15 minutes, or quietMs when that is shorter) or 'quietMs' (30 by default).
//   pr     'none': a row about a quiet room never needs a PR to exist.
//   check  (facts) => whether the row's case holds. facts { ready, prs, held, building }.
// The first row whose check holds is the row of the pass. rowOf(facts, since) returns it, or null while the room is busy: something moved
// inside the row's wait, or (for held-tickets) a task is being built.
//   held-tickets      no approved Ready ticket and no open PR, but held tickets: a fault. The item at 'heldMs', the push and the jam at quietMs.
//   quiet-work        an approved Ready ticket or an open PR waits: the first pass runs the known fixes, the second shows the item, the push and the jam.
//   nothing-to-start  nothing waits and nothing is held: the item only, at quietMs, and no push and no jam.
// Plain functions with no side effects and no clock of its own.
const HELD_ITEM_MS = 15 * 60 * 1000;

const none = (f) => !(f.ready || []).length && !(f.prs || []).length;
const held = (f) => (f.held || []).length > 0;

const WAITS = { heldMs: (f) => Math.min(HELD_ITEM_MS, f.quietMs), quietMs: (f) => f.quietMs };

const ROWS = [
  { id: 'held-tickets', jam: 'other', owner: 'person', step: 4, wait: 'heldMs', pr: 'none', check: (f) => none(f) && held(f) },
  { id: 'quiet-work', jam: 'other', owner: 'relay', step: 1, next: 4, wait: 'quietMs', pr: 'none', check: (f) => !none(f) },
  { id: 'nothing-to-start', jam: null, owner: 'person', step: 4, wait: 'quietMs', pr: 'none', check: (f) => none(f) && !held(f) }
];

const ROW = Object.fromEntries(ROWS.map((r) => [r.id, r]));
const jamOf = (id) => (ROW[id] ? ROW[id].jam : 'other');
const waitOf = (row, f) => WAITS[row.wait](f);

function rowOf(f, since) {
  const row = ROWS.find((r) => r.check(f));
  if (!row) return null;
  if (row.id === 'held-tickets' && f.building) return null;
  return f.now - since < waitOf(row, f) ? null : row;
}

export { rowOf, waitOf, jamOf, ROWS, HELD_ITEM_MS };
