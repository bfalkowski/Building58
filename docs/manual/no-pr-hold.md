# No-PR hold

When two tasks in a row end their turn with no PR and no new commit, Autopilot stops the line:

- It starts no new task. Its idle line says `Held: 2 tasks in a row ended with no PR and no new commit`, and names the tickets.
- Needs you shows one item (kind `no-pr-hold`) with the last message of each Dev, each cut to 240 characters.
- The hold lifts when a task makes a PR, or when you answer the item by dismissing it. A later pair of no-PR tasks is a new hold with a new item.

A task ends with no PR when Autopilot hands it over because nothing moved it, when its Dev is gone and cannot be brought back, or when
its Dev ended with no commit and no work, so the ticket goes back to Ready. A task with a commit does not count, and one no-PR task
between two tasks that made a PR holds nothing. The same task ending twice counts once.

The hand-over note of a task with no PR quotes the last message of its Dev, on one line and cut to 300 characters
(`relay/last-said.ts`). The rule is `relay/no-pr-hold-plan.ts`; the streak is kept with Autopilot's state, so a relay restart keeps it.
