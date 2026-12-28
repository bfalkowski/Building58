# Token use of the PM, Lead and manager sessions: the facts

Ticket 1070, step 1. This page records what the three long-lived sessions do today. It changes no
behavior. The fixes are separate tickets, each with a setting (see the end).

## Where the numbers come from

- Totals: the relay metrics store (`relay/metrics.ts`, key `spend`; ask the API, since a Postgres room keeps no current file), one record per session with its
  input, cache-write, cache-read and output tokens. The same source as the Tokens floor (ticket 1061).
  Each record is the sum for the whole life of the session, not for one day. Each of the three roles
  has one session, so the 3 December totals in the ticket are life totals.
- Per-turn numbers: Claude Code's own transcript of each session
  (`~/.claude/projects/<folder>/<session id>.jsonl`, read as `relay/seat-steps.ts` reads it). A turn here
  is one API call. Context at a turn is input plus cache-write plus cache-read tokens of that call.
  A prompt is one message typed into the session (by the relay, a person or the session's own timer).
- Read on 3 December 2026 at 20:27 UTC. The transcript totals match the store (PM cache writes
  6.48 M, store 6.48 M).

## Per role

| | PM | Lead | Manager |
| --- | --- | --- | --- |
| Session life (first to last turn) | 208 h | 192 h | 125 h |
| Prompts typed in | 491 | 403 | 70 |
| Median gap between prompts | 10.7 min | 19.7 min | 120 min |
| Gaps over 60 min (cache lifetime) | 32 | 59 | 51 |
| API calls (turns) | 1154 | 1084 | 195 |
| Context at a prompt, median | 197k | 165k | 100k |
| Context at a prompt, 90th percentile | 514k | 253k | 148k |
| Largest context | 679k | 297k | 161k |
| Compactions by Claude Code | 7 | 3 | 0 |
| Context just before each compaction | 219k to 679k | 213k to 298k | none |
| `/clear` or restart | none | 1 | none |
| Cache writes | 6.48 M, all 1 hour | 2.55 M, all 1 hour | 4.38 M, all 1 hour |
| Cache reads | 246.0 M | 173.3 M | 15.8 M |
| Cache-write share of tokens | 2.5% | 1.4% | 21.7% |

Cache lifetime: every cache write in all three transcripts is the 1 hour kind
(`ephemeral_1h_input_tokens`; the 5 minute count is 0). So the lifetime to measure against is 1 hour.

## What gives each role a turn

- PM: 479 of its 491 prompts are `PM check from the relay` (relay/pm-check.ts asks before Autopilot starts
  a ticket, relay/pm-sort.ts sorts the Board every `pmSortHours`). Each prompt is about 10 000 characters:
  the check text plus the ticket body (up to 2500 characters) plus the open Board, up to 60 lines
  (`relay/pm-check-brief.ts`). Ticket and Board are the last part of the text. Nothing in the room starts
  the PM again with a small context: the seat only restarts a PM that ended (`relay/pm-seat.ts`). Claude
  Code compacts it by itself, seven times so far, each time from 220k tokens or more.
- Lead: events (`relay/stuck.ts` items, huddle reports, PR watch, review limit) and a heartbeat every
  `leadCheckMinutes` (60). Of 403 prompts, about 260 are `From the relay` stuck or heartbeat prompts, 28 PR
  prompts and 22 chat prompts. Refresh the Lead (`relay/lead-refresh.ts`) starts only when the person
  presses it. `relay/lead-tired.ts` shows "needs a refresh" at 70% of the window and starts nothing.
- Manager: 6 of 70 prompts are the relay's daily jam review (`relay/manager-jams.ts`). The other 51 are
  `Manager check, every 2 hours.`, typed by the session's own timer, not by any code in this repo. The
  relay's six stall signs (`relay/manager-watch.ts`) read the board in the relay and give the manager
  session no turn. The 13 remaining prompts are the brief and the person.

## Manager: gap against cache lifetime

- Median gap between prompts is 120 minutes. The cache lasts 60 minutes. 51 of 69 gaps are over 60 minutes,
  and 59 are over 5 minutes.
- So most turns find the cache gone and write the whole context again. The manager's context is about 100k
  tokens at a prompt, and 4.38 M cache writes over 51 expired gaps is about 86k tokens per expired gap.
  The cache-write share (21.7%, the ticket's 21%) is this.
- Cost: a cache write of the 1 hour kind costs twice the input price and a cache read costs a fraction of
  it (`relay/seat-steps.ts` PRICES). A check that finds the cache gone pays the full context at the write
  price, about 20 times what the same check costs inside the lifetime (2 against 0.1, in units of the input price).
- Does the manager send itself changing text at the start? The brief the relay types is fixed text
  (`relay/manager-brief.ts`). The daily review text (`relay/manager-jams.ts`, `dailyText`) puts the jam
  counts and the ticket list at the end. The timer text is fixed. A changing start is not the cause.
  In a conversation each new message is added after the cached part, so the order inside a new message does
  not change what is cached. The expiry is the cause.
- The manager's own turns do not read changed state, so a check with nothing new still pays for the whole
  context, then says "nothing new" in one line.

## Changing text near the start of what each role is sent

- PM check: the first sentence names the ticket id. The ticket, body and Board follow. The text is new for
  every check, so it is never a cache hit, but it is added after the cached conversation, so the cost is its
  own size (about 10 000 characters, 2500 tokens), not a rewrite.
- Lead: `relay/lead-check.ts` opens with why it was sent (the heartbeat, or something new is stuck), then lists the stuck items with their start times.
- Manager: none, see above.

## What the facts support

1. The context is the cost, not the cache. Each PM turn rereads a median of 197k tokens, and 479 checks
   each ask one ticket. A fresh or compacted PM after a set number of checks or a set context size would cut
   the reread. The same holds for the Lead, whose heartbeat and stuck prompts reread a median 165k each time.
2. The manager pays full price for most turns because its timer is longer than the cache lifetime. Either
   its timer goes inside 60 minutes, or the relay sleeps it with no turn when nothing changed. A smaller
   context also cuts the rewrite.
3. Text order in the prompts is not shown to cost anything. No ticket for it unless a later look finds a
   changing line before a stable part of the system prompt.

## Not found

- No setting limits how many checks, or how large a context, a PM or Lead may reach before a restart.
- The metrics store holds no per-turn or per-day record, only one record per session. A before and after
  for a full day (step 3) needs ticket 1061's per-day split, or a second snapshot taken a day apart. The
  `pm` list in the store (the Metrics PM card) is empty today, so the count of PM checks has to come from the
  transcript (479 so far) until that card records them.
- The manager's timer lives in the session, so changing it needs the brief (`relay/manager-brief.ts`) or a
  new manager-side setting.

## Follow-up tickets, one per fix

Each has a setting with a default, so it can be tuned and judged against these numbers.

1. Ticket 1071: PM and Lead start fresh after a set number of checks or a context size, with a short hand-over.
2. Ticket 1072: the manager gets no turn when nothing changed, and wakes inside the cache lifetime.

No ticket for sending the PM only one ticket per check: the Board lines are about 60 short lines inside a
10 000 character text, and the facts do not show them as a large share of the cost. The reread of the
context is.

Each of these changes the PM, Lead or manager session, so the person decides before it starts.
