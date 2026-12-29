# The head-to-head comparison

A head-to-head runs one ticket twice, with one skill set for each Dev (`relay/head-to-head.ts`). When both runs have ended, the Metrics page has a Head-to-head card with the two runs in two columns, side by side. Each column shows:

- the skill set of the run,
- the review rounds until the merge verdict, and the fix-now findings in each round,
- the minutes from the start of the task to that merge verdict,
- the CI result,
- the last verdict and the findings of the last round.

While one run is still going, the card says which one and shows no columns, so a half run never reads as a result.

The comparison gives no score and names no winner. You pick the winner: you merge one PR, or none, and close the other. Fewer rounds and less time are facts to read, not a verdict.

Not counted yet: the Dev's tokens or turns, the size of the diff, the tests added, and the skill calls from the Dev's transcript. The comparison is built by `relay/head-to-head-compare.ts` and comes in the `headToHead` list of `GET /metrics`. It is not on the ticket yet.
