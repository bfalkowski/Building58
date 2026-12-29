# The ticket mirror cutover

While the ticket mirror is on (`RELAY_TICKET_MIRROR=jira`), the room works from its own store (GitHub) and copies each write to Jira. The cutover makes Jira the store the room works from and the old store the mirror. Going back is the same cutover the other way.

## Cut over

Send `POST /channels/{channel}/ticket-mirror/cutover` with `{"swapped": true}` (the person only, from this computer). The relay refuses, and changes nothing, when:

- a write is still in the mirror's queue (`409 queue_not_empty`). Wait until Health shows the queue empty.
- a compare, which the relay runs at that moment, finds a difference between the stores (`409 compare_differences`, with the count). Fix the differences, then ask again.

When it passes, the answer is `{ ok, swapped: true, applied: false }`. The setting is saved, and the stores swap **at the next start of the relay**, so no write goes to the wrong store. If a write is queued at that start, the stores stay as they were and the swap waits for the next start.

## Ids

Before the cutover the room uses the GitHub ids. After it, the room uses the Jira keys. The relay keeps the id map from the mirror and turns it around, and keeps the old map as aliases. A branch name, task name or PR link of an open task that holds a GitHub id still finds its ticket: the room turns the old id to the Jira key when it reads or changes the ticket.

## Go back

Send `{"swapped": false}`. The same two refusals apply. At the next start the room works from the first store again, its ids are the GitHub ids, and a Jira key a task picked up in the meantime is turned back through the aliases.

The code is `relay/ticket-cutover.ts`, tested in `relay/test/ticket-cutover.test.ts` and `relay/test/ticket-cutover-route.test.ts`.
