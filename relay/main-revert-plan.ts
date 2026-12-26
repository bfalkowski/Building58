// The revert of the merge that turned main red, as plain functions of what the relay already keeps, so the tests run them on
// made-up data. relay/main-revert.ts gathers the state and carries the actions out.
//
//   firstRed(runs, workflow)   { red, passed }: the oldest failing push run after the last passing one, and that passing run, or null
//   prOf(message), titleOf(message)   the number and the title of the PR a merge commit's message names, or null
//   judge({ red, culprit, now, waitMs, files, fixPrs, done })   { act, why }: act is wait, revert, person (a protected file) or none
//   body(culprit, red, passed, checks)   the text of the revert PR: the run, the failing checks, the reverted PR
//   filing(culprit, red, revertUrl)   the title, text, priority and kind of the Re-land ticket
//   mergeStep({ pr, files, verdict, rounds, maxRounds, own, exhibit })   { act, why }: whether Autopilot merges the open revert PR now (below)
//   branchOf(pr, run)   the revert PR's branch, revert-<pr>-<run>, which relay/dora.ts reads as a revert of that PR
//
// culprit is { sha, pr, title, run }: the merge commit and the run it started. red is the red main of relay/main-red-plan.ts.
// The relay reverts only when main has been red for waitMs since the culprit's run, and no PR that fixes the red (the rule of
// relay/main-red-plan.ts fixes) is open with a green pipeline, fixPrs being those open PRs with their checks. A merge that changes
// CLAUDE.md, the constitution or a workflow file is never reverted: it waits for the person. A culprit already in done is never
// reverted again, so a second look at the same red run, or at a later red run of the same break, opens nothing.
// Autopilot merges the revert PR while its base is red, with no task and no Dev: mergeStep is the rule of a task's PR
// (autopilot-plan.ts forPr: a review that says merge on the head, a green pipeline, GitHub able to merge) and no more. A PR that
// changes CLAUDE.md, the constitution, a workflow or a lint rule is the person's. A review that says fix, or any state that would
// bring a Dev back, is the person's too, since the revert has no Dev.
import { oneLine } from './clean.ts';
import * as pipeline from './pipeline.ts';
import { classifyWord } from './ci-conclusion.ts';
import * as autopilotPlan from './autopilot-plan.ts';

const PROTECTED = (f) => f === 'CLAUDE.md' || f === 'docs/constitution.md' || String(f).startsWith('.github/workflows/');
const at = (r) => Date.parse(r.createdAt) || 0;

function firstRed(runs, workflow) {
  const mine = (Array.isArray(runs) ? runs : []).filter((r) => r && r.event === 'push' && String(r.status).toUpperCase() === 'COMPLETED' && (r.workflowName || '') === workflow && classifyWord(r.conclusion) !== 'cancelled')
    .filter((r) => ['fail', 'pass'].includes(classifyWord(r.conclusion))).sort((a, b) => at(b) - at(a));
  let red = null;
  for (const r of mine) {
    if (classifyWord(r.conclusion) === 'fail') red = r;
    else return red ? { red, passed: r } : null;
  }
  return null;
}

const prOf = (message) => { const m = String(message || '').match(/^Merge pull request #(\d+) /); return m ? Number(m[1]) : null; };
const titleOf = (message) => oneLine(String(message || '').split('\n').slice(1).find((l) => l.trim()) || '', 200);

function judge({ red, culprit, now, waitMs, files, fixPrs, done }) {
  if (!culprit) return { act: 'none', why: 'No merge to blame.' };
  if ((done || []).includes(culprit.sha)) return { act: 'none', why: 'Already reverted.' };
  const since = Date.parse(red && red.at);
  if (!Number.isFinite(since) || now - since < waitMs) return { act: 'wait', why: 'Main has not been red for the wait.' };
  if ((fixPrs || []).some((p) => pipeline.stateOf(p.rollup) === 'green')) return { act: 'wait', why: 'A PR that fixes the red is open with a green pipeline.' };
  const locked = (files || []).find(PROTECTED);
  if (locked) return { act: 'person', why: 'The merge changes ' + locked + ', so the person decides whether to revert it.' };
  return { act: 'revert', why: 'Main is red and no fix is ready.' };
}

const branchOf = (pr, run) => 'revert-' + pr + '-' + run;
const ref = (c) => (c.pr ? '#' + c.pr : c.sha.slice(0, 8));
const names = (red) => ((red.tests && red.tests.names) || []).slice(0, 3).map((n) => '- ' + oneLine(n, 200));

function body(culprit, red, passed, checks) {
  const lines = ['The relay opened this revert because main stayed red and no PR that fixes it was open with a green pipeline.', '',
    'Red run: ' + red.url, 'Last run that passed: ' + ((passed && passed.url) || 'none found'),
    'Failing checks: ' + ((checks || []).map((c) => oneLine(c, 80)).join(', ') || oneLine(red.workflow, 80) || 'CI')];
  const tests = names(red);
  if (tests.length) lines.push('Failing tests:', ...tests);
  lines.push('Reverted: ' + ref(culprit) + (culprit.title ? ' ' + oneLine(culprit.title, 200) : '') + ' (' + culprit.sha + ', git revert -m 1).', '',
    'It takes the normal path: its own CI and a review. A ticket "Re-land ' + oneLine(culprit.title, 120) + '" brings the change back fixed.');
  return lines.join('\n');
}

function filing(culprit, red, revertUrl) {
  const tests = names(red);
  const text = ['The relay reverted ' + ref(culprit) + ' because it turned main red and no fix was ready in time.', '', 'Revert PR: ' + revertUrl, 'Red run: ' + red.url,
    ...(tests.length ? ['Failing tests:', ...tests] : []), 'Reverted change: ' + ref(culprit) + ' ' + oneLine(culprit.title, 200) + ' (' + culprit.sha + ')', '',
    'Bring the change back with the failing test fixed. Start from main after the revert PR merges, and show that the test passes.'].join('\n');
  return { title: 'Re-land ' + oneLine(culprit.title, 100), text, priority: 'high', kind: 'bug' };
}

function mergeStep({ pr, files, verdict, rounds, maxRounds, own = false, exhibit = undefined }) {
  const hold = (files || []).find(PROTECTED);
  if (hold) return { act: 'person', reason: 'protected-file', cond: 'protected-file', why: 'The revert changes ' + oneLine(hold, 120) + ', which only a person merges.' };
  const d = autopilotPlan.forPr(pr, files, verdict, rounds, maxRounds, false, exhibit, undefined, undefined, own);
  if (d.act === 'wait' && d.cond === 'review-says-fix') return { act: 'person', reason: 'review-says-fix', cond: d.cond, why: 'The review of the revert asks for fixes, and the revert has no Dev, so a person decides.' };
  if (d.act === 'wait' && ['review-not-on-head', 'gate-open'].includes(d.cond)) return { act: 'person', reason: d.cond, cond: d.cond, why: d.why + ' The revert has no Dev and no follow-up review, so a person decides.' };
  if (d.act === 'conflict') return { act: 'person', reason: 'conflict', cond: d.cond, why: d.why + ' The revert has no Dev, so a person decides.' };
  return d;
}

export { mergeStep, firstRed, prOf, titleOf, judge, body, filing, branchOf, PROTECTED };
