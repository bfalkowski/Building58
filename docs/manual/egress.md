# The egress limit

The room's HTTPS goes through the egress proxy (`relay/egress-proxy.ts`), which tunnels only the hosts in `relay/egress-hosts.json` on port 443. `EGRESS_MODE=enforce` is the default, in `compose.yaml` and in the proxy.

## What it stops

- A host off the list: the proxy answers 403, logs `refused <host>:443`, and the session gets one line, `Egress refused <host>:443: the host is not on the list in relay/egress-hosts.json. Ask the person to add it.`, as the status text and the body.
- Any port but 443, an address in place of a name, and a name that leads only to a private network (such as the metadata address). These are refused in both modes.
- Plain HTTP and SSH: the room has no route for them.

## What it does not stop

- A listed host can still carry data out: GitHub and npm are on the list. The limit lowers the risk and does not remove it.
- It does not make every tool show the line: a client may keep only "403" and drop the body. The refusal is always in Health and the log.
- It does not tell sessions apart: all of them share the container, so the line goes to whoever asked and Health counts the host, not the session.
- It does not fence files (part 3 of ticket 2284) or limit CPU and memory (part 1, `docs/manual/session-cgroups.md`).

## Health

The Uptime card of Metrics, Health, shows `Egress mode` and each host refused in the last 7 days with its count and last time (`health.egress` in the Metrics answer). In log mode the rows say `Would refuse`. The relay reads the proxy's log (`EGRESS_LOG`, and its `.1` file). Lines written before the proxy stamped dates have no date and are not counted.

## Fill the list

`bun relay/egress-refused.ts [log file] [days]` prints the hosts the log shows (7 days by default) that are not on the list. Add a name to `relay/egress-hosts.json` and rebuild the image (`docker compose up -d --build`); the proxy reads the list once at start. A restart of the container is the person's.

## The way back

The mode is the person's setting on the server, never the room's. To go back, set `EGRESS_MODE=log` in `.env` and run `docker compose up -d`: one step, and every host goes through again, logged as `would refuse`. Remove the line to enforce again.
