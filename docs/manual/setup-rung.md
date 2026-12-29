# Let Autopilot merge a Dockerfile, compose or CI PR

A setting on the Trust tab, **Let Autopilot merge a Dockerfile, compose or CI PR**. It is off by default, and only you turn it on.

## What it does

Off, a PR in the room's own repo that changes the Dockerfile or compose.yaml waits for you to merge. A workflow file needs you to push the commit, because GitHub refuses the room's App a workflow file until the App has the Workflows read and write permission.

On, Autopilot may merge such a PR when all three hold:

1. The normal review says merge.
2. CI is green.
3. The security officer's list says merge on the same commit. The list reads the PR's diff, so the same diff always gets the same answer (`relay/security-review.ts`). It refuses a diff that adds or widens a permission, uses `pull_request_target`, adds a secret, adds a deploy or release step, changes who can merge, downloads a tool with no pinned version and checksum, or changes a file outside the Dockerfile, compose.yaml and the workflows.

A commit that arrives later is read again. An answer is never reused for a different commit.

When the list refuses, or the diff cannot be read, the PR goes to you, as it does with the setting off.

## What stays with you

`CLAUDE.md`, `docs/constitution.md`, `eslint.config.js` and `eslint-local.js` have no rung. The rest of the room's setup (`package.json`, `bun.lock`, `docker/`, `setup.sh`, Claude Code's settings and the room's gates) stays with you too.

## What you see

Each merge leaves a low item on Needs you, **setup-merged**, with the diff of the files. Dismiss it when you have read it.

The room's App still cannot push a workflow file. Until it has the Workflows permission, the commit reaches GitHub by your push (Needs you, Push this as you), and the rung merges the PR after that.
