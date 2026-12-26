// The fault test (relay/test/fault-room.ts): a fake room, a clock handed in, faults from a seeded list, and the invariant that
// each open task and approved Ready ticket moves or is named in one push within 30 minutes. Part 1 of ticket 1932.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import { runRoom, describe, gapsCheck, realRules, before1909, FAULTS, LIMIT_MIN } from './fault-room.ts';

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

test('each fault is really injected, with its effect', () => {
  for (const kind of FAULTS) {
    const r = runRoom({ seed: 3, faults: [{ kind, at: 10 }] });
    assert.deepStrictEqual(r.injected, [kind], kind + ' was not injected');
    assert.strictEqual(r.ok, true, describe(r));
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
