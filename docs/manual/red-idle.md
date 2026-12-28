# A red pipeline with an idle Dev

The room does not wait for ever on a Dev that left a red pipeline. When the newest commit of a PR has a red pipeline and its Dev has been idle, both for the red-idle limit (30 minutes, the `red-idle` row of `relay/wait-ladder.ts`; `RELAY_RED_IDLE_LIMIT_MS` sets it for a test), the mechanic's `red-idle` row (`relay/rule-table.ts`) acts once for that PR and head.

- One jam of kind `dev-idle` is logged for the PR, by the relay, with the PR and the reason.
- Needs you shows one item (kind `handed-over`) that names the PR. It goes when the pipeline is no longer red or a new commit comes.
- A Dev that works, a green pipeline, or a red one younger than the limit gets none.

The one-time tell to the Dev and the rerun of a flaky check come first (ticket 2084); this row only bounds the wait that follows. The clock starts when the mechanic first sees the head red (`redAt` in the mechanic's record of the PR), or when the Dev went idle if that is later.
