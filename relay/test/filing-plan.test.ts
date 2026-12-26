// relay/filing-plan.ts: a second ticket from one task and a close duplicate become notes, a different ticket is filed.
import test from 'node:test';
import assert from 'node:assert';
import { plan, labelOf, closeTo, filesOf } from '../filing-plan.ts';

const open = [{ id: 'T-1', status: 'triage', repo: '/r', title: 'Count every ticket a session files in relay/metrics-plan.ts', body: '' }];
const mine = (title, body = '') => ({ title, body, repo: '/r' });

test('a second ticket from one task is a note on the first, and a different task or a rejected first is filed', () => {
  const filed = [{ id: 'T-5', status: 'triage', fromTask: 'task a1' }];
  assert.deepStrictEqual(plan({ source: 'dev', taskKey: 'task a1', filed, open: [], ticket: mine('Unrelated thing') }), { do: 'note', ticket: 'T-5', why: 'same-task' });
  assert.deepStrictEqual(plan({ source: 'dev', taskKey: 'task b2', filed, open: [], ticket: mine('Unrelated thing') }), { do: 'file' });
  assert.deepStrictEqual(plan({ source: 'dev', taskKey: 'task a1', filed: [{ ...filed[0], status: 'rejected' }], open: [], ticket: mine('Unrelated thing') }), { do: 'file' });
});

test('a close duplicate of an open ticket is a note, and a different ticket, a done one or another repo is filed', () => {
  const dup = mine('Count every ticket a session files', 'See relay/metrics-plan.ts');
  assert.deepStrictEqual(plan({ source: 'reviewer', taskKey: null, filed: [], open, ticket: dup }), { do: 'note', ticket: 'T-1', why: 'close-match' });
  assert.deepStrictEqual(plan({ source: 'reviewer', taskKey: null, filed: [], open, ticket: mine('Radio clips are loud at high volume') }), { do: 'file' });
  assert.deepStrictEqual(plan({ source: 'dev', taskKey: null, filed: [], open: [{ ...open[0], status: 'done' }], ticket: dup }), { do: 'file' });
  assert.deepStrictEqual(plan({ source: 'dev', taskKey: null, filed: [], open: [{ ...open[0], repo: '/other' }], ticket: dup }), { do: 'file' });
});

test('the same file with a half-close title matches, and the same file alone does not', () => {
  const t = (title) => ({ title, body: 'In relay/metrics-plan.ts', repo: '/r' });
  const base = { title: 'Show new tickets per merged PR', body: 'In relay/metrics-plan.ts' };
  assert.notStrictEqual(closeTo(t('Show new tickets by role'), base), null);
  assert.strictEqual(closeTo(t('Rename the idle flag'), base), null);
  assert.deepStrictEqual([...filesOf('Edit ./relay/Foo.ts and docs/x.md, not v1.2')].sort(), ['docs/x.md', 'relay/foo.ts']);
});

test('the person, the PM, the Lead and the relay are never turned into a note', () => {
  const dup = mine('Count every ticket a session files', 'relay/metrics-plan.ts');
  for (const source of [null, 'pm', 'lead', 'relay', 'coo', 'security']) assert.deepStrictEqual(plan({ source, taskKey: 'task a1', filed: [{ id: 'T-5', status: 'triage', fromTask: 'task a1' }], open, ticket: dup }), { do: 'file' }, String(source));
  assert.deepStrictEqual(plan({ source: 'manager', taskKey: null, filed: [], open, ticket: dup }), { do: 'note', ticket: 'T-1', why: 'close-match' });
});

test('only dev, reviewer, pm and manager get a source label', () => {
  assert.deepStrictEqual(['dev', 'reviewer', 'pm', 'manager', 'lead', 'relay', null].map(labelOf), ['dev', 'reviewer', 'pm', 'manager', null, null, null]);
});

test('a ticket the red-main rule approves is filed even as a second ticket or a duplicate, and the same ticket otherwise is a note', () => {
  const filed = [{ id: 'T-5', status: 'triage', fromTask: 'task a1' }];
  const dup = mine('Count every ticket a session files', 'relay/metrics-plan.ts');
  assert.deepStrictEqual(plan({ source: 'dev', redMain: true, taskKey: 'task a1', filed, open, ticket: dup }), { do: 'file' });
  assert.deepStrictEqual(plan({ source: 'dev', redMain: false, taskKey: 'task a1', filed, open, ticket: dup }), { do: 'note', ticket: 'T-5', why: 'same-task' });
});

test('a rejected first ticket frees the task, and a session with no task has no same-task rule', () => {
  const rejected = [{ id: 'T-5', status: 'rejected', fromTask: 'task a1' }];
  const other = mine('Lobby plant needs water on Fridays');
  assert.deepStrictEqual(plan({ source: 'dev', taskKey: 'task a1', filed: rejected, open: [], ticket: other }), { do: 'file' });
  const live = [{ id: 'T-6', status: 'triage', fromTask: 'task a1' }];
  assert.deepStrictEqual(plan({ source: 'dev', taskKey: null, filed: live, open: [], ticket: other }), { do: 'file' });
  assert.deepStrictEqual(plan({ source: 'dev', taskKey: 'task a1', filed: live, open: [], ticket: other }), { do: 'note', ticket: 'T-6', why: 'same-task' });
});
