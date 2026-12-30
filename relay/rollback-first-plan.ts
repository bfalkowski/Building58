// The jam ticket the relay files after an Update went back twice (relay/rollback-ticket.ts) starts first, outside the tickets at once
// limit, like the fix of a red main (relay/main-red-plan.ts startsFirst), while the room runs old code. Plain functions of the board, so
// the tests run them on made-up data. relay/autopilot.ts calls them.
//
//   fixOf(all, hasTask, ids)   the Ready ticket among ids (the ids the relay filed for a rollback) that can start now and has no task, or null.
//                              Another ticket of them with a task makes it null: one at a time. It needs the same checks as any start
//                              (approved, not blocked, not held) and only the at-once limit is waived.
//   startsFirst(open, limit, fix)   true when the fix exists or open is under the limit
//
// Tests: relay/test/rollback-first-plan.test.ts.
import * as plan from './autopilot-plan.ts';
import * as mainRedPlan from './main-red-plan.ts';

const fixOf = (all, hasTask, ids) => {
  const mine = (t) => ids.has(t.id) && t.status !== 'done' && t.status !== 'rejected';
  return plan.fixTicket(all, hasTask, null, mine);
};

export { fixOf };
export const startsFirst = mainRedPlan.startsFirst;
