# Switching the room to Postgres

The room keeps its state in files by default. It can keep it in PostgreSQL instead (the Postgres store, `relay/store-postgres.ts`). The
switch, called the cutover, is the person's: no session, the Lead included, does it, and nothing switches by itself.

## Before you switch

1. Stop the room and keep a copy of the state folder. The first start with Postgres imports the files and leaves them where they are, as a
   backup, so a switch back gives the state as it was at the import (not what was saved in Postgres after it).
2. In `.env`, set a password and the connection string. Both are keys. Never put them in a commit, a brief, a ticket or a chat post:

       POSTGRES_PASSWORD=<a long random password>
       RELAY_STORE=postgres
       RELAY_DATABASE_URL=postgres://building58:<the same password>@postgres:5432/building58

3. Start with the Postgres service: `docker compose --profile postgres up -d`. The service is on the inside network only, publishes no
   port, keeps its data in its own volume (`postgres`), and the room waits for its health check.

## Check it

Start a ticket and run it to its merge, stop and start the room, and look: the Board, Tasks, reviews and Autopilot's runs are as they
were, and a ticket made before the restart is still there.

## Switch back

Remove `RELAY_STORE` (or set it to `files`) and restart. The relay never falls back by itself: if Postgres cannot be reached, the start
stops and says so, so two stores do not take turns and fork the state.

## Backup

With the Postgres store the relay dumps the database (`pg_dump`, custom format) when it starts if the last dump is more than 24 hours old,
and then checks each hour. The dumps go to the `backups` folder in the state volume, or to the folder `RELAY_BACKUP_DIR` names in `.env`
(a folder in the room's container; mount a volume there to keep it on another disk). A dump is named `building58-<UTC date>-<time>.dump`,
mode 0600, and a dump older than 14 days is removed after a good one. The password goes to `pg_dump` in its environment only: it is never in a
command line, a log line or a file name. `backups/last-backup.json` says when the last try ran, and whether it worked. A failed dump is
logged ("The database backup failed") and the earlier dumps stay. At start the relay runs `pg_dump --version` and asks the server for its major version. If pg_dump is missing or older than the server, the log has one line, Health shows the backup red, and Needs you has a high item "No database backup can be made". A backup that never worked, or whose newest dump is older than 36 hours, shows on Needs you and sends the push once a day. The image gets pg_dump from `postgresql-client-17` in the Dockerfile; the relay updates its code from git but not its image, so `docker/image-needs.json` names the smallest image version the code needs, and an older image gives a Needs you item "Pull a new image" (`relay/image-need.ts`). To dump by hand: `docker compose exec room bun relay/backup.ts dump`.

Copy the folder off the machine as well: a dump in the state volume survives a lost database volume, not a lost disk.

## Restore

A restore loads a dump into an empty database. It runs in one transaction and stops at the first error, so a database that holds tables
is refused and left as it was. The state files in the state folder are only the backup from the import, so a restore from a dump is how you
get back what was saved after it.

1. Pick the dump: `docker compose exec room ls -l /home/node/.office-world/backups`.
2. Stop the room: `docker compose stop front room`. The Postgres service stays up.
3. Make the database empty (this deletes what is in it, so check step 1 first). The command talks to the server inside its own container, so it
   needs no password:

       docker compose exec postgres psql -U building58 -d postgres -c 'DROP DATABASE building58' -c 'CREATE DATABASE building58 OWNER building58'

4. Restore the dump (replace the file name). This starts no relay; it only runs the restore with the room's `.env`:

       docker compose run --rm --no-deps --entrypoint bun room /home/node/building58/relay/backup.ts restore /home/node/.office-world/backups/building58-YYYYMMDD-HHMMSS.dump

   It prints `Restored <file>.` or the reason it stopped.
5. Start again: `docker compose up -d`. Look at the Board, Tasks and Autopilot's runs. The relay opens the restored database; it imports
   nothing, since the restored database holds the mark of the first import.
6. If the dump is from a room with the same state but you also kept a newer copy of the files, do not copy them back: the database is the
   record.

The restore test (`relay/test/backup-real.test.ts`) seeds a database, dumps it, restores it into an empty one, opens the store on it and
compares every state file and log. It runs only where `TEST_POSTGRES_URL` is set and `pg_dump` and `pg_restore` 17 are installed. CI does not
run it yet: it skips there until the workflow installs the client tools (the step is waiting for the person to push it, see PR 1981).

## Where to read the state now

The state files in the state folder are not kept current on a Postgres room: after the import they are the backup, and the database is the
record. Read through the API (the room page, or `GET /channels/<channel>/tasks`, `/checkouts` and `/tickets`, with `RELAY_KEY`), never the
folder. `bun relay/worktrees.ts` and `bun relay/move-tickets.ts` ask the running relay (`RELAY_URL`, default `http://localhost:8787`, with
`RELAY_KEY`; `CHANNEL` naming every channel for the first, a comma between) and stop with a line that says so when it does not answer. `relay/test/state-file-readers.test.ts` fails
when a doc under `docs/` (other than this one and the constitution) or a script under `relay/` names a state file.

## Keys

The relay takes `RELAY_DATABASE_URL` and `POSTGRES_PASSWORD` out of every session's environment, so no Dev, reviewer, PM or Lead can
reach the database. The secret check (`.githooks/check-secrets.js`) stops a commit that adds either.

To run the store's test against a real server, set `TEST_POSTGRES_URL` (CI does).
