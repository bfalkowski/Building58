// Needs you: one list of what the person has to do now, from state the relay already keeps. relay/needs-you.ts
// gathers that state and the Needs you panel on the room page (office/needs-you.js) shows the list. The huddle
// headline (relay/huddles.ts) and the Board's Waiting on you column (office/board-model.js) count from the same
// list, so all three agree. A plain function with no side effects, so the tests run it without a relay.
//
//
//   listOf({ seats, tasks, waits, relays, desks, mains, mainFixes, writes, claude, skills }) -> [{ kind, who, terminal, task, ticket, pr, line, link }]
//   A main fix is { url, line } for a red main that is still red after the relay reran it once (relay/main-red.ts). It shows as kind
//   main-fix, in place of the plain main line for the same run. A main-fix item carries pr when the fix PR waits only on the person's merge (ticket 2480), which the push rows read.
//   severityOf(kind) -> 'high', 'normal' or 'low'. SEVERITY names the kinds that are high (relay/needs-alert.ts pushes those when left
//   alone) and low; every other kind is normal. relay/needs-you.ts puts it on each item as severity.
//   writeLine(write) -> the line for one GitHub write that failed, which the ticket's card shows too
//
// push is [{ id, line }] from relay/alert.ts problem(): one item, kind push-channel, while no push channel is set or its host is not on the egress list. A test message taken clears it.
// startCheck is [{ id, kind, line }] from relay/start-check.ts: one item for each start check that fails (git identity, remote), and the reviewer's gh login (relay/reviewer-login.ts), kind start-check.
// redIdle is [{ id, line, pr }] from relay/mechanic.ts: one handed-over item for each PR whose newest commit stayed red with its Dev idle for the limit of the red-idle row (relay/wait-ladder.ts, 30 minutes).
// autopilotOff is [{ id, line }] from relay/autopilot.ts: one item while Autopilot is off because it turned itself off for a start the room could not make (relay/autopilot-plan.ts offItem), kind autopilot-off, high, pushed at once.
// reviewStuck is [{ id, kind, line, pr }] from relay/autopilot.ts: one item for each PR whose review did not start within the limit (relay/review-wait-plan.ts), kind review-stuck.
// strays is the items of relay/workflow-push.ts for a local branch with no open task that holds a workflow commit GitHub lacks (branch, cwd, commits, files, command), kind workflow-push, one for each branch.
// noPrHold is [{ id, kind, line }] from relay/autopilot.ts: one item while two tasks in a row ended with no PR and Autopilot holds new starts (relay/no-pr-hold-plan.ts), kind no-pr-hold.
// epics is [{ id, kind, line }] from relay/epic-plan.ts itemsOf: a landing PR that waits for the person, a conflict when main is merged into an epic branch, or a red run on it, kind epic.
// quietRoom is [{ id, kind, line }] from relay/quiet-room.ts: kind quiet-room, the room stopped with work left, or nothing-to-start, Autopilot has no approved ticket and no PR to work on.
// holdLook is [{ id, ticket, line }] from relay/ticket-hold.ts: one item for each held ticket whose look again day has come, kind hold-look.
// partsHeld is [{ id, ticket, line }] from relay/tickets.ts: one item for each Started ticket whose PR merged and whose parts hold (relay/parts.ts) is a day old, kind parts-held.
// wake is [{ id, ticket, line }] from relay/wake.ts: one item for each parked ticket whose wake condition is met, kind wake. The ticket stays in Parked.
// setupMerges is [{ id, pr, ticket, head, files: [{ file, diff }] }] from relay/autopilot.ts: a PR that Autopilot merged under the Let Autopilot merge a Dockerfile, compose or CI PR rung, kind setup-merged, low, with the diff of those files.
// oldCheckouts is [{ id, task, line }] from relay/old-checkouts.ts: a finished task whose checkout holds work GitHub lacks, kind old-checkout, one for each task.
// image is [{ id, line }] from relay/image-need.ts: kind image-old, the running image is older than the code needs.
// storeHealth is [{ id, kind, line }] from relay/store-health.ts: kind wip-snapshot (relay/wip-snapshots.ts, no snapshot of a Dev's work worked for 15 minutes), store-queue, saves wait and none was written for 5 minutes, and store-backup, the last database backup is older than 36 hours or never worked, and backup-tool (high), pg_dump is missing or older than the server (relay/backup-tools.ts), and ticket-store, Jira has not answered for 15 minutes, and ticket-mirror (high), the ticket mirror's oldest unsent write is older than 15 minutes.
// A seat is one running session: { terminal, who, denied, role, live, cause, message, screen, task, stuckWhy, spoke, fresh, continuing, noFirstHook },
// where live and cause come from relay/liveness.ts, screen is 'menu' or 'trust' when a question is on its screen (a menu
// only once it has been open 5 minutes, and then menu is { text, choices } as the screen shows them, relay/known-prompts.ts),
// noFirstHook says it has sent no hook since it started, for 5 minutes (relay/first-hook.ts),
// spoke says a turn of it has begun, fresh says it started under a minute ago with no turn yet, and continuing
// says the relay still has a continue prompt for it after a restart cut its turn short (relay/sessions.ts).
// A task is one started ticket: { id, copies, ticket, title, state, pr, prOpen, prMerged, prClosed, owner, note, reviewRuns, pipelineWaits,
// spendHold, handedOver, devSaysBug, setupFailed, setupRunning, workflowPush, pushRefused, reviewedSince, onlyYouMerge, reviewFailed }, where setupFailed is { timedOut, output } while the repo's setup failed and the brief is held, setupRunning says the setup still runs (the Dev is idle by design, so it gets no prompt item), and workflowPush is { branch, commits: [{ sha, subject }], files: [{ file, diff }], command } while a refused workflow push waits on the person, and pushRefused is { why, commits, stat } when the push hold refused its Dev's push, and owner is the terminal of its Dev while
// that session runs, pipelineWaits says its open PR's pipeline is running or failing, devSaysBug says Autopilot handed
// it over because its Dev says a finding the merge review marked non-blocking is a bug, reviewedSince is the last
// review posted after Autopilot handed it over because nothing moved it: { kind, commit, url, current }, where current
// says the PR's head is that commit, and reviewFailed is why its PR's automatic review could not start, once the
// relay stopped trying.
// A wait is one saved message (relay/delivery.ts) that has not gone in for a long time: { terminal, who, minutes,
// why }, where terminal is the running session it is for, and why says in plain words what holds it.
// A relay is another relay on this room's state folder (relay/old-relays.ts): { pid, file, port, started, paused, worker }.
// desks is reviews that wait for a desk while the relay may stop no session: { prs, taken }, the longest wait first.
// githubLimit is { reset } while GitHub's request limit is at 0 until the reset time in milliseconds (relay/gh.ts limitOf), or null.
// signIn is { at, who } while a Claude sign-in failure is kept (relay/pause.ts signInOf), or null.
// bench is { was, now } with each side { model, claude }, from relay/bench-versions.ts dueOf, or null.
// claude is the Claude Code the sessions run, from relay/claude-version.ts: { version, oldest, newest, ok }.
// skills is what relay/skills.ts lacking() gives, or null: { roles: [{ role, names }], commands, differs: [{ id, want, have }] }, where
// roles are the roles whose skills are not installed, commands install them (with docker compose exec in a container), and differs
// are plugins installed at another version or commit than plugins.json pins, each side as { version, commit }.
// A main is one base branch whose latest CI run failed (relay/main-ci.ts): { name, branch, run: { workflow, sha, url, conclusion } }.
// A write is one ticket whose last write to the GitHub ticket store failed (relay/ticket-stores/github.ts):
// { id, what, message, inMs }, where message is what GitHub said and inMs is the time to the next try.
// leadStuck is the items the Lead named on three passes in a row without acting: { item, why, passes }.
// lead is set while Let the Lead unstick the board is on: { waitMs, now, tried }. A Dev stopped with no PR (kind prompt) and a task
// in Waiting on you whose Dev is idle (kind waiting) are the Lead's first (relay/stuck-watch.ts raises them for it): they
// stay off the list until their Dev has been idle for waitMs, and then the line says what the Lead tried, from tried, the
// Lead's last --why for the ticket (relay/lead-stuck.ts), or that it has not said.
// WHY is why only the person can do it, one phrase for each kind. relay/needs-you.ts puts it on each item as why, and the page shows it under the line.
// triage is the tickets in Triage: [{ id, title }] (relay/tickets.ts triagedOf).
// ready is { count, merges }: the tickets in Ready (relay/tickets.ts readyCountOf) and the PRs merged in the last 7 days (relay/needs-you.ts).
// goals is [{ id, line, met }] from relay/goal.ts needsOf: one item for each goal the executive floor refused, stalled or met, kind goal (normal), or goal-met (low) when met is true.
// monitor is [{ id, line }] from relay/monitor.ts needsOf: one item, kind monitor, while the monitor has turned itself off for a kept share under the floor and the switch is still off.
// shadowBar is [{ id, line }] from relay/shadow-bar.ts, kind shadow-bar: a rung whose bar is met while its shadow is active.
// seenTwice is [{ id, lesson, line, draft }] from relay/seen-twice.ts, kind seen-twice, link { lesson }.
// undone is [{ id, ticket, task, worker, line }], the undos of relay/undone-plan.ts needsOf.
// A task's waitingProposals is the ids of the proposals the PM has not decided that name the task's PR (relay/proposals.ts); a waiting or handed-over item of the task then says it waits on them.
// lateProposals is [{ id, pr, line }], the proposals of a PR that the PM left undecided past the limit (relay/proposal-wait.ts).
// flakes is the PRs that failed a known flaky test again after the relay reran it once: { pr, checks, ticket } (relay/flake.ts).
//
// One rule for each kind. A session gives at most one item, and so does a task. A task whose Dev already has an
// item gives none, since answering the Dev is the one move. The kinds, most urgent first:
//   relay        another relay uses this room's state folder, so it can erase what this relay saves
//   sign-in      Claude rejected the room's sign-in (relay/pause.ts signInOf): one line with what to do, until the room is resumed
//   github-limit GitHub's request limit is at 0 (relay/gh.ts limitOf): the relay sends no request until the reset time, shown in the line, and starts again by itself, so the item is gone then
//   permission   a session waits on the person, and its message asks for permission
//   one-way-door a session waits at a question that names a merge, a delete, a change of trust or a key (relay/prompt-limit.ts): high severity, so it is pushed once; the relay never answers it
//   question     a session waits on the person for anything else, or a question is on its screen
//   denied       auto mode refused a tool call of a session, and it has begun no turn since (relay/terminal.ts): the session,
//                the command and the reason
//   desks        reviews wait for a desk, and the relay may stop none of the sessions that hold them all
//   main         the latest push run of CI on main failed, so Autopilot merges only the fix into that branch
//   oom          the system killed a program for lack of memory in the last day, from the room sample: one line with the last time
//                or, when none was killed, memory held by programs at 85% of the limit or more for 5 minutes (relay/health-plan.ts).
//                One item either way, with the top process groups by memory (input.memory, from relay/room-health.ts).
//   bench        the reviewers run on another model or Claude Code than the last bench run did (relay/bench-versions.ts): one line with
//                the old and new model and version, and the command that records the next bench run
//   skills       a skill named in a role's settings is not installed, or a pinned plugin is installed at another version
//                or commit: one line with the roles, the install commands and the versions, until it is put right
//   ticket-write the last write to a ticket's GitHub issue failed, until a write goes through, GitHub shows what it
//                wanted, or a read comes after the wait
//   merged       a task's PR merged on GitHub, whoever merged it, and its task is not Done: the line has a Done button
//   closed       a task's PR was closed on GitHub without a merge: the line has no Done button
//   merge        an open PR that only the person may merge
//   image-old    the running image is older than docker/image-needs.json says the code needs (relay/image-need.ts): one item, "Pull a new image", with the reason
//   relay-behind the relay runs code more than an hour behind main, or at once when main changes the room's setup,
//                which only the person's Update pulls (relay/relay-behind.ts, relay/setup-files.ts)
//   folder-off   the relay's folder is off main (detached after a rollback, or on another branch), so Update refuses it: one high item at once with
//                the command that puts it back, which relay/needs-alert-rules.ts pushes (input.off, relay/relay-behind.ts offMainOf)
//   lead-stuck   an item the Lead named on three passes in a row and did not act on, with the Lead's reason
//                (relay/lead-stuck.ts), while Let the Lead unstick the board is on
//   workflow-push a task's Dev committed a workflow file that GitHub refuses the room's App to push: Push this as you, with the
//                branch, the commits GitHub does not have, the diff of each workflow file and the command to run (relay/workflow-push.ts)
//   rollback-signal a sign that a merge the Lead or Autopilot made was bad (reverted, main red on it, its ticket reopened, a bug names it),
//                with the PR and the level the relay lowered it from, or why it did not lower it, while Lower the trust level when a
//                room merge goes wrong is on, for 3 days or until dismissed (relay/rollback-signals.ts)
//   spend-cap    a ticket's Dev was stopped at its spend cap (relay/spend-cap.ts): the spend so far and the cap, with a Raise the cap and
//                resume button and a Keep it stopped button. A task whose hold the person kept gives no item, and its other items are left out
//   incident     a change failure (a rollback, a merged revert PR, or main red over an hour): what happened, and that a
//                review is under way, for 3 days or until dismissed (relay/incidents.ts)
//   pause-review the manager's pause ended and you have not said whether it was needed: its reason, how long, what changed, and
//                Yes, Partly and No buttons (relay/incidents.ts, POST /needs-you/pause-verdict)
//   worker-broken a kind of jam that a person fixed by hand in the last 7 days while the relay worker that covers it fixed none:
//                "this worker may be broken" (relay/worker-alive-plan.ts)
//   proposal-late a Dev's proposal that names a PR waited past the limit with no decision of the PM (relay/proposal-wait.ts)
//   came-back    a jam of a kind marked fixed (relay/jam-kinds.ts): the fix did not hold, for 3 days or until dismissed
//   seen-twice   a lesson seen a second time with no check ticket and not marked cannot check (relay/seen-twice.ts): one item for each lesson, with
//                the latest two sightings and a drafted ticket (draft: { title, text }), and the answers File the check, The relay cannot check this and Drop
//   undone       a person undid an action of the relay, Autopilot or the Lead within 24 hours of it (a task it moved and the person moved back, a ticket
//                it rejected or closed as a duplicate and the person brought back, a Dev it restarted and the person stopped): the action and who
//                undid it, for 3 days or until dismissed (relay/undone-plan.ts)
//   flake        an open PR that failed a known flaky test again after the relay reran it once, with Let the Lead
//                unstick the board off (relay/flake.ts)
//   setup        a task's checkout failed or timed out in the repo's own setup (relay/repo-setup.ts), so its Dev has no brief:
//                the last lines of the setup's output, until the brief goes in (Bring back) or the task is removed
//   push-refused an open PR whose Dev's push the push hold refused after a merge verdict, with the reason and
//                a Fix it button that lifts the hold, unless the hand-over for a Dev's bug claim has that button
//   handed-over  an open PR's task that Autopilot handed over, in any column until the person moves its
//                card, with Autopilot's reason, or, for a stall, with the next step a review posted
//                after it gives
//   review       an open PR whose automatic review could not start, with the reason, unless a review of it runs
//   waiting      any other task in Waiting on you, unless a review of its PR runs, its pipeline waits, or its
//                Dev is at work
//   wake         a parked ticket's wake condition is met (relay/wake.ts): a date came, a PR merged, a run passed or another ticket closed. One item for each ticket, with its reason. The ticket stays in Parked until you move it
//   triage-full  Triage holds 20 or more tickets: one line with the count, shown in place of the triage line, until fewer wait
//   triage       tickets wait in Triage for the person: one line, naming the ticket when one waits and giving the count
//                when several do, with the next step: approve, or ask the PM to change them
//   ready-full   Ready holds more than 100 tickets: one line with the count and the days of work at the pace of the last 7 days of
//                merges, linking to the Board's Ready column, until 100 or fewer wait
//   stuck        the relay told a session something, and no turn began after it
//   stuck-job    a job of a session with no CPU and no new output for 30 minutes (relay/jobs.ts): the line has an
//                End it button, which ends that one process and not the session (relay/stuck-jobs.ts)
//   undelivered  a saved message for a running session has waited long, unless that session has another item
//   copies       a task's checkout holds untracked iCloud copies of tracked files, named like them plus " 2"
//                (relay/icloud-copies.ts): they hold no merge and fail no lint, and the line names them with a Move them away button
//   prompt       an idle Dev on a task in Building or Changes requested with no PR, unless it has just started or
//                the relay still has a continue prompt for it; or an idle PM that relay/stuck-watch.ts holds as left idle
//   gone         a task in Building or Changes requested with no PR whose session has ended
// link says what the page opens: { terminal } for a session, { column } for a Board column, { url } for a PR, { ticket } for a Board card,
// and { stop } for another relay, its pid, which the page's Stop button stops. A hand-over whose Dev says a finding
// is a bug also has { fix }, its task's id, which the page's Fix it button sends to POST /autopilot/fix. A merged line has
// { done }, its task's id, which the page's Done button sends to POST /tasks/<id>/move with { to: 'done' }.
import { oneLine, keepLines } from './clean.ts';
import { stepOf } from './wait-ladder.ts';
import * as spendPlan from './spend-cap-plan.ts';

