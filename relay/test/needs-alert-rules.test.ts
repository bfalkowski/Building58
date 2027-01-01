// The Needs you push rows (relay/needs-alert-rules.ts): each row pushes its case and refuses the near miss, and names a counted jam kind.
import test from 'node:test';
import assert from 'node:assert';
import { ROWS, rowOf, jamOf } from '../needs-alert-rules.ts';
import { severityOf } from '../needs-you-plan.ts';
import { planOf } from '../needs-alert-plan.ts';
import { JAM_KINDS } from '../metrics-plan.ts';

const item = (o?) => Object.assign({ id: 'x|1', kind: 'merge', severity: 'normal', task: null, line: 'l' }, o);
const row = (o?) => (rowOf(item(o)) || {} as any).id || null;

test('every row names a counted jam kind, the person, a wait and no PR', () => {
  for (const r of ROWS) {
    assert.ok(Object.hasOwn(JAM_KINDS, r.jam), r.id);
    assert.strictEqual(r.owner, 'person', r.id);
    assert.strictEqual(r.wait, r.id === 'autopilot-off' ? 'now' : 'needsAlertMinutes', r.id);
    assert.strictEqual(r.pr, 'none', r.id);
    assert.strictEqual(r.pushes, ['autopilot-off', 'main-fix-merge'].includes(r.id) ? 1 : 2, r.id);
  }
  assert.deepStrictEqual(ROWS.filter((r) => r.wait === 'now').map((r) => r.id), ['autopilot-off']);
  assert.strictEqual(jamOf('main-red'), 'main-red');
  assert.strictEqual(jamOf('nothing'), 'other');
});

test('main-red: a high main item is pushed by its own row, a normal one is not', () => {
  assert.strictEqual(row({ kind: 'main', severity: 'high' }), 'main-red');
  assert.strictEqual(row({ kind: 'main-fix', severity: 'high' }), 'main-red');
  assert.strictEqual(row({ kind: 'main', severity: 'normal' }), null);
});

test('high: any other high item is pushed, a normal or low one is not', () => {
  assert.strictEqual(row({ kind: 'oom', severity: 'high' }), 'high');
  assert.strictEqual(row({ kind: 'oom', severity: 'normal' }), null);
  assert.strictEqual(row({ kind: 'oom', severity: 'low' }), null);
});

test('dev-asks: a question of a task is pushed, a question of a seat with no task is not', () => {
  assert.strictEqual(row({ kind: 'question', task: 't1' }), 'dev-asks');
  assert.strictEqual(row({ kind: 'question', task: null }), null);
});

test('proposal-late: a late proposal is pushed, another normal item is not', () => {
  assert.strictEqual(row({ kind: 'proposal-late' }), 'proposal-late');
  assert.strictEqual(row({ kind: 'merge', task: 't1' }), null);
});

test('the plan sends the row of each push, twice at most', () => {
  const WAIT = 60000;
  const items = [item({ id: 'a', kind: 'main', severity: 'high' }), item({ id: 'b', kind: 'question', task: 't' }), item({ id: 'c' })];
  const p = planOf({ items, track: { a: { due: 0, sent: 1 }, b: { due: 0, sent: 2 }, c: { due: 0, sent: 0 } }, now: 5, waitMs: WAIT, leased: false });
  assert.deepStrictEqual(p.send.map((s: any) => [s.key, s.row]), [['a', 'main-red']]);
});

test('a folder left off main is pushed as a high item, and the plain behind-main item is not', () => {
  assert.strictEqual(row({ kind: 'folder-off', severity: severityOf('folder-off') }), 'high');
  assert.strictEqual(row({ kind: 'relay-behind', severity: severityOf('relay-behind') }), null);
});

test('main-fix-merge: a red main whose fix PR waits on the person is pushed once by its own row, a main-fix with no PR keeps the main-red row', () => {
  assert.strictEqual(row({ kind: 'main-fix', severity: 'high', pr: 'https://github.com/o/r/pull/2477' }), 'main-fix-merge');
  assert.strictEqual(row({ kind: 'main-fix', severity: 'high', pr: null }), 'main-red');
  assert.strictEqual(row({ kind: 'main-fix', severity: 'normal', pr: 'https://github.com/o/r/pull/2477' }), null);
});
