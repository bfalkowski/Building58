# A refused `gh pr create`

Claude Code's auto mode can refuse a Dev's `gh pr create`. The Dev writes the PR body to `.pr-body.md` first, so the work is not lost.

- When the Dev's turn has ended (idle or gone) with the branch pushed, commits ahead of its base and no PR, the PR watch opens the PR itself from that file (`relay/pr-open.ts`).
- If the refused command was a `gh pr create` (the denial the session last reported, `relay/terminal.ts`), the relay also logs a jam of kind `pr-create-refused` ("PR create refused"), fixed by the relay, with the task's ticket and the new PR. Metrics counts it by kind, and the Relay mechanic row on the relay-fixed chart lists it.
- A denial of any other command logs no such jam. A Dev that made its own PR logs none.
- The row is `pr-create-refused` in `relay/rule-table.ts`; the jam is logged in `relay/pr-watch.ts`. Autopilot owns the kind in the stuck list.
- Changing auto mode's permission for Devs is not part of this. It stays the person's decision.

## Any refused command (ticket 2276 part 2)

A Dev's task is never building with an idle Dev whose last tool call auto mode refused. Every 5 seconds the relay (`relay/refused.ts`, rule in `relay/refused-plan.ts`) looks at each building task whose Dev is idle with a refusal kept (`t.denied`):

- A refused `gh pr create` is covered by the row above: the Dev is told once to stop, the PR watch opens the PR, and nothing goes on Needs you.
- Any other refused command gives the task the reason `refused`: it keeps the command and the reason, moves to Waiting on you, and Needs you shows one item that names both. The item stays after the Dev's next prompt, which clears the session's own denied item.
- A second look at the same refusal adds nothing. When the Dev then takes a turn that ends with no refusal, the task goes back to building. A task with a PR drops the mark.
- Other roles (a reviewer whose `gh pr comment` is refused) still get the session's denied item until their next prompt, not a task mark. Stopping and restarting a refused reviewer is not built yet.
