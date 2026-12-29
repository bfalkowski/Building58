// The fault test (relay/test/fault-room.ts): a fake room, a clock handed in, faults from a seeded list, and the invariant that
// each open task and approved Ready ticket moves or is named in one push within 30 minutes. Part 1 of ticket 1932, the other faults in part 2 (ticket 1947).
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import { runRoom, describe, gapsCheck, realRules, before1909, before1925, before2044, before2060, before1968, before2116, before2361, before2187, FAULTS, LIMIT_MIN } from './fault-room.ts';

const SEEDS = Math.max(1, Number(process.env.FAULT_SEEDS) || 20);
const seeds = Array.from({ length: SEEDS }, (_, i) => i + 1);
const gaps = JSON.parse(fs.readFileSync(new URL('./fault-gaps.json', import.meta.url), 'utf8'));
const TICKET = 'main red on an unknown test, only: focus, fix ticket without the focus label';

test('the 1909 deadlock: the code before the PR breaks the invariant, the code now does not', () => {
  const faults = [{ kind: 'main-red-unknown', at: 20 }];
  const before = runRoom({ seed: 1, rules: before1909, only: ['focus'], faults });
  assert.strictEqual(before.ok, false, TICKET);
  const fix = before.board.find((t) => t.kind === 'bug');
  assert.ok(fix, 'the relay filed a fix ticket');
  assert.ok(before.violations.some((v) => v.item === 'ticket:' + fix.id), describe(before));
  assert.match(describe(before), /seed 1 broke the invariant\. Faults: main-red-unknown at minute 20\. ticket:\d+ waited \d+ minutes/);
  assert.strictEqual(before.pushes.length, 0);
  const now = runRoom({ seed: 1, rules: realRules, only: ['focus'], faults });
  assert.strictEqual(now.ok, true, describe(now));
  assert.ok(now.tasks.some((k) => k.ticket === fix.id), 'the fix ticket started although the filter left it out');
});

test('main turns red on one test: the fault is injected, the relay files its fix and the invariant holds', () => {
  assert.ok(FAULTS.includes('main-red-one-test'));
  const r = runRoom({ seed: 3, faults: [{ kind: 'main-red-one-test', at: 10 }] });
  assert.deepStrictEqual(r.injected, ['main-red-one-test']);
  assert.ok(r.board.some((t) => t.kind === 'bug' && t.status === 'done' && /stuck-message/.test(t.title)), 'the fix ticket names the test and was built');
  assert.strictEqual(r.ok, true, describe(r));
});

test('each fault is really injected, with its effect', () => {
  for (const kind of FAULTS) {
    const r = runRoom({ seed: 3, faults: [{ kind, at: 10 }] });
    assert.deepStrictEqual(r.injected, [kind], kind + ' was not injected');
    assert.strictEqual(r.ok, !Object.hasOwn(gaps, kind), describe(r));
  }
  const ended = runRoom({ seed: 3, faults: [{ kind: 'dev-ends-no-pr', at: 10 }] });
  assert.ok(ended.tasks.some((k) => !k.devAlive || k.turns > 0), 'a Dev ended and the room went on');
  const filter = runRoom({ seed: 3, faults: [{ kind: 'filter-excludes-all', at: 10 }] });
  assert.ok(filter.board.some((t) => t.status === 'ready'), 'the filter left a ticket unstarted');
  const red = runRoom({ seed: 3, faults: [{ kind: 'main-red-unknown', at: 10 }] });
  assert.ok(red.board.some((t) => t.kind === 'bug' && t.status === 'done'), 'the relay filed a fix ticket and it was built');
  const locked = runRoom({ seed: 3, faults: [{ kind: 'protected-file-pr', at: 10 }] });
  assert.strictEqual(locked.pushes.length, 1);
  assert.match(locked.pushes[0].line, /CLAUDE\.md/);
});

