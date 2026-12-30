// A fake room that breaks at random, for the fault test (relay/test/fault-room.test.ts). Part 1 of ticket 1932, epic 1931.
// The room is made of the relay's own plain rules, each handed what a real room would hand it, with a clock handed in
// (relay/test/fake-clock.ts) and no sleep: Autopilot's start rule (relay/autopilot-plan.ts nextTicket, fixTicket) and its
// PR step (forPr), the red main rules (relay/main-red-plan.ts: fixes, filing, rerunStale, unbuiltLine, mergeGate), the
// watchdog for a Dev that ended (relay/dev-gone-plan.ts step) and the push rule for Needs you (relay/needs-alert-plan.ts).
// Fake gh is the PR and main facts the room keeps in memory. Fake sessions are Devs that take turns, open a PR and end.
// The relay's I/O wrappers (autopilot.ts, main-red.ts, mechanic.ts) are not run: they hold files and timers.
// runRoom({ seed, kinds, minutes, rules, only, faults }) steps the room one simulated minute at a time and returns
// { seed, faults, injected, pushes, violations, ok }. After each step the invariant holds or a violation is recorded:
// every open task and every approved Ready ticket must, within LIMIT_MIN minutes, move (a turn, a PR, a review, a merge,
// a start) or have one push sent to the person that names it. A Ready ticket the person's only filter leaves out is not
// an item, since the person chose it, except the fix ticket of a red main, which the filter must not hold (1909).
// A task that waits on a red main moves when the main moves, and counts as told when the push for the fix of that red goes out: the push is the cause it waits on (seed 152, ticket 2102). The push comes from Needs you after needsAlertMinutes (set to 15 by the room).
// gapsCheck(broken, listed) says which broken kinds the known-gaps file (fault-gaps.json, kind to ticket) does not list, and which listed kinds no longer break.
// A new Ready ticket arrives every 25 minutes.
// A fault is injected on its minute, or at the first minute after it that has a target. Fault kinds (FAULTS):
//   dev-ends-no-pr        a Dev's session ends before it opened a PR
//   filter-excludes-all   the only filter names a label no ticket has
//   main-red-unknown      main goes red on a test no open ticket names
//   protected-file-pr     a task's PR changes CLAUDE.md, which only a person merges
//   dev-says-blocked      a Dev stops and waits on the person: Needs you shows a question line, at the severity the code gives it
//   main-red-known-flaky  main goes red on a test an open flaky ticket already names, so that ticket is the fix
//   triage-not-approved   Ready empties into Triage: the tickets wait for approval, which only the rule of 1925 gives by itself
//   triage-mixed          Triage gets two tickets the rule of 1925 may approve and two it may not (kind feature, a text that names CLAUDE.md): the first are Ready within 10 minutes (FREE_MIN, else unfreed:), and once the room is quiet 16 minutes the one quiet-room item (relay/quiet-room-plan.ts, 15 minutes) names each of the rest with its cause (else unnamed:)
//   pm-never-answers      a Dev's proposal waits for the PM for good and holds the review of its PR (relay/proposal-wait.ts)
//   relay-restarts        the relay stops in the middle of a step and is back 3 minutes later; what it keeps in files survives
//   push-refused          the push webhook refuses for 10 minutes: a refused push is not counted and goes again after the wait
//   main-red-fix-held     main goes red, the rerun is refused, and the one ticket that names the test is held back by a proposal (ticket 2060)
//   main-red-one-test     main goes red on one test, stuck-message.test.ts, that no open ticket names (the way back is the revert at 60 minutes, relay/main-revert.ts)
//   stop-hook-lost        a Dev ends its turn while the relay restarts and its Stop hook is lost: the relay still shows it as working, and its screen shows the idle prompt (ticket 1968, part 3)
//   pr-behind-main        a PR with a merge verdict is behind main again after each update, 3 to 27 times (the cap of 20 hands it over)
//   handed-ci-red         a task is handed over for CI that failed on its reviewed commit; 3 to 8 minutes later a newer commit is in CI, or the same commit is green after a rerun (tickets 2116, 2359)
//   handed-ci-red-dev-ends a task is handed over for red CI while its Dev runs; 3 to 8 minutes later the Dev's session ends and the check is still red (ticket 2361)
//   handed-uncommitted    a task is handed over for an uncommitted checkout; 3 to 8 minutes later the Dev pushed, or only a scratch file is left (2116)
//   handed-stalled-main   a task is handed over for "nothing moved it" while main was red; 3 to 8 minutes later main is green (2116)
//   handed-update-stuck   a task is handed over because GitHub's update with main never changed the head; 3 to 8 minutes later the PR is not behind main (2131)
//   handed-update-failed  a task is handed over because gh could not update the PR with main; 3 to 8 minutes later the PR is not behind main (2131)
//   handed-main-kept-moving  a task is handed over because main kept moving and the PR conflicted again; 3 to 8 minutes later it no longer conflicts (2131)
//   handed-queue-removed  a task is handed over because the merge queue removed it twice for one check; 3 to 8 minutes later its Dev pushed a head that CI does not fail (2131)
//   handed-exhibit        a task is handed over for an Exhibit verdict that is not meets_policy; 3 to 8 minutes later Exhibit says meets_policy (2131 part 3)
//   handed-review-unlisted a task is handed over for a review GitHub did not list; 3 to 8 minutes later a review is posted (2131 part 3)
//   handed-merge-failed   a task is handed over because gh pr merge failed; 3 to 8 minutes later its Dev pushed a head that CI does not fail (2131)
//   handed-update-workflow a task is handed over because main changes a workflow file the App may not push; 3 to 8 minutes later a person pushed main into it (2131)
// A handed task shows on Needs you and is looked at again every 5 minutes (rules.handedStillHolds, the code of relay/autopilot-plan.ts): when its reason has ended it is back in review within that pass. A task whose reason ended and is still handed after a pass is a violation (stale-handover).
// Ready empty with Triage full (1925) and the refused push (1927) are fixed, so the run passes them. A blocked Dev and a PM that
// never answers are not: Needs you shows them below the push line, and fault-gaps.json lists them with their tickets.
// rules is what the run tests: realRules is the code now, before1909 the code before PR 1909 (a fix ticket obeyed only,
// and no Needs you line for a fix ticket nobody builds). describe(result) is the failure text: seed, fault list, the item.
import * as autopilot from '../autopilot-plan.ts';
import * as mainRed from '../main-red-plan.ts';
import * as devGone from '../dev-gone-plan.ts';
import * as alert from '../needs-alert-plan.ts';
import * as autoApprove from '../auto-approve.ts';
import * as quietRoom from '../quiet-room-plan.ts';
import * as proposalWait from '../proposal-wait.ts';
import { severityOf } from '../needs-you-plan.ts';
import * as swarmPlan from '../swarm-plan.ts';
import * as turnEnded from '../turn-ended.ts';
import { fakeClock } from './fake-clock.ts';

