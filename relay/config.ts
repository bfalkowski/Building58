// The settings the person changes on the page. A setting of kind secret (the building page publish token, relay/building-beacon.ts) is never returned by list (value is empty, set says whether it is kept) and is not written to the log. The Building page settings are buildingSend (off by default), buildingUrl (https only), buildingToken and buildingLabel.
import * as state from './state.ts';
import * as files from './store.ts';
import { localOnly } from './local-only.ts';
import * as skills from './skill-names.ts';
import { realClock } from './clock.ts';
import { sortHoursDefault, migratePmOrder } from './pm-trust-plan.ts';
import * as deskProfiles from './desk-profiles.ts';
import { desksFrom, ticketsFit, MIN_DESKS, MAX_DESKS } from './desks.ts';

const FILE = state.file('settings.json', 'RELAY_SETTINGS_FILE');

const TABS = [
  { id: 'trust', label: 'Trust', about: 'How much the room may do on its own.' },
  { id: 'autopilot', label: 'Autopilot', about: 'How it starts and merges.' },
  { id: 'reviews', label: 'Reviews and PRs', about: 'Reviewers and the PR watch.' },
  { id: 'roles', label: 'Roles', about: 'Models, skills, the PM and the officers.' },
  { id: 'room', label: 'Room', about: 'Sessions and updates.' },
  { id: 'chat', label: 'Chat', about: 'Channels and huddles.' },
  { id: 'lessons', label: 'Lessons', about: 'What the room learned from its mistakes.' },
  { id: 'advanced', label: 'Advanced', about: 'How often the relay checks GitHub and the Lead.' },
  { id: 'about', label: 'About this room', about: 'What the room runs: code, image, runtime, limits. Read only.' }
];

