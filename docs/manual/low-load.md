# Low-load mode

When the machine is under more pressure than its own normal, the room eases off by itself, and goes back when it is normal again. It uses the baseline in [load-baseline.md](load-baseline.md).

## When it turns on and off

Each minute the room looks at memory pressure and CPU pressure, the share of time work waited.

- **On**: memory pressure or CPU pressure has stayed above the top tenth of this machine's normal for 5 minutes in a row. A reading inside the range starts the 5 minutes again, and so does a gap of more than 3 minutes between two looks, or a restart.
- **Off**: both have been back inside the normal range (at or under the top tenth) for 10 minutes in a row. A reading above it starts the 10 minutes again.

## What it does

- Autopilot starts no new ticket, so no new Dev. Its idle line says "Not starting: low-load mode is on" with the numbers. Each Claude session holds about 350 MB, so fewer sessions is the way to ease the machine. A Dev you start by hand is not held.
- The relay's slow timers run at half their rate: the GitHub pass, the PR watch, the mechanic, the main CI check, the PM sort and the manager's watch. A timer wakes up twice as far apart. The new rate applies from the timer's next wait, so a timer already waiting finishes that wait first.
- Sessions that are working keep working. Nothing is stopped or killed.

It holds every start Autopilot makes, the ticket that fixes a red main included, as the server check does (host-load.md).

## Reviews

While the mode is on, no automatic review starts, a first review or a follow-up. The review waits as if its pipeline had not passed yet, and it starts by itself when the mode ends. The wait is not a failed try: it does not count toward the 3 tries after which a review goes to the person. A review you ask for with Get a review is not held.

## When it stays off

It never acts on a guess. The mode stays off, and the reason is said on the Room memory card of the Metrics page, while:

- the baseline of this machine is still learning (it needs 3 days),
- the machine key changed and the new baseline is still learning,
- the machine gives no pressure reading (a Mac has none),
- the setting **Low-load mode** (Settings, Autopilot, advanced) is off. It is on by default. Turning it off ends the mode at once.

If the mode is on and one of these becomes true, it goes off at once and says why.

## What you see

- #office says when the mode turns on or off, and why, with the pressure, the normal top tenth and the median.
- The Room memory card marks each time on its chart with an orange line (solid for on, dashed for off), and a line under it says whether the mode is on and why. The answer of `GET /metrics` has the same in `load.lowLoad` (`on`, `why`, `marks`).
- A restart keeps the state of the mode.
