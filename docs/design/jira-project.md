# Run the room as a software project in Jira (design, ticket 2505)

Design only. No code and no change to the constitution or CLAUDE.md. Read on main: the mirror (`relay/ticket-mirror.ts`),
the Jira store (`relay/ticket-stores/jira.ts`), the type map (`relay/jira-types.ts`), the parent rules (`relay/jira-relations.ts`),
the facts and components (`relay/jira-facts.ts`), the PR link and fix version (`relay/jira-links.ts`), the start check
(`relay/jira-start.ts`), the record audit and its Health view (`relay/jira-audit.ts`, read in `relay/metrics.ts`), the PM briefs
(`relay/pm-brief.ts`, `relay/pm-check-brief.ts`), the ticket form (`relay/ticket-form.ts`), the ticket routes (`relay/tickets.ts`)
and the room's shared-branch epics (`relay/epics.ts`, `relay/epic-plan.ts`). No Jira address, account or token is named here.

## What is wrong today

- Of 316 done tickets, 37 have a parent. Nothing on a ticket says which roadmap item it serves, so the mirror cannot write a parent.
  The person linked 11 tickets to four roadmap epics by hand (label `b58-roadmap`).
- The mirror makes an epic of any ticket that a title "N part K: ..." points at (`relay/ticket-stores/jira.ts`, `howOf`, header line "epic"). So
  "2229 part 1" became the epic of its own part 2, and a jam ticket became an epic.
- "Epic" means two things: a Jira epic, and the room's shared branch (`relay/epics.ts`, `relay/epic-plan.ts`, the `/epics` route, `container` in `relay/tickets.ts`).
- A Jira space with the Backlog feature on hides a new issue from the board. The mirror creates the issue and never places it on the board (no file in `relay/` reads the board or backlog).
- A ticket gets no fix version unless the version already exists in Jira (`relay/ticket-stores/jira.ts`, the `putLink` part: it finds a version by name and never creates one).
  Components are written, from the folders a PR changed (`relay/jira-facts.ts`, `componentsOf`).

## 1. The levels

| Level | In the room | Jira type |
| --- | --- | --- |
| Roadmap item | A goal the person names, with a one-line goal and a "done when" line. It is not a ticket a Dev builds. | Epic (label `b58-roadmap`, as the person made by hand) |
| Epic | A group of tickets that together deliver one roadmap item, or a smaller goal the PM cuts. A roadmap item has one epic to start with. Same Jira type as above: the label says which is a roadmap item. | Epic |
| Story | A ticket of kind `feature`: a behavior a user sees. | Story |
| Task | A ticket of kind `docs`, `tests`, or the default kind. | Task |
| Bug | A ticket of kind `bug`. | Bug |
| Jam | A ticket of kind `jam`. Not a level. It keeps `RELAY_JIRA_JAM_TYPE` (`relay/jira-types.ts`). It is never an epic. | As set, else Task |
| Spike | A ticket of a new kind `spike`: a question to answer, ending in a note, with no product code. | Task with the label `spike`, or Spike when the project has the type |

`typeFor` in `relay/jira-types.ts` decides the type. Today `container: true` gives Epic. That stays, but only a ticket the person marked a
container (CLAUDE.md, the parked-and-container rule) is an Epic. The PM never marks one: for a new roadmap item it files an ordinary ticket that asks the
person for the epic, and the person marks it. A hand-made Jira epic (such as the four roadmap epics) is also an epic, with no room ticket. A ticket that
is only named in a "N part K" title no longer becomes one (section 4).

**The room's shared-branch epic is renamed "shared branch" in every word a person reads** (the page, briefs, docs), with the route `/epics` and the
stored field `container` unchanged so nothing breaks. Jira's "epic" then means only a Jira epic. The rename is words only (build ticket 6).

## 2. The field

One new ticket field: `parent`, the id of the roadmap item or epic the ticket belongs to (a room ticket id, or a Jira key when a person sets it).