const SETTINGS: Array<Record<string, any>> = [
  { name: 'wipLimit', group: 'Work', tab: 'autopilot', label: 'WIP limit', unit: 'tasks', env: 'RELAY_WIP_LIMIT', def: 3, min: 1, max: 10,
    what: 'The most tasks that can be building at the same time. When this many are building, the relay refuses Start, Bring back, the Lead\'s starts and Autopilot\'s starts.' },
  { name: 'readyMinutes', group: 'Work', tab: 'room', label: 'Wait for a new session for', unit: 'minutes', env: 'RELAY_READY_LIMIT', scale: 1 / 60000, def: 10, min: 1, max: 60,
    what: 'How long the relay waits for a new session to be ready for its brief. After this time, the relay stops waiting and says so.' },
  { name: 'leadCheckMinutes', group: 'Work', tab: 'advanced', label: 'Lead heartbeat every', unit: 'minutes', env: 'RELAY_LEAD_CHECK_MS', scale: 1 / 60000, def: 60, min: 0, max: 240, zero: true,
    what: 'The relay prompts the Lead when something new is stuck that the Lead owns: a jam, a red main, a Dev that went quiet. An item the person owns, such as a hand-over, wakes no one: the Lead sees it in the heartbeat or the next prompt for its own item. This is the slow heartbeat: this often it prompts the Lead again about items that are still open and that it was told about. With nothing stuck, the Lead is never prompted. It waits until the Lead is idle, and a prompt that comes due while one still waits is dropped. 0 stops the heartbeat, not the event prompts.' },
  { name: 'githubPassSeconds', group: 'Reviews', tab: 'advanced', label: 'GitHub pass every', unit: 'seconds', env: 'RELAY_GITHUB_PASS_SECONDS', def: 60, min: 10, max: 3600,
    what: 'How often the one GitHub pass reads every open task PR, with one call for each repo. Autopilot, the pipeline, the PR watch and chat read the PR from it. It also runs when a task changes state. A check that must be fresh, such as the one before a merge, still asks GitHub itself.' },
  { name: 'updateHoldMinutes', group: 'Work', tab: 'room', label: 'Hold messages for an update for', unit: 'minutes', env: 'RELAY_UPDATE_HOLD_MS', scale: 1 / 60000, def: 10, min: 0, max: 600, zero: true,
    what: 'While an update waits for a quiet moment, the relay types no saved message for this long, counted from when the wait began, so that sessions can finish their turns and the update can restart the relay. After that, saved messages go in, and the update waits for their turns too. First briefs and first prompts are never held this way. 0 holds nothing.' },
  { name: 'updateWaitMinutes', group: 'Work', tab: 'room', label: 'Update waits at most', unit: 'minutes', env: 'RELAY_UPDATE_WAIT_MS', scale: 1 / 60000, def: 30, min: 1, max: 1440,
    what: 'An update that has fetched new relay code waits for a moment with no session in a turn. After this long it restarts the relay anyway, once no tool call is in progress or after a minute at most. The sessions keep running in the session host, and the new relay takes each one back, so a turn in progress runs on through it.' },
  { name: 'updateForcedMinutes', group: 'Work', tab: 'room', label: 'Forced restarts at most every', unit: 'minutes', env: 'RELAY_UPDATE_FORCED_MS', scale: 1 / 60000, def: 60, min: 1, max: 1440,
    what: 'The most often an update restarts the relay before the room is quiet. A merge that comes in sooner waits for this time to pass, and goes in with the other merges since, in one restart. A restart at a quiet moment is never held back by this.' },
  { name: 'stallMinutes', group: 'Work', tab: 'room', label: 'A session is stuck after', unit: 'minutes', env: 'RELAY_STALL_MS', scale: 1 / 60000, def: 30, min: 5, max: 600,
    what: 'A session in a turn that sends no hook and prints nothing for this long is stuck. If it still prints, it is quiet instead, since Claude Code\'s spinner prints while it thinks. The Floor, Autopilot and the COO all use this time (relay/liveness.ts).' },
  { name: 'subagentSilentMinutes', group: 'Work', tab: 'room', label: 'A subagent is stuck after', unit: 'minutes', env: 'RELAY_SUBAGENT_SILENT_MS', scale: 1 / 60000, def: 30, min: 1, max: 600,
    what: 'A session whose subagent is still open counts as busy, not stuck, because its own transcript goes quiet while the subagent works. A subagent that sends no hook and whose transcript does not grow for this long no longer counts, so a lost SubagentStop cannot keep a session busy for ever (relay/subagents.ts).' },
  { name: 'lessons', group: 'Lessons', tab: 'lessons', label: 'Use lessons', kind: 'bool', env: 'RELAY_LESSONS', def: true,
    what: 'The room keeps a record of its mistakes: a lesson holds a mistake until a relay check for it merges, and only the person makes a rule. Off: no lesson is written and none goes into a brief, and POST and PATCH on /lessons answer 409 lessons_off. The list still shows.' },
  { name: 'lessonBytes', group: 'Lessons', tab: 'lessons', label: 'Lessons in a brief at most', unit: 'bytes', env: 'RELAY_LESSON_BYTES', def: 1500, min: 300, max: 6000,
    what: 'The size of the lessons block in the brief of a Dev or a reviewer, header and all. Rules always go in, a finding goes in when it shares a word of 3 or more letters with the ticket, and what does not fit is left out, with a count and a pointer to ticket.js lessons. It does nothing while Use lessons is off.' },
  { name: 'sessionCgroup', group: 'Room', tab: 'room', label: 'Put each session in its own cgroup', kind: 'bool', env: 'RELAY_SESSION_CGROUP', def: false,
    what: 'Each session and every program it starts run in their own cgroup, with the memory limit and CPU weight below, and end together with the session. The relay keeps a share of the cores that no session can take (Cores kept for the relay). A session that hits its memory limit is told so, and its task gets a reason. It needs the container\'s cgroup folder to be writable (docs/manual/session-cgroups.md). If it is not, sessions start with no limit and say why. Applies to sessions that start after you change it. Off: sessions start as before, and one step turns it off.' },
  { name: 'sessionContainer', group: 'Room', tab: 'room', label: 'Run each Dev session in its own container', kind: 'bool', env: 'RELAY_SESSION_CONTAINER', def: false,
    what: 'Each Dev session runs in its own container, with its checkout, Claude Code\'s folder and no state folder, no .env and none of the relay\'s tokens, on its own network whose only way out is the egress proxy, with the memory limit, CPU weight and cores below. The container is removed when the session ends. It needs the start helper service (docs/manual/session-containers.md): without it a Dev session does not start, and says why, and never runs outside a container. Turn it on only after relay/test/session-container-real.test.ts passes on the real server, and not before ticket 2302 is merged. Applies to sessions that start after you change it. Off: sessions start as before, and one step turns it off.' },
  { name: 'sessionSandbox', group: 'Room', tab: 'room', label: 'Sandbox each session\'s shell commands', kind: 'bool', env: 'RELAY_SESSION_SANDBOX', def: false,
    what: 'Claude Code\'s own sandbox (bubblewrap) on the shell commands of each session: writes only in its checkout and the git folder it shares, no reads of the state folder, other checkouts or the repos folder, network only to the egress list, and no way out for a command that fails. It needs bubblewrap in the image and a user namespace the container allows, which only the person sets up (docs/manual/session-sandbox.md). Where bwrap cannot run, sessions start as before and the relay logs why. Turn it on only after relay/test/session-sandbox.test.ts passes on the real server. Applies to sessions that start after you change it. Off: sessions start as before, and one step turns it off.' },
  { name: 'sessionKeys', group: 'Room', tab: 'room', label: 'Keep keys out of each session', kind: 'bool', env: 'RELAY_SESSION_KEYS', def: false,
    what: 'A session that starts gets no Jira token, user or address, and, for a Dev or a reviewer in a room that is a GitHub App, no GH_TOKEN: it has only its role\'s one-hour GitHub token, through gh and git\'s credential helper (the Lead, PM, manager and officers keep GH_TOKEN), and calls the relay for the rest. The App\'s private key, the relay key and the database address are already never passed on. Claude Code\'s own login stays. Text a session posts has the Jira site\'s address taken out (relay/scrub.ts) whether this is on or off. It stops a session reading these in its environment, not in a file it can open (docs/manual/session-keys.md). Turn it on only after relay/test/session-keys.test.ts passes on the real server. Applies to sessions that start after you change it. Off: sessions start as before, and one step turns it off.' },
  { name: 'sessionMemoryMb', group: 'Room', tab: 'room', label: 'Session memory limit', unit: 'MB', env: 'RELAY_SESSION_MEMORY_MB', def: 4096, min: 256, max: 262144,
    what: 'The most memory a session and the programs it starts may hold together, while Put each session in its own cgroup is on. Past it the system ends the whole session, and its task says why.' },
  { name: 'sessionCpuWeight', group: 'Room', tab: 'room', label: 'Session CPU weight', unit: 'weight', env: 'RELAY_SESSION_CPU_WEIGHT', def: 100, min: 1, max: 10000,
    what: 'The share of CPU a session gets against other sessions when the cores are busy, while Put each session in its own cgroup is on. All sessions together stay below the cores left after Cores kept for the relay.' },
  { name: 'relayReservedCores', group: 'Room', tab: 'room', label: 'Cores kept for the relay', unit: 'cores', env: 'RELAY_RESERVED_CORES', def: 2, min: 0, max: 64,
    what: 'The cores that no session can take, while Put each session in its own cgroup is on: all sessions together may use the other cores, and at least one. It is set when the first session starts after a container start.' },
  { name: 'keepAwake', group: 'Work', tab: 'room', label: 'Keep the computer awake', kind: 'bool', env: 'RELAY_KEEP_AWAKE', def: true,
    what: 'While a task is building, has changes requested or is in review with its worker session running, or Autopilot is on, the relay keeps the Mac from sleeping, with its own caffeinate tool. It stops when the room has no work left, and when the relay stops. After the Mac wakes from a sleep, each session whose turn the sleep cut off is told once to carry on. The display may still sleep. On a computer that is not a Mac, this does nothing.' },
  { name: 'games', group: 'Work', tab: 'room', label: 'Games', kind: 'bool', env: 'RELAY_GAMES', def: false,
    what: 'Rounds that act out a game or a simulation from another repo (GAMES_REPO), with a fresh session for each seat. They are not done yet, so this is off: the Games panel is hidden, and the relay starts no round and no seat session. Turn it on to try a round.' },
  { name: 'leadStops', group: 'The Lead', tab: 'trust', label: 'Let the Lead stop sessions', kind: 'bool', env: 'RELAY_LEAD_STOPS', def: false,
    what: 'The Lead can stop a session that is done or idle, with ticket.ts stop. The relay first checks that the session is safe to stop. The Lead must also have Let the Lead move the board. Like Let the Lead set priority, and unlike Let the Lead move the board, this one stays on when you make a different session the Lead.' },
  { name: 'refreshAtPercent', group: 'The Lead', tab: 'roles', label: 'Refresh the Lead and the PM when idle at', unit: '% of context', env: 'RELAY_REFRESH_AT_PERCENT', def: 40, min: 0, max: 90, zero: true,
    what: 'When the context of the Lead or the PM has used this much of its window (the number on its status line), and the session is idle, the relay refreshes it as Refresh the Lead does: the session writes its notes, /clear gives it a new conversation in the same session, and the relay types its brief again. It waits while the session is in a turn, has a question up, is owed a brief or a prompt, or, for the PM, while a check of a ticket waits on it. It tries once for each conversation. This keeps the context small, and Claude Code from compacting it at a moment it picks. Below 10 counts as 10. 0 stops it. Refresh the Lead in Settings still works.' },
  { name: 'leadStopLimit', group: 'The Lead', tab: 'roles', label: 'Lead stops an hour', unit: 'stops', env: 'RELAY_LEAD_STOP_LIMIT', def: 6, min: 1, max: 60,
    what: 'The most sessions that the Lead can stop in one hour, on each channel. After that, the Lead gives the other sessions to you to stop.' },
  { name: 'leadOrder', group: 'The Lead', tab: 'trust', label: 'Let the Lead set priority', kind: 'bool', def: false,
    what: 'The Lead can set the priority and the place in the work order of tickets in Triage or Ready, with ticket.ts priority and ticket.ts order. It is apart from Let the Lead move the board, and does not let the Lead start a ticket or change a status. It stays on when you make a different session the Lead, and then only the new Lead can use it. The Board shows who last set each ticket\'s priority or place, and your change wins.' },
  { name: 'leadUnstick', group: 'The Lead', tab: 'trust', label: 'Let the Lead unstick the board', kind: 'bool', def: false,
    what: 'On each pass the Lead works through stuck work before anything else, and reports to you only what it cannot do. It opens and runs the shared channel for a failure that blocks two or more PRs, links and merges the duplicate tickets of that failure, and, only while no blocked Dev runs, sets the ticket high and first, even with Let the Lead set priority off, and starts it with a new Dev (which still needs Let the Lead move the board and start tickets). It reruns a known-flaky failed job once, and fixes the stalls you fix by hand through the routes that exist, and writes each fix in the jam log with by: Lead. It never merges, and a stuck item it reported three passes in a row with no action goes on Needs you. It stays on when you make a different session the Lead.' },
  { name: 'leadWaitMinutes', group: 'The Lead', tab: 'trust', label: 'Give the Lead first, before Needs you, for', unit: 'minutes', def: 30, min: 1, max: 1440,
    what: 'While Let the Lead unstick the board is on, a Dev that stopped with no PR, and a task in Waiting on you with an idle Dev, go to the Lead first as a stuck item it owns. They reach Needs you only after they have waited this long, and then the line says what the Lead tried. With that switch off, they reach Needs you at once.' },
  { name: 'promptLimitOn', group: 'Room', tab: 'room', label: 'Refuse a permission prompt nobody answers', kind: 'bool', def: true,
    what: 'The room runs with no person in the loop. When a session waits at a permission prompt for the time below, the relay refuses it and tells the session: No person is here. Do this another way, or stop and say what you could not do. The relay never approves a permission prompt. The same switch and time cover a question (AskUserQuestion): after the time, the relay takes the session\'s first option and tells the session no person answered, unless the question names a merge, a delete, a change of trust or a key, which stays on Needs you. Off: a prompt or a question waits for you as long as it takes.' },
  { name: 'promptLimitMinutes', group: 'Room', tab: 'room', label: 'Refuse a permission prompt after', unit: 'minutes', env: 'RELAY_PROMPT_LIMIT_MS', scale: 1 / 60000, def: 15, min: 1, max: 1440,
    what: 'How long a session waits at a permission prompt before the relay refuses it, or takes the first option of a question, while Refuse a permission prompt nobody answers is on.' },
  { name: 'leadReviews', group: 'The Lead', tab: 'trust', label: 'Let the Lead start reviews', kind: 'bool', def: false,
    what: 'The Lead can ask the relay for a review of a task\'s PR, with ticket.ts review, as you would with Get a review. The relay refuses a PR that is not a task\'s, one with a reviewer running, and an ask with no desk free. These reviews count toward Automatic reviews per PR, so the loop stops there. The Lead never reviews in its own session. While Autopilot is on, the Lead can start reviews whatever this switch says.' },
  { name: 'maxAutoReviews', group: 'Reviews', tab: 'reviews', label: 'Automatic reviews per PR', unit: 'reviews', def: 6, min: 1, max: 10,
    what: 'The most reviews the relay starts for one PR: the automatic ones, the first one included, and those the Lead asks for. Autopilot uses the same number: if this many reviews in a row still ask for fixes, it stops and puts the task in Waiting on you. A merge of main that leaves the PR\'s own changes the same is not a round. After the last round, a push gets no review until you press Get a review.' },
  { name: 'reviewPollSeconds', group: 'Reviews', tab: 'advanced', label: 'Check PRs for comments every', unit: 'seconds', env: 'RELAY_REVIEW_POLL_SECONDS', def: 60, min: 0, max: 3600, zero: true,
    what: 'How often the relay asks GitHub for new comments on each PR, to send them to the Dev. 0 stops it.' },
  { name: 'pipelinePollSeconds', group: 'Reviews', tab: 'advanced', label: 'Check each PR\'s pipeline every', unit: 'seconds', env: 'RELAY_PIPELINE_POLL_SECONDS', def: 15, min: 0, max: 600, zero: true,
    what: 'How often the relay asks GitHub for the checks on each open PR. An automatic review waits until they pass, and the Board shows a PR whose checks are running or failed as waiting on the pipeline. 0 stops asking, and reviews start without waiting.' },
  { name: 'mainCiPollSeconds', group: 'Reviews', tab: 'advanced', label: 'Check main\'s CI every', unit: 'seconds', env: 'RELAY_MAIN_CI_POLL_SECONDS', def: 120, min: 0, max: 3600, zero: true,
    what: 'How often the relay asks GitHub for the latest CI runs that a push to main started, once for each repo and base branch the room works on. When the latest one failed, Needs you and the Lead\'s Floor say main is red, and Autopilot merges only the fix into that branch until a push run passes. 0 stops asking, and then nothing shows main as red.' },
  { name: 'pipelineNoChecksSeconds', group: 'Reviews', tab: 'reviews', label: 'Review a PR with no checks after', unit: 'seconds', env: 'RELAY_PIPELINE_NO_CHECKS_MS', scale: 1 / 1000, def: 120, min: 10, max: 3600,
    what: 'GitHub can take a moment to start a PR\'s checks. A PR with none waits this long for them, then its review starts with no pipeline. The same happens when gh cannot read the checks.' },
  { name: 'reviewRetrySeconds', group: 'Reviews', tab: 'reviews', label: 'Try a review again after', unit: 'seconds', env: 'RELAY_REVIEW_RETRY_MS', scale: 1 / 1000, def: 60, min: 5, max: 3600,
    what: 'If a follow-up review cannot start, for example because all desks are full, the relay waits this long and tries again. It tries 3 times. A first review tries 3 times this way too, but when only a desk is missing it waits for a free desk instead.' },
  { name: 'reviewGraceSeconds', group: 'Reviews', tab: 'reviews', label: 'A reviewer leaves after', unit: 'seconds', env: 'RELAY_REVIEW_GRACE_MS', scale: 1 / 1000, def: 30, min: 1, max: 600,
    what: 'After an automatic reviewer posts and its turn ends, the relay waits this long, then ends the session and frees its desk.' },
  { name: 'autopilotExhibit', group: 'Autopilot', tab: 'autopilot', label: 'Merge only when Exhibit passes', kind: 'bool', def: false,
    what: 'Level 6. Autopilot also needs the verdict that the nightly Exhibit run stored for the PR\'s head commit (on the exhibit-data branch) to say meets_policy before it merges. It waits while none is stored for the current head, and hands the PR to you when Exhibit says needs_person or error, or stays inconclusive for two nights. The nightly run must have checked the PR, or Autopilot never merges it. Off by default.' },
  { name: 'autopilotSetupFiles', group: 'Autopilot', tab: 'trust', label: 'Let Autopilot merge a Dockerfile, compose or CI PR', kind: 'bool', def: false,
    what: 'Autopilot may merge a PR in the room\'s own repo that changes the Dockerfile, compose.yaml or a workflow file, when the normal review says merge, CI is green, and the security officer\'s list (relay/security-review.ts) finds nothing in the diff at the same commit. A PR that adds a permission, a secret, a deploy, a download with no pin, or changes a file outside those three kinds goes to you to merge, as does one that changes CLAUDE.md, the constitution or the lint rules: no setting lets Autopilot merge those. Each merge leaves a low item on Needs you with the diff. With this off, a PR that changes the Dockerfile or compose.yaml waits for you, as before. A workflow file still needs you to push the commit until the room\'s App has the Workflows permission. Off by default.' },
  { name: 'autopilotMerges', group: 'Autopilot', tab: 'autopilot', label: 'Merges a day', unit: 'merges', def: 10, min: 1, max: 200,
    what: 'The most PRs that Autopilot merges in one day. A PR merged for you or the Lead through the relay (ticket.ts merge-pr) counts too. After that, a PR that is ready waits for you or for the next day.' },
  { name: 'personSlotMinutes', group: 'Autopilot', tab: 'autopilot', label: 'Slot for a merge by you', unit: 'minutes', env: 'RELAY_PERSON_SLOT_MS', scale: 1 / 60000, def: 20, min: 0, max: 240, zero: true,
    what: 'A PR only you merge (a protected file), reviewed with a merge verdict and green CI, gets a slot: Autopilot updates it with main, and the room merges nothing else, its own or the Lead\'s, while the slot is open, so main does not move under the PR you approve. The push says it is green and up to date, approve and merge. The slot ends when the PR merges, or after this many minutes, and the room goes on. A PR gets one slot. 0 gives no slot.' },
  { name: 'autopilotApproveTriage', group: 'Autopilot', tab: 'autopilot', label: 'Approve Triage tickets by itself', kind: 'bool', def: true,
    what: 'While Autopilot is on and not paused, each pass moves a Triage ticket to Ready with your approval, marked approved by itself, so the room keeps working when Ready runs empty. It never approves a ticket of kind feature, one on hold, one with a proposal that waits, a standing ticket (Follow-ups, Hand checks, Constitution catch-up), a manager proposal, one whose text names the constitution, CLAUDE.md, a workflow, settings, trust, permissions or keys, or a GitHub issue from a login that is not the owner of the repo or the App of the room. The PM check before a start still runs, and a PR that changes a protected file still waits for you. Turning this off, Autopilot off or a pause stops it at once, and tickets already approved stay approved.' },
  { name: 'autopilotMainMerges', group: 'Autopilot', tab: 'autopilot', label: 'Merges of main in a row', unit: 'merges', def: 4, min: 1, max: 20,
    what: 'A Dev that merges main as asked is not failing when main moves again and the PR conflicts again. Autopilot asks again. If this many merges of main in a row each conflicted again, it puts the task in Waiting on you and says main kept moving.' },
  { name: 'minFreeMemoryMb', group: 'Autopilot', tab: 'autopilot', label: 'Least free memory to start a ticket', unit: 'MB', env: 'RELAY_MIN_FREE_MEMORY_MB', def: 1024, min: 0, max: 1048576, zero: true,
    what: 'Before Autopilot starts a ticket it reads the server\'s free memory (MemAvailable). Under this, it starts nothing, and its idle line says memory. It starts again on the next look with enough. 0 turns the check off.' },
  { name: 'maxLoadPerCore', group: 'Autopilot', tab: 'autopilot', label: 'Most server load for each core to start a ticket', unit: 'times the cores', env: 'RELAY_MAX_LOAD_PER_CORE', def: 2, min: 0, max: 100, zero: true,
    what: 'Before Autopilot starts a ticket it reads the server\'s 5 minute load. Over this number times the cores (a load of 16 on 8 cores at 2), it starts nothing, and its idle line says load. After 15 minutes of that, Needs you shows one item. 0 turns the check off.' },
  { name: 'autopilotAtOnce', group: 'Autopilot', tab: 'autopilot', label: 'Tickets at once', unit: 'tickets', env: 'RELAY_AUTOPILOT_AT_ONCE', def: 1, min: 1, max: 10,
    what: 'How many tasks Autopilot works on at the same time, from 1 to 10. The WIP limit also applies. The desks must carry it: each ticket needs a Dev, and one desk stays free for a review. So the most is the Devs and reviewers desks (Desks less 3) less 1: 5 with 9 desks, 6 with 10, 10 with 14 or more. A value or a Desks setting that breaks this is refused.' },
  { name: 'desks', group: 'Work', tab: 'room', label: 'Desks', unit: 'desks', def: desksFrom(process.env.ROOM_DESKS, console.error), min: MIN_DESKS, max: MAX_DESKS,
    what: 'How many sessions the room runs at once, from 4 to 20 (the variable ROOM_DESKS sets the first value). The Lead, the PM and the manager take 3, and the rest are for Devs and reviewers. A change applies at once to new starts and never stops a session that runs. Tickets at once must fit: each ticket needs a Dev and one desk stays free for a review, so lowering Desks under what Tickets at once needs is refused.' },
  { name: 'autopilotStallMinutes', group: 'Autopilot', tab: 'autopilot', label: 'Give you a stuck task after', unit: 'minutes', env: 'RELAY_AUTOPILOT_STALL_MS', scale: 1 / 60000, def: 30, min: 5, max: 1440,
    what: 'If an Autopilot task is stuck this long, Autopilot puts it in Waiting on you and can start the next ticket. Stuck means its Dev or a reviewer is at a question, a reviewer never started, or nothing running could move it.' },
  { name: 'autopilotTickSeconds', group: 'Autopilot', tab: 'advanced', label: 'Check every', unit: 'seconds', env: 'RELAY_AUTOPILOT_TICK_MS', scale: 1 / 1000, def: 20, min: 5, max: 600,
    what: 'How often Autopilot checks its PRs and the Ready column.' },
  ...[3, 4, 5].flatMap((rung) => [
    { name: 'barShare' + rung, group: 'Bar for rung ' + rung, tab: 'trust', label: 'Rung ' + rung + ' bar: agreement', unit: 'percent', env: 'RELAY_BAR_SHARE_' + rung, def: 80, min: 1, max: 100,
      what: 'The share of shadow cases that matched what you did, at the least, before the bar for rung ' + rung + ' is met. Set it before the evidence comes in. A met bar never turns the rung on: it puts one item on Needs you.' },
    { name: 'barCases' + rung, group: 'Bar for rung ' + rung, tab: 'trust', label: 'Rung ' + rung + ' bar: cases', unit: 'cases', env: 'RELAY_BAR_CASES_' + rung, def: 20, min: 1, max: 10000,
      what: 'The fewest settled shadow cases for rung ' + rung + '. Below this the bar is not met, whatever the share.' },
    { name: 'barDays' + rung, group: 'Bar for rung ' + rung, tab: 'trust', label: 'Rung ' + rung + ' bar: days', unit: 'days', env: 'RELAY_BAR_DAYS_' + rung, def: 7, min: 0, max: 365, zero: true,
      what: 'The fewest days the shadow of rung ' + rung + ' has run. A change to a bar while shadow runs is allowed, is recorded with its time, and the Trust panel says the bar changed during the run.' }]),
  { name: 'shadowMinutes', group: 'Shadow', tab: 'trust', label: 'Shadow window', unit: 'minutes', env: 'RELAY_SHADOW_MINUTES', def: 60, min: 1, max: 1440,
    what: 'While the shadow of a rung is on (it never acts), the rung records what it would start or merge. If you do the same within this time, it counts as a match. If you do not, it counts as a wrong move. If you act and the rung would not have, it counts as a miss.' },
  { name: 'prWatch', group: 'PR watch', tab: 'reviews', label: 'Watch each open PR', kind: 'bool', def: false,
    what: 'Every few minutes the relay reads each open task PR from GitHub and its Dev\'s session and checkout, and moves it to its next step: it asks for a review of a head no review read, tells the Dev once about blocking findings, a conflict with main, a failed check or commits it has not pushed, and tells the Lead when a PR is reviewed, green and clean. It merges nothing.' },
  { name: 'prWatchSeconds', group: 'PR watch', tab: 'advanced', label: 'Watch PRs every', unit: 'seconds', env: 'RELAY_PR_WATCH_SECONDS', def: 120, min: 30, max: 3600,
    what: 'How often the PR watch reads each open task PR.' },
  { name: 'prWatchWaitMinutes', group: 'PR watch', tab: 'reviews', label: 'Give you a PR that waits after', unit: 'minutes', env: 'RELAY_PR_WATCH_WAIT_MS', scale: 1 / 60000, def: 60, min: 5, max: 1440,
    what: 'A PR that has waited this long on its Dev, a reviewer, CI or the Lead shows as waiting on you, and the chat board says so once.' },
  { name: 'mechanic', group: 'PR watch', tab: 'reviews', label: 'Let the mechanic clear known jams', kind: 'bool', def: true,
    what: 'On each PR watch interval the relay does the fixes a person did by hand from a known rule: it asks for a first review nobody asked for, moves a task whose merge review is green back to In review, marks a merged PR\'s task Done, brings back a Dev for review news it never heard, lifts a push hold while CI is red, and tells an idle Dev again once. Each acts once for each PR, head and cause, and is logged as a jam by the relay. A PR that changes a protected file, or a Dev at a question, is only listed.' },
  { name: 'ruleTable', group: 'PR watch', tab: 'advanced', label: 'Run the mechanic from the rule table', kind: 'bool', def: true,
    what: 'The mechanic reads its rows from the one rule table (relay/rule-table.ts), which also covers a task with no PR. Off runs the older plan it replaces (relay/mechanic-plan.ts), which stays until the table passes the fault test with it off. Both give the same answers.' },
  { name: 'managerWatchSeconds', group: 'The manager', tab: 'roles', label: 'The manager looks for stuck work every', unit: 'seconds', env: 'RELAY_MANAGER_WATCH_SECONDS', def: 60, min: 10, max: 3600, zero: true,
    what: 'How often the relay looks for signs that work is stuck. The manager then says what it finds in Activity and at the desk it is about, and files one ticket for each new problem. The watch only reads. 0 stops it.' },
  { name: 'managerWakeMinutes', group: 'The manager', tab: 'roles', label: 'The manager hears of a change after at most', unit: 'minutes', env: 'RELAY_MANAGER_WAKE_MS', scale: 1 / 60000, def: 50, min: 1, max: 60,
    what: 'The manager has no timer. The relay types it a turn only when something changed (a stall noted, opened or cleared, or a new trust level), and none when nothing did. A change waits until this long after the manager\'s last turn, so changes come in one turn while the 1 hour prompt cache still holds. Keep it under 60.' },
  { name: 'revertRedMain', group: 'Main CI', tab: 'trust', label: 'Revert the merge that turned main red', kind: 'bool', def: false,
    what: 'While this is on and main stays red for the wait below with no PR that fixes it open and green, the relay opens a revert PR of the merge that turned it red (git revert -m 1, as the App) and files a high ticket "Re-land <title>". The revert PR takes the normal path: its own CI and a review. It never reverts a merge that changes CLAUDE.md, the constitution or a workflow file, and it opens at most one revert for each break. It merges nothing. It is off until you turn it on, since it opens a change by itself (article 5).' },
  { name: 'revertRedMainMinutes', group: 'Main CI', tab: 'trust', label: 'Wait before reverting a red main', unit: 'minutes', env: 'RELAY_REVERT_RED_MAIN_MINUTES', def: 60, min: 5, max: 1440,
    what: 'How long main stays red, counted from the run that failed first, before the relay opens a revert PR. A fix PR that is open with a green pipeline, found at any time in the wait, stops the revert. Once the PR is open, Needs you says so. It does nothing while Revert the merge that turned main red is off.' },
  { name: 'spendCap', group: 'Spend', tab: 'trust', label: 'Spend cap per ticket', kind: 'bool', def: false,
    what: 'While this is on, each ticket has a cap on what its Dev sessions spend, in dollars at API prices. At the warning share of the cap, the ticket gets a note and the Floor shows a warning. At the cap, the relay stops the ticket\'s Dev and puts one item on Needs you with the spend so far: Raise the cap and resume goes on with the Dev, Keep it stopped leaves it stopped. A share of the cap is reserved when a ticket starts (see Total spend cap). It is off until you turn it on, since it stops a Dev.' },
  { name: 'spendCapUsd', group: 'Spend', tab: 'trust', label: 'Default spend cap per ticket', unit: 'dollars', def: 20, min: 1, max: 10000,
    what: 'The cap a ticket gets while Spend cap per ticket is on. Raise and resume gives one ticket a higher cap and leaves this one alone.' },
  { name: 'spendCapWarnPercent', group: 'Spend', tab: 'trust', label: 'Warn at this share of the cap', unit: 'percent', def: 80, min: 10, max: 99,
    what: 'The share of a ticket\'s cap at which the ticket gets a note and the Floor shows a warning. It does nothing while Spend cap per ticket is off.' },
  { name: 'spendCapReservePercent', group: 'Spend', tab: 'trust', label: 'Reserve this share of the cap at a start', unit: 'percent', def: 25, min: 0, max: 100, zero: true,
    what: 'When a ticket starts, this share of its cap is held for it, or what it has spent if that is more. The tickets being built hold their shares together, and a start that would pass Total spend cap is refused with 409 spend_reserve. It does nothing while Total spend cap is 0.' },
  { name: 'spendCapTotalUsd', group: 'Spend', tab: 'trust', label: 'Total spend cap for tickets being built', unit: 'dollars', def: 0, min: 0, max: 100000, zero: true,
    what: 'The most that the tickets being built may hold together, counting each one\'s reserve or spend. 0 sets no total. It does nothing while Spend cap per ticket is off.' },
  { name: 'buildingSend', group: 'Building page', tab: 'room', label: 'Send state to the building page', kind: 'bool', def: false,
    what: 'Off until you turn it on. While on, with an address and a publish token below, the room sends one closed summary of its state to that address every minute, and once when it stops: a random room id, the time, how many items are open on Needs you, the worst severity among them, and the name below. No words of an item, repo, path or session leave the room, and nothing comes in by it.' },
  { name: 'buildingUrl', group: 'Building page', tab: 'room', label: 'Building page address', kind: 'text', def: '', check: (v) => httpsOk(v), rule: 'is empty, or an https address with no sign-in or fragment in it, such as https://building.example.com/rooms/abc/state, up to 300 characters.',
    what: 'Where the state is sent, by POST. https only. Nothing else is ever requested from this address.' },
  { name: 'buildingToken', group: 'Building page', tab: 'room', label: 'Building page publish token', kind: 'secret', def: '', check: (v) => tokenOk(v), rule: 'is empty, or 16 to 200 characters with no space.',
    what: 'The write-only token the page gave this room. It is sent as a bearer token to the address above and nowhere else. No route returns it and it is never logged. It is not the relay key, and the relay refuses to send while they are the same.' },
  { name: 'buildingLabel', group: 'Building page', tab: 'room', label: 'Building page room name', kind: 'text', def: '', check: (v) => typeof v === 'string' && v.length <= 200, rule: 'is text of up to 200 characters.',
    what: 'The name the page shows for this room. One line, cut at 40 characters. Empty by default: the page then shows the room id.' },
  { name: 'usageHold', group: 'Spend', tab: 'trust', label: 'Hold new starts above a usage level', kind: 'bool', def: false,
    what: 'While this is on and the 5-hour or the weekly usage of the account (the bars on the Floor) is above the level below, no new ticket starts: Autopilot says so in its idle line and a start by the Lead is refused with 409 usage_hold. Your own start from the room page is not held. A window with no fresh reading holds nothing. It stops no work that is running. It is off until you turn it on, since it decides when work starts (article 5).' },
  { name: 'usageHoldPercent', group: 'Spend', tab: 'trust', label: 'Hold new starts above this usage', unit: 'percent', def: 90, min: 1, max: 100,
    what: 'The share of the 5-hour or weekly limit that may be used before new starts are held. It does nothing while Hold new starts above a usage level is off.' },
  { name: 'lowLoad', group: 'Autopilot', tab: 'advanced', label: 'Low-load mode', kind: 'bool', def: true,
    what: 'While this is on, and memory pressure or CPU pressure has stayed above the top tenth of this machine\'s own normal for 5 minutes, the room eases off: Autopilot starts no new Dev, and the relay\'s slow timers (the GitHub pass, the PR watch, the mechanic, the main CI check, the PM sort and the manager\'s watch) run at half their rate. It goes back once pressure has been inside the normal range for 10 minutes. Running sessions go on and nothing is stopped. It stays off, and says why, while the baseline of this machine is still learning. #office says when it turns on or off, and Metrics marks the times. Off: it never holds anything.' },
  { name: 'managerLowersTrust', group: 'The manager', tab: 'trust', label: 'Let the manager lower the trust level', kind: 'bool', def: false,
    what: 'While this is on and the manager\'s watch finds a stall that work cannot get past (the same check failing on commit after commit, or Autopilot handing task after task to you; one already there when you turn this on does not count), the relay lowers the trust level by one, for example from Autopilot (5) to the Lead merges (4). It only lowers, never raises. It lowers at most twice in 24 hours, and then leaves the rest to you. Activity, Settings and the manager\'s bubble say what he saw and which level he moved to. Work under way stays where it is and nothing new starts. It reverts no PR, reopens or rejects no ticket and stops no session.' },
  { name: 'managerPausesRoom', group: 'The manager', tab: 'trust', label: 'Let the manager pause the room', kind: 'bool', def: false,
    what: 'While this is on, the manager\'s session may press Pause when it sees a mess (bun relay/ticket.ts pause --why "reason"): the same pause as yours, with no Pause now, kept as a jam that starts "pause: manager:". It may pause at most 3 times in 24 hours. It never resumes: only you do, with Resume.' },
  { name: 'rollbackSignals', group: 'Main CI', tab: 'trust', label: 'Lower the trust level when a room merge goes wrong', kind: 'bool', def: false,
    what: 'While this is on, the relay lowers the trust level by one when a PR that the Lead or Autopilot merged is reverted on main, when main goes red on its merge commit, when its ticket is reopened, or when a new bug ticket names it (one already there when you turn this on does not count; a PR you merged never counts). It only lowers, never raises. It lowers at most twice in 24 hours, together with Let the manager lower the trust level, and each signal after that only goes on Needs you. Each lowering puts one item on Needs you with the signal, the PR and the level it left. It reverts no PR, reopens or rejects no ticket and stops no session. It is separate from the manager\'s switch, and no session can change it.' },
  { name: 'managerBuildingMinutes', group: 'The manager', tab: 'roles', label: 'A task in Building is stuck after', unit: 'minutes', env: 'RELAY_MANAGER_BUILDING_MS', scale: 1 / 60000, def: 60, min: 5, max: 1440,
    what: 'A task in Building that has had no hook, push or PR change for this long. A Dev that waits at a question is not counted: the question is yours.' },
  { name: 'managerCheckFails', group: 'The manager', tab: 'roles', label: 'The same check is failing after', unit: 'commits', env: 'RELAY_MANAGER_CHECK_FAILS', def: 3, min: 2, max: 20,
    what: 'The same check on one PR has failed on this many commits in a row.' },
  { name: 'managerBriefMinutes', group: 'The manager', tab: 'roles', label: 'A session never got its first prompt after', unit: 'minutes', env: 'RELAY_MANAGER_BRIEF_MS', scale: 1 / 60000, def: 10, min: 1, max: 240,
    what: 'A Dev that has not got its brief, or a reviewer that has not got its first prompt, this long after the session started.' },
  { name: 'managerSlotMinutes', group: 'The manager', tab: 'roles', label: 'A building slot with no Dev is stuck after', unit: 'minutes', env: 'RELAY_MANAGER_SLOT_MS', scale: 1 / 60000, def: 10, min: 1, max: 240,
    what: 'A task that holds a building slot while no Dev is running for it, for this long.' },
  { name: 'managerHandoffs', group: 'The manager', tab: 'roles', label: 'Autopilot hands you tasks in a row after', unit: 'tasks', env: 'RELAY_MANAGER_HANDOFFS', def: 3, min: 2, max: 20,
    what: 'Autopilot has put this many tasks in a row into Waiting on you, with no merge between them.' },
  { name: 'managerWaitingMinutes', group: 'The manager', tab: 'roles', label: 'A task waits on you too long after', unit: 'minutes', env: 'RELAY_MANAGER_WAITING_MS', scale: 1 / 60000, def: 60, min: 5, max: 10080,
    what: 'A task has been in Waiting on you this long, and either its hand-over reason is one the relay can check again (silent, stalled, review news untold, review rounds), or its last review says merge and CI is green. A task that waits on you by design (a protected file, or a PR you merged yourself) is not counted.' },
  { name: 'managerBehindMinutes', group: 'The manager', tab: 'roles', label: 'The relay runs behind main too long after', unit: 'minutes', env: 'RELAY_MANAGER_BEHIND_MS', scale: 1 / 60000, def: 30, min: 5, max: 10080,
    what: 'The relay runs code that is behind origin\'s main (a merge that changes the relay) for longer than this. The manager says so once, with how many merges and since when.' },
  { name: 'needsAlertMinutes', group: 'Needs you', tab: 'room', label: 'Push an item left alone after', unit: 'minutes', env: 'RELAY_NEEDS_ALERT_MS', scale: 1 / 60000, def: 0, min: 0, max: 1440, zero: true,
    what: 'A high item on Needs you (another relay on this room\'s state folder, a red main, a memory kill), a question of a Dev that waits on you, or a proposal the PM has not decided, that stays there undismissed for this long is pushed through the room\'s one push channel (NTFY_TOPIC, else RELAY_ALERT_URL), and once more after the same wait, and then never again. The push is a short title and one sentence. It is off by default: a single item on Needs you does not push. Dismissing it stops the pushes. Nothing is sent while the room page is open and focused. A webhook that fails is tried again twice. 0 sends nothing.' },
  { name: 'gateCollectMinutes', group: 'Needs you', tab: 'room', label: 'Collect gates into one push for', unit: 'minutes', env: 'RELAY_GATE_COLLECT_MS', scale: 1 / 60000, def: 2, min: 0, max: 60, zero: true,
    what: 'A gate is a place where work stops for you: a PR only you may merge, tickets in Triage, a workflow commit the room\'s App cannot push, a ticket that changed on GitHub after you approved it, or a change that may need a rollback. When the first one opens, or one opens that the last push did not name, the relay waits this long for more, then sends one push through the room\'s one push channel: "waits on you for 3 things", one short line each. It never sends one push for each gate. 0 sends at once.' },
  { name: 'gateRemindHours', group: 'Needs you', tab: 'room', label: 'Remind about open gates every', unit: 'hours', env: 'RELAY_GATE_REMIND_MS', scale: 1 / 3600000, def: 4, min: 0, max: 168, zero: true,
    what: 'While any gate is open, the relay sends the same one push again this long after the last one. A gate with no safe default keeps reminding until you answer or dismiss it. 0 sends no reminder.' },
  { name: 'gateDefaultHours', group: 'Needs you', tab: 'room', label: 'Run a gate\'s safe default after', unit: 'hours', env: 'RELAY_GATE_DEFAULT_MS', scale: 1 / 3600000, def: 0, min: 0, max: 720, zero: true,
    what: 'A ticket that changed on GitHub after you approved it is a gate with a safe default: when you have not answered it in this long, the relay parks the ticket once, with a note, so Autopilot goes on with the next one. You can take it out of Parked. Other gates have no default and keep reminding. 0 runs no default.' },
  { name: 'quietRoomMinutes', group: 'Needs you', tab: 'room', label: 'The room is quiet after', unit: 'minutes', env: 'RELAY_QUIET_ROOM_MS', scale: 1 / 60000, def: 30, min: 0, max: 10080, zero: true,
    what: 'Autopilot is on and not paused, work is left (an approved Ready ticket or an open task with a PR), and for this long no session was in a turn and no PR merged. The relay runs the mechanic first, then shows one item on Needs you, logs a jam (kind other, quiet-room), and sends one push through the room\'s one push channel, and one more every 6 hours. The merge limit of the day is not quiet. With no approved work Needs you says Autopilot has nothing it may start. 0 turns it off.' },
  { name: 'chatKeep', group: 'Chat and huddles', tab: 'chat', label: 'Posts kept in each chat channel', unit: 'posts', env: 'RELAY_CHAT_KEEP', def: 200, min: 10, max: 5000,
    what: 'How many posts each chat channel keeps. The relay deletes older posts.' },
  { name: 'chatPollSeconds', group: 'Chat and huddles', tab: 'advanced', label: 'Check GitHub for the chat every', unit: 'seconds', env: 'RELAY_CHAT_POLL_SECONDS', def: 60, min: 0, max: 3600, zero: true,
    what: 'How often the relay asks GitHub about PRs, to post their news on the chat board. 0 stops it.' },
  { name: 'mainPollSeconds', group: 'Chat and huddles', tab: 'advanced', label: 'Check whether main moved every', unit: 'seconds', env: 'RELAY_MAIN_POLL_SECONDS', def: 60, min: 0, max: 3600, zero: true,
    what: 'How often the relay asks origin where its default branch points, with git ls-remote in the relay\'s folder, to say in #office when it moved. 0 stops it.' },
  { name: 'chatRetrySeconds', group: 'Chat and huddles', tab: 'chat', label: 'Try a chat mention again after', unit: 'seconds', env: 'RELAY_CHAT_RETRY_MS', scale: 1 / 1000, def: 30, min: 5, max: 600,
    what: 'If a session was busy when someone mentioned it in the chat, the relay tries again to give it the mention after this long.' },
  { name: 'huddleAnswerSeconds', group: 'Chat and huddles', tab: 'chat', label: 'Wait for huddle answers for', unit: 'seconds', env: 'RELAY_HUDDLE_ANSWER_SECONDS', def: 180, min: 30, max: 1800,
    what: 'How long a huddle waits for each session to answer. After this time, the report shows the session with no answer.' },
  { name: 'cooGraceSeconds', group: 'COO and PM', tab: 'roles', label: 'The COO leaves after', unit: 'seconds', env: 'RELAY_COO_GRACE_MS', scale: 1 / 1000, def: 10, min: 1, max: 600,
    what: 'After the COO saves its report and its turn ends, the relay waits this long, then ends the COO\'s session.' },
  { name: 'securityGraceSeconds', group: 'COO and PM', tab: 'roles', label: 'The security officer leaves after', unit: 'seconds', env: 'RELAY_SECURITY_GRACE_MS', scale: 1 / 1000, def: 10, min: 1, max: 600,
    what: 'After the security officer saves its report and its turn ends, the relay waits this long, then ends its session.' },
  { name: 'pmTrust', group: 'COO and PM', tab: 'trust', label: 'PM trust', unit: 'rung', env: 'RELAY_PM_TRUST', def: 1, min: 0, max: 4, zero: true,
    what: 'How much the PM may do about the ticket Autopilot is about to start. Each rung does everything the rungs below it do. 0 Off: no check. 1 Advise: the PM checks each ticket and writes its view on the ticket, and Autopilot starts it anyway. 2 Hold and propose: when the PM says not needed, duplicate or part of another ticket, the ticket does not start and the PM files a proposal for you to approve; when it says another first, Autopilot checks that ticket next. 3 Order: the PM may also set the priority and place of tickets in Triage or Ready, with ticket.ts priority and ticket.ts order. 4 Close and merge: the PM carries out its own close, replace and merge, and writes on the ticket what it did and why. Only you change the rung, and your change to a ticket wins. If more than one PM is running, only the newest counts.' },
  { name: 'pmMayApprove', group: 'COO and PM', tab: 'trust', label: 'The PM may approve', kind: 'text', def: '', check: (v) => kindsOk(v), rule: 'is empty, or up to 8 ticket kinds such as tests, bug or jam, split by commas or spaces.',
    what: 'The kinds of ticket the PM may move from Triage to Ready, with the approval you give: Autopilot reads it as approved, and the Board says approved by the PM. The PM says in a note why the ticket is needed and that it is not done on main, not a duplicate and not part of another ticket. Empty: the PM approves nothing. Never, whatever is listed: kind feature, a manager proposal, a ticket that is started, done or rejected, and a ticket whose title or body names docs/constitution.md, CLAUDE.md, .github/workflows, settings, trust, permissions or keys. You can send any such ticket back to Triage.' },
  { name: 'deskProfiles', group: 'Work', tab: 'roles', label: 'Desk profiles', kind: 'text', def: '', check: (v) => deskProfiles.parse(v).problem === null, known: (v) => deskProfiles.check(v), rule: deskProfiles.RULE,
    what: 'Named profiles for a Dev. A ticket starts at the desk whose kinds list its kind, else at the default desk (the one with no kinds), else at general. The desk\'s lines go into the Dev\'s brief and the task shows the desk. A desk may also name up to 4 extra skills and a model for its Dev: written name = kinds = lines = skills = model. A skill the room does not have, or a model it does not know, is refused when you save. The person can move a started task to another desk (Desk in the Tasks panel), and the new desk applies the next time the Dev is told or restarted. A desk only adds lines, skills and a model: it never changes who starts, moves or merges. Written name = kinds = lines, split by |. Empty: every ticket starts at general, with no extra lines.' },
  { name: 'pmCheckMinutes', group: 'COO and PM', tab: 'roles', label: 'Wait for the PM\'s check for', unit: 'minutes', env: 'RELAY_PM_CHECK_MS', scale: 1 / 60000, def: 10, min: 1, max: 120,
    what: 'How long Autopilot waits for the PM to answer its check of a ticket. If the PM does not answer in time, or no PM is running, Autopilot starts the ticket and says so in its notes.' },
  { name: 'pmSortHours', group: 'COO and PM', tab: 'trust', label: 'PM sorts the Board every', unit: 'hours', env: 'RELAY_PM_SORT_HOURS', def: 0, defFor: () => sortHoursDefault(get('pmTrust')), min: 0, max: 168, zero: true,
    what: 'How often the relay asks the PM to look at every Triage and Ready ticket, do what its PM trust rung allows, and post a short summary in the chat. It asks only while no ticket is starting, and only of a PM that is running. At rung 1 the PM only writes advice, and at rung 0 (Off) nothing is asked. 0 stops it. Until you set a value, the default is 0 below rung 3 and 6 hours at rung 3 or 4. A value you set, 0 too, always wins.' },
  { name: 'pmTalkMinutes', group: 'COO and PM', tab: 'roles', label: 'Keep the PM after you type for', unit: 'minutes', env: 'RELAY_PM_TALK_MINUTES', def: 30, min: 1, max: 600,
    what: 'After you type to the PM, nobody can stop the PM as idle for this long.' },
  { name: 'monitor', group: 'Monitor', tab: 'autopilot', label: 'Watch repos for new issues', kind: 'bool', def: false,
    what: 'Once an hour, and once when you turn it on, the relay reads the open issues of the repos listed below (one gh call for each repo, no session, no model tokens) and files one Triage ticket for each new issue written by the repo\'s owner, a member or a collaborator, with no office: label, opened after the first look, with a body of 40 characters or more, and that no ticket already names (a first line Monitor: owner/name#number). At most 3 a day. It never files Ready, sets a priority or a kind, or starts, approves or moves a ticket: Approve Triage tickets by itself and The PM may approve leave it in Triage. Once the least number of its tickets are 14 days old, a kept share under the floor turns this off by itself and puts one item on Needs you (docs/design/monitor.md). Off by default, and one step turns it off.' },
  { name: 'goalFloor', group: 'Goals', tab: 'autopilot', label: 'Let the floor ask the PM for tickets for your goals', kind: 'bool', def: false,
    what: 'Once an hour, and once when you turn it on, the relay reads the goals you wrote in the goals file (in the state folder), each with a number of the Improving card and a target. For a goal whose number has not reached its target it asks the PM, at most once a week for a goal, to file at most 2 tickets for it, and at most 3 tickets a day across goals, only while Triage holds fewer than 100 and the room is not paused. A goal stops when its number is at the target two weeks in a row (met) or two rounds in a row did not move it (stalled), each with one item on Needs you. Its tickets wait in Triage: Approve Triage tickets by itself and The PM may approve never move a ticket with a Goal line. It never changes a goal, a setting, a priority or trust, and starts or merges nothing. Off by default, and one step turns it off: nothing is read or written while it is off.' },
  { name: 'monitorRepos', group: 'Monitor', tab: 'autopilot', label: 'Repos the monitor watches', kind: 'text', def: '', check: (v) => reposOk(v), rule: 'is empty, or up to 10 repos written owner/name, split by commas or spaces.',
    what: 'The repos the monitor reads, each written owner/name. It uses the relay\'s own gh login and needs nothing set up in the repo. Empty: the monitor reads nothing.' },
  { name: 'monitorLeast', group: 'Monitor', tab: 'autopilot', label: 'Monitor: least tickets 14 days old to judge', unit: 'tickets', def: 10, min: 1, max: 1000,
    what: 'The monitor\'s kept share is judged once this many of its tickets are 14 days old. Set it, with the floor, before the monitor files its first ticket.' },
  { name: 'monitorFloor', group: 'Monitor', tab: 'autopilot', label: 'Monitor: kept share floor', unit: '%', def: 50, min: 0, max: 100, zero: true,
    what: 'Of the monitor\'s tickets that are 14 days old, the share that is not Rejected and not still in Triage. Under this share, once the least number is reached, the monitor turns itself off and Needs you gets one item with the tickets and where they ended.' },
  ...[['lead', 'The Lead', ''],
    ['dev', 'Devs', 'mattpocock-skills:codebase-design, pstack:principle-prove-it-works'],
    ['reviewer', 'Reviewers', ''],
    ['pm', 'The PM', 'mattpocock-skills:to-tickets, mattpocock-skills:writing-for-agents'],
    ['manager', 'The manager', ''],
    ['coo', 'The COO', 'pstack:principle-explain-the-number'],
    ['security', 'The security officer', 'pstack:principle-explain-the-number']].flatMap(([role, who, def]) => [
    { name: role + 'Model', group: 'Models and skills', tab: 'roles', label: who + ': model', kind: 'text', def: '', check: skills.modelOk, rule: 'is empty, or a model name such as opus, sonnet, haiku or a full model id: letters, digits, dots, dashes and brackets, up to 64.',
      what: 'The model a new session runs on, as with claude --model. Empty: your own default. A session brought back with its conversation keeps the model it had.' },
    { name: role + 'ExtraSkills', group: 'Models and skills', tab: 'roles', label: who + ': extra skills', kind: 'skills', def, check: skills.skillsOk, about: (v) => skills.aboutOf(role, get(role + 'Steps'))(v), rule: 'is empty, or up to 12 skill names such as mattpocock-skills:tdd, split by commas or spaces.',
      what: 'Skills its brief names besides its steps, where they fit. Only the ones installed here go in. Empty: the brief names only the steps.' },
    { name: role + 'ExtraWhy', group: 'Models and skills', tab: 'roles', label: who + ': why for each extra skill', kind: 'whys', def: {}, check: skills.whysOk,
      rule: 'is an object of skill names, each with a why of one line, up to ' + skills.MAX_WHY + ' characters.',
      what: 'An optional why for an extra skill, in one line. The brief gives it after the skill\'s name. Empty: the brief says only where it fits.' },
    { name: role + 'Steps', group: 'Models and skills', tab: 'roles', label: who + ': skill steps', kind: 'steps', def: skills.stepsDefault(role), check: skills.stepsOk, about: skills.aboutSteps,
      rule: 'is a list of up to 12 steps. Each has a skill name such as mattpocock-skills:tdd, a when of one line, a why of one line, and optionally a note, start (at most one: the skill typed in as the session\'s first command) and optional (the step shows only when the skill is also in the extra skills).',
      what: 'The steps a role\'s brief tells it to run, each with when to run it and why it is worth running. The first command of a session is the step marked start. A step whose skill is not installed here is left out of the brief. Reset puts back the defaults.' }])
];
const httpsOk = (v) => {
  if (v === '') return true;
  if (typeof v !== 'string' || v.length > 300) return false;
  let u; try { u = new URL(v); } catch { return false; }
  return u.protocol === 'https:' && !!u.hostname && !u.username && !u.password && !u.hash;
};
const tokenOk = (v) => v === '' || (typeof v === 'string' && /^\S{16,200}$/.test(v));
const kindsOk = (v) => typeof v === 'string' && v.length <= 200 && v.split(/[\s,]+/).filter(Boolean).length <= 8 && v.split(/[\s,]+/).filter(Boolean).every((k) => /^[A-Za-z][A-Za-z0-9-]{0,23}$/.test(k));
const reposOk = (v) => typeof v === 'string' && v.length <= 600 && v.split(/[\s,]+/).filter(Boolean).length <= 10 && v.split(/[\s,]+/).filter(Boolean).every((r) => /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[\w.-]{1,100}$/.test(r));
const defOf = (s) => (s.defFor ? s.defFor() : s.def);
const BY_NAME = new Map(SETTINGS.map((s) => [s.name, s]));

