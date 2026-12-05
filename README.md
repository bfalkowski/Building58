# Building58

**Early. Not open to contributions yet.** To follow along or get early access, email
[building58.ai@gmail.com](mailto:building58.ai@gmail.com).

A building of rooms where Claude Code sessions work. Each room is a 3D loft that runs like a
squad: a Lead, Devs, reviewers and a PM, with you as the manager. Each developer is one of your
Claude Code sessions. Everything a room shows comes from real state: sessions, tickets, tasks and
pull requests.

[![The room at night, from the Building58 trailer](docs/trailer.jpg)](https://bfalkowski.github.io/building58/)

[Watch the trailer](https://bfalkowski.github.io/building58/) (79 seconds, with
sound). The room makes it itself: `npm run trailer` records it, with its own 80s music. This cut
was also edited by hand after 1:00. See [the trailer](docs/manual/running.html#trailer) in the manual.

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

It asks only for what it cannot make itself (the Claude sign-in, the repos, and whether to install the Claude Code plugins the briefs use), makes the room's GitHub App, starts the room, and opens its page. It is safe to run again. See [In a container](docs/manual/running.html#container) and the [quickstart](https://docs.building58.ai/quickstart).

**Skills.** The briefs name skills from Claude Code plugins, which are installed per machine, not in the repo. `plugins.json` pins the plugins (version and commit), `.claude/settings.json` makes Claude Code offer them when you trust a clone of this repo, and a container installs the ones in `ROOM_PLUGINS`. A missing skill leaves the brief without it, and Needs you says so. See [Skills](docs/manual/running.html#container-plugins).

### On a server

The room can run on a server with no screen, so it keeps working while your laptop sleeps. Run `./setup.sh` on the server. It prints each link in place of opening it, and the `ssh -L` command to run on your laptop, first for the GitHub App step and at the end for the room's page. The page then reaches the room through that tunnel, and counts as the room's own computer. See [On a server with no screen](docs/manual/running.html#container-server). To reach a room from anywhere without SSH, see [Remote mode](docs/manual/relay.html#remote).

### Without Docker

To work on Building58 itself, run the relay straight from this clone. You need:

- Node 24 or later.
- `git`.
- `python3`. It runs each session's terminal, with Python's pty module, so the room runs on macOS or Linux.
- [Claude Code](https://docs.claude.com/en/docs/claude-code), as `claude` on your `PATH`, and logged in.
- The GitHub CLI, `gh`, logged in with `gh auth login`. Workers open pull requests, and the relay
  reads them with `gh` for reviews, CI, Autopilot and the chat board. Without it the room opens, but
  no review starts.
- A repo for the work, with a GitHub remote you can push to.
- Internet access: the page loads three.js and the terminal from CDNs.

The demo (`npm run office:demo`) needs only Node, a browser and internet access.

Each world runs on a relay of its own, with its own port and key, so one world's restart or key
does not touch another:

```
RELAY_KEY=key-one npm run office               # the office, on 8787: starts its relay and opens the page
RELAY_KEY=key-one npm run office:demo          # the same, with pretend Claude Code sessions
RELAY_KEY=key-one RELAY_ROOM_NAME='Room C' npm run office   # the link carries the room's name
RELAY_KEY=key-two npm run world -- <folder>    # another world, on the port in its world.json
```

Each prints its link, for example `http://localhost:8787/office/?channel=office&key=key-one`.
A world can live in a repo of its own and be linked in as a folder: the relay finds any folder
with a `world.json`. See [Worlds](docs/manual/relay.html#worlds).
`RELAY_KEY=pick-a-key npm run relay` still serves every world from one relay on 8787. See
[One relay per world](docs/manual/relay.html#one-relay).

To connect Claude Code to the room, see [office/README.md](office/README.md). Without the
relay, serve the folder (`python3 -m http.server`) and open `office/`. The room works on its own,
and has a demo button.

The room's briefs name skills from two Claude Code plugins, if they are installed:
`mattpocock-skills` from `claude-plugins-official`, and `pstack` from `cursor-plugins`. In Claude
Code, run `/plugin install mattpocock-skills@claude-plugins-official`, then
`/plugin marketplace add cursor/plugins` and `/plugin install pstack@cursor-plugins`. The room
works without them: a brief names only the skills installed, and the chat board says which are
missing. See [Models and skills](docs/manual/settings.html#models).

## Lint and test

Install the packages once. A fresh clone runs `npm ci` first, and a Dev checkout finds the main checkout's `node_modules` with no install of its own:

```
npm ci
npm run lint
npm test
```

The tests need `python3` and `git`. Lint checks for mistakes only, not style, so long lines are fine.
`npm test` runs each test file with its own empty home folder, so the tests never touch your
room's files, and several checkouts can run it at the same time. Each run starts up to 6 files at
once (`TEST_JOBS` sets it), and all runs on one computer share one test slot for each core
(`TEST_SLOTS` sets the number, `0` turns the limit off, and a value that is not a whole number counts as
the number of cores). So on a 10-core computer, when four checkouts run the suite together, 10 files run at once,
not 24. Sessions the room starts take the same slots for the test files of every repo they work in
(see Given to sessions in `docs/manual/settings.html`). A run that finds every slot taken
prints `waiting for a test slot` once, and when a slot frees, the run that started first takes it.
A run killed while it held or waited for a slot blocks no one for more than 30 seconds. A run
that was frozen for more than 30 seconds, for example while the computer slept, writes its wait
file again, takes back a slot nobody else took, and waits for a new slot when another run took
its slot. A file that has not ended after 10 minutes (`TEST_FILE_SECONDS` sets it) is stopped with
everything it started, and fails, so one stuck file cannot hang the run. A file that has ended, but
whose output a process it started still holds 5 seconds later, also fails at once, with a message
that says so. A file you run with `node --test` yourself gets your own home folder.

The browser tests open the room page in a headless Chromium, against a real relay. They need
Node 24 or later. Install that browser once, then run them:

```
npx playwright-core install chromium
npm run test:browser
```

A failed test leaves a screenshot and the page's console in `test-results/browser/`.

GitHub runs lint and `npm test` on every pull request, and the room's browser tests on a pull request that touches the page (and on every push to main), on the current LTS, as jobs that run side by side on arm64 Linux runners, the cheaper kind. A pull request waits for the slowest job, not for all of them in a row. A change to docs only runs just the manual's checks. A last job named `pipeline`, the check `main` requires, passes when every job passed or was skipped. GitHub runs lint and `npm test` on Node 24 and 26
once a week, and when you press Run workflow on the CI workflow in Actions, and those runs include every test. Each push to `main` runs what a pull request runs, since two pull requests that each passed can break `main` when they merge close together. The room shows a red `main`, see [A red main](docs/manual/roles.html#red-main). In the room, an automatic review waits until a pull request's
pipeline is green. See [A clean pipeline before review](docs/manual/roles.html#pipeline). A separate Audit workflow runs `npm audit`
every Monday and when the libraries change, see [The code](docs/manual/how-it-works.html#code).

A pre-commit hook stops commits that add keys or passwords. `npm ci` turns it on, or run
`npm run hooks` once, which needs no install. For a false alarm, put `secret-check: allow` on
that line. It looks for known patterns, so it can miss a secret, and `--no-verify` skips it. CI runs
the same check on what each pull request adds, so a secret that gets past the hook still fails the
`pipeline` check. The same hook then runs lint on the JavaScript files the commit changes, and stops
the commit when lint fails. In a Dev's worktree it finds ESLint in the main checkout. With no ESLint
installed, it lets the commit through and says so. See [Guards at each boundary](docs/manual/how-it-works.html#guards).

### Code standards enforced by lint

- `prefer-const`, everywhere: a variable that is never reassigned is declared with `const`.
  `npx eslint --fix` fixes most hits.
- `local/no-comments`: see below.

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
- Behavior goes in the manual, in `docs/manual/`.
- History, such as a ticket number or why a change was made, goes in the pull request.

The comments that were there when the rule came in are counted, per file, in
`eslint-suppressions.json`. `npm run lint` and CI read that file on their own. The counts only go
down:

- A file with more comments than its count fails lint. ESLint then lists every comment in that
  file, not only the new one. Look for the one your change added.
- A file with fewer comments than its count also fails lint, with "There are suppressions left
  that do not occur anymore". Run `npx eslint . --prune-suppressions` and commit the smaller counts.
- Never run `--suppress-all` to make a new comment pass. Run it only after a change to
  `eslint.config.js` or a merge that leaves the counts wrong, and check that no count went up.

`relay/test/lint-ratchet.test.js` fails when a count is higher than at the merge base with main,
so a `--suppress-all` that hides a new comment fails `npm test`. Only a person merges a change to
`eslint.config.js` or `eslint-local.js`: Autopilot and the Lead leave it to you.

Your editor's ESLint may not read the suppressions file, so it can show every old comment.

## The manual

How the room and the relay behave is in one place, the manual in
[docs/manual/](docs/manual/index.html). The pages are HTML, so GitHub shows their source. Read
them at `http://localhost:8787/docs/manual/` while the relay runs, or open the files. It has the relay's
calls and routes, every setting, and where each part of the code lives. The relay's calls and routes are also in
[docs/openapi.json](docs/openapi.json), an OpenAPI 3.1 document with a version, which the relay serves at
`/docs/openapi.json`. `npm run openapi` builds it from the manual (see
[the API's version](docs/manual/relay.html#openapi)). The rules for sessions
are in [CLAUDE.md](CLAUDE.md) and [docs/constitution.md](docs/constitution.md).

`relay/test/words-match-code.test.js` (in `npm test` and CI) fails when the Settings tables in
`docs/manual/settings.html` and the code in `relay/config.js` differ. Each setting needs one row with
its label, default, range, variable and the first sentences of its `what` text, word for word, and
each row must be a setting. To fix a failure, change the row (or the setting) until the message
goes. The per-role model and skills settings are not in these tables: one row, "Each role", points to Models and skills. A row for something the settings file does not hold gets `class="kept"`.

## License

Building58 is source-available under the
[PolyForm Noncommercial License 1.0.0](LICENSE). You may read, run, change and share it for any
noncommercial purpose. For commercial use, ask me first.