const SEVERITY = {
  high: ['autopilot-off', 'relay', 'main-fix', 'main', 'oom', 'one-way-door', 'ticket-mirror', 'backup-tool', 'quiet-room', 'folder-off'],
  low: ['goal-met', 'claude', 'skills', 'ticket-key', 'merged', 'closed', 'setup-merged', 'triage-full', 'triage', 'ready-full', 'copies', 'prompt', 'gone']
};
const severityOf = (kind) => (SEVERITY.high.includes(kind) ? 'high' : SEVERITY.low.includes(kind) ? 'low' : 'normal');

const DIFF_LIMIT = 6000;
const KINDS = ['relay', 'sign-in', 'github-limit', 'permission', 'one-way-door', 'question', 'denied', 'desks', 'main-fix', 'main', 'relay-behind', 'folder-off', 'image-old', 'oom', 'claude', 'bench', 'skills', 'ticket-write', 'ticket-key', 'ticket-changed', 'merged', 'closed', 'merge', 'lead-stuck', 'manager-note', 'rollback-signal', 'spend-cap', 'incident', 'pause-review', 'worker-broken', 'came-back', 'proposal-late', 'quiet-room', 'nothing-to-start', 'store-queue', 'backup-tool', 'store-backup', 'ticket-store', 'ticket-mirror', 'push-channel', 'start-check', 'no-pr-hold', 'epic', 'autopilot-off', 'review-stuck', 'undone', 'seen-twice', 'shadow-bar', 'monitor', 'goal', 'goal-met', 'workflow-push', 'setup-merged', 'setup', 'push-refused', 'handed-over', 'review', 'waiting', 'wake', 'parts-held', 'triage-full', 'triage', 'ready-full', 'stuck', 'stuck-job', 'old-checkout', 'wip-snapshot', 'undelivered', 'copies', 'prompt', 'gone'];
import { BUILDING } from './building-states.ts';
const TRIAGE_WARN = 20;
const READY_WARN = 100;
const BUSY = ['working', 'quiet', 'job'];
const PERMISSION = /permission/i;