let saved: Record<string, any> = {};
saved = migratePmOrder(files.load(FILE, {}, files.isRecord));
let migrated = false;
if (Object.prototype.hasOwnProperty.call(saved, 'doctor')) {
  if (!Object.prototype.hasOwnProperty.call(saved, 'mechanic') && typeof saved.doctor === 'boolean') saved.mechanic = saved.doctor;
  delete saved.doctor;
  migrated = true;
}
for (const role of skills.ROLES) {
  const old = role + 'Skills', field = role + 'ExtraSkills';
  if (!Object.prototype.hasOwnProperty.call(saved, old)) continue;
  if (!Object.prototype.hasOwnProperty.call(saved, field) && skills.skillsOk(saved[old])) saved[field] = skills.migrate(role, saved[old]);
  delete saved[old];
  migrated = true;
}
if (migrated) save();
function save() {
  try {
    files.save(FILE, saved);
  } catch (e) { console.error('Could not save the settings to ' + FILE + ': ' + e.message); }
}

function valid(s, v) {
  if (s.check) return s.check(v);
  if (s.kind === 'bool') return typeof v === 'boolean';
  return typeof v === 'number' && Number.isInteger(v) && v >= s.min && v <= s.max;
}
function fromEnv(s) {
  const raw = s.env ? process.env[s.env] : undefined;
  if (raw === undefined) return undefined;
  if (raw === '') return s.zero ? 0 : undefined;
  if (s.kind === 'bool') return raw === '1';
  const n = Number(raw) * (s.scale || 1);
  return Number.isFinite(n) && (n > 0 || (s.zero && n === 0)) ? n : undefined;
}
function sourceOf(s) {
  if (Object.prototype.hasOwnProperty.call(saved, s.name) && valid(s, saved[s.name])) return 'page';
  return fromEnv(s) !== undefined ? 'env' : 'default';
}
function get(name) {
  const s = BY_NAME.get(name);
  if (!s) throw new Error('No setting ' + name);
  const from = sourceOf(s);
  return from === 'page' ? saved[name] : from === 'env' ? fromEnv(s) : defOf(s);
}
const list = () => SETTINGS.map((s) => ({ name: s.name, group: s.group, tab: s.tab, label: s.label, unit: s.unit || null, kind: s.kind || 'number', env: s.env || null,
  value: s.kind === 'secret' ? '' : get(s.name), from: sourceOf(s), def: defOf(s), min: s.min, max: s.max, what: s.what, ...(s.kind === 'secret' ? { set: get(s.name) !== '' } : {}), ...(s.about ? s.about(get(s.name)) : {}) }));

