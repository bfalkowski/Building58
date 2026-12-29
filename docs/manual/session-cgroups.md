# A cgroup for each session

Setting **Put each session in its own cgroup** (`sessionCgroup`, `RELAY_SESSION_CGROUP`). Off by default. Code: `relay/session-cgroup.ts`, started by the session host (`relay/session-host.ts`).

## What it does

- Each session and every program it starts run in their own cgroup (v2 files, `<cgroup folder>/sessions/<id>`), with **Session memory limit** (`memory.max`) and **Session CPU weight** (`cpu.weight`).
- The relay, the session host and their programs sit in `<cgroup folder>/room` with the top CPU weight. All sessions together are capped (`cpu.max` on `sessions`) at the cores left after **Cores kept for the relay**, so no session can take that share. This was the stall of 2026-12-28 (2163).
- When a session ends or is stopped, the host kills the whole folder (`cgroup.kill`): a forked loop or a background server ends with it. When the host stops, it does the same for every session.
- A session that hits its memory limit is ended whole by the system (`memory.oom.group`). Its terminal says so, and its task gets a note with the limit.
- Health (Metrics, `health.cgroups`) lists each session's memory, its limit, its CPU seconds and the programs the system ended for memory.
- The relay reads each folder's files for this. Traces, transcripts and metrics are not in the cgroup and stay as they were.

## Turn it on, and back

The container must let the relay write its own cgroup folder. A container mounts `/sys/fs/cgroup` read only by default, so the person changes the Dockerfile or the compose file to make that folder writable for the relay's user, and a person merges that change. Nothing in this change does it. The room does not change it. Until then, with the setting on, a session starts as before and its terminal says: *This session runs with no cgroup limit: <why>*.

Turn it on only after `relay/test/session-cgroup.test.ts` passes on the real server (its last test is skipped where the folder is read only). The way back is one step: turn the setting off. Sessions that start afterwards get no folder. Folders of sessions already running end with those sessions. Leftover empty folders are removed when the next session starts.

A change of the setting applies to sessions that start after it. **Cores kept for the relay** is set when the first session starts after a container start, so changing it needs a new container start, and the person does that.

## What it stops

- A session, or a program it started, that takes the cores the relay needs, or all the memory of the container.
- A program that outlives its session.
- A session moving itself out of its folder or raising its limit: the folder belongs to the relay's user, and a session runs as the session user.

## What it does not stop

- Reading the state folder or the shared tokens (the file and key fences, parts 3 and 4 of epic 2284).
- Network use (the network fence, part 2).
- Disk use, the number of processes, and a program that uses its whole share for as long as it likes.
- A session on a computer with no cgroup v2 (a Mac), where the setting does nothing.
