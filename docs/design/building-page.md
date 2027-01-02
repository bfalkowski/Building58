# A building page: one signed-in page reads the state of every room (ticket 2487)

Design only. No code, route, setting or change to the constitution is made by this note. The words proposed for article 7 are text here, and only a person changes that file. The build is the ticket at the end, and it does not start until the person has read this note and chosen a way.

## Why

The roadmap on building58.ai lists "A building page": the person signs in and sees every room, wherever it runs, with its state (running, waiting on you, or stopped), also from a phone, and opens only the room that needs them.

Three rules stop it today:

- `GET /channels/{channel}/needs-you` answers only the room page on this computer (`relay/needs-you.ts`, `relay/local-only.ts`).
- Article 7 says a tunnel gets 403, even with the key.
- Remote mode (`relay/cf-access.ts`, off unless `RELAY_REMOTE=1`) lets in one person by email. With `RELAY_REMOTE_FULL=1` a request that passed Cloudflare Access counts as local. A page that reads rooms from a server is a program. It has no email and is refused. That is correct today, and it stays correct unless the person changes it.

## Recommendation

**Each room sends its state out to the page. The room opens no new way in.** Point 1 compares the two ways. The rest of the note builds on the push way.

## 1. Who asks whom

| | Page reads each room (pull) | Each room sends its state (push) |
| --- | --- | --- |
| New way into a room | Yes. The room needs a route that answers a program from another computer, through a tunnel or a port. | None. The room makes one outbound HTTPS request. Every inbound rule stays as it is. |
| What a mistake in the page can do | Reach a room, if its check on the caller is wrong. | Nothing in a room. The page holds no way to call one. |
| Needs the room to be reachable | Yes: a tunnel or Cloudflare Access per room, on every computer. A laptop asleep looks like an error. | No. A room behind a home router works. |
| "Stopped" | Cannot tell a stopped room from a tunnel that is down. | A room that sends nothing for 3 intervals is stopped. One rule, one meaning. |
| Secret the room keeps | A service credential the page must be allowed to present. | A write-only publish token for the page. It reads nothing and opens nothing. |
| Fits remote mode | Needs the room to accept a service token beside the one owner email (changes `relay/cf-access.ts`). | Independent of remote mode. |
| Cost | A new authenticated read route per room, and article 7 changes. | A sender in the relay and a setting, off by default. |

Push wins because the worst case of a wrong page is a wrong picture, never an open room. Its cost is that the state is as old as the last send (60 seconds), and that "stopped" is inferred from silence. Both are fine for "which room needs me".

## 2. What leaves the room

The fewest facts that give the three states. One JSON object, built by one pure function from what the relay already holds (the list `relay/needs-you-plan.ts` builds, `severityOf`):

| Field | Meaning |
| --- | --- |
| `room` | The room's id: a random id made once, kept in the state folder. Not the repo name, not the path. |
| `sent` | Time of the send (ISO, UTC). |
| `every` | Seconds between sends, so the page knows when silence means stopped. |
| `up` | `true` while the relay runs. A relay that is shutting down sends `false` once. |
| `needs` | The count of open Needs you items. |
| `worst` | `high`, `normal`, `low`, or `none`, from `severityOf`. |
| `label` | A name the person gave the room in Settings, at most 40 characters, through `oneLine`. Empty by default; the page then shows the room id. |

The page derives the state: stopped (no send for 3 times `every`, or `up` false), waiting on you (`needs` above 0), running (otherwise).

**The words of an item do not leave.** Item titles, ticket titles, PR titles, repo names, paths, branches and session names can hold private code or a key. Count and worst severity are enough to decide which room to open. The person then opens that room the usual way, where the words are. If the person later wants more, that is a new decision with its own spec. The send function takes only the fields above, so a new field is a code change a reviewer sees, not a setting.

## 3. The sign-in of the program

In the push way the page holds no sign-in to a room. Two credentials exist:

- **The room's publish token.** One random 32-byte token per room, made by the page when the person adds the room (the person pastes it into the room's Settings once, or the page shows a command to run). The room keeps it in its state folder like other secrets (never in a brief, a log, a URL or a ticket). The page stores only its hash. It can do one thing: `POST` a state object to `/rooms/<room>/state` on the page. It cannot read a state, list rooms, or reach any room.
- **The person's sign-in to the page.** The page's own concern (email and second factor, or Cloudflare Access on the page). It reads states and never writes one.

What the page can reach: nothing in a room. What a room can reach: one write on the page, for its own id.

**Turn it off.** Three ways, each enough alone: (a) the person sets **Send state to the building page** off in the room's Settings (off by default, set only by the person; only the person turns it on); (b) the person deletes the room on the page, which drops the token hash, so the next send gets 401 and the room stops sending after its retry limit; (c) the person removes the token from the room's state folder. The manager, the Lead and every other session cannot turn it on or change the address.

**It never holds the relay key.** The publish token is a different secret from the relay key, and no code path puts one in the other's place. The page never receives the relay key, and the room never sends it (test below).

## 4. Two locks

A mistake in the page must not open a room. Two checks in the room, and a third in the page:

1. **There is no inbound route.** The state send is an outbound request. Every route the room has still answers through `localOnly` (`relay/local-only.ts`), so the page, a tunnel or another site gets 403 on each of them. `relay/test/state-beacon.test.ts` lists every route and shows none accepts the publish token.
2. **The payload is closed.** The room builds the object from a fixed list of fields (point 2). A mistake in the page cannot ask for more, because the page asks for nothing. A mistake in the room's code that adds a field fails a test that compares the keys to the list.
3. **In the page: the token is scoped to one room id.** A token for room A written to `/rooms/B/state` gets 403. This is the page's check, and it is named here so the build ticket for the page repo has it.

