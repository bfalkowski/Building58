# A refused `gh pr create`

Claude Code's auto mode can refuse a Dev's `gh pr create`. The Dev writes the PR body to `.pr-body.md` first, so the work is not lost.

- When the Dev's turn has ended (idle or gone) with the branch pushed, commits ahead of its base and no PR, the PR watch opens the PR itself from that file (`relay/pr-open.ts`).
- If the refused command was a `gh pr create` (the denial the session last reported, `relay/terminal.ts`), the relay also logs a jam of kind `pr-create-refused` ("PR create refused"), fixed by the relay, with the task's ticket and the new PR. Metrics counts it by kind, and the Relay mechanic row on the relay-fixed chart lists it.
- A denial of any other command logs no such jam. A Dev that made its own PR logs none.
- The row is `pr-create-refused` in `relay/rule-table.ts`; the jam is logged in `relay/pr-watch.ts`. Autopilot owns the kind in the stuck list.
- Changing auto mode's permission for Devs is not part of this. It stays the person's decision.