const PR_LINK = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/;
const numberOf = (pr) => '#' + String(pr).split('/').pop();
const nameOf = (t) => oneLine(t.ticket, 20) || 'task ' + oneLine(t.id, 20);

function seatItem(s, t) {
  const who = oneLine(s.who, 40) || 'a session';
  const item = (kind, line, more?) => ({ kind, who, terminal: s.terminal, task: t ? t.id : null, ticket: t ? t.ticket || null : null, pr: t ? t.pr || null : null, line, link: Object.assign({ terminal: s.terminal }, more) });
  if (s.live === 'gone') return null;
  const message = oneLine(s.message, 200);
  if (s.live === 'waiting' && PERMISSION.test(message)) return item('permission', 'Approve or deny the request from ' + who + ': ' + message);
  if (s.live === 'waiting' && s.oneWay) return item('one-way-door', 'Answer ' + who + ': its question names a one-way door, so the relay does not answer it for you: ' + (oneLine(s.askText, 200) || message || 'it waits on you.'));
  if (s.live === 'waiting') return item('question', 'Answer ' + who + ': ' + (message || 'it waits on you.'));
  if (s.denied) return item('denied', 'Auto mode refused ' + who + (s.denied.command ? ': ' + oneLine(s.denied.command, 120) : ' a ' + (oneLine(s.denied.tool, 40) || 'tool') + ' call') + (s.denied.reason ? ' (' + oneLine(s.denied.reason, 160) + ')' : '') + '. Open its session and run it yourself, allow it, or tell the session what to do.');
  if (s.screen === 'trust') return item('question', 'Answer the question on the screen of ' + who + ': does it trust this folder?');
  if (s.screen === 'menu') {
    const m = s.menu || {}, text = oneLine(m.text, 300), choices = (m.choices || []).map((c) => oneLine(c, 80)).filter(Boolean);
    return item('question', 'Answer the question on the screen of ' + who + (text || choices.length ? ': ' + [text, choices.length ? 'Choices: ' + choices.join(' | ') : ''].filter(Boolean).join(' ') : '.'));
  }
  if (s.live === 'stuck' && s.cause === 'told') return item('stuck', 'Open the session of ' + who + ': the relay told it something and it did not start' + (s.stuckWhy ? ', ' + oneLine(s.stuckWhy, 160) : '') + '.');
  if (s.noFirstHook) return item('stuck', 'Open the session of ' + who + ': a session is stuck before its first turn. It has sent no hook since it started. This line clears at its first hook.');
  const job = (s.stuckJobs || [])[0];
  if (job) return item('stuck-job', 'End the stuck job of ' + who + ': ' + oneLine(job.command, 120) + ', quiet for ' + Math.max(0, Math.floor(Number(job.minutes) || 0)) + ' min, with no CPU and no new output. Press End it. The session runs on.', { endJob: job.pid });
  if (s.role === 'PM' && s.live === 'idle' && s.pmIdle) return item('prompt', 'Talk to ' + who + ' or stop it: the PM is idle and no ticket waits in Triage or Ready.');
  if (s.role === 'Dev' && s.live === 'idle' && !s.fresh && !s.continuing && t && BUILDING.includes(t.state) && !t.pr && !t.setupFailed && !t.setupRunning) return item('prompt', 'Prompt ' + who + ': ' + (s.spoke === false ? 'it has not started on ' + nameOf(t) + '.' : 'it stopped on ' + nameOf(t) + ' with no PR.'));
  return null;
}

function reviewedLine(t, dev, item) {
  const r = t.reviewedSince, pr = t.pr, n = numberOf(pr), at = oneLine(r.commit, 40).slice(0, 7), url = oneLine(r.url, 300);
  const where = url ? ' ' + url : '';
  if (t.reviewRuns) return null;
  if (r.current === null && r.kind === 'merge') return item('handed-over', 'Get a review of PR ' + n + ' (' + nameOf(t) + '): the review of ' + at + ' says merge, but the relay does not know the PR\'s latest commit yet.', { url: pr });
  if (r.current === false) return item('handed-over', 'Get a review of PR ' + n + ' (' + nameOf(t) + '): the review of ' + at + ' says ' + (r.kind === 'merge' ? 'merge' : 'fix') + ', but newer commits came after it.', { url: pr });
  if (r.kind === 'merge' && t.pipelineWaits) return item('handed-over', 'Wait for the pipeline of PR ' + n + ' (' + nameOf(t) + '): the review of ' + at + ' says merge, but its pipeline is running or failing.' + where, { url: pr });
  if (r.kind === 'merge') return item('handed-over', 'Merge PR ' + n + ' (' + nameOf(t) + '), or move its card: the review of ' + at + ' says merge.' + where, { url: pr });
  if (!dev) return item('handed-over', 'Bring back the worker on ' + nameOf(t) + ' to fix PR ' + n + ': the review of ' + at + ' says fix, and its session has ended.' + where, { ticket: t.ticket || t.id });
  return item('handed-over', 'Move ' + nameOf(t) + ' out of Waiting on you: the review of ' + at + ' on PR ' + n + ' says fix, and ' + (oneLine(dev.who, 40) ? 'its Dev ' + oneLine(dev.who, 40) : 'its Dev') + ' is running to fix it.' + where, { ticket: t.ticket || t.id });
}

function workflowItem(t, item, onPr) {
  const w = t.workflowPush, n = w.commits.length;
  const line = 'Push this as you: ' + nameOf(t) + onPr + ' has ' + n + (n === 1 ? ' commit' : ' commits') + ' on ' + oneLine(w.branch, 120) + ' that GitHub does not have, because GitHub refuses the room\'s App a push of a workflow file. On your own computer, run ' + oneLine(w.command, 400) + '. This line clears when GitHub has the commit.' + (t.prMerged ? ' The PR is merged, but the task and its ticket stay open until then, or until you say it is not needed.' : '');
  return Object.assign(item('workflow-push', line, t.pr ? { url: t.pr } : { ticket: t.ticket || t.id }), { branch: oneLine(w.branch, 120), commits: w.commits.map((c) => ({ sha: oneLine(c.sha, 12), subject: oneLine(c.subject, 200) })), files: w.files.map((f) => ({ file: oneLine(f.file, 200), diff: keepLines(f.diff, DIFF_LIMIT) })), command: oneLine(w.command, 400) });
}