const listeners = [];
const onChange = (fn) => listeners.push(fn);
function set(body) {
  const values = body && typeof body.values === 'object' && body.values ? body.values : {};
  const reset = Array.isArray(body && body.reset) ? body.reset : [];
  for (const [k, v] of Object.entries(values)) {
    const s = BY_NAME.get(k);
    if (!s) return [400, { ok: false, error: 'unknown_setting', message: 'There is no setting ' + String(k).slice(0, 40) + '.' }];
    if (s.check && !valid(s, v)) return [400, { ok: false, error: 'bad_value', message: s.label + ' ' + s.rule }];
    const unknown = s.known ? s.known(v) : null;
    if (unknown) return [400, { ok: false, error: 'bad_value', message: s.label + ' ' + unknown + '.' }];
    if (!valid(s, v)) return [400, { ok: false, error: 'bad_value', message: s.label + (s.kind === 'bool' ? ' is on or off.' : ' is a whole number from ' + s.min + ' to ' + s.max + '.') }];
  }
  for (const k of reset) if (!BY_NAME.has(k)) return [400, { ok: false, error: 'unknown_setting', message: 'There is no setting ' + String(k).slice(0, 40) + '.' }];
  const after = (name) => Object.prototype.hasOwnProperty.call(values, name) ? values[name] : reset.includes(name) ? (fromEnv(BY_NAME.get(name)) ?? defOf(BY_NAME.get(name))) : get(name);
  const unfit = ticketsFit(after('desks'), after('autopilotAtOnce'));
  if (unfit && (['desks', 'autopilotAtOnce'].some((k) => k in values || reset.includes(k)))) return [400, { ok: false, error: 'desks_too_few', message: unfit }];
  const changed = [];
  const derived = SETTINGS.filter((s) => s.defFor).map((s) => [s.name, get(s.name)]);
  for (const k of reset) if (Object.prototype.hasOwnProperty.call(saved, k)) { delete saved[k]; changed.push(k); }
  for (const [k, v] of Object.entries(values)) if (JSON.stringify(saved[k]) !== JSON.stringify(v)) { saved[k] = v; changed.push(k); }
  if (changed.length) {
    save();
    console.log('Settings changed on the page: ' + changed.map((k) => k + ' = ' + (BY_NAME.get(k).kind === 'secret' ? (get(k) === '' ? 'cleared' : 'set') : typeof get(k) === 'object' ? JSON.stringify(get(k)) : get(k))).join(', '));
    const told = [...changed, ...derived.filter(([k, v]) => !changed.includes(k) && get(k) !== v).map(([k]) => k)];
    for (const fn of listeners) { try { fn(told); } catch (e) { console.error('A settings listener failed: ' + e.message); } }
  }
  return [200, { ok: true, changed, settings: list() }];
}

