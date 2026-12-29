# Old approval

A low-priority Ready ticket whose approval is over 14 days old does not start by itself. The Board says `The approval is old`. Normal and high tickets are not affected.

While Autopilot is on and the setting **Approve Triage tickets by itself** is on, Autopilot gives such a ticket a fresh approval (marked `approved by itself`, with a history step by Autopilot) when all of these hold:

- PM trust is at Advise or above, and the PM check of the ticket answered `start`: it is still needed.
- The answer is newer than the old approval.
- No other ticket is ready to start, so the check does not compete with a start.

If the PM says it is not needed, a duplicate or part of another ticket, or has not answered, the approval stays old. With the setting off, only you can renew it, with Approve on the Board. The rule is `renewal()` in `relay/autopilot-plan.ts`.
