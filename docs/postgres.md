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

## Keys

The relay takes `RELAY_DATABASE_URL` and `POSTGRES_PASSWORD` out of every session's environment, so no Dev, reviewer, PM or Lead can
reach the database. The secret check (`.githooks/check-secrets.js`) stops a commit that adds either.

To run the store's test against a real server, set `TEST_POSTGRES_URL` (CI does).
