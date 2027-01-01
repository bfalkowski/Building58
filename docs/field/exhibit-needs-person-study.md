# Did Exhibit's needs_person point at real problems?

Ticket 1075. This is a study. No code, policy or setting changed.

Merge only when Exhibit passes is off, so Autopilot merged PRs that Exhibit said needed a person. This
study asks whether turning that setting on would have stopped real problems, or only noise.

## Answer

Not on this data. Of the 25 PRs Exhibit marked needs_person, 1 was a real problem and 24 were false
alarms. Of a sample of 25 PRs Exhibit marked meets_policy, 4 had a later fix for their own change. So
needs_person did not find more bad PRs than meets_policy did, and the setting would have held back 24
good PRs to catch 1.

The numbers are small, and the last section says what they cannot show.

## What was studied

- On the day of the study, the branch exhibit-data held 157 stored checks for 146 PRs. They are now on the
  branch exhibit-data-archive-pre-v0.3.1. Each is one JSON file named by PR and head commit. 132 are
  meets_policy and 25 are needs_person. Nine PRs have more than one head. Only 712 is needs_person on one
  head (734ba9a, the merged one) and meets_policy on another (7720852).
- The stored checks stop at PR 942. PRs after it have no check yet, so the study covers only PRs up to
  942. Ticket 1074 (PR 1083) makes the nightly check every merged PR.
- All 25 needs_person PRs merged. Each was checked on the same head commit that merged. The check ran
  after the merge, in the nightly run, so Exhibit's verdict did not hold any of them.
- The pipeline check on GitHub passed on all 25, on the head that merged.

How a later fix was looked for, for each PR: a later merged PR within 7 days that names it, a bug or
jam ticket that names it, a revert, a red main on its merge, and a later PR that fixes the same files
under a fix title. A file overlap alone was not enough, because files such as relay/autopilot.ts and
relay/tasks.ts change in most PRs. A PR that only names another PR as the place a jam happened is not a
fix for it. The evidence is in the tickets and PRs named in the tables.

## The 25 needs_person PRs

Requirement column: what the stored check says. "Base also red" means the base run had a failed test as
well. Call: real, false alarm, or cannot tell.

