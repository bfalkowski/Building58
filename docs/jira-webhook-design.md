# Design note: a Jira webhook in place of the poll (ticket 2197, part 4)

For the person to decide. This note adds no route, setting or code.

## Today

Each Autopilot tick the relay asks Jira, with one search, for the tickets changed since its last look
(`relay/jira-changes.ts`, `reader`). It opens no port. What acts on a change lives in
`relay/jira-assign.ts` (`run`, `decide`, `mentionsOf`). Setup is in `docs/manual/jira.md`.

The poll costs one search per tick and a delay of up to one tick. It needs nothing from outside.

## What a webhook must hand to the actor

`run` reads `changes.look()` and `changes.fail(issue)`. A webhook replaces the poll with no other change
when its receiver gives `run` the same two calls. Each issue must have this shape:

| Field | Meaning |
| --- | --- |
| `key` | the issue key |
| `updated` | ISO time of the last update |
| `status` | status name, or null |
| `assignee` | account id, or null |
| `history` | assignee changes, oldest first, each `{ by, name, to, at }` (account ids; `name` is the display name). It must hold the entry that gave the issue to the room user, or the actor cannot tell who assigned it. |
| `mentions` | comments that mention the room user, oldest first, each `{ id, by, name, at, text }`, `text` already read from ADF |

Rules the receiver must keep, because the reader keeps them today:

- **Once.** An issue at the cursor comes back once. A repeated delivery (Jira retries) must not start or
  note twice. The note ids and the Triage check already stop a double start, but the receiver should
  drop a delivery it has seen (same key and `updated`).
- **Retry.** `fail(issue)` keeps an issue the actor could not handle so the next `look()` returns it.
  A receiver needs a queue with that behavior.
- **Full data.** A webhook body is partial and may be stale or out of order. The receiver should use the
  delivery only as a signal for a key, then read the issue from Jira (`/issue/KEY?expand=changelog`, and the
  changelog pages when the issue is assigned to the room and no entry gave it to room), and build the shape above
  with the reader's own functions. Then the actor trusts Jira's answer, not the body.
- **Catch-up.** Deliveries are lost while the relay is down. Today a restart sets a new starting point and
  returns nothing (a ticket assigned while the relay was down is not started). A webhook that is lost for
  other reasons (Jira outage, a bad secret) needs a slow poll as a net, or the same rule stated in the manual.
- **Who wrote it.** `by` must come from Jira's author field, never from the body's text, because the
  "assigned by the room's own account" and "written by a person" checks depend on it.

A small change to the reader makes this clean: split `shape` and `fullHistory` out so a receiver calls
`issueFor(key)`, and keep `look` as the poll. That is a change for the ticket that builds the webhook, not this one.

## The constitution

A webhook is an inbound route that Jira, or Atlassian Forge, calls from outside this computer. Article 7
says the terminal, the Board, Tasks and checkouts answer only the room page on this computer, and that a
tunnel, another site or another computer gets 403, even with the key. `CLAUDE.md` says "Keep new routes
local". So the constitution does not allow a webhook today. Adding one needs the person to change article 7
and the `CLAUDE.md` row, which only a person merges. A session does not make that change.

## Choices

1. **Keep the poll.** No change to article 7. Delay of one tick. Cheapest and safest.
2. **Webhook into the relay through a tunnel** (a public address that forwards to the relay). The relay
   would answer one outside route. Needs an exception in article 7 for one path, a shared secret or a signed
   token checked in code, and a test that every other route still gets 403 through the tunnel. The tunnel
   is a new dependency and a new key to keep.
3. **Forge app that pushes out, with the relay still closed.** A Forge function on a status change writes to
   something the relay reads (a queue or a small store both can reach) and the relay pulls from it. The
   relay opens no port, so article 7 stands. It adds a thing to deploy, host and trust, and the relay needs a
   key to read it. This is a poll of a queue, not a webhook, but it gives a quick wake-up.
4. **Webhook plus the poll as a net.** Either 2 or 3 for speed, and the existing search as the catch-up
   every few minutes. Costs both.

Questions the person decides in any case:

- Is a one-tick delay a problem at all? If not, choose 1.
- Who hosts the receiver or the Forge app, and who owns its secret?
- Which events count: status change, assignee change and comment, or assignee change only?
- What should the room do when deliveries stop (alert on Needs you, or fall back to the poll)?

## Recommendation

Choose 1: keep the poll. The delay is one tick, the poll already survives Jira outages and retries, and it
needs no change to article 7. If speed becomes a real need, choose 3 first, since it keeps the relay closed,
and build it behind the reader's shape above so the actor does not change. Choose 2 only if the person is
ready to amend article 7, and then write that change as its own ticket, with the one-path exception and its
tests.

If the person picks 2, 3 or 4, file the build as a new ticket. Nothing here is built.
