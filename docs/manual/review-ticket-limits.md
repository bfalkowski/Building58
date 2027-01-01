# What the reviewer reads of a ticket

The reviewer's prompt holds the ticket the PR is for. The limits:

- The whole prompt may be 16000 characters (`MAX_PROMPT`, `relay/terminal.ts`).
- The ticket text in it may be 8000 characters. A ticket in six parts fits whole.
- When the prompt is still too long, the ticket is cut first, down to nothing if it must be. The cut keeps Acceptance criteria first, then What to build, then the rest from the start. A line outside the ticket fence says how much was left out and gives the `ticket.ts show` command.
- A ticket over 16000 characters (`MAX_BRIEF`, `relay/tasks.ts`) is refused when its task starts: "Keep the brief to 16000 characters."
- Not covered: the PM's brief has no limit, and a note is cut at 2000 characters.
