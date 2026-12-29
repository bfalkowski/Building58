// 2360: every state of a task whose PR is open still has a path to a merge (or to a reason only a person can answer). Tickets 569, 2116, 2131, 2188
// and 2359 each fixed one way a task waited on the person for good, found after it happened. This test tries every state and names the next one.
// A state is one PR and what the room knows of it: the head (a count of commits), the check on it (none, pending, green, red that a rerun turns green, red for real)
// and whether it was rerun, the merge state (CLEAN, BEHIND, DIRTY), the review (its verdict and commit, and how many were posted), whether the Dev runs and
// whether the relay asked it for a push, whether the task is handed over (reason and head), and what the relay keeps in its record of the PR
// (the conflict ask, the main merges, the update wait, the no-check clock). A move is one thing that happens: the relay looks at the PR (the real plan
// functions: forPr, handedStillHolds, noCheckStep, conflictStep, updateStall, devGone.step), a check starts, finishes or is rerun (once per commit), main moves,
// GitHub pushes the update it was asked for, the reviewer posts, the Dev's session ends, or the Dev pushes. The Dev pushes only when the relay asked for a push
// (a fix verdict, a conflict ask, a bring-back): if it could push at any time, a hand-over for red CI would end by itself, since a push fixes anything.
// The one push that is not the Dev's: a person merges main into a PR handed over for conflict-dropped, main-kept-moving or update-stuck, since the hand-over words ask for exactly that (PERSON_ACTS). The words of the other reasons do not, so a task handed over for red CI that is red for real is a dead end (ticket 2361).
// The search is a breadth-first walk from "PR opens" (a PR with a protected file, and one without) over every order of moves. A state is good when the relay
// would merge, or the task waits on PERSON_REASONS. A state is a dead end when no order of moves leads to a good one. A dead end fails the test with the shortest list
// of moves to it, unless the known-gaps file (path-gaps.json, a key to its ticket) lists it. A gap that is fixed but still listed fails too.
// What the search leaves out: time (no clock but the one no-check wait and the counts of looks), the fault room (relay/test/fault-room.ts) keeps the time limits, the
// pushes and the restarts; tasks with no PR; more than one PR (no turn to update); Exhibit; a PR closed or merged by a person; a bring-back that runs out (dev-gone);
// a GitHub update that is lost for good (a person updates it); the checkout of a Dev (work-left-out); and each reason in LEFT_OUT, with why. Counts are small:
// 2 reviews, 2 moves of main, 1 merge of main in a row, 3 looks at an update. Commits are not counted: each is numbered by its age among those the state still names.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import * as plan from '../autopilot-plan.ts';
import { gapsCheck } from './fault-room.ts';

const MAX_ROUNDS = 2, MAX_MAIN = 2, MERGE_CAP = 1, UPDATE_CAP = 3, BASE_NOW = 1000000;
const sha = (n) => String(n).padStart(40, '0');
const CHECK = { none: [], pending: [{ name: 'pipeline', status: 'IN_PROGRESS', conclusion: '' }], green: [{ name: 'pipeline', status: 'COMPLETED', conclusion: 'SUCCESS' }], flaky: [{ name: 'pipeline', status: 'COMPLETED', conclusion: 'FAILURE' }], real: [{ name: 'pipeline', status: 'COMPLETED', conclusion: 'FAILURE' }] };

const LEFT_OUT = {
  'stalled': 'a stall is 30 minutes with no move: a clock, which the fault room keeps (handed-stalled-main)',
  'review-unlisted': 'GitHub not listing a posted review is a fault of GitHub, which the fault room keeps (handed-review-unlisted)',
  'exhibit': 'Exhibit is a nightly verdict at level 6, not a move of one PR (fault room: handed-exhibit)',
  'dev-gone': 'the count of bring-backs that ends in this hand-over is the restart limit, so the search brings a Dev back without a limit',
  'work-left-out': 'it needs the Dev\'s checkout, which the search has no model of (fault room: handed-uncommitted)',
  'update-failed': 'gh failing to update is a fault of GitHub (fault room: handed-update-failed)',
  'update-workflow': 'it needs a workflow file the App may not push, a fact about the files (fault room: handed-update-workflow)',
  'queue-removed-twice': 'it needs the merge queue, which the search has no model of (fault room: handed-queue-removed)',
  'merge-failed': 'gh pr merge failing is a fault of GitHub (fault room: handed-merge-failed)',
  'no-self-review': 'a reviewer that is not the Dev needs a second session, which the search has no model of',
  'dev-says-bug': 'the Dev\'s own words, not a state of the PR',
  'question': 'the Dev asks the person, so the person answers (PERSON_REASONS)',
  'silent': 'the Dev says nothing, so the person answers (PERSON_REASONS)',
  'reviewer-not-started': 'it needs the reviewer\'s desk, which the search has no model of (PERSON_REASONS)',
};

