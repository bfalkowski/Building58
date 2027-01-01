# A container for each session

Setting **Run each Dev session in its own container** (`sessionContainer`, `RELAY_SESSION_CONTAINER`). Off by default. Design: `docs/design/session-containers.md` (epic 2284, part 5). Code: `relay/session-container.ts` (the relay's side), `relay/session-helper.ts` (the start helper), `relay/session-host.ts` (the session host).

## What it does

- Each Dev session runs in its own container, made from the room's own image, with its checkout (read and write, at the path it has now), the repo behind a worktree, Claude Code's folder, the Building58 folder and the shared folder (both read only).
- The container has no state folder, no `.env`, no docker socket, and none of the relay's keys. Its one token is the session's own.
- The root is read only, `/tmp` and the session's home are memory, every capability is dropped but the two the pty holder needs to hand the session its user, and no program can gain more (`no-new-privileges`).
- It has its own network with no route out. The egress proxy and the room are the only hosts on it, so a session reaches the proxy (its refused-host log names the network) and the relay's forwarder, nothing else.
- It has the **Session memory limit** (memory and swap), the **Session CPU weight** and, as its cores, all but **Cores kept for the relay**, and a limit on processes.
- The pty holder runs inside the container, so a relay restart or an Update ends no session. The container outlives the host and the host finds it again by its holder's socket.
- When the session ends, the host stops the container and removes its network. At start the host removes any session container left over.
- Traces, transcripts and metrics stay readable by the relay: Claude Code's folder is the same volume the relay reads.

## Turn it on, and back

This part needs the person, three times.
1. A person merges the compose change (`compose.yaml`): the `sessions` service (the start helper, in the `sessions` profile), three new volumes and two variables on the room. Then `docker compose --profile sessions up -d` starts the helper and recreates the room. The helper holds the container runtime's socket, which is as strong as root on the host. It accepts only `start`, `stop` and `sweep`, and the image, mounts, user, network, program and limits are fixed by the helper (`relay/session-helper.ts`). A request names its session, its checkout, the arguments of `claude` (the session id to start or resume, `--model`, `--append-system-prompt`, `--settings`), environment names from an allow list, and limits it may ask to lower. A request with a command, another flag or another environment name is refused or has the name dropped. The limits are the helper's own: set `HELPER_MEMORY_MB`, `HELPER_CPUS` and `HELPER_CPU_WEIGHT` in the environment of the `sessions` service (unset, it takes half this computer's memory, all but one core and weight 100). A request is held to them whatever it asks. It has no network and no token. Its socket is mode 0600, owned by the relay's user, so a session cannot open it.
2. On the real server, in the room's container, run the test: start the helper with `HELPER_CLAUDE=/opt/building58/relay/test/container-probe.sh` (a stand-in for `claude`, since a request has no command), then `REAL_CONTAINER_PROBE=1 REAL_CONTAINER_CWD=<a checkout under the worktrees or repos folder> bun relay/test/run.js relay/test/session-container-real.test.ts`. It starts real sessions and checks the list below. Do not turn the setting on before it passes.
3. Turn the setting on, and not before ticket 2302 (no relay key, database address or Jira token in a session) is merged. It applies to sessions that start after.

With the setting on and no helper, a Dev session does not start and says why. It never runs outside a container. A host from before this change refuses the same way.

The way back is one step: turn the setting off. Dev sessions start as before. Containers already running end with their sessions. To also take the helper down: `docker compose --profile sessions stop sessions`.

The first build is for Devs only. Reviewers come next, and the Lead, the manager and the security officer stay as they are until the Devs have run for a week with it on.

## What the test checks

From inside a session: its checkout is there, the state folder is not, none of the relay's keys are in its environment, the root is read only, a direct request to the internet fails, a host off the list is refused, and its memory limit is the setting's. A second session takes more memory than its limit and is ended. After both end, a sweep finds no container and no network to remove.

## What it stops

- Reading the state folder, the relay's `.env` and the relay's tokens through a bug in a file fence.
- Sharing CPU and memory with the relay: each container has its own limit.
- Seeing another session's checkout, processes or sockets.
- A program that outlives its session.
- Reaching any host but through the proxy.

## What it does not stop

- A bug in the container runtime itself.
- What a session does with its own checkout and the one token it holds.
- The allow list's hosts (`docs/manual/egress.md`).
- Claude Code's folder, which holds the sign-in and every session's transcripts, which is mounted read and write in every session container, so a session can read them. A narrower mount (only its own project folder) cannot be shown to work without the real server, so it has its own ticket. The repo behind a worktree is mounted as its `.git` folder only, so the repo's files and other checkouts are not there (their metadata under `.git/worktrees` is).
- A session that uses its whole share for as long as it likes.
- A session ended for memory is ended whole, but its terminal does not yet say so, and its task gets no memory note (the cgroup setting's does).
- Any key in the session's environment (ticket 2302). Jobs of a session (`relay/jobs.ts`) are not watched in a container.