- Set by: the person (route `POST /channels/{channel}/tickets/{id}/edit`, beside the `EDITABLE` and `PERSON_ONLY` lists in `relay/tickets.ts`), and the PM
  at filing (`ticket.ts create --parent ID`) and on a Triage or Ready ticket. A Dev, a reviewer, the Lead and the manager may not (403).
  A parent may be changed only while the ticket is in Triage or Ready. After a start it is fixed, as the kind is.
- Written by the mirror as the Jira parent, with the type rules of `relay/jira-relations.ts` (`parentFor`: an Epic takes a child of any type).
  The write uses the mirror's id map (`relay/ticket-mirror.ts`, the `ids` rule) the same way `partParent` does today.
- A parent the person made by hand in Jira is **never removed**. The mirror writes a parent only when the room ticket has a `parent`, and never
  sends a parent of null. When the room's `parent` and a hand-made parent differ, the mirror keeps the hand-made one and adds one note on the ticket
  (once, through `relay/jira-comments.ts`). This follows docs/jira.md: an edit in Jira is not read back, but the room does not destroy it either.
- What it may name: a room ticket that is marked a container, or a Jira key of the form KEY-N, for an epic that exists only in Jira (the four roadmap
  epics). The route checks the shape of a Jira key and cannot read Jira; the mirror checks at write time that the issue is an Epic, and if not, skips the parent
  and puts one note.
- Rule-shaped, so code: the field is a 4xx when it is neither of these, or is the ticket itself.

## 3. The PM's work while the board is in Jira

When `RELAY_TICKET_STORE` or `RELAY_TICKET_MIRROR` is `jira`, the PM files and checks against this list.

| Rule | Where |
| --- | --- |
| Every ticket has a `parent`, or a written reason for none (field `noParentWhy`, one line). A container (epic) ticket is exempt: it is a top level item and has no parent. | **Relay code.** `ticket.ts create` and the edit route refuse a ticket with neither, while Jira is in use, unless it is a container. Tests: a ticket with neither is refused, with one of them is filed, a container with neither is filed. |
| A ticket has a type (the kind) | Relay code: `kind` is already required by the PM brief; the create route refuses a missing kind while Jira is in use. |
| A ticket has acceptance criteria | Already code: the form check (`relay/ticket-form.ts`, `formOf`, the "needs detail" mark). No change. |
| A ticket has a size | **Relay code.** A `size` of S, M or L (L means the PM should cut it). The route refuses a missing size. Not mirrored (section 7). |
| A new roadmap item gets its epic first, before its tickets | Relay code: a ticket's `parent` must name a container or a Jira epic key, so the filing fails until the epic exists. The PM cannot mark a container (person only), so it files the ticket that asks for the epic and waits. |
| An epic has a one-line goal and a "done when" line | Relay code: an epic (`container` or roadmap) body is checked for a `Goal:` line and a `Done when:` line, beside `formOf`. |
| Choosing which epic a new idea belongs to, cutting an epic into stories, judging a size | **PM brief** (`relay/pm-brief.ts`, `relay/pm-check-brief.ts`). These need judgment, so they are not a rule. The brief says only what to pick, and the code above refuses a bad filing. |

The two PM briefs share one line about the parent rule, so they cannot differ (as the ticket form lines do now).

## 4. Part tickets

"N part 1" and "N part 2" become **siblings under the epic of N**, not parent and child.

- Today `partParent` (`relay/ticket-mirror.ts`) makes ticket N the parent. The change: a part's Jira parent is the `parent` field of its ticket, and it
  inherits N's `parent` when N is a roadmap item, and otherwise the part gets the parent of N. A part stays linked to its siblings with "relates to" (the
  link types of `relay/jira-relations.ts`).