Should the person choose the pull way instead, the two locks in the room would be: the route checks a Cloudflare Access service token (audience and signature, as `relay/cf-access.ts` does for the owner's email), and the route answers `GET` only and reads only the payload of point 2.

## 5. Article 7

Today's words: "The terminal, the Board, Tasks and checkouts answer only the room page on this computer. A tunnel, another site or another computer gets 403, even with the key."

How the two fit: remote mode lets in the one owner by email, through Cloudflare Access, and only changes which requests count as local. The state send is a request out, so neither rule is touched. Article 7 does not name remote mode today. The proposal adds one bullet and leaves the first one as it is:

> - A room may send one closed summary of its state (whether it runs, the count of Needs you, the worst severity, a name the person gave it) to a page the person set, with a token that can write that and nothing else. Nothing leaves that is not in that list, and nothing comes in by it. With remote mode on, the first bullet still holds: only the owner's sign-in counts as local.

The build ticket's PR must not change `docs/constitution.md` or `CLAUDE.md`. Its body carries the exact text above, and the room's standing "Constitution catch-up" ticket gets a note. Only if the code cannot ship without the words does the text go in the PR, and then the PR waits on the person.

If the person chooses pull, the first bullet needs a new exception, and that is a larger change: "a program with a service token from the person's own page may read one summary route".

## 6. Where each part lives

| Part | Where | Why |
| --- | --- | --- |
| The pure function that builds the state object from the Needs you list | This repo: `relay/building-state.ts` | It reads only what the relay holds, and its tests are in the room. |
| The sender (interval, timeout, retry limit, `up: false` on shutdown) and the setting, off by default | This repo: `relay/building-beacon.ts`, `relay/settings.ts` | It runs in the relay. |
| The setting's routes and rows | `relay/api-routes.json`, `relay/api-schemas.ts`, `docs/openapi.json` | House rule for routes. |
| The page: sign-in, room list, token issue, the write route, "stopped" after silence, the phone layout | **Not this repo.** It is a website, not part of a room (`relay/test/worlds-apart.test.ts` keeps rooms and worlds apart). | It has its own users, hosting and release. It holds no room code. |
| The words of article 7 | The person, by the "Constitution catch-up" ticket | Only a person merges a change to that file. |

Out of scope, as in the ticket: the page itself, more than one owner for a room, and rooms on a server that Building58 runs for other people.

## Attacks the room must refuse

Each is the name of a test to write. Tests marked (page) belong to the page's repo and are listed so the page's ticket has them.

In this repo:

- `beacon sends nothing while the setting is off`
- `beacon payload keys equal the fixed list and no other key`
- `beacon payload holds no item title, repo name, path or session name, given a room full of them`
- `beacon never sends the relay key, and the relay key differs from the publish token`
- `beacon label goes through oneLine and is cut at 40 characters`
- `beacon stops after the retry limit when the page answers 401`
- `no route accepts the publish token: every route refuses it with 401 or 403` (a command sent with the page's sign-in)
- `a request with the publish token to a command route is refused through the tunnel and on localhost` (a command sent with the page's sign-in)
- `a request with the publish token and no relay key is refused by the local-only check`
- `only the person's own token turns the setting on, the manager and the Lead get 403`

In the page (page):

- `a write with no sign-in is refused` (no sign-in)
- `a write with a forged token is refused` (a forged sign-in)
- `a write with room A's token to room B's path is refused` (a sign-in for another room)
- `a read with a room's publish token is refused`
- `a deleted room's token gets 401`
- `a room that sent nothing for 3 intervals shows stopped`

## Choices made without the person

- Interval 60 seconds, stopped after 3 missed. Reversible; a setting later if it matters.
- The room id is random and not the repo name, so the page learns nothing about the repo.
- The label is optional and empty by default.

## What the person decides

1. Push (recommended) or pull.
2. That the words of an item never leave the room.
3. The bullet for article 7 above.

## The first build ticket

Given a yes to push, this one ticket fits one pull request.

**Title:** Build: a room sends a closed state summary to the building page

**Body:**

Build what `docs/design/building-page.md` decides, for this repo only (not the page).

- `relay/building-state.ts`: a pure function from the Needs you list and the relay's run state to `{ room, sent, every, up, needs, worst, label }`. The fields are exactly these.
- `relay/building-beacon.ts`: every 60 seconds, and once with `up: false` at shutdown, `POST` the object as JSON to the address the person set, with the publish token as a bearer token. Timeout 5 seconds. After 5 failed sends in a row, stop until the next restart or setting change. No other request goes to that address.
- Settings: **Send state to the building page** (off by default), the address (https only), the publish token (kept in the state folder, never returned by a route, never logged) and the label. Only the person sets them; every session token gets 403. Change the routes' rows in `relay/api-routes.json` and `relay/api-schemas.ts`, and run `bun run openapi`.
- Header blocks and tests for each file. Write the tests named under "Attacks the room must refuse, in this repo" in `docs/design/building-page.md`, each with an input the rule must refuse next to one it must allow.
- Do not edit `docs/constitution.md` or `CLAUDE.md`. Put the article 7 bullet from the note in the PR body, and add it as a note on "Constitution catch-up".
- Out of scope: the page, any inbound route, any field beyond the list, more than one owner.

Evidence: a test room with a stub page on a local port shows the sends, the stop after 5 failures, and that turning the setting off stops them.

Blast radius: the relay's start and shutdown (the `up: false` send must not delay exit: 1 second, then quit), the Settings page and the openapi document.
