# The quiet room

The relay watches each channel where Autopilot is on and the room is not paused (`relay/quiet-room.ts`, rule in `relay/quiet-room-plan.ts`).

- **Work Autopilot may start, or an open task with a PR**: after `quietRoomMinutes` (30) with no session in a turn and no merge, Needs you shows one item and one push goes out.
- **Held tickets only**: no startable Ready ticket, no open PR, and tickets in Triage or Ready that cannot start (in Triage, not approved, waiting for a blocker, held back). This is a fault, not a rest.
  - After 15 minutes of quiet the relay puts one high item on Needs you. It lists each held ticket with its cause.
  - After `quietRoomMinutes` (30) it sends the push through `relay/alert.ts`, logs one jam, and pushes again every 6 hours.
- **A task being built** keeps the room busy: neither the item nor the push comes. When work moves again the item goes.

The cases are rows: see [the quiet-room rows](quiet-room-rows.md).

Tests: `relay/test/quiet-room-plan.test.ts` and `relay/test/quiet-room.test.ts` (fake clock).
