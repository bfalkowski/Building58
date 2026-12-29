# Claude Code's sandbox on each session

Setting **Sandbox each session's shell commands** (`sessionSandbox`, `RELAY_SESSION_SANDBOX`). Off by default. Code: `relay/session-sandbox.ts`, added to each session's `--settings` by `relay/terminal.ts`. Part 3 of epic 2284.

## What it does

With it on and bubblewrap working, the `sandbox` block of Claude Code goes in the settings of each session, so each shell command the session runs (the Bash tool, and what it starts) runs inside bubblewrap:

- Writes: the session's checkout, and the git folder it shares with its main checkout (a worktree commits there). Claude Code's own temp folder for the session is allowed by Claude Code. Nothing else.
- Reads refused: the state folder, the folder that holds the repo's main checkout, so other checkouts, the state folder's tokens and `.env` are closed. The checkout and the shared git folder are allowed back in.
- Network: only the hosts on `relay/egress-hosts.json`, the list the egress proxy enforces (`docs/manual/egress.md`).
- No way out: `allowUnsandboxedCommands` is false, so a command that fails in the sandbox is not offered a run outside it.
- The one command outside the sandbox is the room's own tool, `bun <the relay's folder>/ticket.ts` (and `node`), by its full path only, which must reach the relay on localhost with the session's token. A relative `bun relay/ticket.ts` is a file in the session's own checkout, which it can write, so it is not excluded and runs inside the sandbox, where it cannot reach the relay. A session uses the full path, as the manager's and the officers' briefs already do.
- Game seats get no block: they have their own wall (`relay/seat-boundary.ts`).
- Traces, transcripts and metrics stay readable by the relay: the sandbox is around a session's commands, not around Claude Code, its hooks or the relay.

## Turn it on, and back

The image needs two things that only the person sets up, because only the person merges a Dockerfile or compose change:

1. The packages `bubblewrap` and `socat` (Claude Code's sandbox uses both). The `Dockerfile` has neither.
2. A container that lets an unprivileged user make a user namespace. Docker's default seccomp profile refuses it, and the room's compose file drops every capability. The person adds a seccomp profile that allows `unshare` and `clone` with the user namespace flag for the room, not `seccomp:unconfined` for everything. Test with `bwrap --unshare-user --ro-bind / / true` as the session user.

Until then, with the setting on, a session starts as before and the relay logs: *This session runs with no sandbox: <why>*. The relay tries bubblewrap once and remembers the answer until it restarts.

Turn it on only after `relay/test/session-sandbox.test.ts` passes on the real server: its last test runs real bubblewrap and is skipped where bwrap cannot run. The way back is one step: turn the setting off. Sessions that start afterwards get no sandbox block. A running session keeps the settings it started with, so it ends with that session. Changing the Dockerfile or compose file needs a container restart, and the person does that.

## Commands it breaks, and the smallest rule for each

| Command | What breaks | Smallest allow rule |
| --- | --- | --- |
| `git commit`, `git branch`, `git fetch` in a worktree | a worktree writes its index, refs and objects in the main checkout's `.git` | the git folder, `git rev-parse --git-common-dir`, for write and read. Already in the block. It lets a session change the refs of other worktrees of the same repo |
| `git worktree add` | writes a folder next to the other checkouts, outside this checkout | none. The relay makes checkouts, a session does not |
| `bun install` | writes `~/.bun/install/cache` and `node_modules` links; fetches from `registry.npmjs.org` | the cache folder for write. The host is on the egress list. A `node_modules` that is a link into the room's shared packages is read-only by design (CLAUDE.md) |
| browser tests (Playwright) | Chromium makes its own user namespace inside bubblewrap's, which may be refused | not decided: run the browser test on the real server first. If it fails, the smallest rule is to list that one command in `excludedCommands`, which the person approves. Not set here |
| `gh` (pr create, pr checks) | reads `~/.config/gh` and calls `api.github.com` | the host is on the egress list. The token comes in the environment (`sessionEnv.ghEnv`), so no file rule is needed |
| `bun relay/ticket.ts` | needs the relay on localhost, which the sandbox's network does not reach | the full path in `excludedCommands`. Already in the block. The relative form breaks: Devs must call the tool by its full path, which the briefs do not say yet. Proposed to the PM as P63 (briefs name the full path); do not turn the setting on until that merges |
| tests that start a relay on a port | binds and connects on localhost | `network.allowLocalBinding` true, only if the real-server test shows it is refused. Not set here |

This table comes from reading the code and the image, because the session that wrote it had no bubblewrap and its kernel refused user namespaces (`unshare -U` failed). Each row marked "only if" must be run on the real server, and a fence is never widened to make one pass: name the command and ask the person.

## What it stops

- A command that writes outside its checkout and its git folder.
- A command that reads the state folder, other checkouts or the repos folder: the shared tokens, `.env`, other sessions' work.
- A command that reaches a host off the egress list through the sandbox's own proxy.

## What it does not stop

- What a session does with its own checkout, its git folder, and the one token it holds. Files in the session user's own home (`~/.config/gh`, `~/.ssh`) are not closed by this part: part 4 (keys) covers credentials.
- Anything Claude Code does itself (its Read, Edit and Write tools, which have their own deny rules in `relay/seat-folder.ts`), and its hooks.
- The room's ticket tool by its full path, which runs outside it.
- CPU and memory (`docs/manual/session-cgroups.md`), and the cost of a session that uses its whole share.
- A bug in bubblewrap, and a session on a computer with no bubblewrap or no user namespace (a Mac uses its own `sandbox-exec` for game seats, `relay/seat-boundary.ts`).
