# The manager's pause: past pauses and the retro

The manager may pause the room while the person allows it (**Let the manager pause the room**). Each such pause is an incident in the room's incidents record (`relay/incidents.ts`; read it through the room page or the API, not the state folder, which a Postgres room does not keep current). After the person resumes, Needs you asks "Was this pause needed?" and keeps the answer as the person's verdict.

## Commands (the manager's session)

- `bun relay/ticket.ts incidents pauses`: the last 20 pauses, newest first. Each has an id (the pause's start in ms), the reason, the evidence, the person's verdict, the manager's retro, and what counts. A last line says how many judged pauses were needed.
- `bun relay/ticket.ts retro pause ID --needed yes|no|partly --why 'one line'`: the manager's retro on a pause the person has resumed. A second retro replaces the first.
- `bun relay/ticket.ts pause --why '...'`: once any pause exists, the `--why` must mention the past pauses (for example "past pauses: 2 of 3 judged needed"). Otherwise the relay answers 400 `past_pauses`. The first pause needs no mention.

## What counts

The retro is kept in its own field and never replaces the person's answer. The count uses the person's verdict when there is one, else the retro. Only `yes` counts as needed.

## The push

The ntfy message for a manager pause ends with "This is its first pause." or "Of its N past pauses, M were judged needed."

## The routes

`GET /pause/past` (the person and the manager) and `POST /pause/retro` (the manager only), in `relay/api-routes.json`. The manager's token reaches no other new route (`relay/token-routes.ts`, `relay/test/manager-token.test.ts`). The tests are `relay/test/pause-retro.test.ts`.

## The Metrics card

On the Health floor of Metrics, the card "Pauses by the manager" shows the manager's pauses by month (UTC, by the month the pause started). Each row counts the pauses, how many were judged yes, partly, no, or have no answer yet, and the time the room was paused. A last row adds up all months. The verdict is the person's answer, else the manager's retro. A pause still on counts as a pause with no answer and adds no time. The card reads the 90 days of incidents the relay keeps, and its info text has the four parts. The plan is `relay/pause-months-plan.ts` and the tests are `relay/test/pause-months.test.ts`.
