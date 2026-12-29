# The quiet-room rows

What the relay does about a quiet room (`relay/quiet-room.ts`, plan in `relay/quiet-room-plan.ts`) is rows of the rule table, in `relay/quiet-room-rules.ts` (ticket 1941, part 7). The if chain the plan kept is deleted. A new case is a new row, never a new watcher. No row is off by default, and no row needs a PR to exist. The watch is off only for Settings > `quietRoomMinutes` 0, Autopilot off, a pause or the merge limit of the day, and those are not quiet.

The first row whose case holds is the row of the pass, and the plan names it. While something moved inside the row's wait, nothing acts.

| Row | Jam kind | Owner | Acts when |
| --- | --- | --- | --- |
| `held-tickets` | `other` | person | No approved Ready ticket, no open PR, held tickets, and no task building. After 15 minutes (or `quietRoomMinutes` if shorter): one Needs you item. After `quietRoomMinutes`: one push, one jam. |
| `quiet-work` | `other` | relay, then person | An approved Ready ticket or an open PR waits. After `quietRoomMinutes`, the first pass runs the known fixes (the mechanic's rows); the second shows the item, pushes once and logs one jam. |
| `nothing-to-start` | none | person | Nothing waits and nothing is held. After `quietRoomMinutes`: the item "Autopilot has nothing it may start". No push, no jam. |

Each row has a test that it acts and a test that it refuses, in `relay/test/quiet-room-rules.test.ts`. The fault seeds (`docs/manual/fault-seeds.md`) pass with the old chain gone.
