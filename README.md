# Building58

**Early. Not open to contributions yet.** To follow along or get early access, email
[building58.ai@gmail.com](mailto:building58.ai@gmail.com).

A building of rooms where Claude Code sessions work. Each room is a 3D loft that runs like a
squad: a Lead, Devs, reviewers and a PM, with you as the manager. Each developer is one of your
Claude Code sessions. Everything a room shows comes from real state: sessions, tickets, tasks and
pull requests.

[![The room at night, from the Building58 trailer](docs/trailer.jpg)](https://bfalkowski.github.io/building58/)

[Watch the trailer](https://bfalkowski.github.io/building58/) (79 seconds, with
sound). The room makes it itself: `bun run trailer` records it, with its own 80s music. This cut
was also edited by hand after 1:00.

A room is a world: a browser page with the API `window.run`. Other worlds can live in repos of
their own and be linked in. The relay passes commands from outside callers (curl, a
script, a coding agent's hooks) to whichever world is open.

| World | Folder | What it is |
| --- | --- | --- |
| Room | [`office/`](office/README.md) | A loft in New York. Each developer is one of your Claude Code sessions. They work at their desk, raise a hand when the session needs you, and get coffee when it is done. Click someone to open their session. |

## Run a room

A room runs in Docker. You need:

- Docker with Compose, running, and `curl`.
- A Claude sign-in: a Claude subscription token (`claude setup-token`) or an Anthropic API key. Every worker, the Lead, each reviewer and the PM is a Claude Code session on it.
- A GitHub account, and the repos the room works on. The room acts as a GitHub App of its own, which the setup makes for you.

Then, in a clone of this repo:

```
./setup.sh
```

It asks only for what it cannot make itself (the Claude sign-in, the repos, and whether to install the Claude Code plugins the briefs use), makes the room's GitHub App, starts the room, and opens its page. It is safe to run again. See the [quickstart](https://docs.building58.ai/quickstart).

**Skills.** The briefs name skills from Claude Code plugins, which are installed per machine, not in the repo. `plugins.json` pins the plugins (version and commit), `.claude/settings.json` makes Claude Code offer them when you trust a clone of this repo, and the container image holds the pinned plugins in `/opt/claude-plugins`, outside the claude volume, where no session can write (`CLAUDE_CODE_PLUGIN_CACHE_DIR`). The image build fails when a plugin is not at the commit `plugins.json` pins, and a start installs nothing: it turns on the ones in `ROOM_PLUGINS`. A pin moves with a pull request and a new image (`RELEASING.md`), since a plugin is code every session runs. A missing skill leaves the brief without it, and Needs you says so.

### What the room can reach

In the container, the relay runs as the user `node` (the container's account, uid 1000, not Node.js) and each session as its own user, `session` (uid 1001). So a session cannot read the relay's key, the GitHub App's private key, the relay's state folder or its process environments, cannot use the session host's socket, and cannot change the relay's code. The repos, the checkouts and Claude Code's folder belong to `session`. The relay keeps a few Linux capabilities to reach them and to start sessions as `session`; each session starts with none. An image with this change runs the code in the `building58` volume as before until that code has the change too: after the Update that brings it, restart the container once (`docker compose up -d --force-recreate room`). That start gives the repos and the checkouts to `session`, once, which may take a minute on a large repos volume. A rollback to code from before the change runs with no capabilities, so it cannot reach what is now `session`'s: roll back the image too. Without Docker (below), sessions run as you, the same user as the relay, so a session can read the relay's key: run an unattended room in the container.

The room runs on a network with no route out except one: the egress proxy, a second container. Its tools send their HTTPS through it, on port 443 only, and it allows the hosts in [`relay/egress-hosts.json`](relay/egress-hosts.json), plus the Cloudflare Access team host in remote mode. Plain HTTP, SSH and any other port have no route.

The proxy starts in enforce mode (`EGRESS_MODE=enforce`): a host off the list gets a 403 and shows as `refused <host>:443` in the room's log (`docker compose logs room`, or `docker compose logs egress`). To learn which hosts a new room needs, set `EGRESS_MODE=log` in `.env` and run `docker compose up -d`: the proxy then lets every host through and writes each one off the list as `would refuse`. Add the hosts the room needs to the list, then remove the line to enforce again. In both modes the proxy refuses any port but 443, an address in place of a host name, and a name that leads only to a private network, such as the server's metadata address `169.254.169.254`. GitHub and npm stay on the list, so a steered session could still send data out through them: the limit lowers that risk and does not remove it.

Health shows the hosts refused in the last 7 days, and a refused session gets one line naming the host; `docs/manual/egress.md` says what the limit stops and what it does not, and how to go back (`EGRESS_MODE=log`). To add a host, add its name to `relay/egress-hosts.json`, the one list, and rebuild with `docker compose up -d --build`. The proxy reads the list at start. If you set a push channel in `.env` (see Push notifications below), its host must be on the same list, such as `ntfy.sh` or `hooks.slack.com`, and you rebuild. In enforce mode a push to a host not on the list is refused and logged as a failed send; the pause still happens, and Needs you says the host is missing.

### Push notifications

One setting sends every push to you: a pause and a resume, a Claude sign-in failure, a high item, a Dev's question or a late proposal left on Needs you, a quiet room and an Update that went back. Set `NTFY_TOPIC` in `.env` (and `NTFY_URL`, default `https://ntfy.sh`, and `NTFY_TOKEN` if the topic needs one), or the older `RELAY_ALERT_URL`, a webhook such as Slack's. With both set `NTFY_TOPIC` is used. Settings, Room, says which name is in use and has a Send a test notification button, for the person only. With no channel set nothing is sent and Needs you shows one item, until you set one. A host not on the egress list shows there too, until a test message is taken. A failed send is tried again, logged by host name only, and never blocks the pause. The topic, the token and the address are never printed or logged.

The room page is published by a third container, the front, on `127.0.0.1` only.

### A new version

Each release is an image at `ghcr.io/bfalkowski/building58`, made from a version tag on main. To make one, or to move a room to a new one, see [RELEASING.md](RELEASING.md).

### On a server

The room can run on a server with no screen, so it keeps working while your laptop sleeps. Run `./setup.sh` on the server. It prints each link in place of opening it, and the `ssh -L` command to run on your laptop, first for the GitHub App step and at the end for the room's page. The page then reaches the room through that tunnel, and counts as the room's own computer. See the [docs](https://docs.building58.ai). To show the room on the building page, see [docs/manual/building-page.md](docs/manual/building-page.md).

Rollback is on in a container room (`RELAY_ROLLBACK=1` in `compose.yaml`). When an Update brings a commit whose relay fails its health check, the room goes back to the last commit that passed, keeps its sessions, files a ticket, and pulls nothing more until main is fixed. The last good commit is recorded in the relay's store (the state volume, or the database on a Postgres room), and Health shows it. A rollback never checks out over changes to tracked files in the Building58 folder, so edit nothing there by hand. Set `RELAY_ROLLBACK=0` in `.env` to turn it off, and `RELAY_ROLLBACK_SECONDS` to change the 60 seconds the relay has to pass its check.

### Without Docker

To work on Building58 itself, run the relay straight from this clone. You need:

- Bun 1.4 or later (https://bun.sh), which runs the room.
- `git`.
- `python3`. It runs each session's terminal, with Python's pty module, so the room runs on macOS or Linux.
- [Claude Code](https://docs.claude.com/en/docs/claude-code), as `claude` on your `PATH`, and logged in.
- The GitHub CLI, `gh`, logged in with `gh auth login`. Workers open pull requests, and the relay
  reads them with `gh` for reviews, CI, Autopilot and the chat board. Without it the room opens, but
  no review starts.
- A repo for the work, with a GitHub remote you can push to.
- Internet access: the page loads three.js and the terminal from CDNs.

The demo (`bun run office:demo`) needs only Bun, a browser and internet access.

Each world runs on a relay of its own, with its own port and key, so one world's restart or key
does not touch another. A key has 24 characters or more, or the relay does not start. Make
each one with `openssl rand -hex 16`, for example `KEY_ONE=$(openssl rand -hex 16)`:

```
RELAY_KEY=$KEY_ONE bun run office               # the office, on 8787: starts its relay and opens the page
RELAY_KEY=$KEY_ONE bun run office:demo          # the same, with pretend Claude Code sessions
RELAY_KEY=$KEY_ONE RELAY_ROOM_NAME='Room C' bun run office   # the link carries the room's name
RELAY_KEY=$KEY_TWO bun run world -- <folder>    # another world, on the port in its world.json
```

Each prints its link, for example `http://localhost:8787/office/?channel=office&key=<KEY_ONE>`.
A world can live in a repo of its own and be linked in as a folder: the relay finds any folder
with a `world.json`.
`RELAY_KEY=<your key> bun run relay` still serves every world from one relay on 8787.

To connect Claude Code to the room, see [office/README.md](office/README.md). Without the
relay, serve the folder (`python3 -m http.server`) and open `office/`. The room works on its own,
and has a demo button.

The room's briefs name skills from two Claude Code plugins, if they are installed:
`mattpocock-skills` from `claude-plugins-official`, and `pstack` from `cursor-plugins`. In Claude
Code, run `/plugin install mattpocock-skills@claude-plugins-official`, then
`/plugin marketplace add cursor/plugins` and `/plugin install pstack@cursor-plugins`. The room
works without them: a brief names only the skills installed, and the chat board says which are
missing.

## Lint and test

Install the packages once. A fresh clone runs `bun install` first, and a Dev checkout finds the main checkout's `node_modules` with no install of its own:

```
bun install
bun run lint
bun run test
```

Use `bun run test`, not `bun test`. `bun run test` runs `relay/test/run.js`, which gives each file its home
folder, its timeout and its test slot. `bun test` alone runs every file in one process without them.

The tests need `python3` and `git`. Lint checks for mistakes only, not style, so long lines are fine.
`bun run test` runs each test file with its own empty home folder, so the tests never touch your
room's files, and several checkouts can run it at the same time. Each run starts up to 6 files at
once (`TEST_JOBS` sets it), and all runs on one computer share one test slot for each core
(`TEST_SLOTS` sets the number, `0` turns the limit off, and a value that is not a whole number counts as
the number of cores). So on a 10-core computer, when four checkouts run the suite together, 10 files run at once,
not 24. Sessions the room starts take the same slots for the test files of every repo they work in
(the Given to sessions setting). A run that finds every slot taken
prints `waiting for a test slot` once, and when a slot frees, the run that started first takes it.
A run killed while it held or waited for a slot blocks no one for more than 30 seconds. A run
that was frozen for more than 30 seconds, for example while the computer slept, writes its wait
file again, takes back a slot nobody else took, and waits for a new slot when another run took
its slot. A file that has not ended after 10 minutes (`TEST_FILE_SECONDS` sets it) is stopped with
everything it started, and fails, so one stuck file cannot hang the run. A file that has ended, but
whose output a process it started still holds 5 seconds later, also fails at once, with a message
that says so. A file you run with `bun test` yourself gets your own home folder.
In the room, the browser tests (`bun run test:browser`) share a budget of 4 browsers (`BROWSER_SLOTS` sets it,
`0` turns it off): a file takes one slot before it launches Chromium and gives it back when its browser closes,
and one that finds all 4 taken prints `Waiting for a browser slot in this room`. A run of only browser files
starts 3 at a time there, so two runs fit together. Outside the room, and on CI, there is no budget and a run keeps 6.
When a file ends, the run stops everything in its process group, so no Chromium outlives its file.

The browser tests open the room page in a headless Chromium, against a real relay. They run on
Bun, as every test does. In the room's container they run as they are: the image holds Chromium and the
libraries it needs (`Dockerfile`), so a Dev can run `bun run test:browser`, or one file such as
`bun relay/test/run.js relay/test/browser/pingpong.test.ts`, in a checkout after `bun install --frozen-lockfile`.
`relay/test/browser/launch.test.ts` fails with the cause when Chromium cannot start. A container built before
the image held the browser needs a rebuild. Elsewhere, install that browser once, then run them:

```
bun x playwright-core install chromium
bun run test:browser
```

A failed test leaves a screenshot and the page's console in `test-results/browser/`.

GitHub runs lint and `bun run test` on every pull request, and the room's browser tests on a pull request that touches the page (and on every push to main), on Bun, as jobs that run side by side on arm64 Linux runners, the cheaper kind. A pull request waits for the slowest job, not for all of them in a row. A last job named `pipeline`, the check `main` requires, passes when every job passed or was skipped. Once a week, and when you press Run workflow on the CI workflow in Actions, GitHub runs every job, the browser tests too. Each push to `main` runs what a pull request runs, since two pull requests that each passed can break `main` when they merge close together. The room shows a red `main`. In the room, an automatic review waits until a pull request's
pipeline is green. A separate Audit workflow runs `bun audit`
every Monday and when the libraries change.

A pre-commit hook stops commits that add keys or passwords. `bun install` turns it on, or run
`bun run hooks` once, which needs no install. For a false alarm, put `secret-check: allow` on
that line. It looks for known patterns, so it can miss a secret, and `--no-verify` skips it. CI runs
the same check on what each pull request adds, so a secret that gets past the hook still fails the
`pipeline` check. The same hook then runs lint on the JavaScript files the commit changes, and stops
the commit when lint fails. In a Dev's worktree it finds ESLint in the main checkout. With no ESLint
installed, it lets the commit through and says so.

### Code standards enforced by lint

- `prefer-const`, everywhere: a variable that is never reassigned is declared with `const`.
  `bun x eslint --fix` fixes most hits.
- `local/no-comments`: see below.
- `local/no-wall-clock`, in `relay/test/`: a test does not read the wall clock (`Date.now()`, `new Date()` with no argument, `setTimeout`) unless the file injects its clock with `mock.timers.enable` or assigns `Date` on `global` or `globalThis`.

To suppress a rule on one line, in `relay/test/` or `office/`, write `// eslint-disable-next-line <rule> -- <reason>`.
The reason after ` -- ` is required. Code in `relay/` outside the tests cannot switch a rule off for a line.
`eslint-suppressions.json` records hits that exist now, and its counts may only go down.

### Comments in product code

Lint fails on a new comment in `relay/`, `office/` and `shared/`, but not in `relay/test/`. The
rule is `local/no-comments`, in `eslint-local.js`. Two kinds of comment stay allowed: the header
block before a file's first line of code, and an `eslint-disable` comment that gives its reason
after ` -- `.

Put what a comment would say in its own place instead:

- A rule the code must keep becomes a test or a lint rule.
- Behavior goes in the tests and in the header block at the top of the file.
- History, such as a ticket number or why a change was made, goes in the pull request.

The comments that were there when the rule came in are counted, per file, in
`eslint-suppressions.json`. `bun run lint` and CI read that file on their own. The counts only go
down:

- A file with more comments than its count fails lint. ESLint then lists every comment in that
  file, not only the new one. Look for the one your change added.
- A file with fewer comments than its count also fails lint, with "There are suppressions left
  that do not occur anymore". Run `bun x eslint . --prune-suppressions` and commit the smaller counts.
- Never run `--suppress-all` to make a new comment pass. Run it only after a change to
  `eslint.config.js` or a merge that leaves the counts wrong, and check that no count went up.

`relay/test/lint-ratchet.test.ts` fails when a count is higher than at the merge base with main,
so a `--suppress-all` that hides a new comment fails `bun run test`. Only a person merges a change to
`eslint.config.js` or `eslint-local.js`: Autopilot and the Lead leave it to you.

Your editor's ESLint may not read the suppressions file, so it can show every old comment.

## The docs

How the room and the relay behave is in [the docs](https://docs.building58.ai), which are built in their own repo and are not kept current from this one. What the code does now is in the tests and in the header block at the top of each file. The relay's calls and routes are in
[docs/openapi.json](docs/openapi.json), an OpenAPI 3.1 document with a version, which the relay serves at
`/docs/openapi.json`. `bun run openapi` builds it from `relay/api-routes.json` and `relay/api-schemas.ts`.
The rules for sessions are in [CLAUDE.md](CLAUDE.md) and [docs/constitution.md](docs/constitution.md).

## License

Building58 is source-available under the
[PolyForm Noncommercial License 1.0.0](LICENSE). You may read, run, change and share it for any
noncommercial purpose. For commercial use, ask me first.
