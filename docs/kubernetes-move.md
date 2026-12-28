# Moving one live room from Docker Compose to k3s (same server)

Compose stays the supported way to run a room. This runbook is for the day the person decides to move one room to the Helm chart
(`docs/kubernetes.md`) on the same server. The decision is the person's: no session, the Lead included, does this move. The main office
is not moved by this ticket, and moving it needs its own ticket.

The move has a rehearsal that runs on a copy of the state and touches no live room: `bun relay/move-rehearsal.ts`. Run it first, read its
report, and move only when it says the state is the same.

## What moves

| Compose | k3s |
| --- | --- |
| volumes `state`, `repos`, `claude`, `building58`, `egress` | the claims of the same names |
| volume `postgres` | not copied as files: the data goes by dump and restore, so the server version and the files may differ |
| `.env` | the chart's `secret:` and `config:` values, in a file of your own outside git |
| the port on 127.0.0.1 | `kubectl port-forward svc/front` |

The room must use the Postgres store (`docs/postgres.md`) before this move. If it keeps its state in files, switch it first and check it, then
move. Do both on the same night only if you have a rehearsal of both.

## Rehearse

1. Copy the state to a scratch place on the server. The copy is the only thing the rehearsal reads. Stop the room first, so the copy is whole:

       docker compose stop front room
       docker run --rm -v <project>_state:/from:ro -v /srv/rehearsal:/to alpine sh -c 'mkdir -p /to/state && cp -a /from/. /to/state/'

   Do the same for `repos`, `claude`, `building58` and `egress`. Then `docker compose start room front`. Keep the stop short.
   The folder names under `/srv/rehearsal` are the volume names.
2. For the database, make two empty databases next to a copy of the room's, in a scratch Postgres (not the room's): one is the copy of the
   room's (restore a dump of it), one is `--target` (the k3s side), one is `--back` (the compose side).
3. Run it:

       bun relay/move-rehearsal.ts --volume state=/srv/rehearsal/state --volume repos=/srv/rehearsal/repos \
         --database <copy url> --target <empty url> --back <empty url>

   The rehearsal copies each volume to a k3s side and compares it with the source (the move), copies it on to a compose side and compares
   again (the way back). It dumps the database copy, restores it into `--target`, dumps that, restores it into `--back`, and compares each
   table by its row count and a digest of its rows. Every file or table that differs is printed with the step that found it, and the exit
   code is 1. It exits 0 only when nothing differs. It refuses a work folder or a database that is not new or empty. It does not compare
   owners: check them yourself in step 6 of the move (the room runs as user 1000).
4. Also rehearse the chart in a throwaway namespace (`helm install rehearsal ./deploy/k8s -n rehearsal --create-namespace -f my-room.yaml`)
   and run the copy steps below against it, with the copy of the state. Then `helm uninstall` and delete the claims.

## Move

Plan an hour with the room down. Check each step before the next.

1. **Stop the room.** `docker compose stop front room`. Leave `egress` and `postgres` up. Note the time.
2. **Back up.** Keep two copies before anything is moved, one a dump and one of the files, on a disk other than the room's:

       docker compose exec room bun relay/backup.ts dump
       docker compose cp postgres:/var/lib/postgresql/data /srv/backup/postgres-files   # only if you want the raw files too

   For each volume, a tar: `docker run --rm -v <project>_state:/from:ro -v /srv/backup:/to alpine tar -C /from --numeric-owner -cpf /to/state.tar .`
3. **Install the chart, and stop the room at once.** Install k3s as in `docs/kubernetes.md`, write the keys file, install, and scale the
   room and the front to zero:

       helm install room ./deploy/k8s -n myroom --create-namespace -f my-room.yaml
       kubectl -n myroom scale deploy/room deploy/front --replicas=0

   The chart has no value for zero replicas, and the room may start for a moment, since its init container waits only for Postgres.
   If it did, its first start imported an empty state into the chart's database. Step 5 empties that database first, so this costs nothing.
