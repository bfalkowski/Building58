# The big red button

A big red button stands on a round pedestal in the manager's office on the executive floor. It is a second
face for the room's Pause (`relay/pause.ts`). It never pauses on its own.

## What it shows

- It is dull red while the room runs.
- It glows red, with a soft light, while the room is paused, whoever paused it: the person, the manager, a
  usage limit or a sign-in failure.
- Hover it with the mouse to read who paused the room, when, and why. It is the same text as the banner.

## When the manager pauses

When the manager pauses the room (`bun relay/ticket.ts pause --why "reason"`), the manager figure on the
page leaves what it is doing, walks to the pedestal and presses the button. The cap sinks and springs back,
and then the glow starts. If the page was opened while the room was already paused, the button is lit and
nobody walks.

## Clicking it

Click the button on the page and it opens the same choice as the Pause bar: Pause, Pause now, and a time
to pause until. While the room is paused, it shows the reason and Resume. One click never pauses by itself.
The page shows the times of the reason in your browser's time zone. The relay's own lines (the Lead's idle line and the console) say UTC.

## Where it stands

The pedestal is a solid rectangle in the office. It is clear of the door, the desk and the paths between
the spots in the office. `window.run.button()` reports its place, whether it is lit, and the rectangles
the test (`relay/test/browser/big-red-button.test.ts`) checks.

## Model prices

A model id matches a row of the price table by its name, with an optional date or `[1m]` tail. A new minor version
such as `claude-fable-5-2` does not match `claude-fable-5`: it is priced at the dearest model of its family and
marked as a guess until its row is added, in the Metrics figures, in a seat's cost and in the models a desk profile may name. In the cache hit rate and biggest sessions cards, a session's subagents
count under that session.
