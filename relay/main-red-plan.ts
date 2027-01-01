// A red main and the ticket that fixes it, as plain functions of what the relay already keeps, so the tests run them on made-up
// data. relay/main-red.ts gathers the state and carries the actions out. See
//
//   runOf(url)   { id, repo } of a GitHub Actions run address, or null
//   fixes(ticket, red)   whether the ticket names a failing test of the red run, or its file, or the run's own address
//   fixOf(tickets, red, canStart)   the open ticket that fixes the red and can start (canStart(ticket), all of them when it is left out), or null: a ticket that is held back, blocked, in Triage or not approved is not the fix, so the relay files its own (ticket 2060)
//   filing(red, passed)   the title, text and kind of the ticket to file when no open ticket fixes it
//   refusedLine(red, ticket)   the Needs you item when gh refused or failed the rerun: the command the person runs
//   stuckLine(red, now)   the Needs you item when main has been red 30 minutes (STUCK_MS) and no task builds a fix (red.working is false), else null
//   needsLine(red)   what Needs you says once the red outlived its rerun
//   mergeLine(red, ticket, pr)   the Needs you item when the fix ticket's PR has a merge verdict and waits only on the person's merge: it names the PR, and says all other merges stop until it merges (ticket 2480)
//   namedBy(ticket, red)   the failing test or test file of the red run that a new jam or flaky ticket names, or null (the red-main rule, article 5)
//   approval(test, url)   the note a ticket gets when the red-main rule approves it
//   rerunStale(rec, now)   whether a rerun run still shows red 15 minutes on, which counts as red again
//   unbuiltLine(rec, ticket, now, wait)   the Needs you item when the fix ticket has had no task for 15 minutes (rec.idleSince), else null
//   rerunsOf(ticket)   how many rerun notes of a red main the relay put on the ticket (a note that starts "Main went red on" and says "known flake")
//   rerunNote(url, test, count)   the note for the rerun that is number count on that ticket: it says "Rerun count of main on this ticket"
//   raiseTo(ticket, count)   'high' when count is RAISE_AT (3) or more and the ticket is not high and its priority was not set by the person (orderedBy you, orderedWhat priority), else null
//   mergeGate(red, fixing, rollup)   the line a PR with a merge verdict waits under while its base is red, or null when it may merge
//
// red is { tests: { names, files }, url, workflow, at, repo, branch }. A ticket fixes the red when its title or body names a failing
// test or the file of one, or a note of it does, but only when its kind is flaky or bug (or it is labelled flaky): an older ticket of
// another kind (tests, say) that only names the test file is not the fix, so the relay files its own. A ticket that holds the run's address fixes it
// whatever its kind. startsFirst(open, limit, fix): a fix ticket starts even when the tickets at once limit is full. A red whose log names no test is fixed by the ticket that holds the run's address,
// which is the ticket the relay files for it.
// While a base is red, Autopilot merges into it only a PR whose ticket fixes the red, or a PR whose checks all started after the red run
// started and all passed (a flaky red, which that PR did not meet). Any other PR with a merge verdict waits. A person's own merge is not held.
import { oneLine } from './clean.ts';
import * as flake from './flake-plan.ts';
import * as pipeline from './pipeline.ts';
import { RED_FILED } from './autopilot-plan.ts';

const RUN = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/actions\/runs\/(\d+)/;
const MAX_TESTS = 3;
const RAISE_AT = 3;

function runOf(url) {
  const m = String(url || '').match(RUN);
  return m ? { id: m[2], repo: m[1] } : null;
}

const namesOf = (red) => [...((red.tests && red.tests.names) || []), ...((red.tests && red.tests.files) || []), red.url].filter(Boolean);
const noted = (t, n) => (t.notes || []).some((x) => String((x && x.text) || '').includes(n));
const NAMING_KINDS = ['flaky', 'bug'];
const names = (t, n) => flake.says(t, n) || noted(t, n);
const fixes = (t, red) => flake.OPEN.includes(t.status) && ((red.url && names(t, red.url)) || ((flake.flaky(t) || NAMING_KINDS.includes(t.kind)) && namesOf(red).some((n) => names(t, n))));
const startsFirst = (open, limit, fix) => !!fix || open < limit;
const fixOf = (tickets, red, canStart?: Function) => (tickets || []).find((t) => fixes(t, red) && (!canStart || canStart(t))) || null;

const rerunsOf = (t) => (t.notes || []).filter((n) => /^Main went red on /.test(String((n && n.text) || '')) && String(n.text).includes('known flake')).length;
const rerunNote = (url, test, count) => 'Main went red on #' + String(url).split('/').pop() + ' only on this known flake: ' + test + '. The relay reran the failed jobs once: ' + url + '. A second failure of the same run is not rerun. Rerun ' + count + ' of main on this ticket.' + (count >= RAISE_AT ? ' It has been rerun ' + RAISE_AT + ' times, so its priority is raised to high.' : '');
const raiseTo = (t, count) => (count >= RAISE_AT && (t.priority || 'normal') !== 'high' && !(t.orderedBy === 'you' && t.orderedWhat === 'priority') ? 'high' : null);

const testOf = (red) => oneLine(((red.tests && red.tests.names) || [])[0] || red.workflow || 'CI', 120);

const ownTicket = (t) => !!t && t.createdBy === 'you' && String(t.body || '').includes(RED_FILED);
const runNumber = (url) => (runOf(url) || { id: '' }).id;
const FILED_BY = RED_FILED;
const own = (red) => (red.replaces ? ' (run ' + runNumber(red.url) + ', not ' + red.replaces + ')' : '');

