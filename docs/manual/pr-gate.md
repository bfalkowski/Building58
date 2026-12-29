# A Dev's first `gh pr create` waits for a code-review

A Dev runs the pre-PR review (`mattpocock-skills:code-review`) on its own diff before it opens its PR, so the review is not asked for after the PR is open. Ticket 2203, part 2 of 2190.

- The gate is a `PreToolUse` command hook in a Dev's own session settings (`relay/pr-gate.ts`, set in `relay/terminal.ts`). It is not the async hook of `relay/office-hook.ts`, which cannot refuse a tool. Reviewers, the Lead and other roles do not have it.
- It reads the session's transcript and the checkout's git, not the relay. It uses the one rule of `relay/self-review.ts`: a call of the skill (a Skill tool call, or the slash command typed and answered) after the time of the newest commit that is not in `origin/main`. A merge of main adds no commit.
- No such call: the first `gh pr create` is refused with one line, `Run /mattpocock-skills:code-review on your diff, fix what it finds, then run gh pr create again.` The Dev runs it and tries again.
- A commit after the review makes the next first `gh pr create` wait again.
- Only the first one waits. When the transcript shows an earlier `gh pr create` that printed a PR link, a PR is open and the gate lets everything through. A refused one printed no link, so it does not count.
- It never slows or stops a Dev by failing: it gives up on git after 800 ms, exits 0 always, and lets the command through when it cannot read the transcript or the commit time. A relay that is down changes nothing, since it asks none.
- A Dev can still get round it with a command that is not a plain `gh pr create` (such as the API). It stops a forgotten review, not a Dev that means to skip it. The review hold on the first review (`docs/manual/review-wait.md`) and the Metrics tile (`docs/manual/self-review-tile.md`) still catch it.
- This changes what a Dev may do. The person reads it.
