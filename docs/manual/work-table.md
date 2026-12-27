# The work table

Every piece of work that waits has one row in the work table, so nothing waits in silence (epic 1931). The table is `waits.json` in the
relay's state folder, kept by `relay/waits.ts`. A row has:

- **item**: what waits, by kind and id.
- **state**: the state it waits in.
- **owner** and **step**: who must act (the relay, a session role such as the PM or a Dev, or you), and the rung of the ladder it is on: 1 a relay rule, 2 a relay retry, 3 a session, 4 you.
- **code** and **reason**: why, as a word the relay can test, and in words, on one line.
- **since**, **look again** and **tries**: when it began to wait, when the relay looks again (always set), and how many times the ladder acted on it.

The write happens in the same call that sets the state, and the call that ends the wait drops the row.

| What waits | Kind | Row from | Code | Owner (step) | Ends when |
| --- | --- | --- | --- | --- | --- |
| A task in Waiting on you | task | each hand-over reason of `relay/autopilot-runs.ts`, or `moved` | the reason | relay (1 or 2) or you (4) | the task leaves the state |
| A task in review | task | `tasks.setState` | `review` | relay (1) | the task goes to another state |
| A task in the merge queue | task | `tasks.setState` | `queued` | relay (1) | the task goes to another state |
| A task in changes requested | task | `tasks.setState` | `changes-requested` | its Dev (3) | the task goes to another state |
| A ticket the relay holds before the PM check, with a proposal for you | ticket | `relay/tickets.ts` | `pm-check-held` | you (4) | you approve or decline the proposal |
| A ticket with another proposal for you | ticket | `relay/tickets.ts` | `proposal-open` | you (4) | you approve or decline it |
| A ticket you marked hold | ticket | `relay/tickets.ts` | `marked-hold` | you (4) | you clear the mark, or the ticket starts |
| A ticket the PM is asked to check before it starts | pm-check | `relay/pm-check.ts` | `pm-check` | the PM (3) | the PM answers, or the limit passes |
| A session's proposal that waits for the PM | proposal | `relay/proposals.ts` | `proposal-wait` | the PM (3) | the PM decides it |
| An Update that waits for a quiet moment | update | `relay/update.ts` | `update-wait` | relay (1) | it restarts, is called off or ends |
| A paused room | room | `relay/pause.ts` | `pause-person`, `pause-manager`, `pause-usage-limit`, `pause-sign-in` | you (4), or relay (1) for a usage limit | the room resumes |

A task in building or done does not wait, so it has no row. A task found at start in a waiting state with no row gets one, and a row whose
work no longer waits is dropped. The tests are `relay/test/waits.test.ts`, `relay/test/waits-states.test.ts` and
`relay/test/waits-states-relay.test.ts`; the walk in the second fails when a task state or a hand-over reason can wait with no row or no look again time.
The loop that acts on a due row, `GET /waits` and the room page come with ticket 1970.