const PERSON_ACTS = ['conflict-dropped', 'main-kept-moving', 'update-stuck'];
const rollupOf = (s) => CHECK[s.ci];
const prOf = (s) => ({ state: 'OPEN', url: 'https://github.com/o/r/pull/1', headRefOid: sha(s.head), mergeStateStatus: s.ms, statusCheckRollup: rollupOf(s), isDraft: false });
const filesOf = (s) => (s.locked ? ['CLAUDE.md'] : ['relay/a.ts']);
const stepOf = (s) => plan.forPr(prOf(s), filesOf(s), s.vk ? { posted: true, kind: s.vk, commit: sha(s.vc), gateOpen: false } : null, s.rounds, MAX_ROUNDS, !s.dev, undefined, s.rounds >= MAX_ROUNDS ? 'no review starts' : null, 'main');
const start = (locked) => ({ locked, head: 0, ci: 'none', reran: false, ms: 'CLEAN', mainN: 0, vk: '', vc: -1, rounds: 0, dev: true, asked: false, lm: false, handed: null as null | { reason: string, head: number }, cAt: -1, asks: 0, merges: 0, uFrom: -1, uWaits: 0, ghBusy: false, ncHead: null as null | number, ncSince: null as null | number, ncRe: null as null | string });
const canon = (s) => {
  const live = [...new Set([s.head, s.vc, s.cAt, s.uFrom, s.ncHead, s.handed && s.handed.head].filter((h) => typeof h === 'number' && h >= 0))].sort((a, b) => a - b);
  const at = (h) => (typeof h === 'number' && h >= 0 ? live.indexOf(h) : h);
  const idle = s.ci !== 'none';
  return { ...s, reran: s.reran && (s.ci === 'flaky' || s.ci === 'real'), asked: s.asked && s.dev, lm: s.lm && s.cAt >= 0, ncHead: idle ? null : at(s.ncHead), ncSince: idle ? null : s.ncSince, ncRe: idle ? null : s.ncRe, head: at(s.head), vc: at(s.vc), cAt: at(s.cAt), uFrom: at(s.uFrom), handed: s.handed && { ...s.handed, head: at(s.handed.head) } };
};
const keyOf = (s) => JSON.stringify(s);

function conflictMove(s, back) {
  const same = s.cAt === s.head;
  const step = plan.conflictStep({ known: s.cAt >= 0, sameHead: same, dropped: same && !s.dev, mergedMain: !same && s.cAt >= 0 && s.lm, mainMerges: s.merges, asks: s.asks, cap: MERGE_CAP });
  if (step.act === 'wait') return null;
  if (step.act === 'person') return { ...s, handed: { reason: step.reason, head: s.head }, merges: step.merges === undefined ? s.merges : step.merges };
  return { ...s, cAt: s.head, asks: step.asks, merges: step.merges, asked: true, dev: s.dev || back };
}
function updateMove(s) {
  if (s.uFrom !== s.head) return { ...s, uFrom: s.head, uWaits: 0, ghBusy: true };
  const u = plan.updateStall({ waits: s.uWaits, cap: UPDATE_CAP });
  if (u.act === 'person') return { ...s, handed: { reason: u.reason, head: s.head }, uFrom: -1, uWaits: 0 };
  return { ...s, uWaits: u.waits };
}
function look(s, rules) {
  if (s.handed) {
    const back = rules.handedStillHolds({ reason: s.handed.reason, head: sha(s.handed.head), pr: prOf(s), devRunning: s.dev, review: null, why: '', main: null, checkout: null, exhibit: null });
    return back ? { ...s, handed: null } : null;
  }
  const step = stepOf(s);
  if (step.act === 'merge' || step.act === 'done' || step.act === 'wait') return null;
  if (step.act === 'person') return { ...s, handed: { reason: step.reason, head: s.head } };
  if (step.act === 'bring-back' && step.for === 'conflict') return conflictMove(s, true);
  if (step.act === 'bring-back') return { ...s, dev: true, asked: true };
  if (step.act === 'conflict') return conflictMove(s, false);
  if (step.act === 'update') return updateMove(s);
  throw new Error('the search does not know the step ' + step.act);
}
function noCheckLook(s) {
  const kept = s.ncHead === s.head && s.ncSince;
  const now = kept ? s.ncSince + plan.NO_CHECK_MS + 1 : BASE_NOW;
  const step = plan.noCheckStep({ pr: prOf(s), rec: { noCheckHead: s.ncHead === null ? null : sha(s.ncHead), noCheckSince: s.ncSince, reopenedHead: s.ncRe }, now });
  const next = { ...s, ncHead: step.track.noCheckHead === null ? null : s.head, ncSince: step.track.noCheckSince, ncRe: step.track.reopenedHead };
  return step.act === 'person' && !s.handed ? { ...next, handed: { reason: step.reason, head: s.head } } : next;
}
const pushed = (s, extra) => ({ ...s, head: s.head + 1,  ci: 'pending', reran: false, asked: false, ...extra });

