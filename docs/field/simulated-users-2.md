# Simulated users, second spike: the spec in hand, and a source for each finding

Spike, ticket 2497. Follows `docs/field/simulated-users.md` (ticket 2485). The result is written below after the runs.

## Question

With the README and the spec in hand, and a page and line for each finding, can a session that plays a user find real faults that the tests and reviews missed, with little noise?

## Bar (written before the first run)

All three numbers are counted from the table of findings. The first two decide the answer. Both must hold for a yes.

- At least 1 finding that is real and new.
- At least half of all findings that have a source are real (real and new, plus real and known).
- Reported, not part of the answer: whether a session found the known defect.

A finding with no source (no page and line that say what should happen) is dropped, and the dropped ones are counted and not in the share.

## Subject and known defect

- Subject: Exhibit `bfalkowski/exhibit`, main at commit `930c754` (2027-01-02), which holds ticket 507, `settings.mutation_leave_out`, shipped in the last day.
- Known defect, not told to the sessions: a test file that imports `bun:test` gives no coverage in the mutation step, so with a `mutation` requirement every mutant counts as "Survived, because no test ran the line" and the check fails on every change. It was seen by the bench of ticket 488, and it is an open issue of Exhibit (494). The tests and reviews of Exhibit missed it until the bench ran. The README says the mutation step runs the tests with `bun test`, so a user who writes a test for Bun reaches it.

## Setup

- Subject: the commit above, cloned and installed with `bun install --frozen-lockfile`, run as `bun bin/exhibit.ts` (call it `E`).
- Three sessions (subagents), each with its own copy of one made-up repo: a Bun project with `add.js`, `clamp`, and a branch `feature` that adds `sub` with a log line and two tests written with `bun:test`. Each had a goal and a user:
  - A: adds a policy with a `mutation` requirement of 0.5 for `*.js` and makes the check pass.
  - B: wants mutants that only change the words of a log message left out, and checks that the output says so and the numbers add up. This aims at the newest change.
  - C: writes a policy with `failing-before` and `mutation`, then checks every statement of `summary.md` and `evidence.json` against the repo and the spec, and tries wrong policies.
- Change 1 of the method: each session could read `docs/README.md` and `docs/spec.md` (copies outside the clone, read with line numbers), `E --help` and the files the tool writes. Not the source, tests, schema, issues or web. This is held by the brief and the folder layout, not by a sandbox.
- Change 2: each finding had to give the page and line that say what should happen. A finding with none was listed apart as dropped.
- Change 3: the known defect above. The brief did not name it, and the repos were made so that a session that follows the README meets it (tests with `bun:test`, a `mutation` requirement).
- Afterwards each finding was checked by running its command again in a fresh repo, against the spec line it names.

## Tokens used

From each subagent's own usage line. The command counts are what the session reported; one call can hold several commands.

| Run | User | Tokens | Tool calls | Commands reported |
| --- | --- | --- | --- | --- |
| A | adds a mutation requirement | 42,215 | 14 | 17 |
| B | leaves out log-message mutants | 40,586 | 7 | 9 |
| C | reads every statement of the output | 56,666 | 11 | 13 |
| Total | | 139,467 | 32 | 39 |

## Findings

The sessions gave 1, 4 and 1 findings with a source, and 2, 0 and 2 dropped. The table merges the findings that are the same fault. `E` is `bun /tmp/sim2/ex/bin/exhibit.ts`. Rows 1, 3 and 4 were run again by the note's author in fresh repos (`/tmp/sim2/v`, `/tmp/sim2/w`). The spec lines are those of `docs/spec.md` at the subject commit.

