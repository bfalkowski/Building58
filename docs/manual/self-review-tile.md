# The tile "PRs with no self-review"

Metrics page, Skills group. It counts Dev sessions that opened a PR (ran `gh pr create`), once per session, in the last range.

One rule (`groupOf` in `relay/self-review.ts`) sorts each session into one of three groups. The review hold in the same file asks a different question, per head: is there a review call after the head's newest commit. It cannot use `groupOf`, which reads one record for the whole session, with no commit times. Both count the same calls (a Skill call or a typed slash command) as a review. The gate on `gh pr create` is in [pr-gate.md](pr-gate.md).

| Group | Meaning |
| --- | --- |
| Before the PR | The session ran code-review (Skill call, whole SKILL.md read, Agent call, or typed first message) before its first `gh pr create`. |
| After the relay asked | The review ran only after the PR was open. This is the Dev that opened the PR first, and then ran the review the relay typed into its session. |
| Never | No code-review in the session, or Autopilot handed the task to you as `no-self-review`. |

The big number is the share in Never. The line under it shows the three counts. The target is 0 in Never, and a high After group means the Dev brief is not followed: the Dev opens the PR before it reviews.

Records kept before this change have no After flag, so a review that ran late in an old record counts as Never. The After group also holds a review a person typed after the PR was open, since the hold counts it as done too.
