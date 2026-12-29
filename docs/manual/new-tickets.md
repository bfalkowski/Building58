# New tickets per merged PR

The Metrics card "New tickets per merged PR" counts each ticket a session files, by role: Dev, reviewer, PM and manager. It sets the total against the PRs merged in the same range, so a rise means sessions file more work for each PR they ship.

- A Dev or a reviewer files a proposal to the PM. It counts once, when the session proposes it. The PM filing it later is not a second ticket, and the same proposal sent again is not counted again.
- The PM and the manager file direct, and count when they file.
- A Lead's ticket is not counted, so the roles add up to the total.
- A ticket you file is not counted, and nor is one the relay files itself.
- A note on a ticket is not a new ticket. A proposal the PM drops still counts once, when it was proposed.