function moves(s, rules) {
  const out: { name: string, to: any }[] = [];
  const add = (name, to) => { if (to) out.push({ name, to: canon(to) }); };
  add('the relay looks at the PR', look(s, rules));
  if (s.ci === 'none' || s.ncHead) add('the relay looks at a PR with no check, 16 minutes later', noCheckLook(s));
  if (s.ci === 'none') add('a check starts', { ...s, ci: 'pending' });
  if (s.ci === 'pending') for (const f of ['green', 'flaky', 'real']) add('the check finishes ' + (f === 'green' ? 'green' : f === 'flaky' ? 'red, and a rerun would turn it green' : 'red, for real'), { ...s, ci: f });
  if ((s.ci === 'flaky' || s.ci === 'real') && !s.reran) add('the check is rerun and turns ' + (s.ci === 'flaky' ? 'green' : 'red again'), { ...s, ci: s.ci === 'flaky' ? 'green' : 'real', reran: true });
  if (s.mainN < MAX_MAIN) for (const to of s.ms === 'CLEAN' ? ['BEHIND', 'DIRTY'] : s.ms === 'BEHIND' ? ['DIRTY'] : []) add('main moves, and the PR is ' + to, { ...s, ms: to, mainN: s.mainN + 1 });
  if (s.rounds < MAX_ROUNDS && s.vc !== s.head) for (const k of ['merge', 'fix']) add('the reviewer posts a ' + k + ' verdict', { ...s, vk: k, vc: s.head, rounds: s.rounds + 1, asked: s.asked || k === 'fix' });
  if (s.dev) add('the Dev\'s session ends', { ...s, dev: false });
  if (s.dev && s.asked) {
    add('the Dev pushes a fix', pushed(s, { lm: false }));
    if (s.ms !== 'CLEAN') add('the Dev merges main and pushes', pushed(s, { ms: 'CLEAN', lm: true }));
  }
  if (s.handed && PERSON_ACTS.includes(s.handed.reason)) add('a person merges main into the PR, as the hand-over says', pushed(s, { ms: 'CLEAN', lm: true, ghBusy: false }));
  if (s.ghBusy) add('GitHub pushes the update with main', pushed(s, { ms: 'CLEAN', lm: false, ghBusy: false, vc: s.vk && s.vc === s.head ? s.head + 1 : s.vc }));
  return out;
}

const good = (s) => (s.handed ? plan.PERSON_REASONS.includes(s.handed.reason) : stepOf(s).act === 'merge');
const gapOf = (s) => (s.handed ? s.handed.reason + (s.handed.reason === 'ci-red' ? '/' + s.ci : '') : 'wait/' + (stepOf(s).cond || stepOf(s).act));

