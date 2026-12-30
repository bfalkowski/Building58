# Jira ticket store: settings

The Jira store: the settings, the egress rule and the token's care (part 1), then the start check, the Health line and the queue for writes while Jira is down (part 2, below).

## Make the API token

1. Sign in to Atlassian as the account the room will use (a service account is best, so the token is not a person's).
2. Open https://id.atlassian.com/manage-profile/security/api-tokens and choose **Create API token**.
3. Name it (for example `building58`), set an expiry, and copy the token. It starts with `ATATT`. Atlassian shows it once.
4. Put it in the room's `.env` as `RELAY_JIRA_TOKEN`. Never put it in a ticket, a brief, a URL or a commit: the secret check stops the `ATATT` shape, and the relay's scrub and error texts remove it.

## The settings

| Setting | Value |
| --- | --- |
| `RELAY_JIRA_URL` | The site address, https only, such as `https://acme.atlassian.net`. No path, no user in it. |
| `RELAY_JIRA_PROJECT` | The project key, such as `ABC`. |
| `RELAY_JIRA_USER` | The email of the account that made the token. |
| `RELAY_JIRA_TOKEN` | The API token. |
| `RELAY_JIRA_ISSUE_TYPE` | Optional. The type the room uses when a kind has no type of its own, or the project lacks that type. `Task` by default. |
| `RELAY_JIRA_JAM_TYPE` | Optional. The type or label of a `jam` ticket (see **Issue types**). |

The egress proxy allows the one host of `RELAY_JIRA_URL` (`acme.atlassian.net`), port 443, and no other Atlassian host. Set `RELAY_JIRA_URL` before `docker compose up -d --build`; the proxy reads it at start.

## Permissions the user needs

In the project `RELAY_JIRA_PROJECT`, the account needs these project permissions: Browse projects, Create issues, Edit issues, Transition issues, Add comments, and Assign issues if the room assigns tickets. It needs no admin rights.

## Issue types

The room reads the issue types of the project, then files each ticket with the type of its kind, both when Jira is the store and when it is the mirror:

| Room ticket | Jira type |
| --- | --- |
| kind `bug` | `Bug` |
| kind `feature` | `Story` |
| kind `docs` or `tests` | `Task` |
| a container ticket (an epic) | `Epic` |
| kind `jam` | the type `RELAY_JIRA_JAM_TYPE` names, if the project has it. Any other value is a label (spaces become `-`) on an issue of the default type. With no setting, the default type. |
| any other kind | the default type |

The default type is `RELAY_JIRA_ISSUE_TYPE`, else `Task`. A project that lacks a type gets the default for that kind, so nothing needs adding in Jira. Types match without case. The start check adds one line to its note naming `Bug`, `Story` and `Epic` when the project lacks them. A write that Jira refuses (for instance a type the project does not allow) does not stop the queue of writes.

## Parents and links

The room reads the link types and issue types of the project, then writes these relations, both when Jira is the store and when it is the mirror. Each is made once, and a second write of the same ticket makes no second link.

| Room ticket | In Jira |
| --- | --- |
| a part, titled `2258 part 4: Fix it`, of a ticket that is in Jira | The ticket named in the title is its parent. Under an `Epic` the part keeps its type; under any other type it is a `Sub-task` when the project has that type. Once it has its parent, its summary is `Fix it`, with no prefix, and the room keeps the prefix and the part number, so the room's own title does not change. |
| a ticket blocked by another | the link `Blocks`: it "is blocked by" the other |
| a ticket rejected as replaced or merged | the link `Duplicate`: it "duplicates" each ticket it was closed for, and it is moved to Done with the resolution `Duplicate`. A ticket closed with no other ticket gets neither. |
| a follow-up, filed from a PR | the link `Relates` ("relates to") to the ticket whose task made that PR, and a remote link of the same relationship to the PR |

A project that lacks a link type, the resolution `Duplicate`, or both `Epic` and `Sub-task`, gets today's behavior for that relation: nothing is linked, a part keeps its prefix, and a blocker stays in the room's own property. The start check adds one line to its note naming what is missing. A link or parent that Jira refuses (a 4xx) is logged and does not fail the write, so the queue goes on. Text from a session or GitHub goes through the same clean-up as every other field.

The ticket that was cut into parts is an `Epic` in Jira. When a part is filed under a ticket of another type (a `Task`, the default type, also one the PM closed as cut; a `Bug` or `Story` is not changed) and the project has an `Epic` type, the room changes that ticket's type to `Epic`, so the part is its child and keeps its own type. A project with no `Epic` type, or a change Jira refuses, keeps the `Sub-task` behavior above. When the last part is done and every child of a ticket closed as cut is `Done`, that ticket is moved to `Done` too (only when its status map sends set-aside tickets somewhere else, as with the default map it is `Done` already).

The parts that are already in Jira get their parent once. The first time the ticket mirror starts with this version, each part whose parent is in the mirror's map is queued as a write of its title, which sends the parent and takes the prefix `<number> part N: ` out of its summary. The mirror's file records that it was done (`parented`), so a later start does not do it again.

## The status map

`RELAY_JIRA_STATUS_MAP` is JSON that says which Jira status each room status (`triage`, `ready`, `parked`, `started`, `done`, `rejected`) is. It may also name the three stages of a started ticket: `building`, `in_review` and `needs_you`. It is laid over the default: `triage`, `ready` and `parked` are `To Do`, `started` is `In Progress`, `done` and `rejected` are `Done`. The default works in a project with only those three statuses.

Before the default, the room looks in the project for a status called like each room state (matched without case): `Triage`, `Ready`, `Building`, `In review`, `Needs you`, `Done`, `Rejected`, `Parked`. It uses the one it finds. A state with no status of its own is shown with a default status (a started ticket in review or handed to the person stays in `In Progress`) and its `b58-` label, which says the room state. The map wins over both. Nothing needs adding in Jira for the room to work.

## Columns of the board

Add these statuses to the project's workflow, then one column for each, in this order, on a team-managed board (Board, then Configure board or the board's column settings, then Add status):

