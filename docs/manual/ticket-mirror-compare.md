# The ticket mirror compare

While the ticket mirror is on (`RELAY_TICKET_MIRROR=jira`), the room writes each ticket change to Jira as well. The room reads only its own store. The compare tool checks that the two agree.

## What it compares

For each ticket the mirror holds, the compare reads both stores and lists each difference in title, body, status, priority, notes (author and text) and blockers (by room id). Each difference says the channel, the ticket, the field, and the value in the room and in the mirror.

- An open ticket the mirror does not hold is listed (field `ticket`, mirror `missing`). So is a mirror ticket the room does not know (room `missing`).
- It walks only the channels the mirror already holds a ticket for. Before the first fill (ticket 2123) a channel shows no difference, so "0 differences" does not mean the mirror is full.
- A ticket with a write still in the queue is skipped: its difference is the write on its way.
- The compare only reads. It changes neither store.

## What the count means

The count is the number of differences listed, not the number of tickets. Each field that differs on one ticket is one row: a ticket whose title, status and notes all differ adds 3. A ticket the mirror holds and the room lacks, and an open room ticket the mirror lacks, are one row each. So the count can be higher than the number of tickets the mirror holds (ticket 2473: 436 differences with 307 mirror tickets). Health shows it as "N differences". A done or rejected room ticket the mirror never held is not a difference, and a later write to one, including one whose Jira ticket was deleted, makes none (`relay/ticket-mirror.ts`, late). Only a create, or a fill with done, copies one.

Every batch of mirror writes leaves one log line, "The ticket mirror sent N writes (...), skipped M writes ...", with how many tickets it made as new and how many because they had no copy yet.

## An edit made in Jira is not taken into the room

While Jira is the mirror, a person's edit there never reaches the room. The compare lists it, and the room keeps its own value. The next write the room makes to that field puts the room's value back. To keep the edit, make it in the room.

## When it runs

- Once a day, a day after the last one (at once when none has run). Set `RELAY_TICKET_COMPARE=off` to stop the daily run.
- On request: `POST /channels/{channel}/ticket-mirror/compare` (the person only, from this computer) runs it now and answers the list.

## Health

With the mirror on, Health (the card Uptime and the session host, `GET /health` with the key as `mirror`, and Metrics as `health.mirror`) shows: how many tickets the mirror holds, the writes waiting, when the oldest unsent write was queued, and the last compare with its count of differences. The last compare is kept in the state folder, so Health still shows it after a restart.

The code is `relay/ticket-compare.ts`, tested in `relay/test/ticket-compare.test.ts`.