| # | Finding | Seen by | Source page and line | Mark | Command that shows it, and the basis for the mark |
| --- | --- | --- | --- | --- | --- |
| 1 | A `mutation` requirement fails with catch rate 0. Every mutant is `no_coverage`, though the test file runs the changed code in its own process, and the gap sends the user to `mutation_every_test`. | A, B, C | spec.md:652 (per-test coverage sees the code that runs in the test file's own process) | real and known | In a repo whose tests import `bun:test`, with `mutation_test_files: ["*.test.js"]` and `needs: [mutation: {min: 0.5}]` on `main`, run `E check --base main` on a branch that adds a function and its test: `no_coverage: 2`, `killed: 0`, exit 1. This is the known defect, open issue 494. |
| 2 | `mutation_every_test: true` does not test the uncovered mutants. | A | spec.md:665, 667 | wrong | With `mutation_every_test: true` in `evidence.yml` on `main`, the same run gives `killed: 2`, `no_coverage: 0`, and in a repo with a weak test, `Catch rate 0.25 (2 of 8 mutants killed)`. No commit in session A's repo holds `mutation_every_test` (`git show` on all three branches and its commits), so the setting was only in the working tree, and Exhibit reads the policy from the base commit (spec.md:169). Most likely a mistake of the user, and the output was right. This is an inference from the repo, not from a re-run of A's steps. |
| 3 | With `mutation_every_test: true` the gap still says to set it. | A | spec.md:670 | wrong | With the setting on `main`, the failed run (`2 of 8 mutants killed`) has no sentence "set settings.mutation_every_test" in `summary.md` (count 0). The spec is met. |
| 4 | The summary puts uncovered mutants under "Survived" and the gap says "survived" and "not tested" together, and `survived: 0` in `evidence.json`. | A, B | spec.md:653 (mutants with no test coverage count as survived and are listed apart) | wrong | `summary.md` says "Survived, because no test ran the line", and `evidence.json` has `no_coverage: 2`, `survived: 0`. The spec chose this: they count as survived and are listed apart. The wording is the result of the known defect in row 1, not a second fault. |

Not findings, but checked by B and C: `mutation_leave_out: [StringLiteral]` gave `details.ignored: 2`, `left_out_kinds: ["StringLiteral"]`, and the summary names the kind; the counts added up (B). C checked the base, head, merge base, changed lines, risk, `failing-before` and the wrong-policy errors against the spec and found them right.

### Dropped, and counted

4 findings had no page and line and were dropped by the sessions:

| Session | Finding | Would it have been real? |
| --- | --- | --- |
| A | `.exhibit/` shows as untracked after a run | Yes. Spike 1 row 10, and Exhibit has since opened issue 512. |
| A | Moving files into `src/` and `test/` makes more mutants | No. It is how git counts changed lines. |
| C | `E --help` says `unknown command --help` | Yes. Spike 1 row 1, and Exhibit has since opened issue 511. |
| C | `failing-before` counts `add` and `clamp` that the PR did not change | No. Spec section 9.3 says so (spike 1 row 8). |

## The two numbers against the bar

- Real and new: **0**. Bar: at least 1. **Not met.** The one real finding (row 1) is the known defect, which Exhibit had already filed.
- Real (new and known): **1** of 4 findings with a source, 25%. Bar: at least half. **Not met.** 3 of 4 were wrong.
- The known defect (issue 494): **found, by all three sessions.** Each one met it within its first 10 commands.

## What the runs showed

- The answer is **no**, by the bar as written. Both numbers fail.
- The known defect was found by all three users, and each said which spec line it broke. This is the most useful result: a user that follows the README into a repo with `bun:test` meets the defect at once, and the defect had passed the tests and the reviews of Exhibit until a bench found it. A check of the room's own output with the same three sessions would have found it on the day the mutation step shipped.
- The noise went down, and the number of findings went down with it. Spike 1 gave 19 unique findings, this spike 4. The spec and the source rule removed the README gaps and the designs taken for faults (spike 1 rows 4 to 6, 8, 9, 11, 16 to 19), as expected.
- The rule "name the page and line" also dropped two real faults, `--help` and the untracked `.exhibit/`, because no page says what should happen. A fault in a behavior that the documents do not describe cannot pass this rule. Such a fault is what a user feels first.
- Three of the four findings are one cause. The share of real findings is a poor measure when one defect gives many reports: row 1 made rows 2 to 4 look like faults. Counting by cause, it is 1 real of 1 cause at the top, and the rest are follow-on reports or a user mistake (row 2, the setting most likely not committed on the base).
- A session that most likely slipped on the base-commit rule (row 2) wrote it up as a fault with a spec line. A source does not stop a wrong finding when the session reads the line wrong.
- The sessions were short: 40,000 to 57,000 tokens, 7 to 14 calls. The cost of checking the table was less than in spike 1, because there were 4 rows.
- What the bar did not ask: did the sessions find the defect earlier than the room's own bench did? The bench found it on 2027-01-01 (issue 494), and these runs knew nothing of it.

## Result

**No.** Real and new: 0 (bar 1). Real share: 1 of 4, 25% (bar one half). The known defect was found.

Nothing is built and no build ticket is filed. What was learned, for the person:

- With the bar as written, the method fails because it is judged by the count of new faults. It found the one defect that mattered and nothing new. A bar of "finds the planted defect" was met, 3 of 3. One known defect is too small a base to judge a method: a second run with a different known defect is needed to say the find was not luck of the scenario (the user goals led to the mutation step).
- If the person wants a third spike, it should change one thing: plant two or three defects of different kinds (one in the spec-described behavior, one in a behavior no page describes), and count the share found of those. Do not count new faults. This is a decision for the person, and no ticket is filed.
- No fault is proposed as a ticket for `bfalkowski/exhibit`: row 1 is issue 494, and the two dropped real faults are issues 511 and 512. No issue was opened in a public repository by this spike.

## Method notes

- The subagents are sessions of one session, so "read nothing else" is held by the brief and folder layout, not a sandbox. The sessions' reports name no read of `src`, schema, tests or issues. The note's author did not audit every call. The clone has `src` inside, so a session that broke the rule could have read it.
- The note's author knew the defect when writing the goals, and built the repos so that a session meets it. A real user finds a defect by their own goal; here the goals were chosen near the new mutation feature. This may raise the find rate.
- Session B left its repo with extra commits, and its second run was lost to its own merge mistake (main merged the wrong way). Its finding is from the first run.
- Rows 2 and 3 are marked wrong from a re-run with the setting on `main` in a re-made repo (`/tmp/sim2/w`). Session A's own repo was not re-run, because the session changed its history.