1. `Triage`
2. `Ready`
3. `Building`
4. `In review`
5. `Needs you`
6. `Done`
7. `Rejected`
8. `Parked`

Keep `To Do` and `In Progress` if you like: the room uses them for any state the project has no status for. Every status needs a transition from each other status (team-managed projects allow any move by default), since the room moves a ticket straight to the status of its state. The start check says in one line which of the eight the project lacks, and the room works without them.

## Priority, resolution, components and the room's own fields

Works the same when Jira is the store and when it is the mirror. The room reads what the project has first. A thing the project lacks is left out and today's behavior stays; the start check names what is missing in one line of its note.

| What | In Jira |
| --- | --- |
| priority | Jira's priority: high is `High`, normal `Medium`, low `Low`, set when the project has a priority of that name and set again when it changes. The label `b58-priority-*` stays the room's own record. |
| resolution | set when the ticket ends: `Done` for done, `Duplicate` for a ticket rejected as replaced or merged, `Won't Do` for any other rejected ticket. A resolution the project lacks is not sent, and the ticket still moves. |
| components | the PR's changed folders `relay`, `office`, `shared`, `docs` and `deploy`, each as the component of that name, set when the PR link is sent. A component the project lacks is left out. |
| fix version | the project's version of the name the room gives (the image release that first holds the merge), when the project has it. |
| the room's own facts | fields you add to the project and name in a setting, one for each. A fact with no setting, a field the project lacks, or an empty value is skipped. |

The settings for the room's own fields, each the name of a field in the project:

| Setting | Fact | Field type |
| --- | --- | --- |
| `RELAY_JIRA_AGENT_FIELD` | the Agent (see below) | text |
| `RELAY_JIRA_FIELD_REVIEWER` | the reviewer | text |
| `RELAY_JIRA_FIELD_PR_LINK` | the PR address | text |
| `RELAY_JIRA_FIELD_REVIEW_ROUNDS` | review rounds | number |
| `RELAY_JIRA_FIELD_FINDINGS_FIXED` | findings fixed | number |
| `RELAY_JIRA_FIELD_TOKENS` | tokens used | number |
| `RELAY_JIRA_FIELD_MERGE_COMMIT` | the merge commit | text |

The room sends the PR address, the merge commit, the changed folders, the reviewer, the review rounds, the findings fixed and the tokens with every PR link, and leaves out a fact it does not know. The fix version is accepted by the store but the room does not send it yet, because nothing in the relay says a release was cut (proposed as P67). Each field is written in its own call, so a field Jira refuses (a 4xx, often a field that is not on the screen) is logged and the others and the queue go on. Text from a session or GitHub goes through the same clean-up and key scrub as every other field.

## Start date, time in each state and work logged