test('a run with no fault passes with no push, and a fault the room cannot answer is caught', () => {
  for (const seed of seeds) {
    const r = runRoom({ seed, kinds: [] });
    assert.strictEqual(r.ok, true, describe(r));
    assert.deepStrictEqual(r.pushes, []);
    assert.deepStrictEqual(r.injected, []);
  }
  const silent = { ...realRules, fixTicket: () => null, unbuiltLine: null };
  const r = runRoom({ seed: 2, rules: silent, only: ['focus'], faults: [{ kind: 'main-red-unknown', at: 10 }] });
  assert.strictEqual(r.ok, false);
  assert.ok(r.violations[0].waited > LIMIT_MIN);
});

test('every seed keeps the invariant, or its fault is in the known-gaps file', () => {
  for (const seed of seeds) {
    const r = runRoom({ seed });
    const broken = r.faults.filter((f) => r.violations.length && Object.hasOwn(gaps, f.kind));
    if (!r.ok && broken.length === 0) assert.fail(describe(r));
  }
});

test('the known-gaps file lists exactly the fault kinds that break, each with its ticket', () => {
  for (const [kind, ticket] of Object.entries(gaps)) {
    assert.ok(FAULTS.includes(kind), kind + ' is not a fault kind');
    assert.match(String(ticket), /^\d+$/);
  }
  const broken = FAULTS.filter((kind) => seeds.some((seed) => !runRoom({ seed, kinds: [kind] }).ok));
  const { unlisted, fixed } = gapsCheck(broken, gaps);
  assert.deepStrictEqual(unlisted, [], 'a fault breaks the room and is not listed: ' + unlisted.join(', '));
  assert.deepStrictEqual(fixed, [], 'a listed gap no longer breaks, remove it: ' + fixed.join(', '));
});

test('gapsCheck fails a gap that is fixed but listed, and a break that is not listed', () => {
  assert.deepStrictEqual(gapsCheck(['a'], { a: '1' }), { unlisted: [], fixed: [] });
  assert.deepStrictEqual(gapsCheck([], { a: '1' }), { unlisted: [], fixed: ['a'] });
  assert.deepStrictEqual(gapsCheck(['b'], { a: '1' }), { unlisted: ['b'], fixed: ['a'] });
});

const run = (kind, extra = {}) => runRoom({ seed: 3, faults: [{ kind, at: 10 }], ...extra });

test('the other faults are really injected, each with its effect', () => {
  for (const kind of ['dev-says-blocked', 'main-red-known-flaky', 'triage-not-approved', 'pm-never-answers', 'relay-restarts', 'push-refused', 'pr-behind-main']) {
    assert.ok(FAULTS.includes(kind), kind + ' is a fault kind');
    assert.deepStrictEqual(run(kind).injected, [kind], kind + ' was not injected');
  }
  assert.ok(run('dev-says-blocked').tasks.some((k) => k.blocked), 'a Dev is blocked');
  assert.ok(run('pm-never-answers').tasks.some((k) => k.proposal), 'a proposal waits');
  const flaky = run('main-red-known-flaky');
  const ticket = flaky.board.find((t) => t.kind === 'flaky');
  assert.ok(ticket && ticket.status === 'done', 'the flaky ticket that names the test was the fix and it was built');
  assert.ok(!flaky.board.some((t) => t.kind === 'bug'), 'the relay filed no second ticket for a test a flaky ticket names');
  const triage = run('triage-not-approved');
  assert.ok(triage.board.some((t) => t.approvedVia === 'auto'), 'Triage tickets were approved by the rule of 1925');
  assert.ok(triage.board.filter((t) => t.status === 'triage').length === 0, 'none still waits in Triage');
  const behind = run('pr-behind-main');
  assert.ok(behind.tasks.some((k) => k.updates > 0), 'a PR was updated with main more than once');
  assert.ok(behind.board.some((t) => t.status === 'done'), 'it merged in the end');
});

test('the faults the room handles keep the invariant on every seed, and their pushes go out once', () => {
  for (const kind of ['main-red-known-flaky', 'triage-not-approved', 'relay-restarts', 'push-refused', 'pr-behind-main']) {
    for (const seed of seeds) {
      const r = runRoom({ seed, kinds: [kind] });
      assert.strictEqual(r.ok, true, describe(r));
      assert.strictEqual(new Set(r.pushes.map((p) => p.key + p.line)).size, r.pushes.length, 'a push went twice after ' + kind);
    }
  }
});

