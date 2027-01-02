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