async function handle(req, res, channel, rest, rctx) {
  if (rest !== '/settings') return false;
  const deny = localOnly(req, rctx.port);
  if (deny) { rctx.problem(res, 403, 'local_only', deny); return true; }
  if (rctx.agent) { rctx.problem(res, 401, 'unauthorized', 'Only the person changes the settings.'); return true; }
  if (req.method === 'GET') { rctx.send(res, 200, { ok: true, file: FILE, settings: list() }); return true; }
  if (req.method !== 'POST') { rctx.problem(res, 404, 'not_found', 'Settings answers GET and POST.'); return true; }
  const [status, out] = set(await rctx.readJson(req));
  rctx.send(res, status, out);
  return true;
}

let pace = () => 1;
const setPace = (fn) => { pace = fn; };
function every(name, fn, firstMs?, unitMs = 1000, clock = realClock, slow = false) {
  let first = true, timer = null;
  const next = () => {
    const ms = get(name) * unitMs * (slow ? pace() : 1);
    const wait = ms > 0 ? (first && firstMs ? Math.min(ms, firstMs) : ms) : 5000;
    timer = clock.setTimeout(() => { if (get(name) > 0) { first = false; fn(); } next(); }, wait);
    timer.unref();
  };
  onChange((names) => { if (names.includes(name)) { clock.clear(timer); next(); } });
  next();
}

export { get, list, set, onChange, every, setPace, handle, SETTINGS, TABS, FILE };
