// The start-check rule (relay/start-check-plan.ts): each case has one input it must refuse and one it must allow. The clock is the one the test hands in.
import test from 'node:test';
import assert from 'node:assert';
import { planOf, idleOf } from '../start-check-plan.ts';

const MIN = 60000;
const T0 = Date.UTC(2026, 11, 26, 9, 0);
const ID = { check: 'identity', why: 'git has no user.name and user.email' };
const REMOTE = { check: 'remote', why: 'git ls-remote origin failed: Permission denied' };
const at = (n) => T0 + n * MIN;

test('a checkout with no identity starts nothing and names it, and one with an identity starts', () => {
  const bad = planOf({ now: T0, repo: 'shop', failed: [ID], track: null });
  assert.strictEqual(bad.ok, false);
  assert.strictEqual(bad.items.length, 1);
  assert.strictEqual(bad.items[0].kind, 'start-check');
  assert.match(bad.items[0].line, /identity check failed in shop: git has no user\.name and user\.email.*since 2026-12-26 09:00 UTC/);
  const good = planOf({ now: T0, repo: 'shop', failed: [], track: null });
  assert.strictEqual(good.ok, true);
  assert.deepStrictEqual(good.items, []);
  assert.deepStrictEqual(good.jams, []);
});

test('a remote that refuses the credentials starts nothing and names the remote check, and one that answers starts', () => {
  const bad = planOf({ now: T0, repo: 'shop', failed: [REMOTE], track: null });
  assert.strictEqual(bad.ok, false);
  assert.match(bad.items[0].line, /remote check failed in shop.*Permission denied/);
  assert.strictEqual(planOf({ now: T0, repo: 'shop', failed: [], track: null }).ok, true);
});

test('two failed checks give one item each, with their own ids', () => {
  const both = planOf({ now: T0, repo: 'shop', failed: [ID, REMOTE], track: null });
  assert.deepStrictEqual(both.items.map((i) => i.id), ['start-check|shop|identity', 'start-check|shop|remote']);
  assert.strictEqual(both.jams.length, 2);
  assert.match(idleOf(both.items), /identity check failed.*remote check failed/);
});

test('one jam for a failure period, and the same item with its first time on the next look', () => {
  const first = planOf({ now: at(0), repo: 'shop', failed: [ID], track: null });
  assert.strictEqual(first.jams.length, 1);
  assert.match(first.jams[0].fix, /^start-check: Git identity check failed in shop/);
  assert.strictEqual(first.jams[0].since, T0);
  const again = planOf({ now: at(40), repo: 'shop', failed: [ID], track: first.track });
  assert.deepStrictEqual(again.jams, [], 'no second jam in the same period');
  assert.strictEqual(again.items[0].line, first.items[0].line, 'the failing-since time stays');
});

test('the item goes when the check passes, and a later failure is a new period with a new jam', () => {
  const first = planOf({ now: at(0), repo: 'shop', failed: [ID], track: null });
  const passed = planOf({ now: at(5), repo: 'shop', failed: [], track: first.track });
  assert.deepStrictEqual(passed.items, []);
  assert.deepStrictEqual(passed.track, {});
  const next = planOf({ now: at(90), repo: 'shop', failed: [ID], track: passed.track });
  assert.strictEqual(next.jams.length, 1);
  assert.strictEqual(next.jams[0].since, at(90));
});

test('a remote failure does not end the identity period, and an unknown check is ignored', () => {
  const first = planOf({ now: at(0), repo: 'shop', failed: [ID], track: null });
  const both = planOf({ now: at(1), repo: 'shop', failed: [ID, REMOTE, { check: 'other', why: 'x' }], track: first.track });
  assert.deepStrictEqual(both.jams.map((j) => j.check), ['remote']);
  assert.strictEqual(both.items.length, 2);
});
