# A red main

When a push run on main fails, the relay reruns the failed jobs once and files its own fix ticket if the rerun does not clear it.

- **The rerun.** Each red push run is rerun once (`gh run rerun --failed`). The relay never reruns the same run twice.
- **When the relay files the ticket.** When the rerun is red too, or when it has shown no result 15 minutes after the rerun started, the relay files its own ticket: kind `bug`, priority `high`, with the run address and the failing tests. If the rerun passes and no ticket names the flake, the ticket is kind `flaky`.
- **What counts as the fix.** An open ticket that holds the run's address fixes the red, whatever its kind. An open ticket that only names a failing test or its file fixes it only when its kind is `flaky` or `bug`, or it has the label `flaky`. A ticket of kind `tests` that names the file (a follow-up list, say) does not count, so the relay files its own.
- **Starts first.** Autopilot starts the fix ticket before every other ticket, and a full **Tickets at once** limit does not hold it. Only one fix starts at a time: while a task builds one, no other ticket jumps the queue. The WIP limit and the other start checks still apply.
- **Merges.** While main is red, Autopilot merges into it only a PR whose ticket fixes the red, or a PR whose checks all started after the red run and passed.
- **Needs you.** If the rerun is red too, Needs you says `Main is red on <test> since <time>: <ticket> is the fix`. If no task builds the fix for 15 minutes, it says so.

The rules are `relay/main-red-plan.ts` (what fixes the red, `startsFirst`, the 15 minutes), `relay/main-red.ts` (the rerun and the filing) and `relay/autopilot.ts` (the start).