function setupItem(t, item) {
  const out = keepLines(t.setupFailed.output, 1200);
  return item('setup', 'Look at the setup of ' + nameOf(t) + ': ' + (t.setupFailed.timedOut ? 'it ran too long and was ended' : 'it failed') + ', so its Dev has no brief yet. Fix the cause, run the setup in its checkout by hand, stop its worker and press Bring back: that delivers the brief.' + (out ? '\n' + out : ''), { ticket: t.ticket || t.id });
}

function copiesItem(t, item) {
  const n = t.copies.length, shown = t.copies.slice(0, 5).map((f) => oneLine(f, 120)).join(', ') + (n > 5 ? ' and ' + (n - 5) + ' more' : '');
  return item('copies', 'Move away ' + n + (n === 1 ? ' iCloud copy' : ' iCloud copies') + ' in the checkout of ' + nameOf(t) + ': ' + shown + '. Each is a copy of a tracked file, named like it plus a number, and holds no work. The merge hold and lint ignore them. Press Move them away. They go to a folder inside the checkout\'s git folder, and nothing is deleted.', { ticket: t.ticket || t.id, moveCopies: t.id });
}

function proposalNote(t) {
  const ids = (Array.isArray(t.waitingProposals) ? t.waitingProposals : []).map((id) => oneLine(id, 20)).filter(Boolean).slice(0, 5);
  return ids.length ? ' It waits on ' + (ids.length > 1 ? 'proposals ' : 'proposal ') + ids.join(', ') + ', which the PM has not decided.' : '';
}

function taskItem(t, dev) {
  const who = dev ? oneLine(dev.who, 40) || 'its Dev' : 'Worker on ' + nameOf(t);
  const pr = t.pr || null;
  const item = (kind, line, link) => ({ kind, who, terminal: dev ? dev.terminal : null, task: t.id, ticket: t.ticket || null, pr, line, link });
  const onPr = pr ? ' (' + nameOf(t) + ')' : '';
  if (pr && t.prClosed) return item('closed', 'PR ' + numberOf(pr) + onPr + ' was closed on GitHub without a merge. Look at it. This line stays until the PR is reopened, its task gets a new PR, or its task is Done.', { url: pr });
  if (t.setupFailed) return setupItem(t, item);
  if (t.workflowPush) return workflowItem(t, item, onPr);
  if (pr && t.prMerged) return item('merged', 'PR ' + numberOf(pr) + onPr + ' merged on GitHub. Move its task to Done.', { url: pr, done: t.id });
  if (pr && t.prOpen !== false && t.pushRefused && !(t.handedOver && t.devSaysBug)) return item('push-refused', 'Look at PR ' + numberOf(pr) + onPr + ': the push hold refused its Dev\'s push. ' + oneLine(t.pushRefused.why, 300) + (t.pushRefused.commits && t.pushRefused.commits.length ? ' Waiting to push: ' + t.pushRefused.commits.join(', ') + (t.pushRefused.stat ? ' (' + oneLine(t.pushRefused.stat, 120) + ')' : '') + '.' : '') + ' Press Fix it to lift the hold, so its Dev can push and a follow-up review checks it.', { url: pr, fix: t.id });
  if (t.handedOver && pr && t.prOpen !== false && t.reviewedSince) return reviewedLine(t, dev, item);
  if (t.handedOver && pr && t.prOpen !== false && t.outOfReviews) return item('handed-over', 'Decide on PR ' + numberOf(pr) + onPr + ': ' + oneLine(t.handedOver, 300) + proposalNote(t), t.repo ? { url: pr, review: { pr, from: t.repo } } : { url: pr });
  if (t.handedOver && pr && t.prOpen !== false) return item('handed-over', 'Decide on PR ' + numberOf(pr) + onPr + ': ' + oneLine(t.handedOver, 300) + proposalNote(t), t.devSaysBug ? { url: pr, fix: t.id } : { url: pr });
  if (pr && t.prOpen !== false && t.reviewFailed && !t.reviewRuns && /came back empty/.test(t.reviewFailed)) return item('review', 'Get a review of PR ' + numberOf(pr) + onPr + ': the review came back empty, twice, with no verdict line, a verdict that differs from the one recorded, or too few words on what was checked.', dev ? { terminal: dev.terminal } : { url: pr });
  if (pr && t.prOpen !== false && t.reviewFailed && !t.reviewRuns) return item('review', 'Get a review of PR ' + numberOf(pr) + onPr + ': its automatic review could not start, and the relay stopped trying. ' + oneLine(t.reviewFailed, 400), dev ? { terminal: dev.terminal } : { url: pr });
  if (t.state === 'waiting_on_you') {
    if (t.reviewRuns || t.reviewOwed || t.pipelineWaits || (dev && BUSY.includes(dev.live))) return null;
    const note = oneLine(t.handedOver || t.note, 300);
    return item('waiting', 'Look at ' + nameOf(t) + ': its task is in Waiting on you.' + (note ? ' ' + note : '') + proposalNote(t), pr ? { url: pr } : dev ? { terminal: dev.terminal } : { ticket: t.ticket || t.id });
  }
  if (pr && t.prOpen !== false && t.onlyYouMerge) return item('merge', 'Merge PR ' + numberOf(pr) + onPr + ' yourself: ' + oneLine(t.onlyYouMerge, 300), { url: pr });
  if (t.bringBackWhy && !dev && BUILDING.includes(t.state)) return item('waiting', 'Free a desk or a slot for ' + nameOf(t) + ': Autopilot waits to bring back its Dev to fix PR ' + numberOf(pr) + '. ' + oneLine(t.bringBackWhy, 300), { ticket: t.ticket || t.id });
  if (!dev && BUILDING.includes(t.state) && !pr) return item('gone', 'Bring back the worker on ' + nameOf(t) + ', or move its card: its session ended with no PR.', { ticket: t.ticket || t.id });
  if (Array.isArray(t.copies) && t.copies.length) return copiesItem(t, item);
  return null;
}

const MAY_STOP = 'It stops only a reviewer whose review is posted, or an idle Dev whose PR merged, whose task is Done, or whose PR waits on a review.';
function desksItem(d) {
  const prs = ((d && d.prs) || []).filter((pr) => typeof pr === 'string');
  if (!prs.length) return null;
  const named = prs.map(numberOf), list = named.length > 1 ? named.slice(0, -1).join(', ') + ' and ' + named[named.length - 1] : named[0];
  const taken = Math.max(0, Math.floor(Number(d.taken) || 0));
  return { kind: 'desks', who: 'the relay', terminal: null, task: null, ticket: null, pr: prs[0],
    line: 'Stop a session to free a desk: the review' + (prs.length > 1 ? 's of PR ' + list + ' wait' : ' of PR ' + list + ' waits') + ' for one. All ' + taken + ' desks are taken, and the relay may stop none of them. ' + MAY_STOP, link: {} };
}

function redMain(m) {
  const r = m.run || {}, branch = oneLine(m.branch, 80) || 'main', sha = oneLine(r.sha, 64).slice(0, 7), url = oneLine(r.url, 300);
  return branch + ' of ' + (oneLine(m.name, 80) || 'the repo') + ': ' + (oneLine(r.workflow, 80) || 'CI') + (sha ? ' at ' + sha : '') + ' ended in ' + (oneLine(r.conclusion, 40).replace(/_/g, ' ') || 'failure') + '. Autopilot merges only the fix into ' + branch + ' there until a push run on ' + branch + ' passes.' + (url ? ' ' + url : '');
}

function writeLine(w) {
  const ms = Number(w.inMs), s = Math.ceil(ms / 1000);
  const when = !(ms > 0) ? null : s < 120 ? s + (s === 1 ? ' second' : ' seconds') : Math.round(s / 60) + ' minutes';
  const said = oneLine(w.message, 300).replace(/([^.!?])$/, '$1.');
  return 'Fix what stops a GitHub write: the relay could not ' + oneLine(w.what, 60) + '. GitHub says: ' + said + (when ? ' It tries again in ' + when + '.' : ' Its wait is over, so the next write to it tries again.');
}

