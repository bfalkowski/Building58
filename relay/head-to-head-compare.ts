// The side by side of a head-to-head (ticket 1516, part 2 of 984), as plain functions of what the room already keeps, so the
// tests run them on made-up data. relay/head-to-head.ts says how the two runs start. build(input) makes the list GET /metrics
// shows as `headToHead` and the Metrics page draws as two columns. input.pairs is one entry for each head-to-head:
// { id, ticket, sides: [{ side, task, verdicts, findings }] }, where task is the side's task, verdicts the posted review verdicts
// of its PR ({ kind, commit, at }, oldest first, from relay/autopilot.ts verdictsOf) and findings the findings kept for its PR
// (relay/findings-plan.ts, picked here by name: label, weight, state, commit, text).
// A side is finished when its task is done, its PR merged, or its last verdict says merge. A comparison has finished true only
// when both sides are finished. Otherwise it says which side is not and shows no numbers to compare, so a half run never reads as a result.
// Per side: rounds (verdicts up to and including the first merge verdict, null while there is none), fixNow (the fix-now
// findings in each of those rounds), minutes (from the task's creation to that merge verdict), ci (the last CI result the
// task history kept), verdict (the last verdict's kind) and findings (the last round's findings). There is no score and no winner:
// the person reads the two columns and picks. Not counted yet, and the next ticket's work: the Dev's tokens or turns, the size
// of the diff, the tests added and the skill calls from the Dev's transcript.
import { oneLine } from './clean.ts';

const MAX_PAIRS = 20, MAX_FINDINGS = 20, TEXT = 160;
const SIDES = ['a', 'b'];
const same = (a, b) => !!a && !!b && (a.startsWith(b) || b.startsWith(a));
const history = (task) => (task && Array.isArray(task.history) ? task.history : []);

function finishedOf(task, verdicts) {
  const last = verdicts[verdicts.length - 1];
  return !!task && (task.state === 'done' || history(task).some((h) => h.type === 'merged') || (!!last && last.kind === 'merge'));
}
function ciOf(task) {
  const list = history(task).filter((h) => h.type === 'ci');
  const last = list[list.length - 1];
  return last && typeof last.result === 'string' ? oneLine(last.result, 20) : null;
}
function sideOf(raw) {
  const task = raw.task || {}, verdicts = Array.isArray(raw.verdicts) ? raw.verdicts : [], found = Array.isArray(raw.findings) ? raw.findings : [];
  const mergeAt = verdicts.findIndex((v) => v.kind === 'merge');
  const upto = mergeAt < 0 ? [] : verdicts.slice(0, mergeAt + 1);
  const inRound = (v) => found.filter((f) => same(String(f.commit || ''), String(v.commit || '')));
  const last = verdicts[verdicts.length - 1];
  const minutes = mergeAt < 0 || !task.createdAt ? null : Math.max(0, Math.round((Date.parse(verdicts[mergeAt].at) - Date.parse(task.createdAt)) / 60000));
  return {
    side: raw.side, skillSet: task.skillSet || null, finished: finishedOf(task, verdicts),
    rounds: mergeAt < 0 ? null : upto.length,
    fixNow: upto.map((v) => inRound(v).filter((f) => f.weight === 'fix-now').length),
    minutes: Number.isFinite(minutes) ? minutes : null,
    ci: ciOf(task), verdict: last ? last.kind : null,
    findings: last ? inRound(last).slice(0, MAX_FINDINGS).map((f) => ({ label: oneLine(f.label, 40), weight: f.weight, state: f.state, text: oneLine(f.text, TEXT) })) : []
  };
}
function compare(pair) {
  const sides = SIDES.map((name) => (pair.sides || []).find((s) => s.side === name)).map((s, i) => sideOf(s || { side: SIDES[i] }));
  const open = sides.filter((s) => !s.finished).map((s) => s.side);
  return {
    id: pair.id, ticket: pair.ticket == null ? null : String(pair.ticket), finished: open.length === 0,
    why: open.length ? 'Not finished: side ' + open.join(' and ') + ' has not ended, so the two runs are not compared yet.' : null,
    sides: open.length ? sides.map((s) => ({ side: s.side, skillSet: s.skillSet, finished: s.finished })) : sides
  };
}
const build = (input) => (input && Array.isArray(input.pairs) ? input.pairs.slice(-MAX_PAIRS).map(compare) : []);

export { build, compare, sideOf };
