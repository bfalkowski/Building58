# The room

A loft in New York. Each developer is one of your Claude Code sessions. They type at
their desk while the session works, raise a hand when it needs you, and get coffee when its turn
ends. Click someone to see their session.

How the room behaves is in [the docs](https://docs.building58.ai), which the **How work moves** link in the room opens.
This file is only for setting the room up. What the room does now is in the tests and in the header
block at the top of each file.

## Run it

Bun 1.4 or later, Node 24 or later (for Claude Code), `git`, `python3`, Claude Code (`claude` on your `PATH`, logged in) and the GitHub
CLI (`gh`, logged in). Run `npm ci` once. The full list, and what each is for, is in
[the main README](../README.md#without-docker).

```
RELAY_KEY=pick-a-key npm run office
```

Open the link it prints if no browser opens. To try it without Claude Code, with three pretend
sessions:

```
RELAY_KEY=pick-a-key npm run office:demo
```

Without the relay, open `office/` from any web server and press **Run a demo**.

## Connect Claude Code

From the room page: type a folder in the **Claude Code** panel and press **Add worker**, once
per session.

From your own terminal: start the room as above and leave the page open, then add the hooks to
`~/.claude/settings.json` once, and start a new Claude Code session.

```
RELAY_KEY=pick-a-key npm run office:hooks
```

To take them out: `bun relay/office-hook.js --uninstall`. Add them again if you change the
relay's key. Add them from the relay's own folder: if they run `office-hook.js` from another
checkout, such as an old worktree, the page warns under **Add worker** and shows the command to
run.

## Where to read on

- [The docs](https://docs.building58.ai): the quickstart, how the room works, roles and how work moves, and the relay API.