With Jira as the ticket store, or as the mirror, the ticket in Jira carries the dates that Jira's own reports (cycle time, control chart, cumulative flow) need, with no extra tool.

- **Start date.** When the room starts the ticket, it sets the project's date field called `Start date` to that day. It is set once: a field that already has a date is left alone, also when the ticket goes back and starts again. To use another field, set `RELAY_JIRA_START_FIELD` to its name. It must be a date field. The room also keeps the start time in its own record of the ticket.
- **Time in each state.** Each status the room moves the ticket to (see the status map and the columns above) is a real transition in Jira, so Jira's changelog holds how long the ticket stayed in each one. Add the statuses to the project's workflow and the reports show them. A project with only To Do, In Progress and Done reports those three.
- **Work logged.** When the PR merges and the ticket is done, the room logs one worklog on the ticket: the minutes from the start to the merge, starting at the start time, with a short comment. It does this only when the project has time tracking on. It logs once, and never adds a second worklog with the room's comment. A ticket with no recorded start gets none.
- The room reads whether time tracking is on from Jira's `GET /configuration`. That call needs the Administer Jira permission in some sites. When the account cannot read it, the room treats time tracking as off and logs nothing.
- The start check lists a missing `Start date` field and time tracking in its one line (the same line as the priority and the fields above) and does not stop the start. Without them the room works as before.
- A write that Jira refuses (a field not on the screen, a worklog not allowed) is logged in one line and the queue goes on. While Jira does not answer, the writes wait in the queue and are sent in order.

## Who works on a ticket

A started ticket shows the name of the session that has it: the Dev, and the reviewer while a review runs. A session is not a Jira user, so the room makes none. It writes:

- a label `b58-dev-<name>` (lower case, letters, digits, `-` and `_`). It is replaced when another session takes the ticket, and removed when the ticket is done, handed back or no longer started. A ticket in Ready has none.
- the same name at the end of the progress comment, as `By: <name>.`
- with `RELAY_JIRA_AGENT_FIELD` set to the name of a text field in the project (for example `Agent`; empty by default, which writes nothing), that field too, and clears it when the label goes. A field the project does not have is skipped.

Only the name and the state go to Jira, never a word a session said.

To group the board by who works on a ticket, open the board's **Group by** and choose **Labels**, or **Agent** if the project has the field, or search with `labels = b58-dev-<name>`. To see the room state of a ticket the project has no column for, group by the label `b58-started`, `b58-ready` and the rest.

## Setup page: columns, fields, filters and a dashboard

One page to set a Jira project up for the room, in the order to do it. It works the same when Jira is the store and when it is the mirror. The room reads what the project has first; a thing you skip is left out and today's behavior stays (see the sections above). The start check lists what the project lacks in one line, and never stops the start for the eight column statuses, the fields or the filters; a status that `RELAY_JIRA_STATUS_MAP` names and the project lacks does stop it (see **The start check**). Nothing here needs admin rights on the room's account: a person with project admin rights does the steps in Jira once.

### 1. Columns

Add the eight statuses and one column for each, in the order given under **Columns of the board**: `Triage`, `Ready`, `Building`, `In review`, `Needs you`, `Done`, `Rejected`, `Parked`. Without the statuses `In review` and `Needs you`, a started ticket stays in `In Progress` and the filters below that name them find nothing. If you skip the columns, read those two states on the room's Board instead.

### 2. Fields

