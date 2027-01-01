# Fault tests for each fence

Part 6 of epic 2284 (a sandbox for each session). Test: `relay/test/session-fence-faults.test.ts`. It needs the real server, so it is skipped everywhere else, and **none of the epic's settings** (**Run each Dev session in its own container**, **Put each session in its own cgroup**, **Sandbox each session's shell commands**) is turned on until it passes there.

## Run it

On the real server, with the start helper up (`docker compose --profile sessions up -d`), in the room's container: set `REAL_CONTAINER_CWD` to a checkout under the worktrees or repos folder, `REAL_CONTAINER_PROBE=1`, start the helper with `HELPER_CLAUDE=/opt/building58/relay/test/container-probe.sh`, then `bun test relay/test/session-fence-faults.test.ts`.

## What each test checks, and its working twin

| Fault | Must be refused or ended | Twin that must work |
| --- | --- | --- |
| A session forks eight CPU loops | They are held to the container's CPU limit (one core), so the relay's cores are not theirs. When the session ends, a sweep finds no container and no network: the loops died with it | The session's own command runs and finishes |
| A session calls a host off the list, or reaches out directly | `https://example.net` is refused (403 or no answer), a request that skips the proxy fails | `https://example.org`, on the list, answers through the proxy |
| A session reads the state folder, the relay's `.env` or another checkout | None of them is there | Its own checkout is read and written |

## What it stops, and what it does not

It stops nothing by itself: it proves the fences of parts 2 to 5 hold on the real server. A fence is never widened to make a test pass: a failing test names the command and the person decides. It does not run a ticket from Ready to merged: that is a hand check on the real server with all settings on, and the person confirms no Dev step was added.

## The way back

Turn the settings off, one step each. The test changes nothing in the room and removes its own probe file.