test('Triage that the relay does not approve breaks the invariant, and the failure names the seed, the faults and the item', () => {
  const r = runRoom({ seed: 1, rules: before1925, faults: [{ kind: 'triage-not-approved', at: 20 }] });
  assert.strictEqual(r.ok, false);
  assert.match(describe(r), /seed 1 broke the invariant\. Faults: triage-not-approved at minute 20\. ticket:\d+ waited \d+ minutes/);
  assert.strictEqual(runRoom({ seed: 1, faults: [{ kind: 'triage-not-approved', at: 20 }] }).ok, true);
});

test('a PR that stays behind main goes to the person with a push at the cap, and a refused push goes again', () => {
  const capped = seeds.map((seed) => runRoom({ seed, faults: [{ kind: 'pr-behind-main', at: 10 }], tickets: 1 })).filter((r) => r.tasks.some((k) => k.updates >= 20));
  assert.ok(capped.length > 0, 'some seed keeps a PR behind main past the cap');
  for (const r of capped) {
    assert.ok(r.ok, describe(r));
    assert.ok(r.pushes.some((p) => /behind main again and again/.test(p.line)), 'the person was pushed');
  }
  const locked = { kind: 'protected-file-pr', at: 10 };
  const clear = runRoom({ seed: 5, faults: [locked] });
  const refused = runRoom({ seed: 5, faults: [locked, { kind: 'push-refused', at: 40 }] });
  assert.ok(refused.ok, describe(refused));
  assert.strictEqual(refused.pushes.length, 1);
  assert.ok(refused.pushes[0].at > clear.pushes[0].at, 'the refused push went later, after the wait');
});

test('the blocked Dev and the PM that never answers break the invariant today, with the item named', () => {
  for (const kind of ['dev-says-blocked', 'pm-never-answers']) {
    const r = run(kind);
    assert.strictEqual(r.ok, false, kind);
    assert.match(describe(r), new RegExp('Faults: ' + kind + ' at minute 10\\. task:\\d+ waited \\d+ minutes'));
    assert.strictEqual(r.pushes.length, 0);
    assert.ok(Object.hasOwn(gaps, kind), kind + ' is listed');
  }
});

test('2044: main stays red 30 minutes with its first Dev stalled, a second and a third start, the first PR to merge wins and the rest close', () => {
  const faults = [{ kind: 'main-red-one-test', at: 10 }];
  const before = runRoom({ seed: 3, rules: before2044, faults, stallFix: true, minutes: 240 });
  const fix = before.board.find((t) => t.kind === 'bug' && /stuck-message/.test(t.title));
  assert.ok(fix, 'the relay filed the fix ticket');
  assert.strictEqual(before.tasks.filter((k) => k.ticket === fix.id).length, 1, 'no swarm before the change');
  assert.notStrictEqual(fix.status, 'done', 'the stalled Dev never fixes it');
  const now = runRoom({ seed: 3, rules: realRules, faults, stallFix: true, minutes: 240 });
  const group = now.tasks.filter((k) => k.ticket === fix.id);
  assert.strictEqual(group.length, 3, 'the first Dev and two more');
  assert.deepStrictEqual(group.map((k) => k.swarm), [false, true, true]);
  assert.ok(group.every((k) => k.startedAt === group[0].startedAt || k.startedAt - group[0].startedAt >= 30 * 60000), 'the extra Devs start 30 minutes on or later');
  assert.strictEqual(now.board.find((t) => t.id === fix.id).status, 'done');
  assert.strictEqual(group.filter((k) => k.closedBySwarm).length, 2, 'the first Dev and the other extra Dev are closed when one PR merges');
  assert.strictEqual(group.filter((k) => k.open).length, 0);
  assert.strictEqual(now.ok, true, describe(now));
});

