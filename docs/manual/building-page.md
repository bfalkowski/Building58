# Connect a room to the building page

The building page shows every room you run on one page: running, waiting on you, or stopped. Each room sends a small summary out to the page. The page has no way into a room. The setting is **Send state to the building page**, in Settings, Room, group Building page. It is off by default and only you turn it on.

This page sits next to "On a server" in the README. The docs site at https://docs.building58.ai is built in another repo. This page is the source for it.

## Steps

1. In the room's Settings, read **Room id**. It is not a secret and does not change.
2. On the building page, add a room with that id. The page shows the address (`https://<page host>/rooms/<room id>/state`) and the publish token once. Copy both.
3. In the room's Settings, paste the address into **Building page address** and the token into **Building page publish token**. Optionally give the room a name in **Building page room name**.
4. Turn on **Send state to the building page**.
5. Within a minute the page shows the room as running.

If the address names another room id than the room's, Settings shows a warning, and the page refuses each send with 400.

## What leaves the room

One JSON object, sent every minute and once when the relay stops. These seven keys are all of it (`relay/building-state.ts`):

| Field | Meaning |
| --- | --- |
| `room` | The room's id: a random id made once. Not the repo name, not the path. |
| `sent` | Time of the send (ISO, UTC). |
| `every` | Seconds between sends, so the page knows when silence means stopped. |
| `up` | `true` while the relay runs, `false` in the one send at shutdown. |
| `needs` | How many items are open on Needs you. |
| `worst` | The worst severity among them: `high`, `normal`, `low`, or `none`. |
| `label` | The name you gave the room, at most 40 characters. Empty by default. |

The words of an item never leave the room: no item title, ticket title, PR title, repo name, path, branch or session name. Nothing comes in by this send.

## Turn it off

Each way is enough alone:

1. Turn **Send state to the building page** off in Settings. Sends stop at once.
2. Delete the room on the building page. The next send gets 401, and the room stops sending after 5 failed sends in a row.
3. Remove the publish token from the room's state folder (or clear **Building page publish token** in Settings).

A room that stopped after failed sends starts again at the next restart or when you change any of the four settings.
