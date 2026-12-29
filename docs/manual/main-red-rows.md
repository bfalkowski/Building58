# The main-red rows

What the relay does about a red main (`relay/main-red.ts`) is rows of the rule table, in `relay/main-red-rules.ts` (ticket 1941, part 5). The if and else chains the watcher kept are deleted. A new case is a new row, never a new watcher. No row is off by default, and no row needs a PR to exist.

Every pass the relay looks at each red main. A row hits on the record it keeps for the run, the first row of the pass that hits acts, and a row acts once in a pass. The rows that act belong to the relay (step 1 a known fix, step 2 one rerun); the person is next (step 4). The Needs you rows are for the person.

| Row | Jam kind | Acts when |
| --- | --- | --- |
| `rerun-network` | `network-rerun` | A new red run whose log shows only a failure to reach GitHub: rerun once, no ticket. |
| `rerun-known` | `main-red` | A new red run whose failed tests an open flaky ticket names: rerun once, note it on that ticket with the count of reruns so far; the third note raises the ticket to high unless it is high or the person set its priority. |
| `rerun-unknown` | `main-red` | Any other new red run: rerun once. |
| `file-fix` | `main-red` | No fix is named and the rerun has settled (or gh refused it): the relay names the open ticket that fixes it or files one. |
| `replace-fix` | `main-red` | The named fix cannot start and no task builds it: the relay files its own. |
| `file-fix-passed` | `main-red` | The rerun passed and no fix exists: the relay files one, kind flaky. |
| `red-again` | `main-red` | The run is red again after the rerun (or the rerun is 15 minutes old and still red): the ticket is noted and the room told, once. |
| `file-fix-again` | `main-red` | Red again and no fix is named: the relay files one, kind bug. |
| `rerun-refused` | `main-red` | gh refused the rerun: Needs you shows the command to run. |
| `red-again-needs` | `main-red` | Red again with a fix named: Needs you shows the fix. |
| `fix-unbuilt` | `main-red` | The fix has had no task for 15 minutes. |
| `no-fix-named` | `main-red` | Red for 30 minutes and no fix is named. |

Only `rerun-known` and `rerun-network` log a jam, as before. Each row has a test that it acts and a test that it refuses, in `relay/test/main-red-rules.test.ts`. The fault seeds (`docs/manual/fault-seeds.md`) pass with the old chains gone.