function filing(red, passed) {
  const names = ((red.tests && red.tests.names) || []).slice(0, MAX_TESTS);
  if (!names.length && !((red.tests && red.tests.files) || []).length) {
    return { title: 'Main is red on ' + testOf(red) + ' (run ' + runNumber(red.url) + '): the relay could not read which test failed', text: [FILED_BY, 'Main went red and the relay could not read which test failed from the log, so it matched no ticket.', '', 'Run: ' + red.url, 'Workflow: ' + (oneLine(red.workflow, 80) || 'CI') + ' on ' + (oneLine(red.branch, 80) || 'main'), '', 'Read the log of the run, find the failing test and fix it. Autopilot starts no other ticket on this branch until main is green.'].join('\n'), priority: 'high', kind: 'bug' };
  }
  const lines = [FILED_BY, red.replaces ? 'Main went red and ' + red.replaces + ', the only ticket that names why, cannot start.' : 'Main went red and no open ticket names why.', '', 'Run: ' + red.url, 'Workflow: ' + (oneLine(red.workflow, 80) || 'CI') + ' on ' + (oneLine(red.branch, 80) || 'main')];
  if (names.length) lines.push('Failing tests:', ...names.map((n) => '- ' + oneLine(n, 200)));
  lines.push('', passed ? 'The relay reran the failed jobs once and they passed, so this is a flake. Find the cause. Do not skip the test, add a sleep or retry it.' : 'Find the cause and fix it. Autopilot starts this ticket first, and merges only the fix into this branch until main is green.');
  return { title: 'Main is red on ' + testOf(red) + own(red), text: lines.join('\n'), priority: 'high', kind: passed ? 'flaky' : 'bug' };
}

function needsLine(red, ticket) {
  const since = oneLine(red.at, 40).slice(0, 16).replace('T', ' ');
  return 'Main is red on ' + testOf(red) + (since ? ' since ' + since + ' UTC' : '') + ': ' + ticket + ' is the fix. ' + red.url;
}

const prNumber = (pr) => '#' + String(pr).split('/').pop();
function mergeLine(red, ticket, pr) {
  return { url: red.url, pr, line: 'Main is red on ' + testOf(red) + ': PR ' + prNumber(pr) + ' of ' + ticket + ' fixes it, is reviewed and waits only for your merge. Every other merge waits until it merges. ' + pr };
}

const command = (red) => { const run = runOf(red.url); return run ? 'gh run rerun ' + run.id + ' --failed -R ' + run.repo : ''; };
function refusedLine(red, ticket) {
  return { url: red.url, line: 'Main is red on ' + testOf(red) + ' and gh refused the rerun of ' + red.url + '. Run it yourself: ' + command(red) + (ticket ? ' The fix is ' + ticket + '.' : '') + ' Giving the room\'s App Actions read and write permission lets the relay do it.' };
}
const STUCK_MS = 30 * 60000;
function stuckLine(red, now) {
  const from = Math.max(Date.parse(red.at), Number(red.seen) || 0);
  if (red.working || !Number.isFinite(from) || now - from < STUCK_MS) return null;
  return { url: red.url, line: 'Main has been red on ' + testOf(red) + ' for ' + Math.floor((now - from) / 60000) + ' minutes and no task builds a fix' + (red.fix ? ' (' + red.fix + ' is named)' : '') + '. ' + red.url };
}

const RULE_KINDS = ['jam', 'flaky'];
const namedBy = (t, red) => (RULE_KINDS.includes(t.kind) ? [...((red.tests && red.tests.names) || []), ...((red.tests && red.tests.files) || [])].find((n) => n && flake.says(t, n)) || null : null);
const approval = (test, url) => 'Approved by the red-main rule: it names ' + oneLine(test, 200) + ', failing on main in ' + url + '.';

function passedSince(rollup, at) {
  const from = Date.parse(at);
  const checks = pipeline.newestRuns(rollup);
  return Number.isFinite(from) && checks.length > 0 && pipeline.stateOf(rollup) === 'green' && checks.every((c) => Date.parse(c.startedAt) >= from);
}
const UNBUILT_MS = 15 * 60000;
function unbuiltLine(red, ticket, now, wait = UNBUILT_MS) {
  if (!Number.isFinite(red.idleSince) || now - red.idleSince < wait) return null;
  return { url: red.url, line: 'Main is red on ' + testOf(red) + ' and ' + ticket + ' is the fix, but no task has built it for ' + Math.floor((now - red.idleSince) / 60000) + ' minutes. ' + red.url };
}
const RERUN_STALE_MS = 15 * 60000;
const rerunStale = (rec, now) => Number.isFinite(rec.rerunAt) && now - rec.rerunAt >= RERUN_STALE_MS;
const mergeGate = (red, fixing, rollup) => (!red || fixing || passedSince(rollup, red.at) ? null : 'Waiting: main is red (' + testOf(red) + '), only its fix merges');

export { mergeLine, ownTicket, refusedLine, stuckLine, STUCK_MS, FILED_BY, startsFirst, unbuiltLine, UNBUILT_MS, rerunStale, RERUN_STALE_MS, mergeGate, runOf, fixes, fixOf, filing, needsLine, testOf, namedBy, approval, rerunsOf, rerunNote, raiseTo, RAISE_AT };