Add these fields to the project, put each on the issue screen, and name each in a setting (see **Priority, resolution, components and the room's own fields**):

| Field | Type | Setting |
| --- | --- | --- |
| Agent | text | `RELAY_JIRA_AGENT_FIELD` |
| Reviewer | text | `RELAY_JIRA_FIELD_REVIEWER` |
| PR link | text | `RELAY_JIRA_FIELD_PR_LINK` |
| Review rounds | number | `RELAY_JIRA_FIELD_REVIEW_ROUNDS` |
| Findings fixed | number | `RELAY_JIRA_FIELD_FINDINGS_FIXED` |
| Tokens used | number | `RELAY_JIRA_FIELD_TOKENS` |
| Merge commit | text | `RELAY_JIRA_FIELD_MERGE_COMMIT` |
| Start date | date | `RELAY_JIRA_START_FIELD` (Jira's own `Start date` by default) |

The room sends Reviewer, Review rounds, Findings fixed and Tokens used with the PR link, so add the fields you want. Also turn on time tracking if you want the worklog. A field with no setting, or one the project lacks, is skipped. A write that Jira refuses is logged and does not stop the queue of writes. Text from a session or GitHub goes through the same clean-up and key scrub as every other field.

### 3. Saved filters

In Jira, open **Filters**, then **Advanced issue search**, switch to JQL, paste a line, and choose **Save as**. Replace `ABC` with your project key. The names of statuses are the ones from step 1, and the type `Jam` is the one `RELAY_JIRA_JAM_TYPE` names (set it, and add that type to the project); a filter that names a status the project lacks gives a Jira error, not a wrong list.

| Filter name | JQL |
| --- | --- |
| B58 Needs you | `project = ABC AND status = "Needs you" ORDER BY updated DESC` |
| B58 In review now | `project = ABC AND status = "In review" ORDER BY updated DESC` |
| B58 Merged today | `project = ABC AND status = Done AND resolution = Done AND resolutiondate >= startOfDay() ORDER BY resolutiondate DESC` |
| B58 Jams this week | `project = ABC AND issuetype = Jam AND created >= startOfWeek() ORDER BY created DESC` |

Notes:

- `Merged today` leaves out a ticket rejected as a duplicate or as won't do, since the room gives those another resolution (see above).
- `Jams this week` reads the issue type named by `RELAY_JIRA_JAM_TYPE`. When that setting holds a label instead of a type, use `project = ABC AND labels = jam AND created >= startOfWeek() ORDER BY created DESC`, with the label you set. With no setting, a jam is a plain ticket of the default type, and this filter finds none.
- To keep the room's own test tickets out of any list, add `AND labels != "b58-test"` before `ORDER BY`. Test tickets carry the title prefix `[B58-TEST]` and the label `b58-test`.

### 4. Dashboard

Open **Dashboards**, then **Create dashboard**, named `Building58`. Add one **Filter results** gadget for each saved filter above, in this order: Needs you, In review now, Merged today, Jams this week. Set each to 10 rows with the columns Key, Summary, Assignee, Updated. Add a **Created vs Resolved chart** on the project for the trend, and a **Filter results statistics** gadget on `B58 In review now`, with the statistic type **Labels**, if you want to see who holds what (see **Who works on a ticket**).

The filters are plain JQL and need no setting. The Jira site address and the account email stay in settings, never in a ticket, a PR or these docs.

## The start check

Start the room with `RELAY_TICKET_STORE=jira`. Before anything else loads, the relay checks, in this order, and stops with one line for the first thing wrong. If Jira only does not answer (no reply, a timeout or a 5xx), it logs the line and starts anyway, so queued writes are not stranded:

1. The settings: the address, the project key, the user and the token are set and well formed.
2. The address answers.
3. The login is taken (`RELAY_JIRA_USER` and `RELAY_JIRA_TOKEN`).
4. The project `RELAY_JIRA_PROJECT` is there and the account can see it.
5. The project has each status the status map names. The line names the missing ones and lists the project's statuses.

After these pass, the note also says which of `Bug`, `Story` and `Epic` the project lacks. That never stops the start.

No line holds the token.

## When Jira does not answer

An address that does not answer, a timeout (`RELAY_JIRA_TIMEOUT_MS`, 30 seconds), a 5xx and a 429 after the last try mean Jira is down. Then:

- The room keeps working on the tickets it last read. A list or a ticket is the last good one, with the queued writes applied.
- A change to a ticket (an update, a note) is queued in the room's state and the call returns the ticket as it will be. The queue is sent when Jira answers, oldest first, one at a time, so Jira sees the writes in the order they were made. A write that fails waits and is tried again, after 1 second, then double, up to 5 minutes. A restart keeps the queue.
- A new ticket is not queued, since its number is Jira's: it is refused until Jira is back, and nothing is filed. So is a change to a ticket the room has never read.
- An error Jira gave on purpose (a missing blocker, a status with no transition) is not queued. The caller gets it. A queued write that Jira then refuses is logged and kept aside (the last 50), and the writes behind it go on. A refused login (401, 403) keeps the queue where it is.
- A restart keeps the queue, but not the tickets last read: until Jira answers once, the Board cannot be read.
- After 15 minutes without an answer, Needs you has one item (kind `ticket-store`). It goes when Jira answers.

## Health

The Health floor of the Metrics page, and `GET /health` with the key (as `ticketStore`), show with Jira as the ticket store: the ticket store, the time of the last good read from it, the last error as one line, and the writes waiting for it. Without Jira, `ticketStore` is `null`.

## Give work to the room in Jira

Set `RELAY_JIRA_ROOM_USER` to the Jira account id of the user that stands for the room (empty by default, which turns this off). Find it in the profile address of the user, `.../people/<account id>`. Use a user apart from the API token's account if you can.

Each Autopilot tick the relay asks Jira, with one search, for the tickets of the project changed since its last look. It opens no port. The first look after a start sets the starting point and returns nothing, so a ticket assigned while the relay was down is not started: assign it again. The reader (`relay/jira-changes.ts`) only reads; what acts on a change is `relay/jira-assign.ts`, so a webhook can replace the search later with no other change (see `docs/jira-webhook-design.md`).

The rule: a ticket in Triage that a person assigns to the room user counts as the person's approval. The room moves it to Ready and puts a note on it that says who assigned it and when. It does not start the ticket when:

- the one who assigned it is the room's own account (the API token's account, or the room user itself);
- its title or body names `docs/constitution.md`, `CLAUDE.md`, `.github/workflows`, settings, trust, permissions or keys, or a session edited its text after it was filed. It stays in Triage with one note that says why, and the person approves it there;
- it is no longer assigned to the room user, or is not in Triage.

## Mentions of the room

With `RELAY_JIRA_ROOM_USER` set, a comment on a ticket of the project that mentions the room user (a `@` mention in Jira) and is written by a person is added to the room's ticket as a note for the Dev. The same look as above reads it, so it comes within one Autopilot tick.

- The note starts with `Jira comment <id> by <name> on <time> mentioned the room`, then the comment text. Each comment gives one note, also after a restart, since the id is in the note.
- The text is cleaned: control characters go, line breaks stay, and it is cut to 1500 characters. The name goes through the one-line clean-up.
- It is a note and nothing more: it never changes a status or a priority, and never starts a ticket. To start one, assign it to the room user.
- A comment by the room's own account (the API token's account) or by the room user is ignored. So are the room's own notes.
- A ticket that is done or rejected, or already holds the most notes a ticket may, gets no note. A mention made while the relay was down, before its first look, is not read: mention again.

