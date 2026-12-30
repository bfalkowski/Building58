# A container for each session (epic 2284, part 5a)

Design only. No code, setting or route is added by this note. The build is part 5b (ticket 2300), and it does not start until the person has read this note and chosen among the open choices at the end.

## Why

On 2026-12-28 Devs' test relays shared the 8 cores with the real relay and it stalled (2163). Every session still runs in the room's one container, as a different user, so it can reach what that container holds: the state folder through any bug in a fence, the shared tokens in the container's environment, the network of the room, and the same CPU and memory pool.

The other parts of the epic fence one thing each inside that one container:

| Part | Fence | State on main (2026-12-29) |
| --- | --- | --- |
| 1 (2296) | a cgroup for each session, with CPU and memory limits (`relay/session-cgroup.ts`) | merged, off by default. Its test on the real server is 2326 (part 1b), not run yet |
| 2 (2297) | egress log read, allow list filled, enforce the default (`relay/egress-proxy.ts`) | in review |
| 3 (2298) | Claude Code's own sandbox on sessions | ready |
| 4 (2302) | no App key, relay key, database address or Jira token in a session | ready |
| 5 (2299, 2300) | this note, then the container | this note |
| 6 (2301) | a fault test for each fence on the real server | ready |

A container is the one fence that holds all of these at once, and it is the shape the room already has on Kubernetes (`docs/kubernetes.md`). It is also the most work and the most to get wrong, so this note says what it costs before anything is built.

Checked against main and the open tickets: no ticket or code builds a container for each session. The Kubernetes tickets 1959 to 1963 are done and run the room, not its sessions. 1705 (nice) is rejected, and `relay/priority.ts` still runs a Dev's `claude` under `nice`. Nice and cgroup weight stay as they are inside a session container. The epic ticket 2284 is rejected, and its parts carry on as their own tickets.

## What happens, step by step

1. The relay asks the session host (`relay/session-host.ts`) to start a session, as today, over `relay/host-link.ts`. With the setting off, nothing below happens and the session starts as it does now. That is the way back: turn the setting off, and the next session starts as before. Containers already running end with their sessions.
2. With the setting on, the host starts one container from the room image (the same image, same tag as the room's own, so the tools and the browser libraries match). One container for one session, named by the session's id.
3. What the container holds:
   - the session's checkout (the Dev's worktree, or the repo for the Lead), mounted read-write at the same path it has now, so paths in tickets, traces and git output stay true;
   - the session's own seat folder (settings, hooks, the files `relay/session-user.ts` calls shared);
   - a tmpfs `/tmp`, a read-only root, `cap_drop: ALL`, `no-new-privileges`, no `docker.sock`;
   - **no state folder** (`/home/node/.office-world` apart from the checkouts), no `.claude` of the relay, no `.env`, and none of the relay's tokens. The session's own token is passed in its environment, and that token is the only key it holds.
4. The network: the container joins its own network, with its own name, whose only route is the egress proxy (`HTTPS_PROXY=http://egress:3128`, `NODE_USE_ENV_PROXY=1`, the same variables the room has). The relay's port is reached through the one address the hooks and the ticket tool need, and nothing else inside the room's network is reachable. So the proxy sees each session by name and the egress log can say which session asked for which host. That answers part 2's question of who a refused line belongs to.
5. Limits: the part 1 values (`Session memory limit`, `Session CPU weight`, and **Cores kept for the relay**) become the container's `--memory`, `--cpu-shares` and `--cpus`, and `--pids-limit` is added, which part 1 could not do. The container's cgroup is the session's cgroup, so `relay/session-cgroup.ts` has less to do: it reads the numbers for Health and no longer needs a writable `/sys/fs/cgroup` in the room. That removes the compose change part 1 asks the person for.
6. The session host protocol reaches into the container. The pty holder (`relay/pty-holder.py`) runs inside the container, listening on a socket in a folder that is mounted from the host's private folder, so `relay/host-link.ts` and the handoff in `relay/session-host.ts` see the same frames as today. A relay restart or an Update handoff still ends no session: the container outlives the host, and the host finds it again by name.
7. When the session ends, the host stops the container and removes it (`--rm`), and removes its network. A container with no live session found at start is removed too. This replaces `cgroup.kill` for the container case.
8. Traces, transcripts and metrics stay readable by the relay. The session writes them into its checkout or a folder mounted from the relay's side that the session can write and the relay can read, never the other way round (the relay writes files for sessions only into the shared folder, read-only to the session). Health reads the container's cgroup files from the host side.