| PR | Failed or missing requirement, and why | Later fix? | Call |
| --- | --- | --- | --- |
| 438 | failing-before missing. Only a browser test changed (floor-layout.test.ts). The test command runs relay/test/*.test.js only, so no test was seen failing on the base. The PR body shows the test failing on main by hand. | None found. | False alarm. The check cannot run browser tests. |
| 456 | tests-before-after failed. games.test.js ran past its 600 second limit on the head. | None for 456. The games flake was fixed in PRs 462 and 555, and games were turned off by default in 624. | False alarm. A test that hangs under load, not the change. |
| 462 | failing-before missing. 11 rollback tests the PR changed also pass on the base, since a flaky test passes when run once. | Yes. PR 555 (2.5 days later) names 462 as an earlier fix that guarded only one path. | Real. The fix was not proven and was not complete. The policy cannot ask for proof of a flaky fix in a way that can be met (ticket in the list below). |
| 477 | policy-change missing. The PR adds evidence.yml, and any change to it needs a person. | None found. | False alarm. The rule asks for a person by design. It does not judge the change. |
| 478 | tests-before-after failed. games.test.js ran past 600 seconds on the head. Base also red. | None for 478. | False alarm. Same games test as 456. |
| 552 | tests-before-after failed. handover-clears-relay.test.js, "a PR handed over for red CI comes back when CI is green on a newer head", failed, flaky 1 on the head. | PR 589 (2.4 hours later) deleted the test because it times out under load. | False alarm. |
| 614 | failing-before missing. Only a browser test changed (sessions.test.ts). | None found. PR 949 measured typing again and found nothing left to fix in the batching. | False alarm. The check cannot run browser tests. The PR body shows the batching test failing on main. |
| 637 | failing-before missing. Only a browser test changed (manager-office.test.ts). | None. Ticket 1031 (5 days later) names the same test as flaky on main, but no PR fixed it in 7 days. | False alarm. The check cannot run browser tests. |
| 712 | tests-before-after failed. autopilot.test.ts, "a Dev whose turn ends without merging main is asked once more, then the person decides". The base passed. | No fix for 712. Ticket 1030 (the next day) names this test as flaky on a loaded CI machine. | False alarm. This is the least sure call: 712 touches relay/main-moves.ts, and I did not run the test myself. Its earlier head passed all tests, which fits a flake. |
| 754 | tests-before-after failed. floor.test.ts, "while the Dev works on its open PR, a merge waits for it". Base passed. | PR 776 fixed the test (see below). | False alarm. |
| 759 | Same floor test. Base also red. | PR 776. | False alarm. |
| 760 | Same floor test. Base also red. | PR 776. | False alarm. |
| 761 | Same floor test, and one more floor test. Base also red on both. | PR 776. | False alarm. |
| 762 | Same floor test. Base also red. | PR 776. | False alarm. |
| 765 | Same floor test. Base also red. | PR 776. | False alarm. |
| 766 | Same floor test. Base also red. | PR 776. | False alarm. |
| 769 | Same floor test. Base also red. | PR 776. | False alarm. |
| 770 | Same floor test. Base also red. | PR 776. | False alarm. |
| 771 | Same floor test. Base also red. | PR 776. | False alarm. |
| 772 | Same floor test. Base also red. | PR 776. | False alarm. |
| 773 | Same floor test. Base also red. | PR 776. | False alarm. |
| 775 | Same floor test. Base also red. | PR 776. | False alarm. |
| 777 | Same floor test. Base also red. | PR 776. | False alarm. |
| 780 | Same floor test. Base also red. | PR 776 merged 43 minutes before 780, but 780's head did not hold it. | False alarm. |
| 914 | tests-before-after failed. The same autopilot.test.ts test as 712. Base also red. | Ticket 1030 names the test as flaky. | False alarm. |

The 15 floor PRs (754 to 780) merged on 30 November. The floor test waited a fixed 150 ms for a state
change. Commit cf962de, in PR 776, changed it to wait for the state. Each of the 15 passed the pipeline
check on GitHub.

### Counts

| Call | PRs |
| --- | --- |
| Real problem | 1 (462). Real because PR 555 had to finish its fix. Exhibit flagged it for a reason it could not have met (no failing test can show a flaky fix), so this is a weak hit. |
| False alarm | 24 |
| Cannot tell | 0 |

By cause:

| Cause | PRs | Count |
| --- | --- | --- |
| One flaky floor test, fixed in PR 776 | 754 to 780 | 15 |
| The check cannot run a browser test | 438, 614, 637 | 3 |
| A flaky autopilot test, named in ticket 1030 | 712, 914 | 2 |
| A games test that hangs under load | 456, 478 | 2 |
| A flaky hand-back test, deleted in PR 589 | 552 | 1 |
| The rule that a policy change needs a person | 477 | 1 |
| A flaky-test fix that cannot show a failing test (the one real PR, see above) | 462 | 1 |

By requirement: 20 tests-before-after failed, 4 failing-before missing (438, 462, 614, 637) and 1
policy-change missing (477). For the 20 failed, the base run also had a failed test in 15 and a flaky
one in 7. The test command runs six files at once, so a test that waits on a timer fails on a busy
machine. All 20 failed on the nightly run and passed on GitHub.

## Sample of 25 meets_policy PRs

The sample is 25 evenly spaced PRs out of the 120 meets_policy PRs that merged, so it was not picked by
hand. "Review follow-up" means a ticket from the PR's review that
named a gap in the PR.

| PR | Later fix for its own change? |
| --- | --- |
| 402 | Late. Ticket 409, a missing cap on tickets per look in its manager watch, was fixed in PR 957, 7.5 days later. PRs 535 and 558 name 402 only as the PR a jam happened on. |
| 442 | Late. Ticket 443, found in review (push-refused jams counted as fixed by hand), was fixed in PR 963, 8.1 days later. |
| 451 | No. Tickets 452, 483 and 485 name 451 as the PR a flaky test, a wait loop and a stale cache hit. |
| 464 | No. |
| 481 | No. |
| 496 | No. |
| 514 | No. PR 523 names 514 among six PRs a GitHub pass bug held. |
| 543 | No. |
| 558 | No fix PR. Review follow-up 574 (a test) is open. |
| 567 | No. Ticket 571 is a bug in the update step after 567 merged, not in 567's change. |
| 585 | No. |
| 589 | No. |
| 618 | Yes. PR 694 (ticket 689, kind jam), 30 minutes later, fixes a race in 618's rounds hand-off and names it. |
| 645 | No. |
| 655 | Yes. PR 744 (ticket 656), 1.1 days later, stops Autopilot bringing back a Dev the person stopped. A review finding on 655. |
| 664 | No. |
| 670 | No. |
| 746 | No. |
| 755 | No fix PR. Review follow-up 756 (other eslint config names) is open. |
| 784 | No fix PR. Review follow-up 785 (old replaced marks) is open. |
| 867 | No. |
| 880 | No fix PR. Review follow-up 882 (count merges per PR) is open. |
| 906 | No. |
| 920 | No. Ticket 939 names 920 as the PR a missing CI run happened on. Follow-ups ticket 929 is open. |
| 934 | No. Main went red on its merge (ticket 937), but the failing test came from PR 776. PR 940 fixed the test. |

Counts: 2 had a fix within 7 days (618, 655), 2 more had one after 7 days (402, 442), 4 have a review
follow-up with no fix PR yet (558, 755, 784, 880), and 17 had no later fix of their own change (920 has
only a low polish ticket open). So 2 of 25 within 7 days, 4 of 25 counting late fixes.

## What the numbers show

- needs_person was right in 1 of 25. meets_policy PRs had a later fix in 2 to 4 of 25. The check did not
  separate the two groups, and what it flagged was mostly its own environment.
- None of the 4 later fixes in the sample was something Exhibit's requirements could see. They are logic
  gaps found in review or in a jam.
- 20 of 25 needs_person PRs are a flaky test on a busy machine. They are worth fixing in Exhibit's test
  run, because they would have stopped 20 of the 157 stored checks (about one in eight) for no reason.
- All 3 browser-only PRs show a limit of the check, not of the PR. A PR that proves its fix in a
  browser test can never meet failing-before.

## What to change

Tickets filed for the changes (normal priority):

- 1085: run the browser tests a PR adds or changes, so failing-before can see them (evidence.yml).
  Covers 438, 614 and 637.

Changes recommended but not filed yet, because Triage already held 20 tickets and the room asked for
no more. The bodies are in the pull request for 1075. A session that sees room in Triage files each at
normal priority and puts its id here:

- Rerun a failed test file alone before tests-before-after says failed (evidence.yml). Covers the 20
  failed PRs.
- Say when a test that fails on the head also fails on the base (Exhibit). Covers 15 of the 20 failed
  PRs.
- Give a flaky-test fix the load probe, and skip failing-before for it (evidence.yml). Covers 462.

Not recommended:

- The policy-change rule. 477 is a false alarm for quality, but the rule is about who approved a change
  to the rules, and it should stay. The only PR in the stored checks that hit it was the one that added
  evidence.yml.
- Turning Merge only when Exhibit passes on now. On this data it would have held 24 good PRs. After the
  three changes above, run the study again on the stored checks from ticket 1074, which cover every
  merged PR.

## What this study cannot show

- 25 and 25 are small. One PR more or less moves the shares a lot.
- A later fix is only found when someone filed a ticket or wrote a PR that names it. A bad PR that nobody
  noticed shows as no fix.
- The calls on the flaky tests rest on the pipeline check passing and on the later tickets and PRs
  named in the table. I did not rerun the 20 failed tests on their heads.
- The check ran after the merge. A check that ran before it, with a quiet machine, could differ.
