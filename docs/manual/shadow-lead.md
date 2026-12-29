# Shadow mode for the Lead's rungs 3 and 4

Shadow mode (article 5) lets a rung that is off record what it would do, so the person can see how close it comes before turning it on. Rung 3 is the Lead starting tickets, rung 4 is the Lead merging. The person turns each shadow on in the shadow switches (`POST /shadow`); it can be on only while its rung is off. Shadow never acts.

## What the Lead is asked

While the shadow of rung 3 or 4 is on, the Lead's heartbeat prompt ends with a question. It is sent even when nothing is stuck, and the heartbeat does not back off while the question is asked.

- Rung 3: which approved Ready ticket would you start next?
- Rung 4: which open PR would you merge next?

The Lead may answer with nothing when it would start or merge nothing.

## The commands (the Lead's session)

- `bun relay/ticket.ts shadow start T-5`: the ticket the Lead would start. It must be in Ready, approved by the person, and have no task.
- `bun relay/ticket.ts shadow merge https://github.com/owner/repo/pull/12`: the open PR the Lead would merge. A PR number works too. An open task of this room must hold the PR.

Each command records one decision and does nothing else. It starts no task, moves no card and merges nothing, and the Lead's token keeps the rights the person gave it. The same answer twice is recorded once.

## What the relay refuses

| Answer | Refusal |
| --- | --- |
| A ticket that is not in Ready with a person's approval | 409 `not_approved` |
| A ticket that has a task | 409 `started` |
| An unknown ticket | 404 `not_found` |
| A PR no open task holds | 409 `not_open_pr` |
| The shadow of that rung is off, or the rung is on | 409 `not_active` |
| Any session but the Lead | 403 |

A decision is compared with what the person does, as for rung 5: a match, a miss or a wrong move within **Shadow window**.

## The route

`POST /channels/{channel}/shadow/answer` with `{ "rung": 3 | 4, "id": "..." }`. Code: `relay/shadow.ts` (`answer`, `asks`) and `relay/lead-check.ts`. Tests: `relay/test/shadow-lead.test.ts`, `relay/test/shadow-merge.test.ts`, `relay/test/stuck.test.ts`.