## What it stops, and what it does not

Stops: reading the state folder and the shared tokens; sharing CPU and memory with the relay (with part 1's limits, now by the container); seeing another session's checkout, processes or sockets; a program that outlives its session; reaching any host except through the proxy by its own name.

Does not stop: a bug in the container runtime itself; what a session does with its own checkout and the one token it holds; the allow list's hosts (part 2); a session that uses its whole share for as long as it likes. `docs/manual` gets a page for this when 5b builds it, written to these two lists, with the setting's name, the way back and the test that must pass first.

## The rules 5b must keep

- Off by a setting until its test on the real server passes. The test starts a real container on the real server, checks it cannot read the state folder, cannot reach a host off the list, is held to its memory limit, and is gone after the session ends.
- One step back: the setting off. No code path keeps a session in a container when it is off.
- No change that needs a container restart goes live without the person, and only the person merges a Dockerfile or compose change. 5b writes such a change, names the command and waits.
- A fence is never weakened to make a test pass. If a test cannot pass, 5b names the command and asks.

## The cost

### Measured

Taken from inside the room's container on the real server on 2026-12-29 (8 cores, AMD EPYC-Rome, 15.6 GB, container limit 12 GB, 7 CPUs by `cpu.max`):

| What | Figure |
| --- | --- |
| a session's `claude` process (17 running at once) | about 340 MB on average, 436 MB the largest, by resident memory |
| the relay (`server.ts`) | about 225 MB |
| the session host | about 47 MB |
| the egress forwarder | about 56 MB |

Memory of the program itself does not change in a container: it is the same `claude` with the same working set, so a session that costs about 340 MB still does. What a container adds is its own small cost (the runtime's shim, its network namespace, a tmpfs) and the time to make it.

### Not measured

The start time of a container and the memory the runtime adds for each one were not measured. This session has no container runtime: there is no `docker`, `podman` or `kubectl` on its path and no `/var/run/docker.sock`, and it must not be given one, since that would be a way out of every fence. No figure is guessed here.

The person (or a session the person allows) can measure it on the real server with these commands, which start only a throwaway container and change nothing of the room:

    IMG=$(docker inspect --format '{{.Config.Image}}' $(docker compose ps -q room))
    # start time, ten runs, the image's own entrypoint skipped
    for i in 1 2 3 4 5 6 7 8 9 10; do /usr/bin/time -f %e docker run --rm --network none --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges --entrypoint /bin/true "$IMG"; done
    # the same with the proxy network, to see what the network adds
    docker network create --internal probe-net
    for i in 1 2 3 4 5; do /usr/bin/time -f %e docker run --rm --network probe-net --entrypoint /bin/true "$IMG"; done
    # memory of an idle container, and of a container running claude --version
    docker run -d --name probe --memory 1g --entrypoint sleep "$IMG" 300
    docker stats --no-stream --format '{{.MemUsage}}' probe; docker rm -f probe; docker network rm probe-net

The 5b ticket should paste those figures into this note before it builds.

Measured by the watch on the real server on 2026-12-29 with these commands (the room image, throwaway containers): start time 0.23 to 0.38 s with no network (8 runs), 0.31 to 0.36 s with its own network (5 runs); memory of an idle container 412 KiB. A container is cheap next to a session's 340 MB.

## How it maps to Kubernetes

One session is one pod, created by the host in the room's namespace through the Kubernetes API (a ServiceAccount allowed to create and delete pods named `session-<id>` and nothing else).

| Container design | Pod |
| --- | --- |
| room image | the same image digest the room's pod runs |
| checkout mounted | a PersistentVolumeClaim (the chart's `repos` claim, with a `subPath` for the checkout) |
| no state folder | the `state` claim is not mounted. No ConfigMap or Secret of the room is mounted either |
| its own network name behind the egress proxy | the pod's own labels, and a NetworkPolicy that lets it reach only the egress service and the relay's port, and the session's name appears in the proxy's log by pod IP |
| `--memory`, `--cpus`, `--cpu-shares` | `resources.limits` and `requests` (requests equal to limits for a Guaranteed class, so the kubelet's CPU weight is the cgroup weight) |
| `--pids-limit` | the kubelet's `pod-max-pids` (`docs/kubernetes.md`), which is the same for each pod |
| `cap_drop`, `no-new-privileges`, read-only root, tmpfs | `securityContext`, `readOnlyRootFilesystem`, an `emptyDir` with `medium: Memory` |
| removed when the session ends | the host deletes the pod. A `ttlSecondsAfterFinished` does not apply to a bare pod, so a sweep at start removes pods whose session is gone |
| the host's socket for the pty holder | the pty holder listens on TCP in the pod, and a NetworkPolicy lets only the room's pod connect. Needs one change to the host protocol (below) |

The two designs share one session-start interface in the host, with two drivers (`docker` and `kubernetes`), chosen by the same setting's value. Compose stays the supported way to run a room.

## Open choices

1. **How the host starts a container.** (a) The room's container gets the container runtime's socket. This gives the session host the power to start any container with any mount, which undoes every fence, so **not recommended**. (b) A small start helper on the host side of the room's boundary, with its own socket, that accepts only `start <id>`, `stop <id>`, with the image, mounts and limits fixed by its own config and never by the request. **Recommended**, since the relay can then ask for nothing but a session container. It needs a new compose service, which only the person merges. (c) Rootless Podman inside the room's container: no helper, but nested containers need user namespaces and a writable cgroup, which the room's `cap_drop` forbids today.
2. **Where the pty holder lives.** (a) Inside the session container, with a socket mounted from the host (recommended, no protocol change on Compose). (b) In the host, with the container only running `claude`. This keeps today's holder but gives up a clean end when the container is gone, and the holder's folder would be shared with the session.
3. **Which network, on Compose.** (a) One network for each session, joined to the proxy (recommended: it gives the proxy a name for each session, and costs a bridge for each one). (b) One shared sessions network, with the proxy telling sessions apart by token. Cheaper, but a session can see another's traffic.
4. **Order against the other parts.** Build 5b after the part 1b test (2326) and part 2 pass on the real server, so the container's limits and network use values the person has already seen working. Part 4 (2302) can run at the same time: a container with no state folder only helps if the session also holds no relay key. The person declined making this note wait for part 4, and the build need not wait for it either, but the setting should stay off until part 4 is merged.
5. **Scope of the first build.** Devs only first (recommended), since they are the ones whose tests stalled the relay on 2026-12-28. Reviewers next. The Lead, the manager and the security officer stay as they are until the Devs have run for a week with the setting on.

Recommended: 1(b), 2(a), 3(a), 4 as written, 5 as written.

## Decision (2026-12-29)

The person took all five recommended choices: 1(b), 2(a), 3(a), 4 as written (the setting stays off until 2302 is merged, and the cgroup test 2326 is covered by the limits test of the build) and 5 as written. The build is ticket 2300, behind the setting Run each Dev session in its own container; its page is `docs/manual/session-containers.md`.

## What 5b must do before it builds

- Paste the measured start time and memory (the commands above) into this note.
- Add `relay/api-routes.json` rows and a setting only for the new setting, and a `docs/manual/session-containers.md` page.
- Name the compose change and the helper's image to the person, and wait.

## Change after part 5b (ticket 2400)

Choice 1b said the request never sets the image, mounts or limits. Part 5b let it name the command, the environment and limits up to ceilings that were no limit. Now: the helper owns the limits (`HELPER_MEMORY_MB`, `HELPER_CPUS`, `HELPER_CPU_WEIGHT`, a request may ask for less); it builds the command itself (`nice`, then `claude`), and a request gives only `--resume` or `--session-id`, `--model`, `--append-system-prompt` and `--settings`; the environment is an allow list of names. A worktree's repo is mounted as its `.git` folder only. Claude Code's folder is still mounted whole (read and write): its sign-in, settings and plugins share it with every session's transcripts, and a mount of only its own project folder needs a run on the real server.