const WHY = {
  bench: 'Only you can decide what to do about a failed benchmark of the room.',
  'rollback-signal': 'Only you can decide whether to roll back.',
  'spend-cap': 'Only you can raise or keep the spend cap.',
  'worker-broken': 'Only you can decide whether a broken worker is stopped or brought back.',
  'came-back': 'Only you can decide what a jam that came back after a fix means.',
  'proposal-late': 'Only you can decide on a proposal a PR waits on.',
  'push-channel': 'Only you can set the push channel in .env.',
  'quiet-room': 'Only you can decide what restarts a room that stopped with work left.',
  'setup-merged': 'Read the diff of a Dockerfile, compose or workflow change that Autopilot merged, and dismiss it.',
  'old-checkout': 'Only you can say whether work in a finished task\'s checkout is pushed or dropped.',
  'wip-snapshot': 'Only you can fix why the room cannot keep a copy of a Dev\'s uncommitted work.',
  'image-old': 'Only you can pull a new image and start the room from it.',
  'store-queue': 'Only you can fix the database the room saves to.',
  'ticket-store': 'Only you can fix the Jira address, the login or the site that does not answer.',
  'ticket-mirror': 'Only you can fix what Jira refuses, or take the property out of the issue, and then restart the relay so it tries the set-aside writes again.',
  'backup-tool': 'Only you can put the right pg_dump in the image: pull a new image or install postgresql-client at the server\'s version.',
  'store-backup': 'Only you can fix the database backup: it needs the database and its disk.',
  'nothing-to-start': 'Only you can approve a ticket for Autopilot to start.',
  'start-check': 'Only you can fix the checkout\'s git identity, the remote\'s credentials or the reviewer\'s gh login.',
  epic: 'Only you can merge an epic\'s landing PR, and fix a conflict or a red run on its branch.',
  'no-pr-hold': 'Only you can say whether Autopilot starts again after two tasks in a row ended with no PR.',
  'autopilot-off': 'Only you can fix what stopped Autopilot, and turn it on again.',
  'review-stuck': 'Only you can start the review of a PR that Autopilot stopped waiting for.',
  undone: 'Only you can say whether the undone change should come back.',
  'seen-twice': 'Only you can say whether a mistake seen twice gets a relay check, cannot be checked, or is dropped.',
  'shadow-bar': 'Only you can turn the rung on, or leave it off.',
  monitor: 'Only you can turn the monitor on again, or leave it off.',
  goal: 'Only you can change the goal in the goals file, or set it off, or fix a goal the floor refused.',
  'goal-met': 'Only you can leave the goal met, change it or set it off.',
  setup: 'Only you can fix the setup of the checkout on your computer.',
  wake: 'Only you move a ticket out of Parked.',
  'parts-held': 'Only you can say whether the PR is a part of a split, and close the ticket.',
  'ready-full': 'Only you can decide which approved tickets to drop or wait for.',
  relay: 'Only you can stop another relay: it is a process on your computer.',
  'sign-in': 'Only you can sign in to Claude: the token is yours.',
  'github-limit': 'Only GitHub can lift its limit: the relay starts again by itself at the reset.',
  permission: 'Only you can grant a permission to a session.',
  question: 'Only you can answer: the answer is yours to give.',
  'one-way-door': 'Only you can answer a question that names a merge, a delete, a change of trust or a key.',
  denied: 'Only you can allow what auto mode refused.',
  desks: 'Only you may stop a session that holds a desk.',
  'main-fix': 'Only you can decide how to fix a red main.',
  main: 'Only you can decide how to fix a red main.',
  'folder-off': 'Only you can check out main in the relay\'s folder: Update will not move it.',
  'relay-behind': 'Only you can press Update: it changes the code the room runs.',
  oom: 'Only you can free memory on your computer.',
  claude: 'Only you can change the Claude Code version on your computer.',
  skills: 'Only you can install skills and plugins: they are code every session runs.',
  'ticket-write': 'Only you can fix the GitHub access the relay writes with.',
  'ticket-key': 'Only you can fix the ticket key.',
  'ticket-changed': 'Only you can approve a ticket whose text changed after you approved it.',
  merged: 'Only you can move a task to Done.',
  closed: 'Only you can decide what a closed PR means for its task.',
  merge: 'Only you may merge this PR: it changes a rule file, or the Lead may not merge it.',
  'lead-stuck': 'The Lead named it three passes in a row and could not act, so it is yours.',
  'manager-note': 'The manager may only note it, and acts on nothing.',
  incident: 'Only you can decide what to change after a failure.',
  'pause-review': 'Only you can say whether the manager\'s pause was needed.',
  'workflow-push': 'Only you can push a workflow file: GitHub refuses the room\'s App.',
  'push-refused': 'Only you can lift the push hold.',
  'handed-over': 'Autopilot stopped and handed it to you: only you move a card or decide.',
  review: 'Only you can ask again for a review the relay stopped trying.',
  waiting: 'The Lead had it for the wait you set and did not move it, or Let the Lead unstick the board is off.',
  'triage-full': 'Only you approve tickets.',
  triage: 'Only you approve tickets.',
  stuck: 'Only you can open a session and see why it did not start.',
  'stuck-job': 'Ending a process on your computer is your call, and End it ends only that one.',
  undelivered: 'Only you can open the session and see why the message is not typed in.',
  copies: 'Only you can say whether the copies hold work.',
  prompt: 'Only you can talk to an idle PM, or a Dev the Lead could not move in the wait you set, or while Let the Lead unstick the board is off.',
  gone: 'Only you can bring back a worker or move its card.',
  flake: 'Only you can rerun the job a second time, or fix the flake.',
};
const LEAD_FIRST = { prompt: true, waiting: true };
function leadFirst(it, dev, t, lead) {
  if (!lead || !it || !LEAD_FIRST[it.kind] || !dev || dev.role !== 'Dev' || dev.live !== 'idle' || !t) return it;
  const idle = Number(lead.now) - Number(dev.since);
  if (!Number.isFinite(idle)) return it;
  if (stepOf('lead-stuck', { since: Number(dev.since), now: Number(lead.now) }, { leadMs: lead.waitMs }).step === 'wait') return null;
  const number = t.pr && (String(t.pr).match(/\/pull\/(\d+)$/) || [])[1], tried = lead.tried || {};
  const named = [t.ticket, t.pr, number && '#' + number, number && 'PR #' + number].find((k) => k && Object.hasOwn(tried, k));
  const minutes = Math.floor(idle / 60000), said = oneLine(named ? tried[named] : '', 300).replace(/([^.!?])$/, '$1.');
  return { ...it, line: it.line + ' The Lead has had it for ' + minutes + ' minutes and ' + (said ? 'tried: ' + said : 'has not said what it tried.') };
}