const FAULTS = ['dev-ends-no-pr', 'filter-excludes-all', 'main-red-unknown', 'protected-file-pr', 'dev-says-blocked', 'main-red-known-flaky', 'triage-not-approved', 'triage-mixed', 'pm-never-answers', 'relay-restarts', 'push-refused', 'pr-behind-main', 'main-red-one-test', 'main-red-fix-held', 'stop-hook-lost', 'handed-ci-red', 'handed-ci-red-dev-ends', 'handed-uncommitted', 'handed-stalled-main', 'handed-update-stuck', 'handed-update-failed', 'handed-update-workflow', 'handed-main-kept-moving', 'handed-queue-removed', 'handed-merge-failed', 'handed-exhibit', 'handed-review-unlisted'];
const LIMIT_MIN = 30;
const MINUTE = 60000;
const TURN_EVERY = 4 * MINUTE;
const ALERT_WAIT = 15 * MINUTE;
const RESTART_MIN = 3;
const REFUSED_MIN = 10;
const FREE_MIN = 10;
const QUIET_NAMED_MIN = 16;
const QUIET_MS = 30 * MINUTE;
const APPROVE = { logins: [] as string[], standing: [] as RegExp[] };

type Rules = { quiet: { heldOf: Function, planOf: Function, waitsWhy: Function, allowed: Function } | null, fixTicket: Function, nextTicket: Function, forPr: Function, unbuiltLine: Function | null, approve: Function | null, canStart: Function | null, swarm: { due: Function, losers: Function } | null, idleFound: Function | null, handedStillHolds: Function | null };
const realRules: Rules = { quiet: { heldOf: quietRoom.heldOf, planOf: quietRoom.planOf, waitsWhy: autopilot.waitsWhy, allowed: autopilot.allowed }, fixTicket: autopilot.fixTicket, nextTicket: autopilot.nextTicket, forPr: autopilot.forPr, unbuiltLine: mainRed.unbuiltLine, approve: autoApprove.eligible, canStart: autopilot.canStart, swarm: swarmPlan, idleFound: turnEnded.screenIdle, handedStillHolds: autopilot.handedStillHolds };
const before1909: Rules = {
  ...realRules,
  unbuiltLine: null,
  fixTicket: (all, hasTask, only, fixes) => {
    if (all.some((t) => hasTask(t) && fixes(t))) return null;
    return all.filter(fixes).find((t) => { const next = autopilot.nextTicket(all, hasTask, only, t.id); return !!next && next.id === t.id; }) || null;
  },
};