test('2060: main is red, the rerun is refused and the only ticket that names the test is held back by a proposal: the room starts a fix inside 5 minutes', () => {
  const faults = [{ kind: 'main-red-fix-held', at: 10 }];
  const fixTask = (r) => r.tasks.find((k) => r.board.find((t) => t.id === k.ticket && /held-1\.test\.ts/.test(t.title) && t.kind !== 'flaky'));
  const before = runRoom({ seed: 3, rules: before2060, faults, minutes: 240 });
  assert.strictEqual(fixTask(before), undefined, 'before the change no fix ever starts');
  const now = runRoom({ seed: 3, rules: realRules, faults, minutes: 240 });
  const task = fixTask(now);
  assert.ok(task, 'the relay filed its own fix and started it');
  assert.ok(task.startedAt - Date.parse('2026-12-25T00:10:00Z') <= 5 * 60000, 'inside 5 minutes of the red');
  assert.strictEqual(now.board.find((t) => /held-1\.test\.ts/.test(t.title) && t.kind === 'flaky').status, 'ready', 'the held ticket stays held');
  assert.strictEqual(now.ok, true, describe(now));
});

test('1968: a Stop hook lost while the relay restarts is injected, the code before the fix breaks the invariant with the seed and the item, the code now does not', () => {
  const faults = [{ kind: 'stop-hook-lost', at: 10 }];
  assert.ok(FAULTS.includes('stop-hook-lost'));
  const now = runRoom({ seed: 3, faults });
  assert.deepStrictEqual(now.injected, ['stop-hook-lost']);
  assert.ok(now.tasks.some((k) => !k.stopLost && !k.devAlive || k.turns > 0), 'the idle Dev was found and the room went on');
  assert.strictEqual(now.tasks.filter((k) => k.stopLost).length, 0, 'no task is left shown as working');
  assert.strictEqual(now.ok, true, describe(now));
  const before = runRoom({ seed: 3, rules: before1968, faults });
  assert.strictEqual(before.ok, false);
  assert.ok(before.tasks.some((k) => k.stopLost), 'the lost Stop is never noticed');
  assert.match(describe(before), /seed 3 broke the invariant\. Faults: stop-hook-lost at minute 10\. task:\d+ waited \d+ minutes with no move and no push/);
  assert.strictEqual(before.pushes.length, 0);
  assert.ok(!Object.hasOwn(gaps, 'stop-hook-lost'), 'handled, so not a known gap');
});

test('a lost Stop keeps the invariant on every seed, and a busy screen is not taken for idle', () => {
  for (const seed of seeds) {
    const r = runRoom({ seed, kinds: ['stop-hook-lost'] });
    assert.strictEqual(r.ok, true, describe(r));
  }
  const busy = { ...realRules, idleFound: () => false };
  assert.strictEqual(runRoom({ seed: 3, rules: busy, faults: [{ kind: 'stop-hook-lost', at: 10 }] }).ok, false);
});

test('2102: a task waits on a red main whose fix PR waits for the person: the push for the fix tells the person, and the invariant holds', () => {
  const faults = [{ kind: 'main-red-known-flaky', at: 24 }, { kind: 'protected-file-pr', at: 31 }];
  const r = runRoom({ seed: 152, faults });
  assert.strictEqual(r.ok, true, describe(r));
  assert.ok(r.pushes.some((p) => p.key === 'task:103' && /CLAUDE\.md/.test(p.line)));
});

const HANDED = ['handed-ci-red', 'handed-ci-red-dev-ends', 'handed-uncommitted', 'handed-stalled-main', 'handed-update-stuck', 'handed-update-failed', 'handed-update-workflow', 'handed-main-kept-moving', 'handed-queue-removed', 'handed-merge-failed', 'handed-exhibit', 'handed-review-unlisted'];
test('2116: a task handed over for a reason that then ends is back in review within one pass, on every seed', () => {
  for (const kind of HANDED) {
    assert.ok(FAULTS.includes(kind), kind);
    assert.ok(!Object.hasOwn(gaps, kind), kind + ' is handled, so not a known gap');
    for (const seed of seeds) {
      const r = runRoom({ seed, faults: [{ kind, at: 10 }] });
      assert.deepStrictEqual(r.injected, [kind], kind + ' seed ' + seed);
      assert.strictEqual(r.ok, true, describe(r));
      assert.ok(r.tasks.every((k) => !k.handed), 'back before the end: ' + kind + ' seed ' + seed);
    }
  }
});

