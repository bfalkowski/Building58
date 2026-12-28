# The daily cleanup of old checkouts

A repo of the room once held 733 local branches and 770 checkouts, nearly all of finished tasks, and git slows with each. Once a day the relay removes the ones that are safe to lose. The first run is 10 minutes after the relay starts.

## What is removed

A task's checkout is removed with `git worktree remove`, and its local branch with `git branch -D`, only when all of these hold:

- The task is done or rejected, and moved there more than 7 days ago. At exactly 7 days it stays.
- Its PR is merged or closed on GitHub. An open PR, or none, keeps it.
- No session runs in the checkout.
- The checkout has no uncommitted change (staged, unstaged or new files; ignored files do not count).
- No commit of the checkout or the task branch is missing from every remote branch. When the PR merged, a commit made before the task was done does not count, since GitHub may have deleted the branch after a squash merge. A commit made after it does.

Git itself refuses to remove a checkout with changes (no `--force`), and the relay looks again under the repo's lock just before it removes.

## What is kept, and what Needs you says

A checkout with work GitHub does not have (uncommitted changes, or commits no remote has) is never touched. It is one item on Needs you, kind `old-checkout`, one for each task, for as long as it holds that work. The cleanup that finds the work pushed or dropped removes the checkout and the item goes.

## The log

`old-checkouts.log` in the state folder (`RELAY_OLD_CHECKOUTS_LOG` names another file) gets one JSON line for each run that removed or held something:

`{ "at": "<UTC time>", "dry": false, "removed": [{ "task", "folder", "branch" }], "held": [{ "task", "folder", "branch", "why" }] }`

A real run also writes a line to the relay's log, `Will remove N old checkouts: ...`, before it removes.

## The dry run

`bun relay/old-checkouts.ts` is a dry run: it prints how many it would remove, which are held and why, and removes nothing. `bun relay/old-checkouts.ts --remove` is the real run. Both read the tasks from the running relay (`RELAY_URL`, `RELAY_KEY`, and `CHANNEL` naming each channel, as `relay/worktrees.ts` does). The daily run inside the relay removes, and logs its list first.
