// The ticket the relay files for a rollback starts while Tickets at once is full; another Ready ticket does not.
import test from 'node:test';
import assert from 'node:assert';
import * as first from '../rollback-first-plan.ts';

const t = (o) => Object.assign({ id: '1', status: 'ready', kind: 'bug', title: 'x', body: '', repo: '/r', approvedBy: 'you', createdBy: 'you' }, o);
const jam = t({ id: '2470', kind: 'jam', priority: 'high', title: 'Main fails the relay\'s check at abc1234' });
const other = t({ id: '5' });
const ids = new Set(['2470']);

test('with the limit full the rollback jam ticket starts and another Ready ticket does not', () => {
  const all = [other, jam];
  const fix = first.fixOf(all, () => false, ids);
  assert.strictEqual(fix && fix.id, '2470');
  assert.strictEqual(first.startsFirst(3, 3, fix), true);
  assert.strictEqual(first.startsFirst(3, 3, first.fixOf([other], () => false, ids)), false);
  assert.strictEqual(first.startsFirst(2, 3, null), true);
});

test('it is not started twice, nor from Triage, nor when blocked or not approved', () => {
  assert.strictEqual(first.fixOf([jam], (x) => x.id === '2470', ids), null);
  assert.strictEqual(first.fixOf([Object.assign({}, jam, { status: 'triage' })], () => false, ids), null);
  assert.strictEqual(first.fixOf([Object.assign({}, jam, { approvedBy: 'pm' })], () => false, ids), null);
  assert.strictEqual(first.fixOf([jam], () => false, new Set()), null);
});
