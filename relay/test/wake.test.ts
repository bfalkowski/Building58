// Wake conditions of a parked ticket (relay/wake.ts): each of the four kinds, not met, met, a second read, and an unknown target.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import test from 'node:test';
import assert from 'node:assert';
import { wakeFrom, stateOf, itemsOf } from '../wake.ts';
const mainCi = require('../main-ci.ts');

const NOW = Date.parse('2026-06-15T12:00:00Z');
const PR = 'https://github.com/o/r/pull/7';
const parked = (wake, extra?) => ({ id: 'T-1', title: 'Wait', status: 'parked', parkedReason: 'waits on the release', wake, ...extra });
const facts = (answers) => ({ pr: (x) => answers['pr ' + x] ?? null, run: (x) => answers['run ' + x] ?? null, ticket: (x) => answers['ticket ' + x] ?? null });

for (const [kind, target, notMet, met] of [
  ['date', '2026-06-16', {}, null],
  ['pr', PR, { ['pr ' + PR]: 'not-met' }, { ['pr ' + PR]: 'met' }],
  ['run', '555', { 'run 555': 'not-met' }, { 'run 555': 'met' }],
  ['ticket', 'T-9', { 'ticket T-9': 'not-met' }, { 'ticket T-9': 'met' }]
] as any[]) {
  test('wake on a ' + kind + ': not met gives no item, met gives one, a second read gives no second', () => {
    const t = parked({ kind, target });
    assert.deepStrictEqual(itemsOf([t], facts(notMet), NOW), [], 'not met');
    if (kind === 'date') {
      const later = Date.parse('2026-06-16T00:00:00Z');
      const first = itemsOf([t], facts({}), later);
      assert.strictEqual(first.length, 1);
      assert.deepStrictEqual(itemsOf([t], facts({}), later + 3600000), first, 'the same item, so none is added');
      return;
    }
    const first = itemsOf([t], facts(met), NOW), second = itemsOf([t], facts(met), NOW + 60000);
    assert.strictEqual(first.length, 1);
    assert.strictEqual(first[0].ticket, 'T-1');
    assert.match(first[0].line, /waits on the release/);
    assert.deepStrictEqual(second, first, 'the same id, so a second read adds none');
    assert.strictEqual(t.status, 'parked', 'nothing moves the ticket');
  });
}

test('a date in the past gives one item', () => {
  assert.strictEqual(itemsOf([parked({ kind: 'date', target: '2020-01-01' })], facts({}), NOW).length, 1);
  assert.strictEqual(itemsOf([parked({ kind: 'date', target: '2026-06-15' })], facts({}), NOW).length, 1, 'today counts');
});

test('an unknown target is unknown and never met, while a ticket that is not parked or has no wake gives nothing', () => {
  for (const [kind, target] of [['pr', PR], ['run', '555'], ['ticket', 'T-404']]) {
    assert.strictEqual(stateOf({ kind, target }, facts({}), NOW), 'unknown', kind);
    assert.deepStrictEqual(itemsOf([parked({ kind, target })], facts({}), NOW), [], kind);
  }
  assert.strictEqual(stateOf({ kind: 'ticket', target: 'T-9' }, facts({ 'ticket T-9': 'met' }), NOW), 'met', 'control: a found one is met');
  assert.strictEqual(stateOf({ kind: 'pr', target: PR }, { pr: () => 'maybe' }, NOW), 'unknown', 'an answer that is not met or not-met');
  assert.strictEqual(stateOf({ kind: 'sleep', target: 'x' }, facts({}), NOW), 'unknown');
  const met = facts({ 'ticket T-9': 'met' });
  assert.deepStrictEqual(itemsOf([parked({ kind: 'ticket', target: 'T-9' }, { status: 'ready' })], met, NOW), []);
  assert.deepStrictEqual(itemsOf([parked(null)], met, NOW), []);
  assert.strictEqual(itemsOf([parked({ kind: 'ticket', target: 'T-9' })], met, NOW).length, 1, 'control');
});

test('wakeFrom takes a good condition, none, and refuses the rest', () => {
  assert.deepStrictEqual(wakeFrom({}), { wake: null });
  assert.deepStrictEqual(wakeFrom({ wake: { kind: 'date', target: '2030-01-31' } }), { wake: { kind: 'date', target: '2030-01-31' } });
  assert.deepStrictEqual(wakeFrom({ wake: { kind: 'pr', target: PR } }).wake, { kind: 'pr', target: PR });
  assert.deepStrictEqual(wakeFrom({ wake: { kind: 'run', target: 'https://github.com/o/r/actions/runs/555' } }).wake, { kind: 'run', target: '555' }, 'a run link keeps its number');
  assert.deepStrictEqual(wakeFrom({ wake: { kind: 'ticket', target: 'B58-12' } }).wake, { kind: 'ticket', target: 'B58-12' });
  for (const wake of [{ kind: 'date', target: '2030-02-31' }, { kind: 'date', target: 'soon' }, { kind: 'pr', target: 'pull 7' }, { kind: 'run', target: 'abc' }, { kind: 'ticket', target: 'a b' }, { kind: 'sleep', target: 'x' }, 'later', [1]]) {
    assert.strictEqual(wakeFrom({ wake }).error?.code, 'bad_wake', JSON.stringify(wake));
  }
});

test('the runs a base branch read showed: a passed run is met, a failed one is not met, one never seen is not found', () => {
  mainCi.remember([{ databaseId: 101, status: 'completed', conclusion: 'success' }, { databaseId: 102, status: 'completed', conclusion: 'failure' }, { databaseId: 103, status: 'in_progress', conclusion: '' }]);
  assert.strictEqual(mainCi.runOf('101'), 'met');
  assert.strictEqual(mainCi.runOf(102), 'not-met');
  assert.strictEqual(mainCi.runOf('103'), null, 'a run still going is not found yet');
  assert.strictEqual(mainCi.runOf('999'), null);
});
