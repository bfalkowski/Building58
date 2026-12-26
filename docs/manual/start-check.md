# Start check

Before Autopilot starts a ticket, and when a Dev session starts, the relay checks the checkout:

- **Git identity**: `git config user.name` and `git config user.email` both have a value, or the `GIT_AUTHOR_` and `GIT_COMMITTER_` name and email variables are set, so a commit can be made.
- **Remote**: `git ls-remote --heads` of the repo's remote (`origin`, else the first remote) answers with the credentials the session has. A repo with no remote passes. A remote with no branches still answers.

If a check fails, nothing starts. Autopilot's idle line says which check failed, and starting a Dev by hand is refused with `start_check`.
Needs you shows one item for each failed check, and the relay logs one jam (kind `other`, by `the relay`, the fix text begins
`start-check:`) for each period in which the check fails. The item goes away on the next look where the check passes. A pass is
kept for 20 seconds, so Autopilot's check and the start it leads to ask the remote once. A later failure is a new period with its own jam.
Test relays set RELAY_START_CHECK_REMOTE=0 to skip the remote check, since their repos name remotes that are not there.