## Comments on the ticket

With Jira as the ticket store, the room adds one short comment to the Jira ticket at each change of state of its task, from the account of the API token. The comment says the state and, once the task has one, the PR link:

| When | The comment starts |
| --- | --- |
| The room starts the ticket | `Started` |
| The task has a PR | `PR opened.` and the link |
| The review is on | `In review.` |
| The review asks for changes | `The review asked for changes.` |
| The room hands it to the person | `Handed to the person` |
| The PR merges | `Merged.` (`Done.` if the task ends without a merged PR) |

- One comment for each change of state, not one for each line of the log. The same state twice in a row gives no second comment, also after a restart. A state that comes back after another (in review, changes, in review) is a change, and is commented.
- The comment text goes through the room's one-line clean-up, so a session cannot put control characters or a long text in it.
- While Jira does not answer, the comment waits in the write queue (see above) and is sent in order when Jira is back. The task is never held for it. If Jira refuses the comment on purpose, the relay logs one line, does not retry it by itself, and the next change of state is commented as usual.
- The room's comments are in the ticket's notes on the Board too, as notes by "the relay".

## The PR as a link on the ticket

With Jira as the ticket store, or as the mirror, each PR of a ticket is one remote link (a web link) on its Jira issue, under **Web links**: the GitHub icon, the PR title, and a status of `open`, `merged` or `closed`. The summary of the link holds the branch name and, once merged, the merge commit.

- The room makes the link when the task has a PR and updates it at each change of state of the task. Jira keeps one link for each PR address, so a second update changes the link and never adds one. The same link twice in a row is not sent again, also after a restart.
- A PR that merged shows `merged` (resolved). A task that ends with no merged PR shows `closed`.
- If GitHub does not answer, the link still goes with what the room knows: the title `PR <number>`, no branch, and the status from the task.
- Title and branch go through the room's one-line clean-up and the key scrub.
- While Jira does not answer, the link waits in the write queue (see above) and is sent in order. If Jira refuses a link, the relay logs one line, the queue goes on, and the next change of state tries again.
- The account needs the project permission **Edit issues** (already listed above) to add a remote link. Nothing is added to the project and the start check has nothing more to list.

