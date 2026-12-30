# Needs detail, and the share of tickets with all parts

A ticket body has six parts: Why, What to build, Acceptance criteria, How to verify, Blocked by and Out of scope (`relay/ticket-form.ts`). A jam must never wait for a form, so a ticket with a part missing is still filed. It must not stay weak unseen, so:

- **The mark.** A ticket filed with a part missing, or with a heading and no text under it, carries the mark "needs detail" (`needsDetail` on the ticket). A one-paragraph ticket has it. A ticket with all six parts does not. Old tickets are not marked or rewritten.
- **The PM's sort.** The PM's regular sort lists marked tickets first, tags each "(needs detail)", and tells the PM to rewrite them into the form before it does anything else. When an edit gives a marked ticket a body with all parts, the relay clears the mark.
- **The share.** The Metrics card "New tickets per merged PR" has a line with the share of tickets filed in the range with all parts of the form, and how many carry the mark. It counts every ticket when it is filed, whoever files it. A proposal counts when the PM files it. With no ticket filed in the range there is no share.

A low share means briefs or templates let sessions file thin tickets: read the marked tickets on the Board and fix the brief that produced them.
