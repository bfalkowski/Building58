# The Needs you push rows

Which items on Needs you the relay pushes to your phone when you leave them alone is rows of the rule table, in `relay/needs-alert-rules.ts` (ticket 1941, part 6). The `pushed` test that `relay/needs-alert-plan.ts` kept is deleted. A new case is a new row, never a new watcher. No row is off by default: the one switch is **Needs you push after** in Settings (`needsAlertMinutes`), and 0 there sends nothing, as before. No row needs a PR to exist.

An item that stays on the list, undismissed, for the wait is pushed once, and once more after a second wait, and then never again. While the room page is open and focused nothing is pushed. All rows are for the person (step 4 of the ladder), so there is no step after them. The push logs no jam today; each row names the jam kind of its case so Metrics can count it.

| Row | Jam kind | Pushes when |
| --- | --- | --- |
| `main-red` | `main-red` | A high item about a red main or its fix. |
| `high` | `other` | Any other high item. |
| `dev-asks` | `dev-asks` | A Dev's question: a question of a seat that holds a task. A question with no task is not pushed. |
| `proposal-late` | `other` | A proposal the PM has not decided in time. |

Each row has a test that it pushes and a test that it refuses, in `relay/test/needs-alert-rules.test.ts`. The fault seeds (`docs/manual/fault-seeds.md`) pass with the old test gone.
