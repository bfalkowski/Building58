# The manager's rows

The manager's signs that work is stuck are rows of the rule table, in `relay/manager-rules.ts` (ticket 1941, part 3). They replace the old `relay/manager-watch-plan.ts`, which is deleted. A new sign is a new row, never a new watcher. No row is off by default.

Each look (every `managerWatchSeconds`, 60) reads a board and gives each row's check the limit it waits on. A row's finding is one note and one item on Needs you while it lasts. When a finding first opens, the watch also logs one jam of the row's kind, by `room` (a stall the room detected), so the jam log and Metrics count it. Each row is owned by the manager (step 3 of the ladder), and the person is next (step 4).

| Row | Waits on | Jam kind | Acts when |
| --- | --- | --- | --- |
| `quiet` | `managerBuildingMinutes` | `dev-idle` | A task in Building has had no hook, push or PR change for the limit. A Dev at a question does not count. |
| `check` | `managerCheckFails` | `other` | The same check failed on that many commits of one PR in a row. |
| `brief` | `managerBriefMinutes` | `other` | A Dev got no brief, or a reviewer no first prompt, for the limit after it started. |
| `slot` | `managerSlotMinutes` | `dev-idle` | A task holds a building slot with no Dev for the limit. It hides the `quiet` finding of the same task. |
| `handoffs` | `managerHandoffs` | `handed-over` | Autopilot handed that many tasks in a row to Waiting on you. A merge ends the run. |
| `skip` | `managerSkipMinutes` | `other` | A Ready ticket is skipped for the limit because a ticket it waits on was rejected. |
| `waiting-long` | `managerWaitingMinutes` | `handed-over` | A task waited on you past the limit for a reason the relay can check again, or with a merge review and green CI. A protected file or a merge by the person never counts. |
| `behind` | `managerBehindMinutes` | `update-waits` | The relay runs code behind main past the limit. |

Each row has a test that it acts and a test that it refuses, in `relay/test/manager-rules.test.ts`.