function listOf(input) {
  const seats = (input && input.seats) || [], tasks = ((input && input.tasks) || []).filter((t) => t && t.state !== 'done');
  const items = [], covered = new Set();
  for (const t of tasks) {
    if (!t.spendHold) continue;
    covered.add(t.id);
    if (t.spendHold.kept) continue;
    items.push({ kind: 'spend-cap', who: 'the relay', terminal: null, task: t.id, ticket: t.ticket || null, pr: t.pr || null, line: spendPlan.lineOf({ ticket: t.ticket, spentUsd: t.spendHold.spentUsd, capUsd: t.spendHold.capUsd }), link: { spendCap: t.id, raiseTo: spendPlan.raiseTo(t.spendHold.capUsd, t.spendHold.spentUsd) } });
  }
  for (const s of seats) {
    const t = s.task ? tasks.find((x) => x.id === s.task) || null : null;
    if (t && t.spendHold) continue;
    const it = seatItem(s, t);
    if (!it) continue;
    if (t) covered.add(t.id);
    const shown = leadFirst(it, s, t, input && input.lead);
    if (shown) items.push(shown);
  }
  for (const t of tasks) {
    if (covered.has(t.id)) continue;
    const dev = t.owner ? seats.find((s) => s.terminal === t.owner && s.live !== 'gone') || null : null;
    if (dev && items.some((i) => i.terminal === dev.terminal)) continue;
    const it = leadFirst(taskItem(t, dev), dev, t, input && input.lead);
    if (it) items.push(it);
  }
  for (const w of (input && input.waits) || []) {
    if (!w || !w.terminal || items.some((i) => i.terminal === w.terminal)) continue;
    const who = oneLine(w.who, 40) || 'a session';
    const minutes = Math.max(1, Math.floor(Number(w.minutes) || 0));
    items.push({ kind: 'undelivered', who, terminal: w.terminal, task: null, ticket: null, pr: null, line: 'Open the session of ' + who + ': a message from the relay has waited ' + minutes + (minutes === 1 ? ' minute' : ' minutes') + ' for it and is not typed in, because ' + (oneLine(w.why, 160) || 'the relay cannot tell why') + '.', link: { terminal: w.terminal } });
  }
  for (const r of (input && input.relays) || []) {
    const pid = Number(r && r.pid);
    if (!Number.isInteger(pid) || pid <= 0) continue;
    const from = oneLine(r.file, 200), port = Number(r.port) || null, started = oneLine(r.started, 40).slice(0, 16).replace('T', ' ');
    const where = [from ? 'it runs ' + from : '', port ? 'on port ' + port : '', started ? 'since ' + started + ' UTC' : ''].filter(Boolean).join(' ');
    const how = r.paused ? ' It is paused, and can wake up later.' : r.worker === false ? ' It has no relay process left to answer, only its supervisor.' : '';
    items.push({ kind: 'relay', who: 'relay ' + pid, terminal: null, task: null, ticket: null, pr: null, line: 'Stop the other relay, pid ' + pid + (where ? ': ' + where : '') + '. It uses this room\'s state folder, so it can erase what this relay saves.' + how, link: { stop: pid } });
  }
  const desks = desksItem(input && input.desks);
  if (desks) items.push(desks);
  const fixed = ((input && input.mainFixes) || []).filter((f) => f && f.line);
  for (const f of fixed) items.push({ kind: 'main-fix', who: 'CI', terminal: null, task: null, ticket: null, pr: f.pr ? oneLine(f.pr, 300) : null, line: oneLine(f.line, 500), link: f.url ? { url: oneLine(f.url, 300) } : {} });
  for (const m of (input && input.mains) || []) {
    if (!m || !m.run || fixed.some((f) => f.url === m.run.url)) continue;
    const url = oneLine(m.run.url, 300);
    items.push({ kind: 'main', who: 'CI', terminal: null, task: null, ticket: null, pr: null, line: 'Look at the failed CI run on ' + redMain(m), link: url ? { url } : {} });
  }
  const behind = input && input.behind;
  if (behind && behind.running && behind.held) {
    const files = (Array.isArray(behind.held) ? behind.held : []).map((f) => oneLine(f, 120));
    const shown = files.length <= 3 ? files.join(', ') : files.slice(0, 3).join(', ') + ' and ' + (files.length - 3) + ' more';
    items.push({ kind: 'relay-behind', who: 'the relay', terminal: null, task: null, ticket: null, pr: null, line: 'Main at ' + oneLine(behind.to, 40).slice(0, 7) + ' changes the room\'s setup (' + shown + '), which the relay does not pull by itself. Read those merges, then press Update in the room bar.', link: {} });
  } else if (behind && behind.running) {
    const merges = Number(behind.merges) > 0 ? ', ' + Number(behind.merges) + (Number(behind.merges) === 1 ? ' merge' : ' merges') + ' behind main' : ', behind main';
    items.push({ kind: 'relay-behind', who: 'the relay', terminal: null, task: null, ticket: null, pr: null, line: 'The relay runs ' + oneLine(behind.running, 40).slice(0, 7) + ' from ' + oneLine(behind.date, 40) + merges + '. Press Update in the room bar.', link: {} });
  }
  const off = input && input.off;
  if (off && off.dir) items.push({ kind: 'folder-off', who: 'the relay', terminal: null, task: null, ticket: null, pr: null, line: 'The relay\'s folder ' + oneLine(off.dir, 200) + ' is ' + (off.branch ? 'on ' + oneLine(off.branch, 80) : 'not on a branch') + ', so Update refuses it. Run: git -C ' + oneLine(off.dir, 200) + ' checkout main', link: {} });
  for (const x of (input && input.leadStuck) || []) {
    if (!x || !x.item) continue;
    items.push({ kind: 'lead-stuck', who: 'Lead', terminal: null, task: null, ticket: null, pr: /^https:/.test(x.item) ? x.item : null, line: 'The Lead cannot unstick ' + oneLine(x.item, 120) + ': ' + oneLine(x.why, 300).replace(/([^.!?])$/, '$1.') + ' It named it on ' + (Number(x.passes) || 3) + ' passes in a row and did not act.', link: /^https:/.test(x.item) ? { url: x.item } : {} });
  }
  for (const n of (input && input.managerNotes) || []) {
    const text = n && oneLine(n.text, 600);
    if (text) items.push({ kind: 'manager-note', who: 'Manager', terminal: null, task: null, ticket: n.ticket || null, pr: n.prs && PR_LINK.test(String(n.prs[0])) ? n.prs[0] : null, line: 'The manager saw a stall: ' + text.replace(/([^.!?])$/, '$1.'), link: {}, ...(n.id ? { id: 'manager-note|' + n.id } : {}) });
  }
  for (const n of (input && input.rollback) || []) {
    if (n && n.id && n.line) items.push({ kind: 'rollback-signal', who: 'the relay', terminal: null, task: null, ticket: n.ticket || null, pr: PR_LINK.test(String(n.pr)) ? n.pr : null, line: oneLine(n.line, 600), link: PR_LINK.test(String(n.pr)) ? { url: n.pr } : {}, id: oneLine(n.id, 200) });
  }
  for (const n of (input && input.incidents) || []) {
    if (n && n.id && n.line) items.push({ kind: n.pause ? 'pause-review' : 'incident', who: n.pause ? 'Manager' : 'the relay', terminal: null, task: null, ticket: null, pr: null, line: oneLine(n.line, 300), link: n.pause ? { pause: oneLine(n.pause, 80) } : {}, id: oneLine(n.id, 200) });
  }
  for (const n of (input && input.brokenWorkers) || []) {
    if (n && n.id && n.line) items.push({ kind: 'worker-broken', who: 'the relay', terminal: null, task: null, ticket: null, pr: null, line: oneLine(n.line, 400), link: {}, id: oneLine(n.id, 200) });
  }
  for (const n of (input && input.cameBack) || []) {
    if (n && n.id && n.line) items.push({ kind: 'came-back', who: 'the relay', terminal: null, task: null, ticket: null, pr: null, line: oneLine(n.line, 400), link: {}, id: oneLine(n.id, 200) });
  }
  for (const n of (input && input.lateProposals) || []) {
    if (n && n.id && n.line) items.push({ kind: 'proposal-late', who: 'the PM', terminal: null, task: null, ticket: null, pr: PR_LINK.test(String(n.pr)) ? n.pr : null, line: oneLine(n.line, 400), link: PR_LINK.test(String(n.pr)) ? { url: n.pr } : {}, id: oneLine(n.id, 200) });
  }
  for (const w of (input && input.strays) || []) {
    if (!w || !w.branch || !w.command) continue;
    const n = (w.commits || []).length;
    const line = 'Push this as you: the branch ' + oneLine(w.branch, 120) + ' in ' + oneLine(w.cwd, 200) + ' has ' + n + (n === 1 ? ' commit' : ' commits') + ' that GitHub does not have, because GitHub refuses the room\'s App a push of a workflow file. No open task holds it. On your own computer, run ' + oneLine(w.command, 400) + '. This line clears when GitHub has the commit.';
    items.push({ kind: 'workflow-push', who: 'the relay', terminal: null, task: null, ticket: null, pr: null, line, link: {}, id: 'workflow-push ' + oneLine(w.task, 300), branch: oneLine(w.branch, 120), commits: (w.commits || []).map((c) => ({ sha: oneLine(c.sha, 12), subject: oneLine(c.subject, 200) })), files: (w.files || []).map((f) => ({ file: oneLine(f.file, 200), diff: keepLines(f.diff, DIFF_LIMIT) })), command: oneLine(w.command, 400) });
  }
  for (const n of (input && input.startCheck) || []) {
    if (n && n.id && n.line) items.push({ kind: 'start-check', who: 'the relay', terminal: null, task: null, ticket: null, pr: null, line: oneLine(n.line, 700), link: {}, id: oneLine(n.id, 200) });
  }
  for (const n of (input && input.push) || []) {
    if (n && n.id && n.line) items.push({ kind: 'push-channel', who: 'the relay', terminal: null, task: null, ticket: null, pr: null, line: oneLine(n.line, 700), link: {}, id: oneLine(n.id, 200) });
  }
  for (const n of (input && input.epics) || []) {
    if (n && n.id && n.line) items.push({ kind: 'epic', who: 'the relay', terminal: null, task: null, ticket: null, pr: null, line: oneLine(n.line, 900), link: {}, id: oneLine(n.id, 200) });
  }
  for (const n of (input && input.noPrHold) || []) {
    if (n && n.id && n.line) items.push({ kind: 'no-pr-hold', who: 'the relay', terminal: null, task: null, ticket: null, pr: null, line: oneLine(n.line, 900), link: {}, id: oneLine(n.id, 200) });
  }
  for (const n of (input && input.autopilotOff) || []) {
    if (n && n.id && n.line) items.push({ kind: 'autopilot-off', who: 'the relay', terminal: null, task: null, ticket: null, pr: null, line: oneLine(n.line, 700), link: {}, id: oneLine(n.id, 200) });
  }
  for (const n of (input && input.reviewStuck) || []) {
    if (n && n.id && n.line) items.push({ kind: 'review-stuck', who: 'the relay', terminal: null, task: null, ticket: null, pr: PR_LINK.test(String(n.pr)) ? n.pr : null, line: oneLine(n.line, 400), link: PR_LINK.test(String(n.pr)) ? { url: n.pr } : {}, id: oneLine(n.id, 200) });
  }
  for (const n of (input && input.redIdle) || []) {
    if (n && n.id && n.line) items.push({ kind: 'handed-over', who: 'the relay', terminal: null, task: null, ticket: null, pr: PR_LINK.test(String(n.pr)) ? n.pr : null, line: oneLine(n.line, 400), link: PR_LINK.test(String(n.pr)) ? { url: n.pr } : {}, id: oneLine(n.id, 200) });
  }
  for (const n of (input && input.quietRoom) || []) {
    if (n && n.id && n.line) items.push({ kind: n.kind === 'nothing-to-start' ? 'nothing-to-start' : 'quiet-room', who: 'the relay', terminal: null, task: null, ticket: null, pr: null, line: oneLine(n.line, 700), link: {}, id: oneLine(n.id, 200) });
  }
  for (const n of (input && input.goals) || []) {
    if (n && n.id && n.line) items.push({ kind: n.met ? 'goal-met' : 'goal', who: 'the relay', terminal: null, task: null, ticket: null, pr: null, line: oneLine(n.line, 700), link: {}, id: oneLine(n.id, 200) });
  }
  for (const n of (input && input.monitor) || []) {
    if (n && n.id && n.line) items.push({ kind: 'monitor', who: 'the relay', terminal: null, task: null, ticket: null, pr: null, line: oneLine(n.line, 700), link: {}, id: oneLine(n.id, 200) });
  }
  for (const n of (input && input.shadowBar) || []) {
    if (n && n.id && n.line) items.push({ kind: 'shadow-bar', who: 'the relay', terminal: null, task: null, ticket: null, pr: null, line: oneLine(n.line, 700), link: {}, id: oneLine(n.id, 200) });
  }
  for (const n of (input && input.wake) || []) {
    const ticket = n && /^[\w.-]{1,20}$/.test(String(n.ticket)) ? String(n.ticket) : null;
    if (n && n.id && n.line && ticket) items.push({ kind: 'wake', who: 'the relay', terminal: null, task: null, ticket, pr: null, line: oneLine(n.line, 600), link: { ticket }, id: oneLine(n.id, 200) });
  }
  for (const n of (input && input.partsHeld) || []) {
    const ticket = n && typeof n.ticket === 'string' && /^[\w.-]{1,20}$/.test(n.ticket) ? n.ticket : null;
    if (n && n.id && n.line && ticket) items.push({ kind: 'parts-held', who: 'the relay', terminal: null, task: null, ticket, pr: null, line: oneLine(n.line, 600), link: { ticket }, id: oneLine(n.id, 200) });
  }
  for (const n of (input && input.holdLook) || []) {
    const ticket = n && /^[\w.-]{1,20}$/.test(String(n.ticket)) ? String(n.ticket) : null;
    if (n && n.id && n.line && ticket) items.push({ kind: 'hold-look', who: 'the PM', terminal: null, task: null, ticket, pr: null, line: oneLine(n.line, 600), link: { ticket }, id: oneLine(n.id, 200) });
  }
  for (const n of (input && input.storeHealth) || []) {
    if (n && n.id && n.line && (n.kind === 'store-queue' || n.kind === 'store-backup' || n.kind === 'ticket-store' || n.kind === 'backup-tool' || n.kind === 'ticket-mirror' || n.kind === 'wip-snapshot')) items.push({ kind: n.kind, who: 'the relay', terminal: null, task: null, ticket: null, pr: null, line: oneLine(n.line, 400), link: {}, id: oneLine(n.id, 200) });
  }
  for (const n of (input && input.image) || []) {
    if (n && n.id && n.line) items.push({ kind: 'image-old', who: 'the relay', terminal: null, task: null, ticket: null, pr: null, line: oneLine(n.line, 400), link: {}, id: oneLine(n.id, 200) });
  }
  for (const n of (input && input.setupMerges) || []) {
    if (!n || !n.id || !PR_LINK.test(String(n.pr)) || !Array.isArray(n.files)) continue;
    const names = n.files.map((f) => oneLine(f.file, 200));
    items.push({ kind: 'setup-merged', who: 'Autopilot', terminal: null, task: null, ticket: n.ticket || null, pr: n.pr, line: 'Autopilot merged PR ' + String(n.pr).split('/').pop() + ', which changes ' + names.join(', ') + ', at ' + oneLine(n.head, 40).slice(0, 7) + ': the review and the security officer\'s list both said merge, and CI was green. The diff is below.', link: { url: n.pr }, id: oneLine(n.id, 200), files: n.files.map((f) => ({ file: oneLine(f.file, 200), diff: keepLines(f.diff, DIFF_LIMIT) })) });
  }
  for (const n of (input && input.oldCheckouts) || []) {
    if (n && n.id && n.line) items.push({ kind: 'old-checkout', who: 'the relay', terminal: null, task: n.task || null, ticket: null, pr: null, line: oneLine(n.line, 500), link: {}, id: oneLine(n.id, 200) });
  }
  for (const n of (input && input.undone) || []) {
    if (n && n.id && n.line) items.push({ kind: 'undone', who: oneLine(n.worker, 40) || 'the relay', terminal: null, task: n.task || null, ticket: n.ticket || null, pr: null, line: oneLine(n.line, 400), link: n.ticket ? { ticket: String(n.ticket) } : {}, id: oneLine(n.id, 200) });
  }
  for (const n of (input && input.seenTwice) || []) {
    if (n && n.id && n.line && /^L-\d+$/.test(String(n.lesson)) && n.draft) items.push({ kind: 'seen-twice', who: 'the relay', terminal: null, task: null, ticket: null, pr: null, line: oneLine(n.line, 900), link: { lesson: String(n.lesson) }, id: oneLine(n.id, 200), draft: { title: oneLine(n.draft.title, 120), text: keepLines(n.draft.text, 6000) } });
  }
  for (const f of (input && input.flakes) || []) {
    if (!f || !PR_LINK.test(String(f.pr))) continue;
    const n = numberOf(f.pr), checks = oneLine((f.checks || []).join(', '), 120) || 'a check', ticket = f.ticket && /^[\w.-]{1,20}$/.test(String(f.ticket)) ? String(f.ticket) : null;
    items.push({ kind: 'flake', who: 'the relay', terminal: null, task: null, ticket: null, pr: f.pr, line: 'Look at PR ' + n + ': the check ' + checks + ' failed again on the same commit after the relay reran it once, so it does not rerun it again.' + (ticket ? ' It matches the known flake on ticket ' + ticket + '.' : '') + ' Rerun the job yourself, or fix the flake.', link: { url: f.pr } });
  }
  const changedIds = new Set(((input && input.changed) || []).map((c) => c && String(c.id)));
  const triage = ((input && input.triage) || []).filter((t) => t && /^[\w.-]{1,20}$/.test(String(t.id)) && !changedIds.has(String(t.id)));
  if (triage.length >= TRIAGE_WARN) {
    const id = String(triage[0].id);
    items.push({ kind: 'triage-full', who: 'the PM', terminal: null, task: null, ticket: id, pr: null, line: 'Triage has ' + triage.length + ' tickets waiting for you. Approve them, or ask the PM to change them. The first is ' + id + '.', link: { ticket: id }, id: 'triage' });
  } else if (triage.length) {
    const one = triage.length === 1, id = String(triage[0].id);
    items.push({ kind: 'triage', who: 'the PM', terminal: null, task: null, ticket: id, pr: null, line: one ? 'Approve ' + id + ', or ask the PM to change it.' : 'Approve the ' + triage.length + ' tickets in Triage, or ask the PM to change them. The first is ' + id + '.', link: { ticket: id }, id: 'triage' });
  }
  const ready = (input && input.ready) || {}, readyCount = Math.floor(Number(ready.count)) || 0, merges = Math.floor(Number(ready.merges)) || 0;
  if (readyCount > READY_WARN) {
    const days = Math.max(1, Math.round(readyCount * 7 / merges));
    const pace = merges > 0 ? ', about ' + days + (days === 1 ? ' day' : ' days') + ' of work at this week\'s pace' : ', and nothing merged in the last 7 days';
    items.push({ kind: 'ready-full', who: 'the relay', terminal: null, task: null, ticket: null, pr: null, line: 'Ready has ' + readyCount + ' approved tickets' + pace + '.', link: { column: 'ready' }, id: 'ready' });
  }
  const mem = memoryItem(input && input.oomKills, input && input.memory);
  if (mem) items.push(mem);
  const signIn = input && input.signIn;
  if (signIn && Number.isFinite(signIn.at)) {
    const at = new Date(signIn.at).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
    items.push({ kind: 'sign-in', who: 'Claude Code', terminal: null, task: null, ticket: null, pr: null, line: 'Claude rejected the room\'s sign-in at ' + at + ', first seen on ' + (oneLine(signIn.who, 60) || 'a session') + ', so every session fails and the room is paused. Run claude setup-token, put the new token in .env, restart the room, then resume.', link: {}, id: 'sign-in|' + signIn.at });
  }
  const limit = input && input.githubLimit;
  if (limit && Number.isFinite(limit.reset)) {
    const at = new Date(limit.reset).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
    items.push({ kind: 'github-limit', who: 'GitHub', terminal: null, task: null, ticket: null, pr: null, line: 'GitHub\'s request limit is used up, so the relay sends no request until ' + at + ', then starts again by itself. Merges wait too.', link: {}, id: 'github-limit|' + limit.reset });
  }
  const claude = claudeItem(input && input.claude);
  if (claude) items.push(claude);
  const bench = benchItem(input && input.bench);
  if (bench) items.push(bench);
  const skills = skillsItem(input && input.skills);
  if (skills) items.push(skills);
  for (const w of (input && input.writes) || []) {
    if (!w || !/^[\w.-]{1,20}$/.test(String(w.id))) continue;
    items.push({ kind: 'ticket-write', who: 'the relay', terminal: null, task: null, ticket: String(w.id), pr: null, line: writeLine(w), link: { ticket: String(w.id) } });
  }
  for (const c of (input && input.changed) || []) {
    if (!c || !/^[\w.-]{1,20}$/.test(String(c.id))) continue;
    const fields = (Array.isArray(c.fields) ? c.fields : []).filter((f) => f === 'title' || f === 'body');
    if (!fields.length) continue;
    const what = fields.map((f) => (f === 'title' ? 'the title, now ' + oneLine(c.title, 120) : 'the body')).join(' and ');
    items.push({ kind: 'ticket-changed', who: 'the relay', terminal: null, task: null, ticket: String(c.id), pr: null, line: 'Ticket ' + String(c.id) + ' changed on GitHub after you approved it: ' + what + '. It is back in Triage and nothing starts it. Approve the new text, or reject it.', link: { ticket: String(c.id) } });
  }
  const unread = input && input.unread;
  if (unread && unread.count > 0) items.push({ kind: 'ticket-key', who: 'the relay', terminal: null, task: null, ticket: null, pr: null, line: oneLine(unread.line, 400) || 'Fix the ticket key: ' + unread.count + ' tickets have notes signed with another key: approvals and order are not read.', link: {} });
  return items.map((it, i) => [it, i]).sort((a, b) => KINDS.indexOf(a[0].kind) - KINDS.indexOf(b[0].kind) || a[1] - b[1]).map((x) => x[0]);
}

