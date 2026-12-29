# An idle Dev with work left

A Dev that ends its turn with work left is told its next step once (`relay/idle-dev.ts`, rule in `relay/idle-dev-plan.ts`). The relay looks every 5 seconds at each task that is building or at changes requested:

- **Commits not pushed**: the Dev is idle and its checkout has commits no remote has. It is told to push, and to open the PR if there is none.
- **Changes requested, no push since**: the task has a PR, is at changes requested, and its Dev has been idle 15 minutes with nothing unpushed. The review's own message reaches the Dev first. It is told to fix the findings and push.
- **No PR**: the task is building with no PR and nothing unpushed, and its Dev has been idle 15 minutes. It is told to push and open the PR, or to say what stops it. Idle 5 minutes is not a fault.

Each tell is kept on the task, under the cause and the Dev's last turn. A second look says nothing. The Dev is told again only after it takes a turn and ends it with the same work left. A Dev at work, at a question, running a job or gone is not told.

This covers what the PR watch does not. With **Watch each open PR** on, a task with an open PR is the watch's (`relay/pr-watch-plan.ts`), so there is one tell. A Dev refused by auto mode is left to the refused rule (`pr-create-refused.md`).

Tests: `relay/test/idle-dev-plan.test.ts`.
