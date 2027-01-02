# Can simulated users find real faults in what a room built?

Spike, ticket 2485. Status: bar written, no run yet.

## Question

Can a session that plays a user find real faults that the tests and the reviews missed, with little noise?

## Setup

- Subject: the newest release of Exhibit (`bfalkowski/exhibit`, v0.3.1 at the time of writing), on a small made-up repo.
- 3 sessions. Each gets one user, one goal and the README, and nothing else: no source, no open issues, no spec.
  - A: a developer who adds Exhibit to a repo for the first time.
  - B: a developer who wants to know why a pull request needs a person.
  - C: a developer who changes the policy.
- Each session writes down what it tried, what it expected and what happened, with the commands.
- Afterwards each finding is checked against the code and the open and closed issues of Exhibit and marked: real and new, real and known, or wrong. Real means that a command shows it.

## Bar (written before the first run)

- At least 1 finding that is real and new.
- At least half of all findings are real (real and new, plus real and known).

Both must hold for a yes. If either fails, the answer is no.
