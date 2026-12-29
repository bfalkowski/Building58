# Health shows the store

The Health floor of the Metrics page and `GET /health` (with the relay key) say how the room's state is kept.

## The lines

On Health, in the card Uptime and the session host:

| Line | Meaning |
| --- | --- |
| Store | `files` (the default) or `postgres`, the store in use (`RELAY_STORE`). |
| Last save written | When the store last wrote a save, in UTC. Unknown until the first one after the relay starts. |
| Saves waiting | Saves the relay has taken but the store has not written yet. The files store writes at once, so it is always 0. With postgres it is the queue, which empties as the database takes each save. Red when above 0. |
| Last backup | Postgres only. When the newest good dump was taken, or none yet. Marked when the last try failed. |

`GET /health` with the key has the same in `store`: `store`, `lastSaveAt`, `queue` and `backup` (`null` for files, else `at`, `ok`, `error`).
Without the key it still answers only `{"ok": true}`.

## What goes to Needs you

One item and one push (through the push module, `relay/alert.ts`) for each of these, for as long as it holds:

- **store-queue**: saves wait and the store has written none for 5 minutes. A save that is written, or an empty queue, starts the count again. A relay that stops now loses the saves that wait.
- **store-backup**: with postgres, the newest good dump is more than 36 hours old (35 hours is fine). With no dump at all, the age counts from the relay's start, unless the last try failed: a backup that never worked shows at once. The push repeats every 24 hours while it holds.
- **backup-tool** (high): with postgres, at start `pg_dump --version` does not run or is older than the server's major version. One log line, `store.backup` red in Health, and the item "No database backup can be made", with no store-backup item beside it. The check runs again each minute while it fails (`relay/backup-tools.ts`).

The item goes when the cause clears. A push that fails is offered again at the next minute. The rule is in `relay/store-health-plan.ts`, the watch in `relay/store-health.ts`.

## The Jira ticket store

With `RELAY_TICKET_STORE=jira`, Health also has the lines Ticket store, Last good read from it, Last error from it (marked while Jira does not answer) and Writes waiting for it, and `GET /health` has them in `ticketStore`. After 15 minutes without an answer there is one Needs you item, **ticket-store**, with no push. See `docs/manual/jira.md`. The rule is in `relay/store-health-plan.ts`, the queue in `relay/jira-outbox.ts`.
