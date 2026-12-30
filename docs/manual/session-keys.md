# Keys out of each session

Setting **Keep keys out of each session** (`sessionKeys`, `RELAY_SESSION_KEYS`). Off by default. Code: `relay/session-env.ts`, passed by `relay/terminal.ts`. Part 4 of epic 2284 (ticket 2302). Part 3 is the shell sandbox (`docs/manual/session-sandbox.md`), part 5 the container.

## What each role can read today

All sessions share one user and one environment built by `relay/session-env.ts`. The roles differ in their Claude Code deny rules (`relay/seat-folder.ts`) and their GitHub login (`relay/gh-roles.ts`), not in the environment.

| What | Lead, PM, manager, officers | Dev | Reviewer | Closed by |
| --- | --- | --- | --- | --- |
| The App's private key (`GITHUB_APP_PRIVATE_KEY`) | no | no | no | Closed before this part: taken out of every session's environment. |
| The relay key and the ticket key (`RELAY_KEY`, `OFFICE_RELAY_KEY`, `RELAY_TICKET_KEY`) | no | no | no | Closed before this part. A session holds only its own ticket token. |
| The database address and password (`RELAY_DATABASE_URL`, `POSTGRES_PASSWORD`) | no | no | no | Closed before this part. |
| The alert address and ntfy settings | no | no | no | Closed before this part. |
| The Jira token, user, address and room user (`RELAY_JIRA_*`) | yes | yes | yes | **Closed by this part**, with the setting on: taken out of the environment. A session calls the relay for what Jira holds. |
| `GH_TOKEN`, `GITHUB_TOKEN` in a room that is a GitHub App | yes, kept (row below) | **Closed by this part**, with the setting on | **Closed**, same | Dev and reviewer only, the two roles with a gh folder of their own. Each keeps its role's one-hour token in its own gh folder (`GH_CONFIG_DIR`) and git's credential helper (`gh auth git-credential`) reads it, so `git push` and `gh pr create` work. |
| `GH_TOKEN` in a room with no GitHub App, and for the Lead, PM, manager and officers in any room | yes | yes | yes | **Named, not closed**: it is the only GitHub login of those sessions. Without it they would fall back to gh's default folder, which holds the relay's own wider login. Closing it needs a role folder for each of them. |
| `CLAUDE_CODE_OAUTH_TOKEN`, `ANTHROPIC_API_KEY` | yes | yes | yes | **Named, not closed**: Claude Code itself reads them. |
| The role's one-hour GitHub token, in its gh folder | the room's `GH_TOKEN`, no folder of its own | dev token (push, pull requests, issues) | reviewer token (no push) | By design: short-lived, only the repos in `ROOM_REPOS`, fewer permissions than the App. A Dev can read the reviewer's folder and the other way round, since all sessions share one user (`relay/gh-roles.ts`). Part 5, the container, closes that. |
| The state folder, `.env`, other checkouts | file reads work | Edit, Write and `.env` Read denied by Claude Code; shell commands can still read | Edit and Write denied; shell commands can still read | Closed for shell commands by the sandbox (`sessionSandbox`) when that is on. Otherwise **named, not closed**, and fully closed only by the session user in the container (`relay/session-user.ts`). |
| Traces, transcripts, metrics | the relay reads them | the relay reads them | the relay reads them | Stay readable by the relay on purpose. Nothing here fences them. |

## What it does

With the setting on, a session that starts afterwards has no variable named `RELAY_JIRA_*`, and a Dev or a reviewer in a GitHub App room has no `GH_TOKEN` or `GITHUB_TOKEN`. So `env | grep -i jira` prints nothing, and `git push` and `gh pr create` still work through the helper. The security officer's report lists these names as removed while it is on.

Whether it is on or not, text a session files as a ticket, a note or a comment through the relay, and text the relay scrubs (`relay/scrub.ts`), has the host of `RELAY_JIRA_URL` replaced with the words *the Jira site*.

## Turn it on, and back

Turn it on only after `relay/test/session-keys.test.ts` passes on the real server. It needs no Dockerfile or compose change and no restart. The way back is one step: turn the setting off. Sessions that start afterwards get the variables as before. A running session keeps the environment it started with, so it ends with that session.

## What it does not stop

- A session that reads a key from a file it can open: the state folder and `.env`, until the sandbox or the container closes them.
- A key a session already holds because a person typed it into the session.
- PR bodies and comments a session posts with `gh` itself. They do not pass through the relay, so the Jira site address is not replaced there. A hook on `gh pr create` and `gh pr comment` would do it: not built here.
- A role's own GitHub token for the hour it lives.