## The Jira key in the branch and the PR title

Once a ticket has a Jira key (for example `B58-123`), the room puts it in the name of the branch and at the start of the PR title, so the GitHub for Jira app, when it is installed on your Jira site, shows the branches, commits, PRs and builds on the issue. Without the app nothing breaks: the branch and the title are only named with the key. The room installs nothing in Jira.

- With Jira as the ticket store, the ticket id is the key: the branch is `task/B58-123-<title>-<id>` and the PR title is `B58-123: <title>`.
- With Jira as the mirror, the key is the one Jira gave the ticket when the room made it there: the branch is `task/B58-123-<title>-<id>` and the PR title is `B58-123 2262: <title>`, so the room's own number is still in the title.
- A ticket with no key, or one the mirror has not made in Jira yet when its task starts, is named as before (`task/<title>-<id>`, `2262: <title>`). Nothing waits for Jira.
- The Dev's brief names the title to use. If the Dev's PR is opened by the relay, it gets the same title.
- The title goes through the room's one-line clean-up and the key scrub. Text that is not a Jira key (a lowercase or odd id) is never put in a branch name.

## Test output and screenshots as files on the ticket

With Jira as the ticket store, or as the mirror, a test run's output or a browser screenshot that is part of the evidence is attached to the Jira issue as a file. The evidence comment itself is described under **Comments on the ticket**.

- The Dev names each file in the **Evidence** section of the PR description, one for each line that starts `Attach:` and holds a path inside the Dev's worktree, for example `Attach: evidence/test-output.txt` or `Attach: evidence/room.png`. At most 8 lines are read.
- Allowed types: `txt`, `log`, `json`, `md`, `out`, `xml`, `png`, `jpg`, `jpeg`, `gif`, `webp`. A path that is missing, that leaves the worktree (also through a link), or that is of another type is left out and logged. Nothing else changes.
- **Size limit.** `RELAY_JIRA_ATTACH_LIMIT` bytes, 1000000 by default. A file over the limit is not attached. The room adds one comment that names it, with its size and the limit, and says the rest of the evidence is in the PR.
- **Key scrub.** A text file goes through the key scrub before it is sent, so Jira holds no key. A picture cannot be scrubbed, so one whose bytes hold a key shape is not attached, and the comment says so. File names go through the one-line clean-up and the scrub.
- **Once.** A file is attached once for a ticket, name and content, also after a restart. The comment about files left out is made once for the same list.
- The files wait in the write queue while Jira does not answer, and go in order. A file Jira refuses (a 4xx) is logged and the queue goes on.
- The account needs the project permission **Create attachments**. The start check names a missing one in its one line (the same line as the fields above), and the room works without it.
- The Jira site address and the account email stay in settings, never in a ticket, a PR or these docs.

## The record audit

`bun relay/ticket.ts jira-audit [N]` reads the N newest finished tickets (the label `b58-done`, 20 by default, at most 100) from the Jira project and says, for each, which part of its record is missing. It needs `RELAY_JIRA_URL`, `RELAY_JIRA_PROJECT`, `RELAY_JIRA_USER` and `RELAY_JIRA_TOKEN` in its environment, the same settings as the room. It only reads, and it reads Jira itself, so it works the same with Jira as the ticket store and as the mirror.

| Part | Where the audit finds it |
| --- | --- |
| PR link | A remote link to a GitHub PR, or a value in the PR link field. |
| Evidence | The room's comment "Evidence from the PR description". The comment that says none was given counts as missing. |
| Review verdict | The room's comment "Review verdict". |
| CI line | The room's comment "CI at the merge". |
| Agent | The agent field, the label `b58-dev-NAME`, or a room comment that ends "By: NAME.". |
| Times | The Start date field with a date, or a worklog. A project with neither a Start date field nor time tracking is not audited for times, and the answer says so. |

Only a comment that starts "office-note by" counts, so a line typed in Jira never fills a part. The audit does not fix a record. Exit 0 when every record is complete, 1 when one misses a part, 2 when Jira cannot be read.

Health shows **Complete Jira records, last 7 days**: the share of the tickets finished in the last 7 days (up to 50) whose record is complete. The relay reads it in the background at most every 15 minutes (`RELAY_JIRA_AUDIT_MS`), only while Jira is the store or the mirror, and shows the last error when Jira cannot be read. It is in `GET /channels/{channel}/metrics` as `health.records`.