function groupsText(groups) {
  const top = (groups || []).filter((g) => g && Number.isFinite(g.mb) && Number.isFinite(g.count)).slice(0, 5);
  return top.length ? ' Most memory: ' + top.map((g) => oneLine(g.name, 80) + ' ' + g.mb + ' MB in ' + g.count + (g.count === 1 ? ' process' : ' processes')).join(', ') + '.' : '';
}
function memoryItem(oomKills, memory) {
  const kills = (oomKills || []).filter(Number.isFinite), groups = groupsText(memory && memory.groups);
  if (kills.length) {
    const last = Math.max(...kills), at = new Date(last).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
    return { kind: 'oom', who: 'the room', terminal: null, task: null, ticket: null, pr: null, line: 'The system killed a program for lack of memory, last seen at ' + at + '.' + groups + ' See Health on the Metrics page.', link: {}, id: 'oom|' + last };
  }
  const high = memory && memory.high;
  if (!high || !Number.isFinite(high.since) || !Number.isFinite(high.percent)) return null;
  const minutes = Math.max(5, Math.floor((Number.isFinite(memory.now) ? memory.now - high.since : 0) / 60000));
  return { kind: 'oom', who: 'the room', terminal: null, task: null, ticket: null, pr: null, line: 'Memory has stayed at 85% of the limit or more for ' + minutes + ' minutes, now ' + high.percent + '%. Stop what you do not need before the system kills programs.' + groups + ' See Health on the Metrics page.', link: {}, id: 'memory|' + high.since };
}

