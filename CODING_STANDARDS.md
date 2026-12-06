# Coding standards

The reviewer reads this file on each review and cites a rule by its name in a finding. It is not
pushed to every session: a Dev has the most to hold in mind, and the reviewer gets a diff.

It holds only judgement calls that no check can make. Anything a machine can check goes to a lint
rule or a test instead (tickets 991 and 992), and not here. If a rule below becomes checkable,
move it to a check and delete it from this file.

A finding that cites a rule is blocking only when the rule is broken in a way that changes what
the room does or says. A finding about taste is a follow-up.

## Words match the code

**Behavior lives in the tests and the header block of each file.** When behavior changes, its test
and the header block at the top of its file change in the same PR. Why: a reader trusts a sentence
over the code, so a stale one sends a person the wrong way. Check: read the diff, then find each
test and header block that describes that behavior.

**Settings text says what the switch does.** A label or a hint in Settings describes the code
behind it, including what it does not do and when it is off. Why: a person decides from that
text and cannot read the code.

**The PR says what it did.** The title and the body describe the diff, and name what was not
checked. Why: the review and the person merge from the PR, not from the code.

**A name says what a thing is.** One word for one thing, and the same word in the code, the
tests and the room page. Why: two words for one thing read as two things.

## Tests prove the change

**Each new behavior has a test that would fail without the change.** Check this by reading the
test against the diff: remove the change in your head and ask whether the test turns red. A test
that passes either way proves nothing.

**The edge cases have tests.** An empty list, one item, a missing field, the second call, the
call that arrives late. Why: the happy path is the one the Dev already tried by hand.

**The wiring between parts has a test.** A function can be right and never called. A test that
drives the event or the route through to the result shows the parts are joined. Why: unit tests
on both sides pass while the join is missing.

**A changed assertion has a reason.** When a PR changes what an existing test asserts, the PR says
why. Why: loosening a test is the quietest way to make a bug pass.

**A test waits for the event.** It does not sleep, retry or skip. Why: a fixed wait is a flake
that has not failed yet. Find the cause of a flaky test.

## Failure leaves nothing half done

**A step that can fail leaves nothing half done.** If the second of two writes fails, the first is
undone, or the order makes the failure harmless, or the next run finishes the job. Check each
step that can throw, time out or lose the network, and ask what the state is after it.

**A restart in the middle is safe.** State that matters is saved before the action it allows, and
read again when the relay starts. Why: the relay restarts for updates, and a session can end at
any step.

**Two of the same thing at once do no harm.** Two clicks, two events or two sessions on one
ticket give one result. Why: the room is event driven and events repeat.

**A failure says so.** An error reaches the person or the log with words that name what failed.
It is never swallowed to keep a pass green. Why: a hidden failure shows up later as a stuck
ticket nobody can explain.

## Scope and size

**One ticket, one pull request.** Other work found on the way is filed as a ticket and left out.
Why: a small PR can be judged, and a mixed one cannot.

**The smallest change that does the job.** No option, layer or helper for a case that does not
exist yet. Three similar lines are better than a helper with one caller. Why: each extra piece is
one more to keep true.

**Reuse what is there.** Search for an existing function before writing one. Why: two copies
drift, and the fix lands in one.

**A new route, setting or brief is a decision, so say so.** The PR names it and the person it
gives power to. Why: article 5 of the constitution keeps who can start, move, stop or merge work
with the person.

## What is not here

These are checked by a machine, so a reviewer does not raise them by hand. If one slips through,
the fix is a better check.

- Comments in product code, em dashes, long lines, fixed waits and unused code: lint and
  `relay/test/plain-words.test.js`.
- Lint counts going up: `relay/test/lint-ratchet.test.js`.
- The route rows and the code agreeing on a route: `relay/test/openapi.test.js`.
- Keys in a commit: the secret check.
- A package added without article 9: `relay/test/install-free.test.js`.
