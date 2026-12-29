# Settled blockers and follow-up parts

Two rules about the tickets a ticket waits for. The code is `relay/blockers.ts`, `relay/auto-approve.ts` and the start in `relay/tickets.ts`.

## A rejected or set-aside blocker is settled

A ticket that waits for a blocker can start when the blocker is done, its code is on main, or it was rejected or set aside as not needed. A rejected ticket will never be done, so waiting for it would hold the ticket for good. This holds for Autopilot, the Lead and you. A blocker that is not on the Board is not settled: a person decides.

When a ticket starts with a rejected blocker, the relay puts a note on it: "Blocked by 2143, which was rejected or set aside, so it counts as settled and 2144 started without it." A blocker that is still open (Triage, Ready, Parked or Started) still holds the ticket.

## A follow-up part in Triage

With Approve Triage tickets by itself on, Autopilot approves a Triage ticket whose title says "part N" and that has blockers only when each blocker is settled. While one is open, the ticket stays in Triage and nothing says it is stuck.

A follow-up part is approved like any other ticket the setting covers. These still leave it in Triage, because they leave any ticket in Triage: kind feature, a manager proposal, a text a session edited after it was filed, a text that names the constitution, CLAUDE.md, a workflow, settings, trust, permissions or keys (the words are matched anywhere in the title or body), a hold, a standing ticket, and an issue from GitHub by a stranger.

When Autopilot has nothing to start and such a part is left in Triage with its blockers settled, its idle line names the ticket and the rule: "Left in Triage, not approved by itself: 2114: The ticket names settings, so the person approves it." It names the first three and counts the rest.
