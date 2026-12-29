# A review that cannot start

Autopilot waits for a review to start, but not for ever. A PR whose review is owed and has not started within the review limit (10 minutes, the `review` row of `relay/wait-ladder.ts`; `RELAY_REVIEW_START_LIMIT_MS` sets it for a test) no longer holds the start of the next ticket: Autopilot says `Waiting for the review of PR #7 to start: it goes first` only inside the limit. The next Ready ticket then starts. So the line never names one PR as the reason for no starts for more than 10 minutes.

A review that cannot start now does not hold a start at all: its Dev is in a turn, or the PR conflicts with main or waits on CI. Autopilot starts the next Ready ticket at once, and the 10 minutes count from the moment the review can start.

- One jam of kind `no-first-review` is logged for each such PR, by the relay, with the PR and the reason.
- Needs you shows one item (kind `review-stuck`) that names the PR.
- A review that starts inside the limit still goes first, and the count starts again for a PR that later waits for a review again.

The rule is `relay/review-wait-plan.ts`; the clock starts when Autopilot first sees the review waiting, and a relay restart keeps it.
