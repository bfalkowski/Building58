# A room with its tickets in Jira

Tickets 2120 to 2123 and 2150 built the parts, and ticket 2124 (this page, and `relay/jira-rehearsal.ts`) rehearses them on a real Jira project.
Today **GitHub stays the store the room works from, and Jira is a live mirror.** Both run side by side until the person cuts over.
The room never reads from Jira. The main office stays on GitHub issues until the person says to move it.

The settings and the API token are in [manual/jira.md](manual/jira.md). The mirror and the copy tool are described in the header blocks of
`relay/ticket-mirror.ts`, `relay/copy-tickets.ts` and `relay/ticket-stores/jira.ts`.

## What you need first

1. A Jira Cloud site, a project (a test project for the rehearsal), and a service account with an API token. The project needs only the statuses To Do, In Progress and Done.
2. In the room's `.env`: `RELAY_JIRA_URL`, `RELAY_JIRA_PROJECT`, `RELAY_JIRA_USER`, `RELAY_JIRA_TOKEN`. Set `RELAY_JIRA_URL` before the room is built, since the egress proxy reads it at start.
3. A room on GitHub issues (`RELAY_TICKET_STORE` set to the GitHub store).

## Move a room that runs on GitHub issues

1. Look first: `bun relay/move-tickets.ts --copy-to jira --from owner/repo --state <state folder>`. This is a dry run. It writes nothing. It says how many tickets would be made, and stops if a task is in work (then wait for the task, or see `--allow-tasks` in the header of `relay/move-tickets.ts`).
2. Fill the mirror: the same command with `--apply`. Add `--done` to copy the done and rejected tickets too. It saves the map of old id to new id in the state folder, in `tickets-copied.json` and in the mirror's own file, and puts one note, "Copied to jira as KEY-n.", on each old ticket.
3. Run it again. It must make no ticket twice and say 0 copied. A run that stopped (Jira down) is run again the same way and goes on where it stopped.
4. Turn the live mirror on: set `RELAY_TICKET_MIRROR=jira` in the room's `.env` and restart the room. From now on each write to a ticket is also written to Jira, one at a time, in order. A slow or down Jira never slows or fails the room: the writes wait in the mirror's file in the state folder and are tried again, after a wait that doubles up to 5 minutes.
5. Check one ticket in Jira: its title, its description, the label `b58-<status>` and the status.

How a ticket looks in Jira: title is the summary, the body is the description, the room's status is a label `b58-triage`, `b58-ready`, `b58-started`, `b58-done`, `b58-rejected` or `b58-parked` with the issue moved to To Do, In Progress or Done to match, the priority is a label `b58-priority-high`, `-normal` or `-low`, a blocker is a Jira link "is blocked by", and a note is a comment that starts `office-note by NAME`.

## Go back

GitHub never stopped being the store, so going back loses nothing.

1. Remove `RELAY_TICKET_MIRROR` from `.env` and restart the room. No more writes go to Jira.
2. The issues stay in Jira as they were. Close or delete them there if you want them gone. The room does not touch them again.
3. To start the mirror again later, repeat the move steps. The map knows which tickets are made, so only the new ones are copied, and the writes that waited in the mirror's file are sent.

## What a person may and may not edit in Jira

An edit made in Jira is **never read back**: the room does not change, and the next write from the room can overwrite it.

May:
- Read, search, report and build boards on the issues.
- Add comments of your own. They are not room notes and never reach a brief.
- Add labels that do not start with `b58-`, watch issues, and link them to other issues of a kind other than "Blocks".

May not:
- Move an issue to another status, or change `b58-` labels. The room shows a status that does not fit as the first status the map sends to the Jira status, which is not the room's.
- Edit the summary or the description and expect the room to see it. It will not.
- Edit the issue property `b58`, where the room keeps its own fields (kind, repo, base, order, hold, approval). Part 2 of the store (ticket 2153) is to make the approval unforgeable. Until then someone who can edit properties could forge an approval, so give edit rights to people you trust.
- Delete an issue the room made. The mirror makes it again at the next write to that ticket.
- Change the account's token, or use its account to comment as a person.

## The rehearsal

The rehearsal may use the room's own Jira project (the one in `RELAY_JIRA_PROJECT`), so no second project is needed. Its rules, kept by the tool:

- Every ticket it files has the title prefix `[B58-TEST]`. Once the mirror has made the issue and given it its `b58-` labels, the tool adds the label `b58-test`.
- It writes to an issue only to tag it (refused when the title lacks the prefix) and to move it to Done (refused when the issue lacks the label). The Jira store keeps `b58-test` when the room writes the issue. It never touches another ticket.
- At its end, also after a failed step, it searches the project for the label and moves each of those issues that is not Done to Done. It deletes nothing, so you can look at them. A failed move fails the run.
- The site address and the account email are read from the settings. Do not copy them into a ticket, a PR or this page.

`bun relay/jira-rehearsal.ts` runs these steps on a test room (its own state folder and port) and checks the issue in Jira after each one:

1. Start the test room with the Jira settings and `RELAY_TICKET_MIRROR=jira`, with Autopilot on and the room's repo a test repo.
2. `bun relay/move-tickets.ts --copy-to jira --from owner/repo --state <test state folder>` (dry run, then `--apply`, then again: it must copy 0).
3. `bun relay/jira-rehearsal.ts --relay http://localhost:<port> --state <test state folder>` with `RELAY_KEY` set. It files a ticket (the issue is To Do with `b58-triage`, and gets `b58-test`), approves it (`b58-ready`), waits for Autopilot to start it (In Progress, `b58-started`), waits for its PR to merge and the ticket to be done (Done, `b58-done`), and checks that every room note is a comment in Jira and that no comment in Jira is by anyone else. `--wait <minutes>` limits each wait.
4. Each step prints PASS or FAIL with what it saw. The exit code is 0 only when all pass and the cleanup worked. Each finding of a failed step becomes a ticket.

The output of a real run is pasted in the pull request of ticket 2124. It is not here yet: it needs the person to give a Jira site, a project and a token.
