# Jam kinds

A jam kind says whether the cause of one kind of jam is fixed. Two views show it.

## Settings, Advanced, Jam kinds

The list has one row for every jam kind. A row shows:

- the status: `fixed`, `fixed-not-live`, `handled`, `by-design` or `open`
- the ticket and the PR that fixed it
- the commit the fix needs
- when the status was set

To change a kind, pick a status, fill in the ticket, the PR or the commit, and press Save. Save sends
`POST /jams/kinds`. The list then reads the relay again, so what you see is what the relay kept, and it is
the same after you reload the page. If the relay refuses (for example `fixed-not-live` with no commit), the
message shows above the list and nothing changes.

A kind nobody has marked is `open`. `fixed-not-live` turns `fixed` by itself once the relay runs the commit.

## Metrics, Jams that came back

The card is on the Trouble floor in the Lobby look, and in the grid in the Plain look. It lists each jam in the
chosen range that is flagged as came back, with the kind, the ticket or PR and when. A jam is flagged when its
kind was `fixed` at the time: the fix did not hold. A jam of a kind that is `open`, `handled`, `by-design` or
`fixed-not-live` is not flagged, so it is not listed. The Table button shows the same rows with the ticket and
the PR in their own columns.
