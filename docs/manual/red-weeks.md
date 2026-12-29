# The card "Red runs on main"

Metrics page, next to DORA. It shows the last 4 weeks, oldest first. A week is 7 days back from now. For each week it shows two numbers:

| Number | Meaning |
| --- | --- |
| Red runs | How many times main's CI went red, counted in the week the red started. It is the same count as "Times main went red" on the Improving card (`reds` in `relay/improving-plan.ts`), kept in the red record of `relay/updates.ts`. |
| Timeouts in untouched tests | How many of those reds were a timeout in a test the merged PR did not touch. |

When a red starts, `markTimeout` in `relay/main-red.ts` reads the failed log of the run and the files its merge changed (`gh api compare` of the first parent) once, where it already reads the log. The red is marked a timeout when the log says a test timed out and none of the failing test files is among the files the commit changed (`timeoutOf` in `relay/red-weeks-plan.ts`). A red whose log or compare could not be read is not marked, and counts as red only. Reds from before this card have no mark and count as red only.

A high second number means a slow or flaky test breaks main without a PR changing it. File a flaky ticket for the test.
