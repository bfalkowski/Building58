# Can simulated users find real faults in what a room built?

Spike, ticket 2485. Result: **no** (the bar fails on noise). Read "Result" at the end.

## Question

Can a session that plays a user find real faults that the tests and the reviews missed, with little noise?

## Setup

- Subject: Exhibit v0.3.1, the newest release (`bfalkowski/exhibit`, tag `v0.3.1`, commit baf1fa5), cloned to a folder and installed with `bun install --frozen-lockfile`. Run as `bun bin/exhibit.ts`.
- Made-up repo: a Bun project with `add.js` and `add.test.js` (two functions, two tests). Each run had its own copy.
- 3 sessions (subagents). Each got one user, one goal, the README of v0.3.1, and the rule: read nothing else of Exhibit (no `src`, `test`, `docs`, `CLAUDE.md`, issues or web), `--help` and the files the tool writes are fine. No `GITHUB_TOKEN`, no network for GitHub.
  - A: a developer who adds Exhibit to a repo for the first time.
  - B: a developer whose PR got "needs a person" and who wants to know why.
  - C: a developer who changes the policy.
- Each session wrote what it tried, what it expected and what happened, with the commands. About 22, 16 and 17 commands.
- Afterwards each finding was checked by running its command in a fresh repo, against the code and docs of Exhibit (`docs/spec.md`), and against all 300 issues of `bfalkowski/exhibit`, and marked: real and new, real and known, or wrong. Real means that a command shows it.

## Bar (written before the first run, commit `b74d9d52`)

- At least 1 finding that is real and new.
- At least half of all findings are real (real and new, plus real and known).

Both must hold for a yes. If either fails, the answer is no.

## Tokens used

From the session's own usage line for each run (tokens of the subagent, all its calls).

| Run | User | Tokens | Tool calls |
| --- | --- | --- | --- |
| A | first-time adopter | 30,189 | 15 |
| B | wants to know why a PR needs a person | 29,355 | 12 |
| C | changes the policy | 30,127 | 11 |
| Total | | 89,671 | 38 |

## Findings