test('2116: the code before the change leaves the task handed over, so the invariant breaks and names the item', () => {
  for (const kind of HANDED) {
    const r = runRoom({ seed: 3, rules: before2116, faults: [{ kind, at: 10 }] });
    assert.strictEqual(r.ok, false, kind);
    assert.match(describe(r), new RegExp('seed 3 broke the invariant\\. Faults: ' + kind + ' at minute 10\\. stale-handover:\\d+: its hand-over reason ended and one pass did not bring it back'));
  }
});

test('2361: the rules from before the change leave a red-CI task handed over after its Dev ended, so the invariant breaks, and the new rules pass every seed', () => {
  const r = runRoom({ seed: 3, rules: before2361, faults: [{ kind: 'handed-ci-red-dev-ends', at: 10 }] });
  assert.strictEqual(r.ok, false);
  assert.match(describe(r), /stale-handover:\d+: its hand-over reason ended and one pass did not bring it back/);
  for (const kind of ['handed-ci-red', 'handed-uncommitted']) assert.strictEqual(runRoom({ seed: 3, rules: before2361, faults: [{ kind, at: 10 }] }).ok, true, kind + ' is not changed');
});

test('2116: a hand-over whose reason still holds stays, and a rule that gives it back early breaks the invariant', () => {
  const eager = { ...realRules, handedStillHolds: () => 'always' };
  for (const kind of HANDED) {
    const r = runRoom({ seed: 3, rules: eager, faults: [{ kind, at: 10 }] });
    assert.strictEqual(r.ok, false, kind);
    assert.match(describe(r), /early-release:\d+: a hand-over whose reason still holds was given back/);
    const kept = seeds.map((seed) => runRoom({ seed, rules: { ...realRules, handedStillHolds: (a) => (realRules.handedStillHolds as Function)({ ...a, pr: { ...a.pr, state: 'CLOSED' } }) }, faults: [{ kind, at: 10 }] }));
    assert.ok(kept.every((r2) => r2.tasks.some((k) => k.handed)), kind + ': a reason that does not end keeps the task handed');
  }
});

test('mixed Triage: the tickets a rule may approve are Ready within 10 minutes and the quiet-room item names the rest with their cause', () => {
  const faults = [{ kind: 'triage-mixed', at: 5 }];
  const room = { seed: 3, faults, tickets: 0, arrivals: false, minutes: 200 };
  const now = runRoom(room);
  assert.deepStrictEqual(now.injected, ['triage-mixed']);
  const free = now.board.filter((t) => ['Fix a typo in a message', 'Tidy a log line'].includes(t.title));
  const held = now.board.filter((t) => ['A new view', 'Reword the rules'].includes(t.title));
  assert.strictEqual(free.length, 2);
  assert.ok(free.every((t) => t.approvedVia === 'auto' && t.status !== 'triage'), 'both were approved by the rule');
  assert.ok(held.every((t) => t.status === 'triage'), 'the others stay in Triage');
  assert.strictEqual(now.ok, true, describe(now));
  assert.ok(now.pushes.some((p) => held.every((t) => p.line.includes(t.id + ' (In Triage)'))), 'the push names each held ticket with its cause');

  const noRule = runRoom({ ...room, rules: before1925 });
  assert.ok(noRule.violations.some((v) => v.item.startsWith('unfreed:')), 'without the rule the first tickets stay in Triage');
  assert.match(describe(noRule), /unfreed:\d+: a ticket the rule may approve was still in Triage/);
  const noNaming = runRoom({ ...room, rules: before2187 });
  assert.deepStrictEqual(noNaming.violations.map((v) => v.item.replace(/\d+/, '')), ['unnamed:', 'unnamed:']);
  assert.match(describe(noNaming), /no quiet-room item names it with its cause/);
});
