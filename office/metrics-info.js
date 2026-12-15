// What each number on the Metrics page (office/metrics.html) means: the text behind the info icon on a dial, a
// card and a tile. INFO is the one table. Its key is 'dial:<key>' for a dial (the keys of ZONES in
// office/metrics-dials.js), 'card:<id>' for a card (the id of its section, chart-<id>) and 'tile:<title>' for a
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
      measures: 'How many PRs were merged today (UTC), by Autopilot or by a person, against the Merges a day setting.',
      counted: 'From the tasks and Autopilot run records in the state folder: each ticket whose PR merged today counts once. The cap is the Merges a day setting (Autopilot tab), which limits only the merges Autopilot makes, while this dial also counts the ones a person made.',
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
      counted: 'From the desk sample the relay takes every 5 minutes: the average of the working desks over the samples in the range. The line under the number is the share of staffed desks that were idle. The scale ends at the number of desks when that is more than 9.',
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
    'tile:Skill calls': {
      measures: 'How many skills the sessions of each role used, and in how many sessions.',
      counted: 'From the transcript of each session, read by the relay. A skill counts once per session when the session called it with the Skill tool, read its whole SKILL.md, or named it on a "Skills run:" line. The skill that the relay types in as a Dev\'s first message is not counted. The line under the number reads role, calls in sessions, for example dev 6 in 36.',
      good: 'Each Dev and reviewer session should use the skills its brief names, so calls near the number of skills asked, per session.',
      bad: 'A role with far fewer calls than sessions is skipping its skills. Read Skill calls by name for which one, and fix the brief or the extra skills setting of that role in Settings.'
    },
    'tile:Skill calls by name': {
      measures: 'Which skills each role used, and how many times.',
      counted: 'The same count as Skill calls, kept by role and skill name: a skill counts once per session when called with the Skill tool, read in whole, or named on a "Skills run:" line.',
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
      measures: 'The share of Dev sessions that opened a PR without first running the code-review skill on their own diff.',
      counted: 'From each Dev transcript, for the sessions that ran gh pr create: the session had a self-review when it called code-review, read its whole SKILL.md, started it with an Agent call, or the relay typed it as the first message, before the first gh pr create. A session that opened no PR is not counted. A session counts once, even if it opened more than one PR. A session whose task Autopilot handed to you with the reason no-self-review, after 30 minutes with no code-review call, counts as without one.',
      good: 'Close to 0%, and 0% is the target.',
      bad: 'The Dev brief asks for code-review before the PR (relay/skills.ts). If the share is high, the brief is not followed: check the Dev\'s skills in Settings and file a ticket with the sessions.'
    },
    'tile:PM-brief eval': {
      measures: 'The score of the last check of the PM brief, run by a person.',
      counted: 'From relay/pm-brief-eval.json, written when someone runs the eval by hand. The tile shows passed of total, the score and the date. It does not update by itself.',
      good: 'All checks passed, and a date that is recent.',
      bad: 'Run the eval again after a change to the PM brief, and fix the brief where a check fails.'
    },
    'tile:Tokens per merged ticket': {
      measures: 'How many tokens the room used for each ticket it merged.',
      counted: 'From the transcripts of the sessions that worked on the tickets merged in the range: input, cache and output tokens added up, divided by the number of those merged tickets that have a session record. No dollar amount is shown.',
      good: 'A steady number. There is no fixed limit.',
      bad: 'Open Tokens by role and Tokens per merged ticket, by day to see the day or role that grew, and look for sessions that reread a big context.'
    },

    'card:this-room': {
      measures: 'What this room runs right now: its code and image, and the Bun, Node, Claude Code and plugin versions. It is not a measure over time, but the context for the charts below.',
      counted: 'Read from the relay with GET /about each time the page opens: git in the relay folder and in the image\'s own copy of the code, the version of each program, and plugins.json. Settings, About this room, shows the rest: limits, identity, uptime and safety.',
      good: 'No warning: the code is at a release tag, package.json agrees with it, Claude Code is in the tested range, and each plugin is at its pinned version.',
      bad: 'A warning names what disagrees. An untested Claude Code or a plugin off its pin can change how sessions behave: run the upgrade check, or set the pin back. A package.json that disagrees with the tag is only a label to fix in the next release.'
    },
    'card:tokens-cache': {
      measures: 'The share of the input each kind of session read from the cache, one dial or bar for each role.',
      counted: 'The same count as the Cache hit dial: cache reads over input, cache writes and cache reads, from the session transcripts of the range, for each role that has turns.',
      good: '85% or more for each role.',
      bad: 'A role under 60% pays for its context again and again. Find the sessions of that role that start often, and file a ticket for the cause.'
    },
    'card:merged': {
      measures: 'How many tickets were merged each day, and how many of those a person had to merge.',
      counted: 'From the tasks and Autopilot run records: each ticket counts on the UTC day its PR merged, as By Autopilot when Autopilot merged it and By you otherwise.',
      good: 'Tall bars of Autopilot and little of By you. The cap is the Merges a day setting.',
      bad: 'Much By you means PRs wait for a person. Open Waits on you for why, and look at the Lead and Autopilot settings.'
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
    'card:waits': {
      measures: 'How often the room waited for a person, and why.',
      counted: 'From the COO\'s questions and from the task history: each move into Waiting on you counts once on its day, with the reason Merge, Review rounds, Protected file, Question or Other. A wait that Autopilot took back by itself is left out. The tooltip adds how long.',
      good: 'Few waits, and none that a setting could have avoided.',
      bad: 'Answer or merge what waits. If one reason repeats, look for the setting or the brief that causes it, for example the rounds limit for Review rounds.'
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