4. **Copy each volume** into its claim, with the tar of step 2. The room is down, so a pod that mounts the claim is the only writer:

       kubectl -n myroom run copy-state --image=alpine --restart=Never --overrides='{"spec":{"containers":[{"name":"copy","image":"alpine","command":["sleep","3600"],"volumeMounts":[{"name":"v","mountPath":"/to"}]}],"volumes":[{"name":"v","persistentVolumeClaim":{"claimName":"state"}}]}}'
       kubectl -n myroom wait --for=condition=Ready pod/copy-state
       kubectl -n myroom exec -i copy-state -- tar -C /to --numeric-owner -xpf - < /srv/backup/state.tar
       kubectl -n myroom delete pod copy-state

   Repeat for `repos`, `claude`, `building58` and `egress`. The pod for a claim runs by itself while the room is off, since each claim is for
   one pod. Copy `building58` last and only if you want the code the room has updated to. If you skip it, the pod starts the image's code.
5. **Dump and restore Postgres.** From the compose service into the chart's. Empty the chart's database first (it holds nothing of yours):

       kubectl -n myroom exec deploy/postgres -- psql -U building58 -d postgres -c 'DROP DATABASE building58' -c 'CREATE DATABASE building58 OWNER building58'

       docker compose exec -T postgres pg_dump -U building58 --format=custom --no-owner building58 > /srv/backup/building58.dump
       kubectl -n myroom exec -i deploy/postgres -- pg_restore -U building58 -d building58 --no-owner --exit-on-error --single-transaction < /srv/backup/building58.dump

   The restore runs in one transaction and stops at the first error, so a failure leaves the database empty. Fix the cause and run it again.
6. **Check owners and counts.** In the copy pod or the room's volumes, files are owned by 1000 (`ls -ln`). The file count of each claim is the
   count of the tar (`tar -tf state.tar | wc -l`).
7. **Start the chart.** `kubectl -n myroom scale deploy/room deploy/front --replicas=1`, then `kubectl -n myroom get pod -w` until both are `Ready`.
8. **Check.** Open the page with a port-forward (`docs/kubernetes.md`). The Board, Tasks, reviews and Autopilot's runs are as they were, a
   ticket made before the move is there, a Dev can start, and the relay log (`kubectl -n myroom logs deploy/room`) shows no import.
   Then stop and start the room once, as `docs/postgres.md` says, and look again.
9. **Leave compose stopped, not removed.** Do not run `docker compose down -v`. The volumes are your way back until you have run the room
   on k3s for as long as you decide.

## The way back

Use it if a check fails, or later, while the compose volumes still exist. What was saved on k3s after step 7 is in the k3s side only, so move
it back, not the old copy, unless you want to lose it.

1. Stop the room on k3s: `kubectl -n myroom scale deploy/room deploy/front --replicas=0`.
2. Dump the k3s database: `kubectl -n myroom exec deploy/postgres -- pg_dump -U building58 --format=custom --no-owner building58 > /srv/backup/back.dump`.
3. Empty the compose database (this deletes what is in it, so check step 2 of the move first), as step 3 of Restore in `docs/postgres.md`
   says, and restore the dump:

       docker compose exec postgres psql -U building58 -d postgres -c 'DROP DATABASE building58' -c 'CREATE DATABASE building58 OWNER building58'
       docker compose exec -T postgres pg_restore -U building58 -d building58 --no-owner --exit-on-error --single-transaction < /srv/backup/back.dump

4. Copy each volume back from its claim with `tar -cpf -` in a copy pod into the compose volume, the move's step 4 reversed.
5. `docker compose up -d`, and check as in step 8.
6. Leave the chart installed but at zero replicas, or `helm uninstall` it. The claims stay, with the state as it was at step 1 of this list.

If you have not yet started the room on k3s, the way back is shorter: nothing changed in compose. `docker compose start room front`.

The rehearsal tests the way back: its second half copies each volume from the k3s side to a compose side and restores the dump from the
k3s database into an empty compose database, then compares both with the source.

## What the rehearsal does not check

- The runbook's own commands: the rehearsal copies with the Node file copy, not with `tar` and `kubectl`, and a green report is not proof that those commands work. Run each on a copy, in a throwaway namespace (Rehearse step 4).
- Owners and the pod's own files: the copy pod's tar keeps owners (`--numeric-owner`), and a person checks them (step 6).
- The chart itself, the network boundary and the keys: `docs/kubernetes.md` and its tests.
- Time: the rehearsal says nothing about how long the room is down. Time the step 2 and step 5 commands on the copy.
