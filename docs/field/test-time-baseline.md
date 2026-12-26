# Tests that do not depend on time: the baseline (epic 1753)

Recorded 2026-12-26 so later parts of epic 1753 can say what changed. This file holds numbers
only. It changes no test.

## How long `bun run test` takes today

- CI, job "lint and bun run test", step "tests", four successful runs on main on 2026-12-26:
  539 s, 522 s, 488 s, 519 s (about 8.7 minutes).
- CI, job "the office page in a browser", `bun run test:browser`: 458 s (7.6 minutes).
- A sandbox with 8 cores, run alone: 875 s, with 24 failing tests that wait on timers. Not a
  baseline for CI; it only shows the suite is slower than CI when the machine is loaded.

## Red runs on main

`gh run list --workflow CI --branch main` keeps 300 runs, back to 2026-12-06. Of those, 51 are red
(the 30 day window starts 2026-11-26, so 2026-11-26 to 2026-12-05 is not counted here).
Every red run came from a push. The failing test, read from each run's failed log:

| Red runs | File | Test (short) |
| --- | --- | --- |
| 8 | relay/test/browser/name-tags-choice.test.ts | run.tags(on, false) shows or hides the tags |
| 5 | relay/test/stuck-message.test.ts | a saved message for a session with no prompt on its screen |
| 4 | relay/test/flake-rerun.test.ts | Board that cannot be read; PR red only on a known flake |
| 3 | relay/test/lead-refresh-route.test.ts | the relay refreshes an idle PM |
| 3 | relay/test/browser/role-settings.test.ts | the coded skills show and cannot be removed |
| 3 | relay/test/autopilot-queue.test.ts | removal for a different check; look that read the PR before a review |
| 2 | relay/test/browser/trust-level.test.ts | level 5 and level 6 |
| 1 each | runtime.test.ts, autopilot-stall-back.test.ts, pr-watch.test.ts, autopilot-desks.test.ts, tickets.test.ts, seat-folder.test.ts, network-rerun.test.ts, mechanic-answer.test.ts, metrics-plan.test.ts, brief-size.test.ts | |

Counts are by run, so a run that failed two tests counts once for each file. About 22 of the 51
runs have no `(fail)` line: the job was cancelled or hit the job timeout, or the failure was in
lint or a setup step.

Most failures took 8 s to 120 s, so they were a wait that ran out, in a test the PR did not touch.
Which part of the epic covers each file:

- Browser files (name-tags-choice, role-settings, trust-level): part 4, ticket 1768.
- Autopilot and queue files (autopilot-queue, autopilot-desks, autopilot-stall-back): part 3, ticket 1798.
- stuck-message, flake-rerun, lead-refresh-route, pr-watch, tickets, mechanic-answer: part 2.
