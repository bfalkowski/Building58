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
// the person reads the two columns and picks. Also per side (ticket 2336, part 3 of 984), each null when the room has no record:
// tokens ({ tokens, turns } of the Dev's session from its spend row, relay/metrics-plan.ts noteSpend, picked by session and not by
// ticket, because both sides share the ticket), diff ({ files, added, removed, testFiles, tests } read by diffOf from the text of
// `git diff -U0` of the branch against its merge base: tests counts the added test( and it( lines of the test files) and skillCalls
// ({ calls, names } from the Dev's transcript, the skills row of its session). Raw input per side: spend, skills, diff.
// The numbers are the Dev's last session only: an earlier session of the same task is not on the task.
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
const TEST_FILE = /(^|\/)(tests?|__tests__)\/|\.(test|spec)\.[cm]?[jt]sx?$/;
const TEST_LINE = /^\+\s*(?:test|it)(?:\.\w+)*\s*\(/;
function diffOf(text) {
  if (typeof text !== 'string') return null;
  const files = new Set<string>(), tests = new Set<string>();
  let file = '', added = 0, removed = 0, count = 0;
  for (const line of text.split('\n')) {
    const head = /^diff --git a\/.* b\/(.*)$/.exec(line);
    if (head) { file = head[1]; files.add(file); if (TEST_FILE.test(file)) tests.add(file); continue; }
    if (!file || /^(\+\+\+|---) /.test(line)) continue;
    if (line.startsWith('+')) { added++; if (TEST_FILE.test(file) && TEST_LINE.test(line)) count++; } else if (line.startsWith('-')) removed++;
  }
  return { files: files.size, added, removed, testFiles: tests.size, tests: count };
}
const whole = (n) => Math.max(0, Math.floor(Number(n) || 0));
function tokensOf(row) {
  if (!row || typeof row !== 'object') return null;
  const t = row.tokens && typeof row.tokens === 'object' ? row.tokens : {};
  return { tokens: ['input', 'cacheWrite', 'cacheRead', 'output'].reduce((a, k) => a + whole(t[k]), 0), turns: whole(row.turns) };
}
function callsOf(row) {
  if (!row || typeof row !== 'object') return null;
  const names = row.names && typeof row.names === 'object' ? row.names : {};
  return { calls: whole(row.calls), names: Object.keys(names).slice(0, 30).sort().map((k) => ({ name: oneLine(k, 100), count: whole(names[k]) })) };
}
function diffFacts(d) {
  return d && typeof d === 'object' ? { files: whole(d.files), added: whole(d.added), removed: whole(d.removed), testFiles: whole(d.testFiles), tests: whole(d.tests) } : null;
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
    tokens: tokensOf(raw.spend), diff: diffFacts(raw.diff), skillCalls: callsOf(raw.skills),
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

export { build, compare, sideOf, diffOf };