The sessions gave 32 findings in all. Many are the same fault seen by two or three users, so the table merges them into 19 unique findings. "Seen by" says which runs gave it. `E` is `bun /tmp/sim/exhibit/bin/exhibit.ts`, run in a repo whose `main` has a valid `evidence.yml` unless the row says else. Each command was run again by the reviewer of the runs (this note's author), not only read from a report.

| # | Finding | Seen by | Mark | Command that shows it, and the basis for the mark |
| --- | --- | --- | --- | --- |
| 1 | There is no `--help`, and with no command. The usage line shows only inside an error, and `check --help` ends with `verdict: error`. | A, B, C | real and new | `E --help` prints `unknown command --help`; `E check --help` prints `Unknown option '--help'. Usage: ...` then `exhibit: verdict: error`. No issue names it (grep of all 300). |
| 2 | A repo with no `evidence.yml` gets the gap "No kind in evidence.yml matches ... no default", never "there is no evidence.yml". | A, B, C | real and known | In a repo with no policy, `E check --base main` gives `needs_person` and that text. Issue #285, open. |
| 3 | A policy in the working tree is ignored, and an invalid draft there gets a normal verdict with no warning. The README does not say it. | A, B, C | real and known | Write `kinds: [` over `evidence.yml`, then `E check --base main`: a normal `needs_person`, no error. Spec section 8.1 and closed issue #168 chose "read the base commit"; the silence is the result. |
| 4 | The README has no policy example or field list, so the format is learned by errors. | A, B, C | wrong | The README links `docs/spec.md` and `evidence.yml`, which the spike's rule did not let the sessions read. A real user can. The finding comes from the method. |
| 5 | A failed run (`check --pr 1` with no token) overwrites `.exhibit/summary.md` and removes the last `evidence.json`. | A, B | wrong | `E check --base main; E check --pr 1 --repo a/b; ls .exhibit` shows only `summary.md`. Spec section 9.8 says a run that fails before a verdict writes no `evidence.json`, so a stale one cannot sit beside the new summary. By design. |
| 6 | The README does not explain `--base` versus `--pr`, and the advice "run with --pr N" needs a token. | A, B | wrong | `E check --base main` prints the advice. Spec section 8.2 documents both forms and the token. README gap, not a tool fault. |
| 7 | `tests-before-after` says `met` for a change with no test change. | B | wrong | On a branch that adds `sub` to `add.js` only, `E check --base main` prints `tests-before-after (from default): met.` and `failing-before: missing`. `met` means the tests ran and passed; the missing piece is named on the next line. |
| 8 | `failing-before` credits `add` and `clamp`, which the PR did not change, because the test file did not load on the base. Verdict `meets_policy`. | A, B | wrong | Add `sub` and its test to one file, `E check --base main`: `meets_policy`, and the three tests listed "(its file did not load on the base)". Spec section 9.3 says so: a test of a PR test file that did not load counts. By design. It may be a weak design (the unchanged tests are not evidence), but no command shows a bug. |
| 9 | `Merge without reading: never.` is not explained. | B | wrong | It is the policy field `merge_without_reading` (spec section 8.1), default `never`. Output is right. |
| 10 | `.exhibit/` is left untracked after each run, with no `.gitignore` hint in the README. | B, C | real and new | `E check --base main; git status --short` prints `?? .exhibit/`. Exhibit's own `.gitignore` has it; `examples/pull-request.yml` and the README do not say to add it. No issue. |
| 11 | Exit codes (0, 1, 2) are not in the README. | A, B, C | wrong | Spec section 8.2 lists them. README gap only. |
| 12 | An item in `needs` written as `- type: mutation` with `min: 2` gives two "unknown item type" errors naming `type` and `min`, and "must have at most 1 field". The item shape (a bare name or a one-key map) is not said. | C | real and new | A policy on `main` with `needs: [{type: mutation, min: 2}]`, then `E check --base main` on a branch: `needs[0] must have at most 1 field, not 2`, `unknown item type "type"`, `unknown item type "min"`. The cause is one mistake, and the errors read as three. No issue. |
| 13 | There is no "did you mean" for `paths` (for `match`) or `requires` (for `needs`). | C | wrong | A feature request. No command shows a wrong result. |
| 14 | `exhibit backtest` cannot be tried without a token or history. | A, C | wrong | `E backtest` says `Run exhibit history first`. The spec says backtest reads `history.jsonl`, and history needs a token. By design. |
| 15 | `check --base HEAD` runs on an empty diff with a valid-looking verdict and no warning that base equals head. | A, C | real and new | `E check --base HEAD` prints `Base bfdf64e, head bfdf64e.` and `Changed lines: 0` in `summary.md`, verdict `needs_person`. No issue. Minor. |
| 16 | A policy that needs `tests-kept` without `settings.test_command` is a verdict gap, not an invalid policy. | C | wrong | `needs: [tests-kept]` with no settings: `E check --base main` gives `tests-kept: missing ... Set settings.test_command ...` and exit 1. The gap says what to do. By design. |
| 17 | `publish --pr 1 --repo a/b` does not supply a missing PR number. | A | wrong | `E publish --evidence .exhibit/evidence.json --storage local --pr 1 --repo a/b` says the file has no PR number. Spec section 8.2: the flags must match the exhibit; a file with no PR number exits 2. |
| 18 | Exit code 1 by default conflicts with "shadow mode, nothing waits". | A | wrong | Shadow mode is `--shadow` or the workflow's setting (spec section 10). `E check --base main` on a `needs_person` branch gives 1; with `--shadow` it gives 0. README wording, not a fault. |
| 19 | `--version` says 0.3.1 while the README says "such as v0.1.0". | A | wrong | `E --version` prints `0.3.1`. The README gives `v0.1.0` as an example tag. |

## The two numbers against the bar

- Real and new: **4** (rows 1, 10, 12, 15). Bar: at least 1. **Met.**
- Real (new and known): **6** of 19 unique findings, 32%. Bar: at least half. **Not met.** 13 of 19 were wrong or not a fault.
- Counted on raw findings (32 in all, with repeats) the share of real is 12 of 32, 38%: the same result.

## What the runs showed

- The four real and new faults are small. None was a wrong verdict. A tester who reads the code or the tests of Exhibit would likely have found them: row 1 and row 12 are the kind of thing a review of the CLI would catch.
- The largest source of noise was the rule of the spike. Findings 4, 6 and 11 are README gaps that the spec answers, and the sessions were barred from the spec. A session that may read the linked spec would file fewer of them, and would then be the "no spec" user the ticket does not ask for.
- The next largest was design taken for a fault (5, 8, 9, 16, 17, 18). A session with only the README cannot tell a design from a bug. Finding 8 is the most interesting: it may be a weak design, but only a person can say so.
- A session's findings repeat across users (32 raw, 19 unique), so each added user adds less.
- Cost: about 30,000 tokens a run, and the checking of the table took more work by a person or a session than the runs: each row needed a command, the spec and the issue list.

## Result

**No.** The bar needs both numbers, and the second failed: 6 of 19 is below half. The first was met, but with four findings of low weight.

A first version is not worth building from this run. What would change the answer, and is a different spike, not a build ticket here:

- Give the sessions the README and the spec (the docs a real user can open), and keep source and issues hidden. Rows 4, 6 and 11 would go.
- Ask the session to give, for each finding, the page that says what should happen, and drop a finding with none. Rows 5, 8, 9, 16 to 19 would go.
- Run against a repo where the room shipped a change in the last days, so that "faults the tests and reviews missed" can be tested against a known defect.

No build ticket is written. The decision to spike again is the person's.

## Faults proposed as tickets for `bfalkowski/exhibit`

No issue was opened in a public repository by this spike. Each is proposed here, for the person to file or drop. Each is small and has its own command.

1. **`exhibit --help`, `exhibit check --help` and `exhibit` with no command print usage and exit 0.** Now: `exhibit: unknown command --help`, and `check --help` ends with `exhibit: verdict: error`. Check: `bun bin/exhibit.ts --help` prints the commands and exits 0; `check --help` prints usage and writes no `summary.md`.
2. **Tell the person to ignore `.exhibit/`.** Now: `git status` shows `?? .exhibit/` after a run, and neither the README nor `examples/pull-request.yml` says to ignore it. Check: the README's "Add Exhibit to a repo" says it, or `exhibit check` warns once when the folder is not ignored.
3. **A policy item with two keys gives one error that names the shape.** Now: `- type: mutation` with `min: 2` gives three errors, two of which call `type` and `min` unknown item types. Check: the error says an item is a bare name or a one-key map, such as `mutation: {min: 2}`, and gives no "unknown item type" for a key of the same item.
4. **A check with base equal to head says so.** Now: `exhibit check --base HEAD` gives a verdict on 0 changed lines. Check: it exits 2 with "base and head are the same commit", or the summary says it in its first line.

## Method notes

- The sessions were subagents of one session, so "nothing else" is held by their brief and by the folder layout, not by a sandbox. The transcripts show no read of `src`, `docs` or issues by the sessions; this note's author did not audit every tool call.
- One source of error in the checking: row 8 is marked wrong on the spec, and a person may see it as real. It does not change the result: moving it to real gives 7 of 19 (37%), still below half.
