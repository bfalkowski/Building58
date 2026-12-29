# The head-to-head comparison

A head-to-head runs one ticket twice, with one skill set for each Dev (`relay/head-to-head.ts`). When both runs have ended, the Metrics page has a Head-to-head card with the two runs in two columns, side by side. Each column shows:

- the skill set of the run,
- the review rounds until the merge verdict, and the fix-now findings in each round,
- the minutes from the start of the task to that merge verdict,
- the CI result,
- the Dev's tokens and turns, from its session's spend row,
- the size of the diff (files, lines added and removed) and the tests added (new `test(` and `it(` lines in test files), read from the committed work of the branch against its merge base,
- the skill calls the Dev made, by name, from its transcript,
- the last verdict and the findings of the last round.

While one run is still going, the card says which one and shows no columns, so a half run never reads as a result.

The comparison gives no score and names no winner. You pick the winner: you merge one PR, or none, and close the other. Fewer rounds and less time are facts to read, not a verdict.

A fact the room has no record of reads "not recorded". The tokens, turns and skill calls are the Dev's last session only, and loose edits that are not committed are not in the diff. The comparison is built by `relay/head-to-head-compare.ts` and comes in the `headToHead` list of `GET /metrics`. The same comparison is on the ticket: a ticket from `GET /tickets` that has a head-to-head task carries it as `headToHead`, and the Board draws it in the ticket's details.