function search({ rules = realRules, locked = [false, true] }: { rules?: any, locked?: boolean[] } = {}) {
  const t0 = process.hrtime.bigint();
  const ids = new Map<string, number>(), nodes: any[] = [], via: any[] = [], edges: number[][] = [];
  const reach = (s, from, name) => { const k = keyOf(s); if (ids.has(k)) return ids.get(k) as number; ids.set(k, nodes.length); nodes.push(s); via.push({ from, name }); edges.push([]); return nodes.length - 1; };
  for (const l of locked) reach(start(l), -1, 'a PR opens' + (l ? ' that changes CLAUDE.md' : ''));
  let moveCount = 0;
  for (let i = 0; i < nodes.length; i++) {
    if (good(nodes[i])) continue;
    for (const m of moves(nodes[i], rules)) { if (keyOf(m.to) === keyOf(nodes[i])) continue; moveCount++; edges[i].push(reach(m.to, i, m.name)); }
  }
  const back = nodes.map(() => [] as number[]);
  edges.forEach((to, i) => to.forEach((j) => back[j].push(i)));
  const alive = new Set<number>(nodes.map((s, i) => i).filter((i) => good(nodes[i])));
  const queue = [...alive];
  for (let q = 0; q < queue.length; q++) for (const p of back[queue[q]]) if (!alive.has(p)) { alive.add(p); queue.push(p); }
  const dead = new Map<string, { path: string[], state: any }>();
  nodes.forEach((s, i) => {
    if (alive.has(i) || !back[i].some((p) => alive.has(p))) return;
    const k = gapOf(s);
    if (dead.has(k)) return;
    const path: string[] = [];
    for (let at = i; at >= 0; at = via[at].from) path.unshift(via[at].name);
    dead.set(k, { path, state: s });
  });
  const reasons = new Set<string>();
  for (const s of nodes) if (s.handed) reasons.add(s.handed.reason);
  return { states: nodes.length, moves: moveCount, dead, reasons, ms: Number((process.hrtime.bigint() - t0) / 1000000n) };
}
const realRules = { handedStillHolds: plan.handedStillHolds };
const before2359 = { handedStillHolds: (a) => (a.reason === 'ci-red' && a.head === a.pr.headRefOid ? null : plan.handedStillHolds(a)) };
const never = { handedStillHolds: () => null };
const describe = (found) => [...found.dead].map(([k, d]) => k + ':\n  ' + d.path.map((p, i) => (i + 1) + '. ' + p).join('\n  ')).join('\n');
const real = search();
const gaps = JSON.parse(fs.readFileSync(new URL('./path-gaps.json', import.meta.url), 'utf8'));

test('every state of a task has a path to a merge or to a reason only a person answers, except the listed gaps', () => {
  const found = real;
  const { unlisted, fixed } = gapsCheck([...found.dead.keys()], gaps);
  assert.deepStrictEqual(unlisted, [], 'a state has no path to a merge and is not listed in path-gaps.json:\n' + describe(found));
  assert.deepStrictEqual(fixed, [], 'a listed gap has a path now, remove it from path-gaps.json: ' + fixed.join(', '));
  assert.ok(found.states > 500 && found.moves > found.states, 'the search covers states: ' + found.states + ' states, ' + found.moves + ' moves');
  assert.ok(found.ms < 5000, 'the search takes under 5 seconds: ' + found.ms + ' ms');
  console.log('path-to-merge: ' + found.states + ' states, ' + found.moves + ' moves, ' + found.ms + ' ms');
});

test('the ci-red rule from before 2359 fails and names the rerun and the green check', () => {
  const found = search({ rules: before2359 });
  const key = 'ci-red/green';
  assert.ok(found.dead.has(key), 'a task handed over for red CI stays when the same commit is green after a rerun: ' + [...found.dead.keys()].join(', '));
  const path = (found.dead.get(key) as any).path.join(' | ');
  assert.match(path, /rerun and turns green/);
  assert.ok(gapsCheck([...found.dead.keys()], gaps).unlisted.includes(key), 'the gap is not listed');
});

test('a rule that never gives a task back fails, and a protected-file task passes', () => {
  const found = search({ rules: never });
  assert.ok([...found.dead.keys()].some((k) => k.startsWith('conflict-dropped')) && [...found.dead.keys()].some((k) => k.startsWith('ci-red/')), 'every back reason is a dead end: ' + [...found.dead.keys()].join(', '));
  const protectedOnly = search({ rules: never, locked: [true] });
  assert.ok(protectedOnly.reasons.has('protected-file') && !protectedOnly.dead.has('protected-file'), 'a protected-file task waits on a person, which is allowed');
  assert.ok(![...found.dead.keys()].includes('protected-file'));
  assert.ok(protectedOnly.reasons.has('protected-file'));
});

test('every hand-over reason is in the search, or is left out with why', () => {
  const found = real;
  const all = [...plan.BACK_REASONS, ...plan.ALSO_CHECKED, ...plan.UNCHECKED_REASONS].filter((r) => !plan.PERSON_REASONS.includes(r));
  const searched = [...found.reasons].filter((r) => !plan.PERSON_REASONS.includes(r));
  const missing = all.filter((r) => !searched.includes(r) && !(r in LEFT_OUT));
  assert.deepStrictEqual(missing, [], 'a hand-over reason is neither in the search nor in LEFT_OUT: add it to one');
  assert.deepStrictEqual(searched.filter((r) => r in LEFT_OUT), [], 'a reason in LEFT_OUT is in the search now: remove it from LEFT_OUT');
  assert.deepStrictEqual(Object.keys(LEFT_OUT).filter((r) => ![...all, ...plan.PERSON_REASONS].includes(r)), [], 'LEFT_OUT lists a reason that is gone');
  assert.deepStrictEqual(searched.filter((r) => !all.includes(r)), [], 'the search hands over for a reason no list knows');
});
