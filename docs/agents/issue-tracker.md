# Issue tracker: the room's Board

The tracker is the room's Board. It is backed by GitHub issues in `bfalkowski/Building58`.

Every read and every change goes through `node relay/ticket.js`. Never run `gh issue` or `gh label`
on this repo's tickets. They skip the room's approvals, its signed notes, its labels, Triage and
Ready, and blockers. The relay is the one door (`docs/openapi.json`, and https://docs.building58.ai).

## What a skill does, and the command for it

- Read the open tickets: `node relay/ticket.js list`
- Read one ticket, with its status, blockers, body and notes: `node relay/ticket.js show T-1`
- Create a ticket: `node relay/ticket.js create "Title" --kind feature --body - <<'EOF'`, the body on the lines below, and a last line of only `EOF`. It waits in Triage. Or pass `--body-file body.md`. Never put a body in double quotes.
- Create a ticket with blocking edges: add `--blocked-by T-1,T-2` to `create`, ids with commas and no spaces. The relay refuses an id no ticket has. Create the blockers first.
- Comment: `node relay/ticket.js note T-1 --body - <<'EOF'`. A note never changes the ticket. The next session sees it under a heading that says a session wrote it.
- Change the blockers of a ticket in Triage or Ready: `node relay/ticket.js blockers T-19 --blocked-by T-18`. This is a proposal the person approves on the Board.
- Set the priority: `node relay/ticket.js priority T-5 high`. Set the place: `node relay/ticket.js order T-5 --before T-4`. Only the person, a PM at PM trust Order or above, or the Lead with Let the Lead set priority may.
- Close a ticket as not wanted: `node relay/ticket.js close T-5 --why 'No longer needed'`. This is a proposal the person approves.
- Close a ticket whose work is already on main (a Dev of its own task only): `node relay/ticket.js not-needed T-5 --commit 7db2737 --why 'one line'`.
- Replace or merge tickets: `node relay/ticket.js replace T-10 --by T-18,T-19 --why 'why'`, `node relay/ticket.js merge T-24 --into T-8 --why 'why'`.
- List the kinds and the labels a ticket may have: `node relay/ticket.js kinds`, `node relay/ticket.js labels`.

`ticket.js create` has no state flag, and `ticket.js` has no `new` or `propose` command. A new ticket
is always in Triage. A session cannot move a ticket to Ready. Only the person, or a PM at its trust
rung, does.

The full list of commands and who may run each is the comment at the top of `relay/ticket.js`.
