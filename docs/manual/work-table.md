# The work table

Every piece of work that waits has one row in the work table, so nothing waits in silence (epic 1931). The table is kept by `relay/waits.ts` in the
relay's store (a file in the state folder, or the database on a Postgres room); read it through the API, not the folder. A row has:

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

A merge proposal the relay makes ("same work as N", `pm-check-held`) is made once for a pair of tickets. When the PM has answered a ticket with a ticket named (`--of N`), that pair is settled: the relay does not propose N for it again, even after the ticket is edited or moved. A different twin is still proposed (ticket 2117, `relay/test/pm-check-plan.test.ts`).

A task in building or done does not wait, so it has no row. A task found at start in a waiting state with no row gets one, and a row whose
work no longer waits is dropped. The tests are `relay/test/waits.test.ts`, `relay/test/waits-states.test.ts` and
`relay/test/waits-states-relay.test.ts`; the walk in the second fails when a task state or a hand-over reason can wait with no row or no look again time.

## Hand-over reasons that are looked at again (tickets 2116, 2131, 2204)

Every 5 minutes Autopilot looks again at each task in Waiting on you whose reason has a check (`handedStillHolds` in `relay/autopilot-plan.ts`). When the reason no longer holds, the task goes back to where it was, with a note that says what changed. The reasons with a check:

| Reason | Goes back when |
| --- | --- |
| `stalled` | the Dev pushed, a review posted, or the stall waited on a red main and main is green |
| `ci-red` | a newer head is green or in CI, or the same head is green now (a rerun turned it green); a same head that is running or has no checks stays; a red head clears when its Dev is not running, so Autopilot brings the Dev back, unless the person stopped the Dev after the hand-over |
| `conflict-dropped` | the PR no longer conflicts with main |
| `dev-gone` | its Dev is running again |
| `work-left-out` | the checkout has no change to a tracked file and nothing unpushed |
| `main-kept-moving` | the PR no longer conflicts with main |
| `queue-removed-twice`, `merge-failed` | its Dev pushed a newer head, CI does not fail it and it does not conflict |
| `no-ci` | the PR's head now has a check, whether it is running, green or red. The task goes back to review; a head with no check keeps the hand-over |
| `review-unlisted` | a review was posted after the hand-over |
| `exhibit` | Exhibit stores meets_policy for the PR's current head |
| `update-stuck`, `update-failed` | GitHub no longer says the PR is behind main |
| `update-workflow` | a person pushed main into the PR and it is no longer behind. This one still needs the person to push, since the App may not push a workflow file; the check only returns the card after that push. |

Reasons that need the person (`protected-file`, `pr-closed`, `rounds`, `question`, `silent`, `reviewer-not-started`) have no check. `UNCHECKED_REASONS` is empty. An Exhibit verdict of needs_person or error for the same head stays with the person. A `merge-failed` that comes from a rule only a person can pass stays handed over until the Dev pushes, since its check needs a new head. The tests are `relay/test/handover-clears.test.ts`, `relay/test/handover-reasons.test.ts` and the `handed-*` faults of `relay/test/fault-room.ts`.

## The loop, `GET /waits` and the room page list (ticket 1970)

One loop, `relay/ladder.ts`, runs every 5 seconds (`RELAY_LADDER_TICK_MS` for tests; `RELAY_WAITS_LOOK_MS` sets the relay's look again time for tests). It takes each row whose look again time has come and handles it once: the row's
**tries** goes up by one and **look again** moves on (5 minutes for a row the relay owns, an hour for any other), so a second pass before that time leaves
it alone, and a row that is not due is never touched. In this part the ladder does only what the code does today: for a task row the mechanic looks at that
one task (`relay/mechanic.ts`, its rows and the way back of ticket 1902 for a task with no PR), and for any other row nothing yet. If the mechanic cannot look
(it is off, gh is paused, its own pass is running) the row is not counted and is due again on the next pass. The test is `relay/test/ladder.test.ts`.

`GET /channels/{channel}/waits` answers `{ ok, at, waits }`: the rows of the channel and of the whole room, the soonest look again first. The relay key
(the room page) and the manager's token read it; any other session's token gets 403 `person_only`. The route row is in `relay/api-routes.json`, its schema
`Wait` and `WaitList` in `relay/api-schemas.ts`, and `docs/openapi.json` is built from them. The API carries no version number (`unversioned`), so none changes.
The test is `relay/test/waits-route.test.ts`.

The room page shows the table as one list, **Waiting**, in the front office under Needs you (`office/waits.js`). It has four columns:
**What waits** (the item and its reason), **On whom** (the owner and the step), **Since** and **Looks again**. It reads the route every few seconds
and says "Nothing waits." when the table is empty. The test is `relay/test/browser/waits.test.ts`.