- The mirror stops changing the type of ticket N to Epic (`howOf`, and `closeEpic`, in `relay/ticket-stores/jira.ts`).
- What happens to the 12 old epics: **nothing is rewritten without a yes.** A dry run (build ticket 4) reads the project and prints one line per old epic:
  its key, its title, its type, its children, whether it is a part epic (its title has "part K"), a jam ticket or a roadmap item, and the change it would make
  (retype to Task, move its children under their real epic, or leave). It writes nothing to Jira. The person reads the list and answers yes, no or
  "only these" per line. The write (build ticket 5) runs only on a yes, one epic at a time, and can be stopped.
- This note cannot list the 12 epics: no session of the room reads Jira from this checkout, and the repo is public. The dry run lists them for the person.

## 5. Releases

- A merged ticket gets the fix version of the **next image release** (the next `v*` tag, `.github/workflows/release.yml`). Today `releasesOf` in
  `relay/jira-links.ts` reads the tags and sets the version on a ticket only after the tag exists, and only when the Jira version exists already.
- Decision: before the tag exists, a merged ticket carries the next version, the tag after the newest one with one more patch (`v0.12.1` then `0.12.2`), and a
  tag that is cut with a larger number (a minor bump) moves each ticket not yet released to the real one at the next hourly `releaseTick`.
- The mirror **creates** a version when Jira lacks it (name only, unreleased). It never closes one.
- **The person closes (releases) a version**, in Jira, when the tag's image is published. The room never marks a version released. This is a one-way
  door for the reports, so it stays with the person.
- Rule-shaped and in code: the version name, its creation and the move from the guess to the real tag.

## 6. The board

The mirror must never hide a ticket.

- At the start check (`relay/jira-start.ts`) the room reads the space's board and features. When the Backlog or Sprints feature is on, the start check says
  so in its one note line (it never stops the start, as the other notes do).
- While the feature is on, each issue the mirror creates is also put on the board: with Sprints, into the active sprint; with Backlog only, moved out of the
  backlog to the board's first column. A failure of this step is logged and queued like any refused write (2253), never silent, and the ticket is still created.
- Rule-shaped, so code, with a test on the fake Jira (`relay/test/fake-jira.ts`) that has the feature on.
- The person may still turn the feature off; the mirror then does nothing extra.

## 7. What is not mirrored, and why

| Field | Decision |
| --- | --- |
| Components | Already written from the folders a PR changed (`relay/jira-facts.ts`). Kept. Not set at filing: the folder is not known until a PR exists. |
| Story points | **Not mirrored.** The room's `size` (S, M, L) is a planning hint for the PM and the person, and the room measures work by tokens and review rounds (`relay/jira-facts.ts`, `relay/jira-links.ts`). A point count would be a number nobody checks. |
| Sprints | Not created by the room. Used only to keep a ticket on the board (section 6). |
| Assignee | Not set: the room shows the session as the label `b58-dev-NAME` and the Agent field (`relay/jira-board.ts`). A session is not a Jira account. |
| Priority, status, labels, PR link, facts | Already mirrored. No change. |
| Roadmap epics made by hand | Left as they are. The mirror never edits an epic it did not create, except to add children. |

## 8. The evidence

- One number on the Health line: **the share of tickets with a parent**, counting every open ticket and every ticket done in the last 14 days, as a whole percent.
  A ticket with a written `noParentWhy` counts as having one. It sits beside the records line that `relay/jira-audit.ts` gives (`records` in `relay/metrics.ts`).
  It is computed from the room's tickets, not from Jira, so it works with the mirror and the store.
- The bar: **90 percent or more**, with no open ticket without a parent or a reason. Today it is near 12 percent (37 of 316). Health shows the number in the
  warning colour under 90. The bar and the rule in section 3 do not change a ticket that is already done.
- The number is one plain fact. It does not start, stop or move work.

## What the person decides

