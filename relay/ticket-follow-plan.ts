// What status a ticket with a task should have. A plain function with no clock, no store and no side effects: relay/tickets.ts
// gathers the facts (the task, whether the PR still owes parts) and writes the answer. See relay/test/ticket-follow-plan.test.ts.
//
//   statusOf({ ticketStatus, hasTask, taskState, notNeeded, partsOwed }) -> 'done' | 'started' | null
//   ticketStatus  the ticket's status now.
//   hasTask       whether a task of this ticket exists.
//   taskState     the task's state ('done' or any other).
//   notNeeded     the ticket was closed as not needed (its proposal names a commit), so a done task does not close it.
//   partsOwed     the PR leaves a part of the ticket undone, so a done task keeps it Started.
//
// null means leave the ticket as it is: it is neither Started nor Done. A Done task closes a Started ticket (when no part is owed) and
// leaves a Done ticket Done. Any other task keeps the ticket Started, and a Done ticket whose task is gone is left alone.

type Facts = { ticketStatus: string, hasTask: boolean, taskState?: string, notNeeded: boolean, partsOwed: boolean };

function statusOf(f: Facts): 'done' | 'started' | null {
  if (f.ticketStatus !== 'started' && f.ticketStatus !== 'done') return null;
  if (!f.hasTask) return null;
  if (f.taskState === 'done' && !f.notNeeded) return f.ticketStatus === 'started' && f.partsOwed ? 'started' : 'done';
  return 'started';
}

export { statusOf };