const before1925: Rules = { ...realRules, approve: null };
const before2044: Rules = { ...realRules, swarm: null };
const before2060: Rules = { ...realRules, canStart: null };
const before1968: Rules = { ...realRules, idleFound: null };
const before2116: Rules = { ...realRules, handedStillHolds: null };
const before2361: Rules = { ...realRules, handedStillHolds: (a) => (a.reason === 'ci-red' && autopilot.ciOf(a.pr.statusCheckRollup) === 'red' ? null : autopilot.handedStillHolds(a)) };
const before2187: Rules = { ...realRules, quiet: null };
const PASS_EVERY = 5;
const IDLE_SCREEN = '❯';

function rngOf(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function scheduleOf(seed, kinds, minutes) {
  const rng = rngOf(seed * 7919 + 13);
  if (!kinds.length) return [];
  const count = 2 + Math.floor(rng() * 3), last = Math.max(11, minutes - 150);
  return Array.from({ length: count }, () => ({ kind: kinds[Math.floor(rng() * kinds.length)], at: 5 + Math.floor(rng() * (last - 5)) })).sort((a, b) => a.at - b.at);
}

const green = (at) => [{ name: 'pipeline', status: 'COMPLETED', conclusion: 'SUCCESS', startedAt: new Date(at).toISOString(), completedAt: new Date(at).toISOString() }];

function runRoom({ seed = 1, kinds = FAULTS, minutes = 480, rules = realRules, only = null, faults = null, tickets = 3, stallFix = false, arrivals = true }: { arrivals?: boolean, stallFix?: boolean, seed?: number, kinds?: string[], minutes?: number, rules?: Rules, only?: string[] | null, faults?: { kind: string, at: number }[] | null, tickets?: number } = {}) {
  const clock = fakeClock(Date.parse('2026-12-25T00:00:00Z'));
  const rng = rngOf(seed);
  const schedule = faults ? [...faults] : scheduleOf(seed, kinds, minutes);
  const room = { only, mixed: null as any, quietSince: 0, activeAt: 0, quietTrack: null as any, quietLines: [] as string[], red: null as any, nextId: 100, runs: 0, downUntil: 0, refusedUntil: 0 };
  const board: any[] = [], tasks: any[] = [], fresh = new Map<string, number>(), items = new Map<string, { since: number, pushed: boolean }>();
  const pushes: { at: number, key: string, line: string }[] = [], injected: string[] = [], violations: { item: string, waited: number, at: number }[] = [], told = new Set<string>();
  const earlyRelease = new Set<string>();
  let track = {};
  const pending = [...schedule];
  const add = (extra) => { const t = { id: String(room.nextId++), status: 'ready', approvedBy: 'you', repo: 'o/r', priority: 'normal', labels: [], title: 'Ticket', body: '', createdAt: new Date(clock.now()).toISOString(), ...extra }; board.push(t); return t; };
  for (let i = 0; i < tickets; i++) add({ title: 'Ticket ' + i, labels: i === 0 ? ['focus'] : [] });

  const hasTask = (t) => tasks.some((k) => k.open && k.ticket === t.id);
  const taskOf = (id) => tasks.find((k) => k.open && k.ticket === id);
  const fixes = (t) => !!room.red && mainRed.fixes(t, room.red);
  const touch = (key) => { const it = items.get(key); if (it) it.since = clock.now(); };
  const touchWaiters = () => { for (const k of tasks) if (k.open && k.waitsMain) touch('task:' + k.ticket); };
  const moved = (task) => { touch('task:' + task.ticket); if (fixes(board.find((t) => t.id === task.ticket))) touchWaiters(); };
  const allowedBy = (t) => !room.only || room.only.includes(t.id) || t.labels.some((l) => room.only.includes(l));

  function inject(kind) {
    const open = tasks.filter((k) => k.open);
    if (kind === 'dev-ends-no-pr') { const k = open.find((x) => x.devAlive && !x.pr); if (!k) return false; k.devAlive = false; return true; }
    if (kind === 'filter-excludes-all') { room.only = ['focus']; return true; }
    if (kind === 'main-red-unknown' || kind === 'main-red-one-test') {
      if (room.red) return false;
      room.runs++;
      room.red = { tests: { names: [kind === 'main-red-one-test' ? 'relay/test/stuck-message.test.ts > one test fails on main' : 'relay/test/unknown-' + room.runs + '.test.ts > breaks on main'], files: kind === 'main-red-one-test' ? ['relay/test/stuck-message.test.ts'] : [] }, url: 'https://github.com/o/r/actions/runs/' + (9000 + room.runs), at: new Date(clock.now()).toISOString(), workflow: 'CI', branch: 'main', rerunAt: clock.now(), fix: null, idleSince: null };
      touchWaiters();
      return true;
    }
    if (kind === 'main-red-fix-held') {
      if (room.red) return false;
      room.runs++;
      const name = 'relay/test/held-' + room.runs + '.test.ts > breaks on main';
      add({ title: 'Flaky: ' + name, kind: 'flaky', body: 'It fails now and then on main.', proposal: { action: 'merge', ids: ['1'] }, heldByFault: true });
      room.red = { tests: { names: [name], files: [] }, url: 'https://github.com/o/r/actions/runs/' + (9000 + room.runs), at: new Date(clock.now()).toISOString(), workflow: 'CI', branch: 'main', rerunAt: clock.now(), refused: true, fix: null, idleSince: null };
      touchWaiters();
      return true;
    }
    if (kind === 'protected-file-pr') { const k = open.find((x) => !x.pr && !x.protectedFile); if (!k) return false; k.protectedFile = true; return true; }
    if (kind === 'dev-says-blocked') { const k = open.find((x) => x.devAlive && !x.pr && !x.blocked); if (!k) return false; k.blocked = true; return true; }
    if (kind === 'main-red-known-flaky') {
      if (room.red) return false;
      room.runs++;
      const name = 'relay/test/flaky-' + room.runs + '.test.ts > times out now and then';
      add({ title: 'Flaky: ' + name, kind: 'flaky', body: 'It fails now and then on main.' });
      room.red = { tests: { names: [name], files: [] }, url: 'https://github.com/o/r/actions/runs/' + (9000 + room.runs), at: new Date(clock.now()).toISOString(), workflow: 'CI', branch: 'main', rerunAt: clock.now(), fix: null, idleSince: null };
      touchWaiters();
      return true;
    }
    if (kind === 'triage-not-approved') {
      const idle = board.filter((t) => t.status === 'ready' && !hasTask(t));
      for (const t of idle) { t.status = 'triage'; t.approvedBy = null; }
      add({ status: 'triage', approvedBy: null, title: 'Idea in Triage' });
      return true;
    }
    if (kind === 'triage-mixed') {
      if (room.mixed) return false;
      const base = { status: 'triage', approvedBy: null };
      const free = [add({ ...base, title: 'Fix a typo in a message', kind: 'bug' }), add({ ...base, title: 'Tidy a log line', kind: 'chore' })];
      const held = [add({ ...base, title: 'A new view', kind: 'feature' }), add({ ...base, title: 'Reword the rules', kind: 'docs', body: 'Change CLAUDE.md so it says more.' })];
      room.mixed = { at: clock.now(), free: free.map((t) => t.id), held: held.map((t) => t.id) };
      room.activeAt = clock.now();
      return true;
    }
    if (kind === 'pm-never-answers') { const k = open.find((x) => !x.verdict && !x.proposal); if (!k) return false; k.proposal = { id: 'P' + room.runs++, at: clock.now() }; return true; }
    if (kind === 'relay-restarts') { if (room.downUntil > clock.now()) return false; room.downUntil = clock.now() + RESTART_MIN * MINUTE; return true; }
    if (kind === 'stop-hook-lost') {
      if (room.downUntil > clock.now()) return false;
      const k = open.find((x) => x.devAlive && !x.pr && !x.blocked && !x.stopLost);
      if (!k) return false;
      k.stopLost = true; k.screen = IDLE_SCREEN;
      room.downUntil = clock.now() + RESTART_MIN * MINUTE;
      return true;
    }
    if (kind === 'handed-ci-red' || kind === 'handed-ci-red-dev-ends' || kind === 'handed-uncommitted' || kind === 'handed-stalled-main' || kind === 'handed-update-stuck' || kind === 'handed-update-failed' || kind === 'handed-update-workflow' || kind === 'handed-main-kept-moving' || kind === 'handed-queue-removed' || kind === 'handed-merge-failed' || kind === 'handed-exhibit' || kind === 'handed-review-unlisted') {
      const k = open.find((x) => x.pr && !x.handed && !x.protectedFile && !x.behind && (!['handed-ci-red', 'handed-ci-red-dev-ends'].includes(kind) || x.devAlive));
      if (!k) return false;
      const endAt = clock.now() + (3 + Math.floor(rng() * 6)) * MINUTE, head = k.pr.headRefOid;
      const base = { kind, endAt, ended: false, held: 0, missed: 0, head };
      if (kind === 'handed-ci-red' || kind === 'handed-ci-red-dev-ends') { k.pr = { ...k.pr, statusCheckRollup: [{ name: 'pipeline', status: 'COMPLETED', conclusion: 'FAILURE' }] }; k.handed = { ...base, reason: 'ci-red', why: 'CI failed on the reviewed commit.' }; }
      if (kind === 'handed-uncommitted') k.handed = { ...base, reason: 'work-left-out', why: 'Its Dev stopped, but its checkout has uncommitted changes, so the PR does not hold all its work.', checkout: 'dirty' };
      if (kind === 'handed-stalled-main') k.handed = { ...base, reason: 'stalled', why: 'Nothing moved it for 30 minutes (Waiting: main is red (CI https://github.com/o/r/actions/runs/1)).', main: 'red' };
      if (kind.startsWith('handed-update-')) { k.pr = { ...k.pr, mergeStateStatus: 'BEHIND' }; k.handed = { ...base, reason: kind.replace('handed-', ''), why: 'GitHub did not update the PR with main.' }; }
      if (kind === 'handed-main-kept-moving') { k.pr = { ...k.pr, mergeStateStatus: 'DIRTY' }; k.handed = { ...base, reason: 'main-kept-moving', why: 'Main kept moving and the PR conflicted again each time.' }; }
      if (kind === 'handed-queue-removed' || kind === 'handed-merge-failed') { k.pr = { ...k.pr, statusCheckRollup: [{ name: 'pipeline', status: 'COMPLETED', conclusion: 'FAILURE' }] }; k.handed = { ...base, reason: kind === 'handed-merge-failed' ? 'merge-failed' : 'queue-removed-twice', why: 'The merge did not land.' }; }
      if (kind === 'handed-exhibit') k.handed = { ...base, reason: 'exhibit', why: 'Exhibit says needs_person at the head.', exhibit: { verdict: 'needs_person', commit: head } };
      if (kind === 'handed-review-unlisted') k.handed = { ...base, reason: 'review-unlisted', why: 'The review the room posted was not listed by comment checks that worked.', review: null };
      moved(k);
      return true;
    }
    if (kind === 'push-refused') { room.refusedUntil = clock.now() + REFUSED_MIN * MINUTE; return true; }
    if (kind === 'pr-behind-main') { const k = open.find((x) => x.pr && !x.behind && !x.handed); if (!k) return false; k.behind = 3 + Math.floor(rng() * 25); k.pr = { ...k.pr, mergeStateStatus: 'BEHIND' }; return true; }
    return false;
  }

  function watchRed(now) {
    const red = room.red;
    if (!red) return;
    if (!red.fix) {
      const known = mainRed.fixOf(board, red, rules.canStart ? (t) => hasTask(t) || rules.canStart(t, board, now) : undefined);
      if (known) red.fix = known.id;
      else if (red.refused || mainRed.rerunStale(red, now)) {
        const held = mainRed.fixOf(board, red);
        const f = mainRed.filing(held ? { ...red, replaces: held.id } : red, false);
        red.fix = add({ title: f.title, body: f.text, kind: f.kind, priority: f.priority }).id;
        touchWaiters();
      }
    }
    if (!red.fix) return;
    const fixTask = taskOf(red.fix);
    if (fixTask) red.idleSince = null; else if (!red.idleSince) red.idleSince = now;
  }

  function start(now) {
    if (rules.approve) for (const t of rules.approve(board.filter(allowedBy), APPROVE)) { t.status = 'ready'; t.approvedBy = 'you'; t.approvedVia = 'auto'; }
    const only = room.only;
    const fixing = room.red ? rules.fixTicket(board, hasTask, only, fixes) : null;
    const next = fixing || rules.nextTicket(board, hasTask, only, undefined, now);
    if (!next) return;
    next.status = 'started';
    tasks.push({ ticket: next.id, open: true, devAlive: true, turns: 0, turnAt: now, startedAt: now, swarm: false, work: stallFix && fixing ? Infinity : 4 + Math.floor(rng() * 4), pr: null, verdictAt: 0, verdict: null, protectedFile: false, waitsMain: false, person: false, blocked: false, stopLost: false, screen: '', proposal: null, behind: 0, updates: 0 });
  }

  function swarm(now) {
    const red = room.red;
    if (!rules.swarm || !red || !red.fix) return;
    const group = tasks.filter((k) => k.ticket === red.fix);
    const first = group.find((k) => !k.swarm);
    if (!first || !first.open) return;
    for (let i = 0; i < rules.swarm.due({ now, startedAt: first.startedAt, have: group.length }); i++) tasks.push({ ...first, open: true, devAlive: true, turns: 0, turnAt: now, startedAt: now, swarm: true, work: 4 + Math.floor(rng() * 4), pr: null, verdictAt: 0, verdict: null, waitsMain: false, updates: 0, handed: null });
  }

  function lookAtHanded(now) {
    for (const k of tasks.filter((x) => x.open && x.handed)) {
      const h = k.handed;
      if (!h.ended && now >= h.endAt) {
        h.ended = true;
        if (h.kind === 'handed-ci-red') { const same = rng() < 0.3, ok = rng() < 0.5; k.pr = { ...k.pr, headRefOid: same ? h.head : h.head + 'n', statusCheckRollup: same || ok ? green(now) : [] }; }
        if (h.kind === 'handed-ci-red-dev-ends') k.devAlive = false;
        if (h.kind === 'handed-uncommitted') h.checkout = 'clean';
        if (h.kind === 'handed-exhibit') h.exhibit = { verdict: 'meets_policy', commit: h.head };
        if (h.kind === 'handed-review-unlisted') h.review = 'merge';
        if (h.kind === 'handed-stalled-main') h.main = 'green';
        if (h.kind === 'handed-main-kept-moving') k.pr = { ...k.pr, mergeStateStatus: 'CLEAN' };
        if (h.kind === 'handed-queue-removed' || h.kind === 'handed-merge-failed') k.pr = { ...k.pr, headRefOid: h.head + 'n', mergeStateStatus: 'CLEAN', statusCheckRollup: rng() < 0.5 ? green(now) : [] };
        if (h.kind.startsWith('handed-update-')) k.pr = { ...k.pr, headRefOid: h.head + 'n', mergeStateStatus: 'CLEAN' };
      }
      const why = rules.handedStillHolds ? rules.handedStillHolds({ reason: h.reason, head: h.head, pr: { ...k.pr, url: 'https://github.com/o/r/pull/' + k.ticket }, devRunning: k.devAlive, review: h.review || null, why: h.why, main: h.main || null, checkout: h.checkout || null, exhibit: h.exhibit || null }) : null;
      if (why) {
        if (!h.ended) earlyRelease.add(k.ticket);
        k.handed = null; k.pr = { ...k.pr, statusCheckRollup: green(now) }; k.verdict = null; k.verdictAt = now + 2 * MINUTE; moved(k);
      } else if (h.ended) h.missed++;
      else h.held++;
    }
  }

  function quietStep(now, needs) {
    const open = tasks.filter((k) => k.open);
    if (open.length) room.activeAt = now;
    if (!room.mixed || !rules.quiet) return;
    const q = rules.quiet;
    const next = rules.nextTicket(board, hasTask, room.only, undefined, now);
    const prs = open.filter((k) => k.pr).map((k) => ({ ticket: k.ticket, pr: 'https://github.com/o/r/pull/' + k.ticket }));
    const held = q.heldOf(board, hasTask, room.only, q.waitsWhy, q.allowed);
    const plan = q.planOf({ now, on: true, paused: false, limitReached: false, ready: next ? [next.id] : [], prs, held, building: open.some((k) => !k.pr), activeAt: room.activeAt, mergedAt: 0, quietMs: QUIET_MS, idle: 'nothing to start', track: room.quietTrack, canPush: true });
    room.quietTrack = plan.track;
    if (!plan.item) return;
    if (!room.quietLines.includes(plan.item.line)) room.quietLines.push(plan.item.line);
    needs.push({ id: plan.item.id, severity: 'high', line: plan.item.line, credit: 'quiet-room' });
  }

  function watchdog() {
    for (const k of tasks.filter((x) => x.open && x.stopLost)) if (rules.idleFound && rules.idleFound(k.screen)) { k.stopLost = false; k.devAlive = false; }
    for (const k of tasks.filter((x) => x.open && !x.devAlive && !x.pr)) {
      const step = devGone.step({ pr: false, commits: 0, dirty: false, restarts: [], fresh: fresh.get(k.ticket) || 0 });
      if (step.act === 'ready') { fresh.set(k.ticket, (fresh.get(k.ticket) || 0) + 1); k.open = false; board.find((t) => t.id === k.ticket).status = 'ready'; } else { k.devAlive = true; moved(k); }
    }
  }

  function work(now) {
    for (const k of tasks.filter((x) => x.open && x.devAlive && !x.stopLost && !x.pr && !x.blocked && now - x.turnAt >= TURN_EVERY)) {
      k.turns++; k.turnAt = now; moved(k);
      if (k.turns >= k.work) {
        k.pr = { state: 'OPEN', mergeStateStatus: 'CLEAN', headRefOid: 'h' + k.ticket, statusCheckRollup: green(now), files: k.protectedFile ? ['CLAUDE.md', 'relay/x.ts'] : ['relay/x.ts'] };
        k.verdictAt = now + 2 * MINUTE;
      }
    }
    const needs: any[] = [];
    for (const k of tasks.filter((x) => x.open && x.blocked)) needs.push({ id: 'blocked:' + k.ticket, severity: severityOf('question'), line: 'Answer the Dev of ' + k.ticket + ': it is blocked and waits on you.', credit: 'task:' + k.ticket });
    for (const k of tasks.filter((x) => x.open && x.pr)) {
      if (!k.open) continue;
      if (k.handed) { needs.push({ id: 'handed:' + k.ticket, severity: 'high', line: 'Handed over: ' + k.handed.why, credit: 'task:' + k.ticket }); continue; }
      if (!k.verdict && !k.proposal && now >= k.verdictAt) { k.verdict = { posted: true, kind: 'merge', commit: k.pr.headRefOid, gateOpen: false }; moved(k); }
      if (!k.verdict) continue;
      const step = rules.forPr(k.pr, k.pr.files, k.verdict, 1, 3, false, undefined, undefined, 'main', false);
      const ticket = board.find((t) => t.id === k.ticket);
      k.waitsMain = false;
      if (step.act === 'person') { needs.push({ id: 'pr:' + k.ticket, severity: 'high', line: step.why, credit: 'task:' + k.ticket }); continue; }
      if (step.act === 'update') {
        const stall = autopilot.updateStall({ waits: k.updates, cap: 20 });
        k.updates = stall.waits;
        if (stall.act === 'person') { needs.push({ id: 'update:' + k.ticket, severity: 'high', line: 'PR of ' + k.ticket + ' is behind main again and again.', credit: 'task:' + k.ticket }); continue; }
        k.behind--;
        k.pr = { ...k.pr, headRefOid: k.pr.headRefOid + 'u', mergeStateStatus: k.behind > 0 ? 'BEHIND' : 'CLEAN', statusCheckRollup: green(now) };
        k.verdict = null; k.verdictAt = now + 2 * MINUTE; moved(k);
        continue;
      }
      if (step.act !== 'merge') continue;
      const gate = mainRed.mergeGate(room.red, fixes(ticket), k.pr.statusCheckRollup);
      if (gate) { k.waitsMain = true; continue; }
      const fixed = fixes(ticket);
      k.open = false; ticket.status = 'done';
      if (fixed) {
        room.red = null;
        if (rules.swarm) for (const o of rules.swarm.losers(tasks.map((x, i) => ({ id: String(i), state: x.open ? 'building' : 'done', merged: x === k })).filter((x) => tasks[Number(x.id)].ticket === k.ticket))) { tasks[Number(o.id)].open = false; tasks[Number(o.id)].closedBySwarm = true; }
      }
      if (fixed) touchWaiters();
    }
    for (const k of tasks.filter((x) => x.open && x.proposal)) {
      for (const late of proposalWait.lateOf([{ id: k.proposal.id, title: 'Leave a part out', at: k.proposal.at, fromPr: 'https://github.com/o/r/pull/' + k.ticket }], now, LIMIT_MIN * MINUTE)) needs.push({ id: late.id, severity: severityOf('proposal-late'), line: late.line, credit: 'task:' + k.ticket });
    }
    quietStep(clock.now(), needs);
    return needs;
  }

  function track_(now) {
    const keys = new Set<string>();
    for (const k of tasks) if (k.open) keys.add('task:' + k.ticket);
    for (const t of board) if (t.status === 'ready' && !t.heldByFault && !hasTask(t) && (allowedBy(t) || fixes(t))) keys.add('ticket:' + t.id);
    for (const t of autoApprove.eligible(board.filter(allowedBy), APPROVE)) keys.add('ticket:' + t.id);
    for (const key of keys) if (!items.has(key)) items.set(key, { since: now, pushed: false });
    for (const key of [...items.keys()]) if (!keys.has(key)) items.delete(key);
  }

  function push(now, needs) {
    const red = room.red;
    if (red && red.fix && rules.unbuiltLine) {
      const line = rules.unbuiltLine(red, red.fix, now);
      if (line) needs.push({ id: 'main:' + red.url, severity: 'high', line: line.line, credit: 'ticket:' + red.fix });
    }
    const plan = alert.planOf({ items: needs, track, now, waitMs: ALERT_WAIT, leased: false });
    track = plan.track;
    for (const s of plan.send) {
      if (now < room.refusedUntil) { track = alert.retry(track, s.key, now, ALERT_WAIT); continue; }
      track = alert.sent(track, s.key, now, ALERT_WAIT);
      const credit = needs.find((n) => n.id === s.key).credit;
      if (!told.has(s.key)) { told.add(s.key); pushes.push({ at: now, key: credit, line: s.line }); }
      const it = items.get(credit);
      if (it) it.pushed = true;
      if (red && red.fix && credit === 'task:' + red.fix) for (const k of tasks) if (k.open && k.waitsMain) { const w = items.get('task:' + k.ticket); if (w) w.pushed = true; }
    }
  }

  function check(now) {
    const m = room.mixed;
    if (m) {
      const idle = !tasks.some((k) => k.open) && !rules.nextTicket(board, hasTask, room.only, undefined, now);
      room.quietSince = idle ? room.quietSince || now : 0;
      for (const id of m.free) {
        const t = board.find((x) => x.id === id);
        if (allowedBy(t) && now - m.at > FREE_MIN * MINUTE && t.approvedVia !== 'auto' && !violations.some((v) => v.item === 'unfreed:' + id)) violations.push({ item: 'unfreed:' + id, waited: Math.floor((now - m.at) / MINUTE), at: now });
      }
      for (const id of m.held) {
        const t = board.find((x) => x.id === id);
        const named = !allowedBy(t) || room.quietLines.some((l) => new RegExp('(^|\\D)' + id + ' \\(').test(l));
        if (room.quietSince && now - room.quietSince >= QUIET_NAMED_MIN * MINUTE && !named && !violations.some((v) => v.item === 'unnamed:' + id)) violations.push({ item: 'unnamed:' + id, waited: Math.floor((now - room.quietSince) / MINUTE), at: now });
      }
    }
    for (const k of tasks) if (k.open && k.handed && k.handed.missed > 0 && !violations.some((v) => v.item === 'stale-handover:' + k.ticket)) violations.push({ item: 'stale-handover:' + k.ticket, waited: 0, at: now });
    for (const ticket of earlyRelease) if (!violations.some((v) => v.item === 'early-release:' + ticket)) violations.push({ item: 'early-release:' + ticket, waited: 0, at: now });
    for (const [key, it] of items) {
      const waited = Math.floor((now - it.since) / MINUTE);
      if (!it.pushed && waited > LIMIT_MIN && !violations.some((v) => v.item === key)) violations.push({ item: key, waited, at: now });
    }
  }

  for (let minute = 1; minute <= minutes; minute++) {
    clock.advance(MINUTE);
    if (arrivals && minute % 25 === 0) add({ title: 'Ticket at ' + minute });
    const now = clock.now();
    track_(now);
    for (const f of [...pending]) if (f.at <= minute && inject(f.kind)) { pending.splice(pending.indexOf(f), 1); injected.push(f.kind); }
    const crashing = now === room.downUntil - RESTART_MIN * MINUTE;
    if (!crashing && now < room.downUntil) { check(now); continue; }
    watchRed(now);
    watchdog();
    start(now);
    swarm(now);
    if (minute % PASS_EVERY === 0 && now >= room.downUntil) lookAtHanded(now);
    if (now < room.downUntil) { check(now); continue; }
    const needs = work(now);
    track_(now);
    push(now, needs);
    check(now);
  }
  return { seed, faults: schedule, injected, pushes, violations, ok: violations.length === 0, board, tasks };
}

function describe(r) {
  if (r.ok) return 'seed ' + r.seed + ' ok';
  return 'seed ' + r.seed + ' broke the invariant. Faults: ' + (r.faults.map((f) => f.kind + ' at minute ' + f.at).join(', ') || 'none') + '. ' +
    r.violations.map((v) => /^(stale-handover|early-release):/.test(v.item) ? v.item.replace(/:.*/, '') === 'stale-handover' ? v.item + ': its hand-over reason ended and one pass did not bring it back' : v.item + ': a hand-over whose reason still holds was given back' : /^unfreed:/.test(v.item) ? v.item + ': a ticket the rule may approve was still in Triage ' + v.waited + ' minutes after it came' : /^unnamed:/.test(v.item) ? v.item + ': the room was quiet ' + v.waited + ' minutes and no quiet-room item names it with its cause' : v.item + ' waited ' + v.waited + ' minutes with no move and no push').join('; ') + '.';
}

function gapsCheck(broken, listed) {
  const known = Object.keys(listed);
  return { unlisted: broken.filter((k) => !known.includes(k)), fixed: known.filter((k) => !broken.includes(k)) };
}

export { gapsCheck, runRoom, describe, scheduleOf, realRules, before1909, before1925, before2044, before2060, before1968, before2116, before2361, before2187, FAULTS, LIMIT_MIN };
export type { Rules };