1. The words: "shared branch" for the room's epic (section 1). The alternative is "landing branch".
2. Whether a roadmap item and an epic are the same Jira type with a label (proposed), or whether the project gets a separate type.
3. Whether the `parent` rule (or a written reason) is refused by the relay while Jira is in use (proposed), or only shown in Health.
4. Who may set `parent`: the person and the PM (proposed). Who makes an epic: the person only, as today (proposed); the PM asks with a ticket.
5. Whether a merged ticket gets the guessed next version before the tag exists (proposed), and that the person closes each version.
6. Whether the room may put a ticket on the board when Backlog or Sprints is on, including into the active sprint (proposed).
7. The bar: 90 percent (proposed).
8. The yes or no on each of the 12 old epics, after the dry run. No write happens before that.

## Build tickets, in the order to build them

Each is one pull request. Grep a file name before you create it (L-23).

### 1. Ticket field `parent` and `noParentWhy`, with the route rules

**Why.** Only 37 of 316 done tickets have a parent, because no ticket can name one (section 2).
**What to build.** Store a `parent` (a ticket id) and a `noParentWhy` (one line) on a ticket. `ticket.ts create --parent ID` and the edit route set them
(`relay/tickets.ts`, beside `EDITABLE`). Only the person and the standing PM may set them, and only in Triage or Ready. The id must be a container or a Jira epic key
and not the ticket: a room container, or a Jira key KEY-N (shape checked only). A container is exempt from the rule below. While Jira is the store or the mirror, a create with neither a parent nor a reason is refused. Header blocks and `relay/api-routes.json`,
`relay/api-schemas.ts` and `docs/openapi.json` change in the same PR.
**Acceptance criteria.**
- [ ] A Dev's token gets 403 and the PM's token 200, in one test (`relay/test/ticket-parent.test.ts`).
- [ ] A ticket with neither field is refused while Jira is on, and filed with either (same test).
- [ ] With GitHub as the only store the rule does not apply.
- [ ] `bun run openapi` output is committed.
**Out of scope.** The Jira write, the PM brief, size, the Health number.

### 2. The mirror writes `parent` as the Jira parent, and never removes a hand-made one

**Why.** Section 2. The 11 tickets of 2027-01-02 needed hand links.
**What to build.** In `relay/ticket-mirror.ts` and `relay/ticket-stores/jira.ts`, send the ticket's `parent` as the Jira parent through the id map. Never send a
null parent. A hand-made parent that differs stays, with one note once.
**Acceptance criteria.**
- [ ] On the fake Jira, a ticket with a parent is written with it (`relay/test/jira-mirror-parent.test.ts`).
- [ ] A hand-made parent is still there after a later write, and the note is put once (same test, with a refused case: a write with no `parent` does not clear it).
**Out of scope.** Part tickets and the part-title epic rule (ticket 3), old epics (tickets 4 and 5).

### 3. Part tickets are siblings

**Why.** Section 4: "2229 part 1" became the epic of part 2.
**What to build.** Remove the type change to Epic and `closeEpic` from the part rule. A part gets the `parent` of its ticket N, and a "relates to" link to its earlier part.
**Acceptance criteria.**
- [ ] Two parts of one ticket are siblings under the epic of N, and N stays a Task (fake Jira test in `relay/test/jira-store.test.ts`).
- [ ] A part with no epic keeps the current Sub-task fallback only when the project has no Epic type.
- [ ] A ticket only named in a part title no longer gets the Epic type from `relay/jira-types.ts` or the store.
- [ ] Tests that asserted the old epic-of-parts behavior are changed, and the PR says why.
**Out of scope.** Changing issues already in Jira.

### 4. Dry run of the 12 old epics

**Why.** Section 4: the old epics are partly wrong, and the person decides each.
**What to build.** `bun relay/ticket.ts jira-epics` (beside `jira-audit` in `relay/ticket.ts`): reads the project and prints one line per epic with its key, title,
children, its kind (part epic, jam, roadmap) and the change it would make. It writes nothing. Exit 0.
**Acceptance criteria.**
- [ ] On the fake Jira, with a part epic, a jam epic and a roadmap epic, each gets the right line (`relay/test/jira-epics.test.ts`).
- [ ] A test asserts that no write request was sent.
- [ ] No site address, account or token is in the output (`redactJira`).
**Out of scope.** Any write to Jira.

