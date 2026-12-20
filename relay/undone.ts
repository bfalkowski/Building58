// Relay actions a person undid (ticket 1789 part D): gathers the histories the relay already keeps, the tasks' own
// (relay/tasks.ts) and the tickets' (relay/ticket-history.ts), and gives them to relay/undone-plan.ts, which decides. It keeps nothing of
// its own, so a relay restart loses nothing. needsOf feeds Needs you (relay/needs-you.ts), listOf the Metrics page
// (relay/metrics.ts). A person's stop of a Dev is written to the task's history by tasks.stoppedByPerson.
import * as tasks from './tasks.ts';
import * as history from './ticket-history.ts';
import * as plan from './undone-plan.ts';

const listOf = (channel) => plan.undoneOf({ tasks: tasks.list(channel), tickets: history.allOf(channel) });
const needsOf = (channel, now = Date.now()) => plan.needsOf(listOf(channel), now);

export { listOf, needsOf };
