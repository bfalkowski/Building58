# The stuck rows

What the stuck watch raises (`relay/stuck-watch.ts`) and what the Lead's counter does with a named item (`relay/lead-stuck.ts`) are rows of the rule table, in `relay/stuck-rules.ts` (ticket 1941, part 4). The old cases in those two files are deleted. A new case is a new row, never a new watcher. No row is off by default.

Every 10 seconds the watch reads the same seats as Needs you and asks each row. A case that holds for its row's wait (30 seconds) goes on the stuck list with the row's jam kind, for the row's owner. The item clears when its case ends. If the owner is the Lead (step 3 of the ladder) and it does not act, the person is next (step 4).

| Row | Jam kind | Owner | Acts when |
| --- | --- | --- | --- |
| `menu` | `menu-open` | person | A session sits behind a menu or the trust question. |
| `job` | `stuck-job` | Lead | A session has a job that did nothing for the limit. One item for each job. |
| `idle-pm` | `pm-idle` | person | The PM is idle past `pmTalkMinutes` and no ticket waits in Triage or Ready. |
| `dev-stopped` | `dev-idle` | Lead | While **Let the Lead unstick the board** is on: an idle Dev whose task is building has no PR (and no setup holds it). |
| `dev-waits` | `waits-on-state` | Lead | While the same setting is on: a task is in Waiting on you and its Dev is idle. |

The Lead's two rows keep the counter of `ticket.ts stuck`: `lead-passes` (3 passes in a row with no action: Needs you, jam outcome `passed`) and `lead-gone` (an hour unnamed and never acted on: jam outcome `seen`). Their jam kind is the one the Lead sends with the report.

Each row has a test that it acts and a test that it refuses, in `relay/test/stuck-rules.test.ts`. The fault seeds (`docs/manual/fault-seeds.md`) pass with the old cases gone.