### 5. Apply the old-epic changes the person said yes to

**Why.** Ticket 4 lists them, and the person answers.
**What to build.** `bun relay/ticket.ts jira-epics apply KEY,KEY`: retypes or moves the named epics only, one at a time, and prints each. A key not in the dry run list is refused.
**Acceptance criteria.**
- [ ] A named epic changes, an unnamed one does not (fake Jira).
- [ ] A refused write stops the run and says which keys were done.
**Out of scope.** Any epic the person did not name. Run only after the person's yes.

### 6. The word "shared branch"

**Why.** One word with two meanings (section 1).
**What to build.** Change each word a person reads (office page, briefs, `docs/`, header blocks) from the room's "epic" to "shared branch". The route, the stored field and the tests' ids stay.
**Acceptance criteria.**
- [ ] A test fails if a brief says "epic" for a shared branch (`relay/test/plain-words.test.ts` style).
- [ ] The Jira epic is still called an epic in the PM briefs.
**Out of scope.** Renaming the route, the file names or `container`.

### 7. Rules for the PM in code, the spike kind, and the PM briefs

**Why.** Section 3: the rule-shaped parts are in code, not in the brief.
**What to build.** The create route refuses a missing kind or size (S, M, L) while Jira is in use, and an epic without a `Goal:` and a `Done when:` line. Add the kind `spike` (the kinds list, the kind check, and `typeFor` in `relay/jira-types.ts`: a Spike type when the project has it, else Task with the label `spike`). Both PM briefs
(`relay/pm-brief.ts`, `relay/pm-check-brief.ts`) carry the same one line that says what to pick.
**Acceptance criteria.**
- [ ] Each refusal has a passing input next to it in the same test.
- [ ] A `spike` ticket is filed, and gets the Spike type or the Task with the label (fake Jira test); a kind not in the list is refused.
- [ ] The two briefs hold the same line (test).
**Out of scope.** The parent rule (ticket 1), a size in Jira.

### 8. Fix version: create it, move it, leave closing to the person

**Why.** Section 5: "what shipped in 0.12.1" cannot be asked today.
**What to build.** In `relay/jira-links.ts` and the store, give a merged ticket the next version (newest tag, patch plus one) and create it in Jira when it is missing. At each `releaseTick`, a ticket not released yet moves to the real tag. Never mark a version released.
**Acceptance criteria.**
- [ ] A merged ticket gets a created version (fake Jira test in `relay/test/jira-links.test.ts`).
- [ ] After a tag with another number, the ticket moves to it.
- [ ] No request marks a version released.
**Out of scope.** Closing a version, components.

### 9. Keep a new ticket on the board

**Why.** Section 6: the Backlog feature hid every new ticket.
**What to build.** Read the board and its features at the start check. With Backlog or Sprints on, say so in the start line, and put each new issue on the board (the active sprint, else the first column).
**Acceptance criteria.**
- [ ] With the feature on, on the fake Jira (`relay/test/fake-jira.ts`), a new issue is on the board; with it off, no extra request is sent.
- [ ] A refused board write is queued and logged, and the ticket is still created.
**Out of scope.** Creating a sprint.

### 10. The Health number: share of tickets with a parent

**Why.** Section 8: one number, and a bar.
**What to build.** A `parents` view: the percent of open tickets and of tickets done in the last 14 days that have a `parent` or a `noParentWhy`. Show it on the Health line beside `records`, in the warning colour under 90.
**Acceptance criteria.**
- [ ] A plan-level test with tickets at 89 percent and 90 percent (`relay/test/parent-share.test.ts`).
- [ ] No tickets gives no number, not 100.
**Out of scope.** Starting or stopping work from the number.
