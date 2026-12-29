# Gates

A gate is a place where work stops for you. Each one is an item of Needs you, and the digest push and
Needs you give the same list in the same order (`relay/gates-plan.ts`, `relay/gates.ts`).

| Gate | Item kind | Safe default |
| --- | --- | --- |
| An open PR only you may merge | `merge` | none |
| Tickets in Triage | `triage`, `triage-full` | none |
| A workflow commit the room's App cannot push, on a task's branch or on any other local branch in a task's repo, done tasks included | `workflow-push` | none |
| A ticket that changed on GitHub after you approved it | `ticket-changed` | park the ticket |
| A merge that may need a rollback | `rollback-signal` | none |

One digest push goes for all open gates, never one for each. It goes after **Collect gates into one
push for**, when a new gate opens, and again every **Remind about open gates every** while any gate
is open. A gate you answered or dismissed is not on the list, so it is not in the next digest.

A gate with no safe default keeps reminding and is never dropped until you answer it.

A gate with a safe default runs it once, when **Run a gate's safe default after** (`gateDefaultHours`,
0 is off) has passed since the gate first showed, and not before. For `ticket-changed` the relay parks
the ticket and puts a note on it, so Autopilot starts the next ticket. A ticket the relay parked is
yours to take out of Parked. If the park fails, the relay tries again at its next look. The default
does not run again for the same gate, and a gate that left the list is forgotten.
