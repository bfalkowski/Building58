// What each number on the Metrics page (office/metrics.html) means: the text behind the info icon on a dial, a
// card and a tile. INFO is the one table. Its key is 'dial:<key>' for a dial (the keys of ZONES in
// office/metrics-dials.js), 'card:<id>' for a card (the id of its section, chart-<id>), 'notice:<id>' for a notice and 'tile:<title>' for a
// tile (the title it shows). Each entry has the four FIELDS, each a sentence or two of plain words:
//   measures  what the number is
//   counted   where it comes from and the rule that counts it (hooks, transcripts, GitHub, the state files)
//   good      what a good value looks like, and the range it should be in
//   bad       what to do when it is bad: the setting, the action or the ticket
// A text is checked against the code that makes the number, named in "counted". When the code changes
// what a number counts, change its text in the same pull request. A card or tile with no entry shows no icon,
// and the tests (relay/test/metrics-info.test.ts, relay/test/browser/metrics-info.test.ts) hold a named
// list of those, which only gets shorter: a new card ships with its text.
// panel(key, title) makes the panel's inner HTML for the page; esc() is the page's own, passed in.
(function (root) {
  'use strict';
  const FIELDS = [['measures', 'What it measures'], ['counted', 'How it is counted'], ['good', 'A good value'], ['bad', 'When it is bad']];

  const INFO = {
    'dial:merges': {
      measures: 'How many PRs Autopilot merged today (UTC), against the Merges a day setting. Merges by a person are not counted.',
      counted: 'From the tasks and Autopilot run records in the state folder: each ticket whose PR Autopilot merged today counts once. A merge by a person does not count. The cap is the Merges a day setting (Autopilot tab), which limits only the merges Autopilot makes.',
      good: 'Under 75% of the cap is green, from 75% is amber, from 92% is red. The scale runs from 0 to the cap. A day with 0 is fine when nothing was ready.',
      bad: 'Near the cap, Autopilot stops for the day and ready PRs wait for you or for tomorrow. Merge them yourself, or raise Merges a day in Settings if the room is healthy.'
    },
    'dial:deploys': {
      measures: 'How many Updates a day brought new code into the room (the DORA deployment frequency).',
      counted: 'From the Update record kept by the relay: each Update that finished with the result done counts once. The dial says no data until the record holds 3 Updates.',
      good: 'Over 3 a day is green, 1 to 3 is amber, under 1 is red. The scale runs from 0 to 6.',
      bad: 'Few Updates means merged changes wait to reach the room. Check Waits on you and Where the time went for PRs that wait, and the Update record for Updates that failed.'
    },
    'dial:review': {
      measures: 'The share of ticket time spent waiting for a review or in review.',
      counted: 'From Where the time went: the minutes of Waiting for a review plus In review, divided by all minutes of the tickets merged in the range. The parts come from each task\'s history in the state folder and the times each review session started.',
      good: 'Under 40% is green, 40% to 60% is amber, over 60% is red. The scale runs from 0% to 100%.',
      bad: 'Much time in review slows every ticket. Look at Review rounds per PR for PRs that go round again, and at Stalls by kind for reviews that never started, then file or fix that stall.'
    },
    'dial:failure': {
      measures: 'The share of Updates followed by a failure (the DORA change failure rate).',
      counted: 'From the Update record: an Update counts as failed when main went red after it, it was rolled back, or a revert PR followed. Failed Updates divided by all Updates in the range. The dial says no data until the record holds 3 Updates.',
      good: 'Under 15% is green, 15% to 22% is amber, over 22% is red. The scale runs from 0% to 40%.',
      bad: 'Find the PR that turned main red or was reverted and fix its cause first. A run of failures is a reason to lower the trust level in Settings.'
    },
    'dial:desks': {
      measures: 'How many desks were working at the same moment, on average.',
      counted: 'From the desk sample the relay takes every 5 minutes: the average of the working desks over the samples in the range. The line under the number is the share of staffed desks that were idle. The scale ends at the number of desks (the setting ROOM_DESKS, 9 by default) when that is more than 9.',
      good: 'Over 5 is green, 2 to 5 is amber, under 2 is red. The scale runs from 0 to 9.',
      bad: 'Few working desks with work waiting means sessions sit idle or stuck. Look at Stalls by kind and Desks over the day, and start the next ticket when a desk is free.'
    },
    'dial:lead': {
      measures: 'The median time from the first commit of a PR to the Update that brought it into the room (the DORA lead time for changes).',
      counted: 'From the Update record: for each PR merged in the range, the time from its first commit to the end of the Update that carried it, then the median. The dial says no data until the record holds 3 Updates.',
      good: 'Under 8 hours is green, 8 to 16 hours is amber, over 16 hours is red. The scale runs from 0 to 24 hours.',
      bad: 'A long lead time is mostly waiting. Read Where the time went and Time per ticket to see which part grew, then act on that part.'
    },
    'dial:restore': {
      measures: 'The median time until main is green again after a failure (the DORA time to restore).',
      counted: 'From the Update record and the record of when main was red: for each failure, the time until main is green, the rollback is done or the revert merged. The line under the number says still red while a failure is open.',
      good: 'Under 15 minutes is green, 15 to 30 minutes is amber, over 30 minutes is red. The scale runs from 0 to 60 minutes.',
      bad: 'Red main blocks every PR. Fix or revert the PR that broke it first, and check the Lead\'s failure channels on The Lead card.'
    },
    'dial:nohelp': {
      measures: 'The share of merged tickets that Autopilot took all the way with no review fix and no hand from a person.',
      counted: 'From Autopilot\'s run records: of the tickets merged in the range that have a run, the ones whose run ended as success (merged by Autopilot, never handed to you, never blocked, no review that asked for a fix, no bug ticket that named it after the merge). Tickets that were blocked and never merged are not in it.',
      good: 'Over 60% is green, 30% to 60% is amber, under 30% is red. The scale runs from 0% to 100%.',
      bad: 'Open Outcomes to see the top reason in Flawed, Blocked and Manual, and fix that reason, in the brief a session gets or in the setting that stops Autopilot.'
    },

    'dial:cache': {
      measures: 'The share of the input a session read from the cache instead of paying for it again, for one role.',
      counted: 'From the transcripts of the sessions of that role in the range: cache reads divided by input, cache writes and cache reads together. A role with no turns, or no input at all, says no turns.',
      good: '85% or more is green, 60% to 85% is amber, under 60% is red. The scale runs from 0% to 100%.',
      bad: 'Low means the context is written again and again. Look for sessions that restart often or change their start of context, and read Tokens by role for the roles that use the most.'
    },

    'tile:Merged': {
      measures: 'How many tickets were merged in the range.',
      counted: 'From the tasks and Autopilot run records: a ticket counts once when its PR merged inside the range, whoever merged it.',
      good: 'Steady or growing. A range with none while tickets wait is the thing to look at.',
      bad: 'Look at Waits on you and Stalls by kind for what held the tickets, and check that Autopilot is on and under its Merges a day cap.'
    },
    'tile:Median time per ticket': {
      measures: 'The middle time from the start of a ticket to its merge.',
      counted: 'From the tasks and run records, for the tickets merged in the range: the time from the run start (or the task creation) to the merge, then the median.',
      good: 'Lower is better and steady. A few hours for a small ticket is normal. There is no fixed limit.',
      bad: 'Read Time per ticket and Where the time went to see which part is long, then act on it.'
    },
    'tile:Median time to merge': {
      measures: 'The middle time from the start of a ticket to its merge.',
      counted: 'The same number as Median time per ticket: from the run start (or the task creation) to the merge, for the tickets merged in the range.',
      good: 'Lower is better and steady. There is no fixed limit.',
      bad: 'Read Time per ticket and Where the time went to see which part is long, then act on it.'
    },
    'tile:Waiting on you': {
      measures: 'How long the room waited for a person, added up over the range.',
      counted: 'From the COO\'s records of questions it put to you and from the task history: each time a task sat in Waiting on you counts from the move into it to the move out of it (or to now). A wait that Autopilot took back by itself is left out.',
      good: 'Low. Waits you did not need to cause are the cost. There is no fixed limit.',
      bad: 'Open Waits on you for the reasons. Merge waiting PRs, answer questions, or turn on a setting that lets Autopilot or the Lead handle that reason.'
    },
    'tile:Stalled': {
      measures: 'How many hours work was stuck in a way the room detected itself.',
      counted: 'From the stalls the room detects (a silent session, a task not started, a reviewer that never started, desks full, main red, and others in Stalls by kind): the length of each, added up. Jams that a person fixed by hand are not in this number.',
      good: 'Close to 0 hours. A short stall now and then is normal.',
      bad: 'Open Stalls by kind. The top bar is the bug to fix next: file a ticket for it, or use the fix the jam log names.'
    },
    'tile:Quiet minutes': {
      measures: 'Minutes the room was quiet while work was available.',
      counted: 'From the quiet periods the relay keeps in its store (relay/quiet-room.ts), from the first quiet minute, only while an approved ticket or an open PR waited.',
      good: '0 is the target.',
      bad: 'Open Needs you and the Zero target card to see which day it was.'
    },
    'tile:Jams fixed by hand': {
      measures: 'How many jams a person had to fix by hand.',
      counted: 'From the jam log in the state folder: each entry in the range of a known jam kind, not a pause note, and not written by Autopilot, the Lead, the room or the relay.',
      good: '0 is best. Each one is a problem the room should learn to fix itself.',
      bad: 'Open Stalls by kind and read the By hand bars. File a ticket for the kind that repeats.'
    },
    'tile:Clean first try': {
      measures: 'The share of merged tickets that Autopilot merged with no review fix and no block.',
      counted: 'The same number as the No help dial: tickets merged in the range that have an Autopilot run, whose run ended as success. Tickets that never merged are not counted.',
      good: 'Over 60% is green on the dial, under 30% is red.',
      bad: 'Open Outcomes and fix the top reason under Flawed, Blocked or Manual.'
    },
    'tile:Merged with no person': {
      measures: 'The share of merged tickets that needed no person at all.',
      counted: 'Of the tickets merged in the range that have an Autopilot run: merged by Autopilot, never handed to you, and no jam on that ticket fixed by hand. A ticket that a review sent back still counts, if no person helped.',
      good: 'Higher is better. There is no fixed limit.',
      bad: 'Open Waits on you and Stalls by kind to see where a person was needed.'
    },
    'tile:Skills used': {
      measures: 'How many skills the sessions of each role used, and in how many sessions.',
      counted: 'From the transcript of each session, read by the relay. A skill counts once per session when the session called it with the Skill tool, read its whole SKILL.md, or named it on a "Skills run:" line. The skill that the relay types in as a session\'s first message is not counted here; Skills typed in counts it. The line under the number reads role, skills used in sessions, for example dev 6 in 36 means 6 skills used across 36 sessions.',
      good: 'Each Dev and reviewer session should use the skills its brief names, so skills used near the number of skills asked, per session.',
      bad: 'A role with far fewer skills used than sessions is skipping its skills. Read Skills used by name for which one, and fix the brief or the extra skills setting of that role in Settings.'
    },
    'tile:Skills typed in': {
      measures: 'In how many sessions of each role the relay typed in a skill as the first message.',
      counted: 'From the first user message of each session transcript: a slash command, <command-name>/plugin:skill. The line under the number reads role, sessions started with a skill of all sessions, for example dev 67 of 70. A skill typed in always runs, so this is the surest count of skills in use.',
      good: 'Each role whose first step is typed in shows every session started with it.',
      bad: 'A role with fewer sessions started than sessions has first messages with no skill: check the brief and the Settings skills of that role.'
    },
    'tile:Skills a session ran itself': {
      measures: 'In how many sessions of each role the session ran a skill by its own choice.',
      counted: 'A session counts once when it called a skill with the Skill tool, read its whole SKILL.md, or named it on a "Skills run:" line. The skill typed in as the first message is left out, so a session is not counted in both tiles for the same skill. The line under the number reads role, sessions that ran a skill of all sessions.',
      good: 'Sessions run the skills their brief names at its steps.',
      bad: 'A brief that only names a skill is almost never followed. If a step stays at zero, type the skill in as a command, or drop it from the brief.'
    },
    'tile:Skills by step': {
      measures: 'For each skill of a role, the step it belongs to, and how often it was typed in and how often a session ran it.',
      counted: 'The steps are the coded ones of each role (relay/skill-names.ts), with a count of sessions that had the skill typed in and sessions that ran it, as in the two tiles before it. A skill seen that is no step shows with no step. The number is typed plus ran, as session counts.',
      good: 'Every step of a role shows a count above zero.',
      bad: 'A step with typed 0 and ran 0 is never done. Type it in, or fix the brief at that step.'
    },
    'tile:Skills used by name': {
      measures: 'Which skills each role used, and how many times.',
      counted: 'The same count as Skills used, kept by role and skill name: a skill counts once per session when called with the Skill tool, read in whole, or named on a "Skills run:" line.',
      good: 'The skills a role\'s brief names show up often under that role.',
      bad: 'A skill that the brief names and that never shows is not being run. Fix the brief or the role\'s skills in Settings.'
    },
    'tile:Verify when owed': {
      measures: 'The share of Dev sessions that changed the room page or the relay and then ran the verify skill.',
      counted: 'From each Dev transcript: a session owes verify when it edited a file under office/ or relay/ in its checkout (not relay/test or office/baked). It ran verify when it called the verify skill or read its whole SKILL.md. The line under the number gives the counts, and the typed first message does not count.',
      good: 'Close to 100%, and 100% is the target.',
      bad: 'Every change to the page or the relay should be seen running before the PR. If the share is low, fix the Dev brief, and file a ticket naming the sessions that skipped it.'
    },
    'tile:PRs with no self-review': {
      measures: 'The share of Dev sessions that opened a PR and never ran the code-review skill on their own diff, with the sessions that did split into before the PR and after the relay asked.',
      counted: 'From each Dev transcript, for sessions that ran gh pr create, in three groups from one rule that the review hold shares. Before the PR: code-review ran before the first gh pr create. After the relay asked: it ran only after the PR was open. Never: it did not run, or Autopilot handed the task to you as no-self-review. The number is the share in never.',
      good: 'Close to 0%, and 0% is the target.',
      bad: 'The Dev brief asks for code-review before the PR (relay/skills.ts). If the share is high, the brief is not followed: check the Dev\'s skills in Settings and file a ticket with the sessions.'
    },
    'tile:Dev brief size': {
      measures: 'How big the brief typed into a Dev session is: its rules plus its text, with the lessons and skills in it.',
      counted: 'From the briefed entry in each task\'s history, which holds the brief\'s size in bytes when the brief was delivered. The big number is the median of the briefs delivered in the range, and the line under it gives the largest and its ticket. A brief that was not delivered has no size and is not counted.',
      good: 'Steady from week to week. A brief that grows slowly is the room asking more of each Dev.',
      bad: 'A median that keeps rising means rules, lessons or skills are piling into the brief. Open Settings, trim the lessons or the extra skills, or file a ticket for the largest brief.'
    },
    'tile:Tokens per merged ticket': {
      measures: 'How many tokens the room used for each ticket it merged.',
      counted: 'From the transcripts of the sessions that worked on the tickets merged in the range: input, cache and output tokens added up, divided by the number of those merged tickets that have a session record. The subagents of a session count under it. Dollars are in the two Dollars per merged PR cards.',
      good: 'A steady number. There is no fixed limit.',
      bad: 'Open Tokens by role and Tokens per merged ticket, by day to see the day or role that grew, and look for sessions that reread a big context.'
    },

    'card:lessons': {
      measures: 'How many lessons the room keeps: the open ones, the open ones that have a check ticket, and the ones retired because their check merged.',
      counted: 'Read from the relay with GET /lessons when the page opens, not by range. Open means not retired. With a check ticket means open and naming the ticket for its relay check. Retired by a merged check means retired with the reason check merged in ticket N. A lesson the person retired by hand is in none of them.',
      good: 'Few open lessons, most of them with a check ticket, and the retired count growing as checks merge. A lesson is a stopgap until its check merges.',
      bad: 'Many open lessons with no check ticket mean the same mistakes wait on words in a brief. Ask the PM for a ticket that fixes the cause of the oldest ones, or mark a lesson the relay cannot check.'
    },
    'card:this-room': {
      measures: 'What this room runs right now: its code and image, and the Bun, Node, Claude Code and plugin versions. It is not a measure over time, but the context for the charts below.',
      counted: 'Read from the relay with GET /about each time the page opens: git in the relay folder and in the image\'s own copy of the code, the version of each program, and plugins.json. Settings, About this room, shows the rest: limits, identity, uptime and safety.',
      good: 'No warning: the code is at a release tag, package.json agrees with it, Claude Code is in the tested range, and each plugin is at its pinned version.',
      bad: 'A warning names what disagrees. An untested Claude Code or a plugin off its pin can change how sessions behave: run the upgrade check, or set the pin back. A package.json that disagrees with the tag is only a label to fix in the next release.'
    },
    'card:tokens-cache': {
      measures: 'The share of the input each kind of session read from the cache, one dial or bar for each role.',
      counted: 'The same count as the Cache hit dial: cache reads over input, cache writes and cache reads, from the session transcripts of the range, for each role that has turns. The tokens of a session\'s subagents count under that session, so under its role.',
      good: '85% or more for each role.',
      bad: 'A role under 60% pays for its context again and again. Find the sessions of that role that start often, and file a ticket for the cause.'
    },
    'card:merged': {
      measures: 'How many tickets were merged each day, and how many of those a person had to merge. The Ready line under the bars is how many approved tickets waited in Ready that day.',
      counted: 'From the tasks and Autopilot run records: each ticket counts on the UTC day its PR merged, as By Autopilot when Autopilot merged it and By you otherwise. The Ready line is one sample a day, the count of tickets in Ready the first time the relay looked on that UTC day (relay/metrics-plan.ts, noteReady). A day the relay did not run has no point. See docs/manual/ready-line.md.',
      good: 'Tall bars of Autopilot and little of By you. The cap is the Merges a day setting.',
      bad: 'A Ready line that climbs while the bars stay flat means approved work grows faster than the room finishes it: check the Tickets at once and Merges a day settings. Much By you means PRs wait for a person. Open Waits on you for why, and look at the Lead and Autopilot settings.'
    },
    'card:new-tickets': {
      measures: 'How many tickets sessions filed each day, next to the PRs merged that day, and the number of new tickets for each merged PR.',
      counted: 'Each time a Dev, PM, reviewer or other session files a ticket (relay/tickets.ts), the relay adds one on that day. A note on a standing ticket (Follow-ups, Hand checks, Constitution catch-up) is not a new ticket. Tickets the person files are not counted. The merged PRs are those of Merged per day. The share line counts every ticket filed, by anyone, as filed with all parts of the form or with a part missing (docs/manual/needs-detail.md).',
      good: 'Well under one new ticket for each merged PR, and flat. The line under the question is the share of tickets filed with all six parts of the ticket form: it should be close to 100%.',
      bad: 'A rise means sessions file work that a note or a fix in the PR would do. A hand check goes on the Hand checks ticket, polish is fixed in the PR or dropped. Open the Triage tickets of that day and find who filed them.'
    },
    'card:proposals': {
      measures: 'What the PM did with each proposal of a Dev, a reviewer or the Lead, and who proposed it.',
      counted: 'Each time a proposal is decided (relay/proposals.ts), the relay adds one for its outcome and its source on that day: Filed to Ready, Filed to Triage, Noted (added to a ticket) or Dropped. It counts when decided, so old decisions stay counted. Proposals the relay makes itself are not counted.',
      good: 'Most proposals filed, few dropped.',
      bad: 'Many dropped or noted proposals from one source are noise the PM had to read. Look at what that source proposes and fix its brief.'
    },
    'card:per-ticket': {
      measures: 'How long each merged ticket took, split into where the time went.',
      counted: 'From each task\'s history: the minutes from start to merge, in Building, Waiting for a review, In review, Fixing and Waiting on you. Only the last 300 merged tickets are drawn. The dashed line is the median.',
      good: 'Short bars with most of the time in Building. A long Waiting part is time no one worked on it.',
      bad: 'Find the tallest bar and its biggest part. Waiting for a review points at Stalls by kind, Waiting on you at Waits on you.'
    },
    'card:where': {
      measures: 'Where the time of all merged tickets went, summed.',
      counted: 'The same parts as Time per ticket, added up over the tickets merged in the range: Building, Waiting for a review, In review, Fixing and Waiting on you.',
      good: 'Mostly Building and In review. Waiting parts should be small. The Review pressure dial turns amber at 40% in review or waiting for one.',
      bad: 'The biggest waiting part is where to act: reviews that start late, PRs that wait for a merge, or fixes that take rounds.'
    },
    'card:outcomes': {
      measures: 'How each ticket Autopilot started ended.',
      counted: 'From Autopilot\'s run records, for runs started in the range: Manual when handed to you or merged by a person, Blocked when it stopped, Flawed when a review asked for a fix or a bug ticket named it after the merge, Success when Autopilot merged it clean, and Still open for the rest. The top reasons are under each.',
      good: 'Mostly Success. The No help dial turns green over 60%.',
      bad: 'Fix the top reason under Blocked, Flawed or Manual first. Each is a stall or a rule the room can learn.'
    },
    'card:rounds': {
      measures: 'How many review rounds each merged PR took.',
      counted: 'From the task history: a PR counts 1 round, plus 1 for each time it was sent back with changes requested. Only merged tickets with a PR in the range count, and 3 or more share one row.',
      good: 'Most PRs in 1 round, and few in 3 or more.',
      bad: 'Many rounds mean the ticket or the brief was unclear, or the Dev missed what reviewers find. Read Review findings by label for the repeated label and fix that.'
    },
    'card:stalls': {
      measures: 'Hours lost to each kind of stall.',
      counted: 'Detected by the room: stalls the relay found itself (a silent session, a task not started, a reviewer that never started, desks full, main red, and others), from the COO\'s events, Autopilot\'s runs, the desk samples and the jam log entries the room wrote. Fixed by hand: the jams a person fixed, from the jam log.',
      good: 'Short bars. Hours by hand should shrink as the room learns each kind.',
      bad: 'The top bar is the bug to fix next. File a ticket for it, or follow the fix named in its jam.'
    },
    'card:relay-fixed': {
      measures: 'The jams the relay fixed by itself, by kind and by worker, for each of the last 7 days.',
      counted: 'From the jam log (relay/worker-alive-plan.ts): each entry the relay wrote with a worker, the relay mechanic, Autopilot, the flake rerun or the prompt closer, on its day (UTC). It always covers 7 days, whatever range is chosen. A kind that a person fixed by hand in those 7 days while the relay fixed none of it also shows on Needs you as "this worker may be broken".',
      good: 'The kinds you used to fix by hand show counts here, and Needs you has no worker line.',
      bad: 'A kind with no count while Stalls by kind shows it fixed by hand: the worker is off or broken. Check its switch in Settings and its log.'
    },
    'card:came-back': {
      measures: 'The jams of a kind you marked fixed, so the fix did not hold.',
      counted: 'From the jam log: each jam in the chosen range flagged came back, with its kind, the ticket or PR and the time. A jam of a kind that is open, handled, by design or fixed but not live is not flagged, so it is not listed.',
      good: 'The card is empty: a fixed kind stays fixed.',
      bad: 'A row means a fix did not hold. Reopen its ticket or file a new one, and set the kind to open in Settings under Advanced until it is fixed again.'
    },
    'card:waits': {
      measures: 'How often the room waited for a person, and why.',
      counted: 'From the COO\'s questions and from the task history: each move into Waiting on you counts once on its day, with the reason Merge, Review rounds, Protected file, Question or Other. A wait that Autopilot took back by itself is left out. The tooltip adds how long.',
      good: 'Few waits, and none that a setting could have avoided.',
      bad: 'Answer or merge what waits. If one reason repeats, look for the setting or the brief that causes it, for example the rounds limit for Review rounds.'
    },

    'card:improving': {
      measures: 'Whether the room is getting better: ten numbers (tickets merged, minutes to merge, review rounds per PR, fix-now findings per PR, merged on the first try, jams fixed by hand, times main went red, minutes building, minutes in review, PRs with no self-review), this week against the week before and the first week recorded.',
      counted: 'From a row kept for each UTC day, never pruned. A week is the last 7 days. Counts show only when the week has all 7 days kept. First try is the share of merged PRs with 1 review round. PRs with no self-review is the share of Dev sessions that opened a PR with no code-review run first. Jams and red runs are for each 10 merges. A rate needs 5 or more the week before, else not enough to compare. The count beside it is never judged. Missed by self-review counts fix-now findings on a ticket whose Dev ran it.',
      good: 'Each tile reads better. Three have a target and a Moves line to copy: review rounds per PR at 1.3 or fewer (it was 2.1), merged on the first try over 60% (it was about 34%), and minutes in review at or under minutes building.',
      bad: 'Pick the tile that reads worse. Open its card (Review rounds per PR, Review findings by label, Stalls by kind) to find the cause, and file a ticket for it with a Moves line naming the tile.'
    },
    'card:moves': {
      measures: 'Whether a ticket that said which number it would move did move it.',
      counted: 'From the tickets: each one with a Moves line that names a tile of the Improving card, except a rejected one, newest first. 14 days after the merge the relay compares that tile for the week before the merge with the last week: kept when it got better, no change otherwise, no number when one week had none. Not yet means no post was made, because the ticket merged less than 14 days ago or more than 28 days ago.',
      good: 'Mostly kept.',
      bad: 'A ticket with no change did not do what it promised. Read its PR, and file a new ticket for the real cause. Many no numbers mean the Improving card has too few days kept.'
    },
    'card:wakes': {
      measures: 'What woke the Lead and the PM, and what each wake cost in tokens. It is an estimate.',
      counted: 'From the transcripts of the Lead and PM sessions (relay/wake-spend.ts). A turn is one prompt and the model steps after it. Each step goes under the group of the prompt that started its turn: PM check, PM sort, heartbeat, chat, stuck (with its first kind), a person, or other. The rows are sorted by cache read, the most first. Per session: the median and largest context of a step, and the compactions.',
      good: 'Cache read mostly under heartbeat and stuck, not under one chat or person prompt. A context that stays small and few compactions.',
      bad: 'A group with a big cache read wakes the session too often or on too large a context. Cut what sends that prompt, or file a ticket to shorten the conversation.'
    },
    'card:traces': {
      measures: 'How many Dev sessions made each known mistake, per day.',
      counted: 'From each Dev session transcript (relay/trace-modes.ts), counted with plain patterns, for example npm install calls, package not found, blocked sleep, tickets refused for no priority and spinning (the last 10 tool calls repeat a pattern of 1 to 3 calls). A row is the share of that day\'s Dev sessions, by the day the session started, that had the mistake at least once. A daily pass reads sessions finished before the room saw them. Only counts are kept, never the text.',
      good: 'Every row at 0% or falling. A fix should show as a drop.',
      bad: 'A row that stays up is a mistake the brief does not stop. Fix the brief, or file a ticket for a check in the relay that blocks it.'
    },
    'card:dora': {
      measures: 'How fast and how safely changes reach the room: deployment frequency, lead time, change failure rate and time to restore.',
      counted: 'From the Update record (relay/updates.ts), by relay/dora.ts, for the range. Frequency counts the Updates that brought new code in. Lead time is the median from a PR\'s first commit to the Update that carried it. Failure rate is the share of Updates followed by a red main, a rollback or a revert PR. Time to restore is the median until main is green, the rollback is done or the revert merged. Each tile says not enough data until the record holds 3 Updates.',
      good: 'The same ranges as the DORA dials: Updates over 3 a day, lead time under 8 hours, failures under 15%, restore under 15 minutes.',
      bad: 'Read the Slowest PRs and the failure kinds on the tiles. Fix the cause of a red main first, then the slow PRs.'
    },
    'card:red-weeks': {
      measures: 'How often main went red in each of the last 4 weeks, and how many of those reds were a timeout in a test the merged PR did not touch.',
      counted: 'From the red record of main\'s CI (relay/updates.ts), the same reds the Improving card counts. A red counts in the week it started. When a red starts, the relay reads the failed log of that run: it is a timeout when the log says a test timed out and no failing test file is among the files the merged commit changed. A red not read yet counts as red, not as a timeout.',
      good: 'Few reds, and no timeouts. Zero timeouts in untouched tests means no red came from a flaky or slow test.',
      bad: 'Many timeouts in untouched tests point at a slow or flaky test, not at the PR. File a flaky ticket for the test, and fix its cause. Reds that are not timeouts came from a PR; look at its review.'
    },
    'card:findings': {
      measures: 'What reviewers found in PRs, by label, with the share to fix now and the false alarms.',
      counted: 'From the review comments the relay keeps (relay/findings-plan.ts): each labelled list line counts once, on the day of the review. Fix now is the share not marked follow-up. A finding the next review drops is fixed when new commits changed lines within 3 of the one it names, a false alarm when the Dev answered and they did not, and unmeasured when the relay cannot tell. Unmeasured is left out of the false alarm share.',
      good: 'Few findings per PR, a falling fix-now share, and few false alarms.',
      bad: 'Take the top label and fix its cause in the Dev brief or with a check in the lint rules. Many false alarms mean the reviewer brief is too strict.'
    },
    'card:refused': {
      measures: 'How many tickets the relay refused to file, by the limit that stopped them.',
      counted: 'Each time the relay answers a ticket create with a refusal for a full Triage or for too many tickets on one PR (relay/tickets.ts), the relay adds one to that limit, on the day it happened.',
      good: 'None in the range, which is the usual case.',
      bad: 'Each one is a finding no session could file. Clear Triage, or merge the PR with too many tickets, and ask the session to file the finding again.'
    },
    'card:zero': {
      measures: 'The two numbers the room is held to, each with a target of 0: minutes the room was quiet while work was available, and jams fixed by hand.',
      counted: 'Quiet minutes come from the quiet-room watch (relay/quiet-room.ts): each period is kept in the metrics store, counted from its first quiet minute, and only when an approved ticket or an open PR was waiting. A period with no approved work counts 0. Jams fixed by hand are the jam log\'s jams not signed by Autopilot, the Lead, the room or the relay. Times are UTC.',
      good: 'Both at 0 every day.',
      bad: 'Quiet minutes mean work waited while nothing moved: open Needs you. A jam fixed by hand is a failure the room has no rule for: the manager files a ticket for its kind.'
    },
    'card:head-to-head': {
      measures: 'Two runs of one ticket side by side, each with its own skill set.',
      counted: 'From the two tasks of a head-to-head, their posted review verdicts and the findings kept for their PRs (relay/head-to-head-compare.ts). Per run: review rounds until the merge verdict, the fix-now findings in each round, minutes from the start to that verdict, the CI result, and the last verdict with its findings. It shows a column for each run only when both runs have ended, and says which run has not when one has not. It gives no score and no winner.',
      good: 'Both columns filled in, so you can read the two runs next to each other.',
      bad: 'You pick the winner. Fewer rounds and less time are facts, not a verdict. Tokens, diff size, tests added and skill calls are not counted yet.'
    },
    'card:shadow': {
      measures: 'How often a rung that is off would have done what you did, for each rung and each ticket kind. Rung 3 is the Lead starting tickets, rung 4 the Lead merging, rung 5 Autopilot.',
      counted: 'From the shadow records (relay/shadow.ts), one case for each ticket to start or PR to merge that a rung would have moved. Matches: the rung named it first and you did the same within the shadow window. Misses: you did it and the rung had named nothing before. Wrong moves: the rung named it and you did not do it within the window, or you closed the PR. Cases is the sum of the three. The row all adds every kind. See docs/manual/shadow-agreement.md.',
      good: 'Many cases, mostly matches, and no wrong moves.',
      bad: 'Misses and wrong moves mean the rung does not yet do what you do. This is no bar and turns nothing on: only you turn a rung on.'
    },
    'card:leftovers': {
      measures: 'How many processes a test run left running in the checkout of a done task.',
      counted: 'From the relay\'s sweep (relay/leftovers-watch.ts): when a task is done, and every 10 minutes, it stops the processes still running in done checkouts and adds the count to the day. The chart shows the processes stopped, not those still running.',
      good: 'None, or a few. The relay stops them, but they hold memory until then.',
      bad: 'A test or script that leaves a server running is a bug. Find the test that does it and file a ticket to stop it at the end.'
    },
    'card:github': {
      measures: 'How many requests the relay sent to GitHub in each hour, by kind: list, comments, read, write and merge.',
      counted: 'Each request the relay sends through its one door to GitHub (relay/gh.ts) adds one to its hour and kind. A list is a read of many items (pull requests, files, checks), comments is a read of comments, read is any other read of one item, write is a comment, label, edit or other change, and merge is a merge. The free rate limit read is not counted. The counts are kept in the metrics file, so a restart does not lose them.',
      good: 'Well under 5000 requests an hour for the whole account, which every room on it shares, and most of them lists or reads that the cache answers. A steady low count with a few writes and merges.',
      bad: 'An hour near 5000, or a count of lists and reads far above writes, means a timer reads too often: the relay slows down and then stops reading. Find the kind that climbs and file a ticket for the timer behind it.'
    },
    'card:desks': {
      measures: 'What the desks were doing over the range: working, idle, waiting on you, stuck or free.',
      counted: 'From a sample the relay takes every 5 minutes (relay/metrics.ts): each session\'s state counts one desk, and free is the desks that have no session. The chart averages the samples of each bucket: 5 minutes for 1 day, 1 hour for 7 days, 6 hours for 30 days. Times are UTC.',
      good: 'Working fills most of the desks while work is ready. Stuck and waiting are thin.',
      bad: 'Stuck or waiting that lasts is a stall: open Stalls by kind. Free desks with ready tickets mean Autopilot is off or at a cap.'
    },
    'card:cpu': {
      measures: 'How much CPU the room used, as a percent of one core. 100 is one full core.',
      counted: 'From the container\'s CPU counter (cgroup cpu.stat), or the host counters when there is none: the change since the last sample, every 5 minutes, divided by the time between them. The chart averages the samples of each bucket.',
      good: 'Well under 100% most of the time, with short peaks while sessions run tests.',
      bad: 'CPU held at 100% or more slows the relay: see Relay delay. Find what runs, in Processes on the Health floor, and stop or limit it.'
    },
    'card:delay': {
      measures: 'How late the relay\'s own work runs, in milliseconds. It is the sign of a slow room.',
      counted: 'From the relay\'s event loop timer (relay/loop-delay.ts): the 99th percentile of the lateness over the last 5 minutes, then reset. The chart shows the highest sample of each bucket, so a short spike stays visible in the 7 and 30 day views.',
      good: 'Low and flat. An idle relay reads about 0. No normal range has been measured in a real room yet.',
      bad: 'High values mean the relay is busy or the CPU is full. Look at Room CPU at the same time, and at what runs then.'
    },
    'card:memory': {
      measures: 'How much memory the room holds, against the most it may use.',
      counted: 'From the container\'s memory files (cgroup), or the host when there is none, sampled every 5 minutes and averaged in each bucket. The line is program memory (anon), never the file cache, which the system frees when programs need room and the table shows apart. The limit is the container limit, or the host memory. A red mark is a bucket where the count of killed programs went up.',
      good: 'Program memory well under the limit and no red mark. A full file cache is normal.',
      bad: 'A red mark means the system killed a program. Find what grew in Processes on the Health floor, and stop it, or lower the number of sessions.'
    },
    'card:lead': {
      measures: 'How fast the Lead acts on stuck work, and what it fixed, passed to you or never acted on.',
      counted: 'From the jam log in the state folder (relay/metrics-plan.ts): each entry the Lead wrote in the range, by its outcome fixed, passed or seen. Time to act is the median from when a jam was first seen to when the Lead fixed it. Shared failure channels are the ones the room opened for a failure, with the PRs they blocked and the median hours to the fix. It shows only once the Lead writes the jam log, with Let the Lead unstick the board on.',
      good: 'Most jams fixed by the Lead, a short time to act, and few passed or never acted on.',
      bad: 'Passed or never acted on shows the kinds the Lead cannot fix. File a ticket for the top kind, or change the setting that stops it.'
    },
    'card:undone': {
      measures: 'How many actions of the relay, Autopilot or the Lead a person put back within 24 hours, by worker.',
      counted: 'From the histories the relay keeps (relay/undone-plan.ts): a task a worker moved and you moved back to the state it came from, a ticket a worker rejected or closed as a duplicate and you brought out of Rejected, and a Dev a worker restarted and you stopped. Only a change of yours within 24 hours counts, and only before the worker acted on it again. Each one also shows on Needs you for 3 days, with the action and who undid it.',
      good: 'None. Each one is a worker that did something you did not want.',
      bad: 'A worker with many is acting where it should not. Read its lines, and file a ticket for the check that would have stopped the action.'
    },
    'card:pm': {
      measures: 'How many tickets the PM checked, what it did with them (held, closed, merged, moved).',
      counted: 'From the PM\'s verdicts that the relay keeps (notePm in relay/metrics.ts), added up by day. One verdict is kept for each answer the PM gives to a check (relay/pm-check.ts): checked, plus moved, held, closed or merged by what came of it. Nothing measures hours saved, so it is not shown. The line above the chart counts the checks before a start: those the relay answered itself (done on main, or a duplicate, relay/pm-check-plan.ts) against those it sent to the PM (noteCheckBy in relay/metrics.ts).',
      good: 'Many checked, with holds, closes and merges for tickets that were not needed.',
      bad: 'If the card stays empty while Autopilot runs, the PM is not being asked, or PM trust is Off.'
    },
    'card:health-memory': {
      measures: 'How much memory the programs in the container hold over time, against the most the container may use, and the peak since it started.',
      counted: 'From a sample every 30 seconds of the container\'s memory files (relay/room-health.ts, relay/health-plan.ts), kept for 14 days. The line is program memory (anon), not the file cache, averaged in each bucket of the range. The peak is the highest the container has held. A red mark is an hour in which the count of killed programs rose.',
      good: 'Program memory well under the limit, with no red mark. A full file cache is normal and is not drawn.',
      bad: 'A red mark means the system killed a program for lack of memory. Open Processes to see what holds the most, stop it, or run fewer sessions. A line near the limit for 5 minutes at 85% or more also raises an item on Needs you.'
    },
    'card:health-events': {
      measures: 'How often the container hit its memory limit, and how many programs the system killed, in each hour.',
      counted: 'From the same 30 second samples (relay/health-plan.ts): the memory.events counters max (limit hits) and oom_kill (kills) of the container. Each rise of a counter is added to the hour it happened in. A counter that goes down means the container restarted, and the new value counts as new events.',
      good: 'No bars. A hit alone is not a kill, because the system first frees cache, but a run of hits is a warning.',
      bad: 'A kill means a program died for lack of memory, so find what grew in Processes and stop it. Repeated hits with no kill mean the limit is close: run fewer sessions or raise the container limit.'
    },
    'card:health-processes': {
      measures: 'The most processes of each kind running in each period: Claude sessions, Chrome, and node processes in a task checkout.',
      counted: 'From the 30 second samples of the process list (relay/room-procs.ts, relay/health-plan.ts). Each bucket shows the highest count seen in it. The table adds how many node processes belong to a done task, which the relay stops, and the groups that hold the most memory in the latest sample.',
      good: 'Claude sessions near the number of desks at work, and no node processes in a done task.',
      bad: 'Node processes in a done task are leftovers: see Processes left in done tasks and file a ticket for the test that leaves them. Many Chrome processes mean browser tests that never closed. Stop the group at the top of the memory table.'
    },
    'card:health-uptime': {
      measures: 'When the container, the session host and the relay last started, and whether the session host and the relay agree. Also the store the room saves to, when it last wrote a save, the saves waiting, and for postgres the last backup.',
      counted: 'From /proc and the session host\'s own answer (relay/room-host.ts, relay/uptime-plan.ts), read when the relay samples. Reloads are the times the relay started inside the same container. Sessions held is what the host has live, against what the relay thinks it has. Zombies are ended children nobody collected. Restore is what the last start brought back.',
      good: 'Held equals the relay\'s count, no zombies, the socket answers, and restore ends with none failed.',
      bad: 'A held count that differs from the relay\'s means a session is lost or unknown: look at Needs you. A socket that does not answer or a failed restore needs the session host restarted. Many reloads point to a relay that crashes.'
    },
    'card:health-restarts': {
      measures: 'Each time the container started again, and the cause when the relay can tell.',
      counted: 'From the run record kept with the Health samples (relay/uptime-plan.ts). A boot time more than 2 minutes from the kept one is a restart. Out of memory: programs were killed within 10 minutes of the last reading, or memory was at 95% of the limit or more. A restart or a new image: the relay was told to stop. Unknown: anything else. The last 20 are kept.',
      good: 'No rows, or only restarts you asked for. The first run on a computer is not a restart.',
      bad: 'Out of memory means the room ran too many programs: see Memory used and Processes. Unknown means a crash or a power cut, so check the container log and the host.'
    },
    'card:health-pauses': {
      measures: 'How many times the manager paused the room in each month, how many of those were judged needed, and how long the room stood paused.',
      counted: 'From the manager pauses kept as incidents for 90 days (relay/incidents.ts, relay/pause-months-plan.ts). A pause counts in the month it started, in UTC. The verdict is the person\'s answer to "Was this pause needed?", else the manager\'s retro, else no answer. Time paused is the minutes between the pause and the resume, and a pause still on adds none.',
      good: 'No pauses, or few, with most judged yes. Short pauses that the person called needed are the manager doing its job.',
      bad: 'Many no or partly answers mean the manager pauses too fast: lower the trust level or turn off Let the manager pause the room. Many with no answer mean Needs you has questions waiting. Long paused time means work stood still.'
    },
    'card:health-mutation': {
      measures: 'For each plan module (relay/*-plan.ts), the share of small wrong versions of its code that its own tests catch.',
      counted: 'From mutation-baseline.json (relay/mutation-scores.ts), which relay/mutation.ts writes. A wrong version is the code with one operator changed, such as > for >=, && for ||, or a line removed. Caught means a test failed. The score is caught over made, rounded down to a tenth. A pull request that changes a plan module or its test runs the check, and fails when a score goes down.',
      good: 'A high score, and no module going down. A score of 100 means no wrong version survives.',
      bad: 'A low score means tests that pass whatever the code does on those lines. Run bun relay/mutation.ts the-module --survivors, and add the assertion that fails for each survivor.'
    },
    'card:usd-day': {
      measures: 'The dollars the room spent each day, divided by the PRs merged that day, estimated at API prices.',
      counted: 'From the spend rows the relay keeps for each session (relay/metrics-plan.ts, spendOf, and relay/prices.ts for the price table). A session counts on the day it was first seen, priced by the model of each turn. The merged count is the PRs merged that day. A day with no merge has no value. A plan with a flat fee is not a bill.',
      good: 'A steady line over the days. The room has set no target in dollars.',
      bad: 'A spike is a day of big sessions or of few merges. Open Biggest sessions for the session that cost the most, and Tokens by role for the role. An unpriced model shows as unpriced: update the price table.'
    },
    'card:usd-roles': {
      measures: 'What each kind of session spent on the PRs merged in the range, divided by those PRs, estimated at API prices.',
      counted: 'From the same spend rows (relay/metrics-plan.ts, spendOf): the cost of each role on the tickets whose PR merged in the range, divided by the number of those PRs. The table also shows all that role spent in the range, merged or not. A PM check is added to its ticket and the PM role. A plan with a flat fee is not a bill.',
      good: 'Most of the dollars on the Dev and reviewer sessions that make the merges.',
      bad: 'A big Lead, PM or manager share means those sessions run more than the work needs: see What wakes the Lead and the PM. A big Dev share on few merges means rework: look at Review rounds per PR.'
    },
    'card:tokens-day': {
      measures: 'All the tokens the room used each day, divided by the tickets merged that day.',
      counted: 'From the spend rows the relay keeps for each session (relay/metrics-plan.ts, spendOf), read from the session transcripts and their subagents. Input, cache writes, cache reads and output add up. A session counts on the day it was first seen. The merged count is the tickets merged that day. A day with no merge has no value.',
      good: 'A steady line. The room has set no target.',
      bad: 'A spike is a day when sessions reread a big context or merged little. Look at Cache writes by role and Biggest sessions for the cause, and shorten the context of the sessions that run long.'
    },
    'card:tokens-roles': {
      measures: 'All the tokens each kind of session used in the range, and how many sessions that was.',
      counted: 'From the same spend rows (relay/metrics-plan.ts, spendOf): per role, the sum of input, cache writes, cache reads and output of each session first seen in the range, with subagents counted under their session. A PM check is kept out of this card and put on its ticket.',
      good: 'Most tokens on the Dev and reviewer sessions that make the merges, and few on the Lead, PM and manager.',
      bad: 'A large Lead, PM or manager bar means they wake too often or on too big a context: read What wakes the Lead and the PM. A large Dev bar is a few long sessions: see Biggest sessions.'
    },
    'card:tokens-writes': {
      measures: 'The tokens each kind of session wrote to the cache each day.',
      counted: 'From the same spend rows (relay/metrics-plan.ts, spendOf): the cache write tokens of each session, added to the day it was first seen, split by role. A write costs more than a read, so many writes mean the cache was gone.',
      good: 'Low, steady writes. A session that keeps its context warm writes each part once.',
      bad: 'A tall day is a session that came back after the cache ran out and wrote its whole context again. Find it in Biggest sessions, and keep it from going idle, or end it and start a fresh one.'
    },
    'card:tokens-role-day': {
      measures: 'All the tokens each kind of session used each day.',
      counted: 'From the same spend rows (relay/metrics-plan.ts, spendOf): the input, cache write, cache read and output tokens of each session, added to the day it was first seen, split by role. Subagents count under their session.',
      good: 'The Dev and reviewer bands tall on the days that merge, and the Lead, PM and manager bands thin.',
      bad: 'A tall band on a day with no merge is spend with nothing to show. Open Biggest sessions for that range, and Tokens by role for the role that grew.'
    },
    'card:tokens-biggest': {
      measures: 'The sessions that used the most tokens in the range.',
      counted: 'From the same spend rows (relay/metrics-plan.ts, spendOf): each session first seen in the range, with its role, ticket, turns and tokens by kind, sorted by total tokens. The tokens of a session\'s subagents count under that session, not as their own rows. The top 5 are shown.',
      good: 'No one session far above the rest.',
      bad: 'A giant session kept going and reread a big context each turn. Open its ticket to see why it ran long, and end such a session early, or split the work into smaller tickets.'
    },
    'card:tokens-none': {
      measures: 'The tokens of sessions that had no ticket, such as the Lead, the PM and the manager between tickets, by kind.',
      counted: 'From the same spend rows (relay/metrics-plan.ts, spendOf): sessions first seen in the range with no ticket, added by kind. A PM check is taken out of this sum, because it belongs to its ticket. The table gives the share of all tokens.',
      good: 'A small share of all tokens. Most of the spend should sit under a ticket.',
      bad: 'A large share means the standing sessions work a lot with no ticket. Read What wakes the Lead and the PM for what wakes them, and cut what sends those prompts.'
    },
    'card:dial-guide': {
      measures: 'What each dial reads and where its Good, Watch and Act zones start.',
      counted: 'From the one limits table in office/metrics-dials.js (ZONES), which the dials and the tests also use. Each row gives the dial, what it reads, and its limits in the dial\'s own unit. The cache hit dial of the Tokens floor is one extra row, for each role.',
      good: 'It is a guide, not a number. Read it beside a dial whose zone you do not know.',
      bad: 'If a limit looks wrong for your room, it is changed in office/metrics-dials.js and its test, in a pull request. A dial in Act is the one to open first.'
    },
    'notice:stall': {
      measures: 'The kind of stall that lost the most hours in the range.',
      counted: 'From the first row of Stalls by kind (relay/metrics-plan.ts): the kinds are sorted by the hours of stalls the room detected plus those fixed by hand, then by how many times. The line shows those hours and times together.',
      good: 'No stalls in the range, or a short top stall.',
      bad: 'It is the bug to fix next. Open Stalls by kind for the split between detected and by hand, and file a ticket or follow the fix named in its jam.'
    },
    'notice:waits': {
      measures: 'How often the room waited for you in the range, the hours that took, and the reason that came up most.',
      counted: 'From the Waits on you card (relay/metrics-plan.ts): the waits of each day in the range added up, with their minutes. Most often is the reason with the most waits: Merge, Review rounds, Protected file, Question or Other.',
      good: 'The room did not wait for you, or only a few waits.',
      bad: 'Answer or merge what waits. If one reason repeats, look for the setting or the brief behind it, for example the rounds limit for Review rounds.'
    }
  };

  function get(key) { return Object.hasOwn(INFO, key) ? INFO[key] : null; }
  function filled(entry) { return !!entry && FIELDS.every((f) => typeof entry[f[0]] === 'string' && entry[f[0]].trim().length > 0); }
  function panel(key, esc) {
    const e = get(key);
    if (!filled(e)) return '';
    return FIELDS.map((f) => '<h4>' + esc(f[1]) + '</h4><p>' + esc(e[f[0]]) + '</p>').join('');
  }

  root.MetricsInfo = { INFO, FIELDS, get, filled, panel };
})(window);