function claudeItem(c) {
  if (!c || c.ok !== false) return null;
  const v = oneLine(c.version, 20), oldest = oneLine(c.oldest, 20), newest = oneLine(c.newest, 20);
  if (!v) return null;
  const which = oldest === newest ? 'version ' + newest : 'versions ' + oldest + ' to ' + newest;
  return { kind: 'claude', who: 'Claude Code', terminal: null, task: null, ticket: null, pr: null, line: 'Check the sessions: they run Claude Code ' + v + ', and the room was tested with ' + which + '. Safe typing reads Claude Code\'s screens and hooks, which a new version can change, so watch the first turns.', link: {} };
}

function benchItem(b) {
  const part = (x) => x && oneLine(x.model, 64) && oneLine(x.claude, 20) ? 'model ' + oneLine(x.model, 64) + ' on Claude Code ' + oneLine(x.claude, 20) : null;
  const was = part(b && b.was), now = part(b && b.now);
  if (!was || !now) return null;
  const run = 'bun relay/bench-record.ts --model ' + oneLine(b.now.model, 64) + ' --claude ' + oneLine(b.now.claude, 20) + " --result '<the bench report>'";
  return { kind: 'bench', who: 'Reviewers', terminal: null, task: null, ticket: null, pr: null, line: 'Run the reviewer bench: the last run used ' + was + ', and reviewers now run on ' + now + '. Run the bench on the locked set, then record it with ' + run + '.', link: {}, id: 'bench|due' };
}

const ROLE_NAME = { lead: 'Lead', dev: 'Devs', reviewer: 'Reviewers', pm: 'PM', manager: 'Manager', coo: 'COO', security: 'Security' };
const versionOf = (v) => oneLine(v && v.version, 20) + (v && v.commit ? ' (' + oneLine(v.commit, 40).slice(0, 7) + ')' : '');

function skillsItem(s) {
  if (!s) return null;
  const roles = (s.roles || []).filter((r) => r && Array.isArray(r.names) && r.names.length);
  const differs = (s.differs || []).filter((d) => d && d.id && d.want && d.have);
  if (!roles.length && !differs.length) return null;
  const parts = [];
  if (roles.length) {
    const cmds = (s.commands || []).map((c) => oneLine(c, 160));
    parts.push('Install the skills the briefs use. Not installed, by role: ' + roles.map((r) => (ROLE_NAME[r.role] || oneLine(r.role, 20)) + ': ' + r.names.map((n) => oneLine(n, 80)).join(', ')).join('; ') +
      '. Their briefs go out without them.' + (cmds.length ? ' Run: ' + cmds.join('; ') + '.' : ' Their plugins are installed, so update them or turn them on.'));
  }
  if (differs.length) parts.push('Installed plugins differ from plugins.json: ' + differs.map((d) => oneLine(d.id, 80) + ' is ' + versionOf(d.have) + ' here and ' + versionOf(d.want) + ' in the list').join('; ') + '.');
  return { kind: 'skills', who: 'Skills', terminal: null, task: null, ticket: null, pr: null, line: parts.join(' '), link: {} };
}

export { WHY, TRIAGE_WARN, DIFF_LIMIT, SEVERITY, severityOf, listOf, redMain, writeLine, KINDS };
