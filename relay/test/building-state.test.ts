// The closed state summary (relay/building-state.ts): exactly seven keys, the worst severity, and no word of an item.
import test from 'node:test';
import assert from 'node:assert';
import { stateOf, FIELDS } from '../building-state.ts';

const base = { room: 'a'.repeat(32), now: Date.UTC(2027, 0, 2, 12, 0, 0), every: 60, up: true, items: [], label: '' };

test('beacon payload keys equal the fixed list and no other key', () => {
  const crowded = { ...base, extra: 'x', key: 'secret', items: [{ kind: 'question', title: 'T', repo: 'r', path: '/p', session: 's', extra: 1 }] };
  assert.deepStrictEqual(Object.keys(stateOf(crowded)), ['room', 'sent', 'every', 'up', 'needs', 'worst', 'label']);
  assert.deepStrictEqual(Object.keys(stateOf(base)), FIELDS);
  assert.notDeepStrictEqual(Object.keys({ ...stateOf(base), extra: 1 }), FIELDS, 'the comparison refuses an extra key');
});

test('beacon payload holds no item title, repo name, path or session name, given a room full of them', () => {
  const words = ['Secret ticket title', 'my-private-repo', '/home/person/code', 'Dev session Ada', 'sk-live-123', 'feature/branch-x'];
  const items = words.map((w, i) => ({ kind: ['question', 'merge', 'review', 'waiting', 'stuck', 'gone'][i], title: w, repo: w, path: w, session: w, who: w, pr: 'https://github.com/o/' + w + '/pull/1', text: w }));
  const text = JSON.stringify(stateOf({ ...base, items }));
  for (const w of words) assert.ok(!text.includes(w), w);
  assert.strictEqual(stateOf({ ...base, items }).needs, 6);
});

test('the worst severity is the highest among the items, and none for an empty list', () => {
  const worst = (kinds) => stateOf({ ...base, items: kinds.map((kind) => ({ kind })) }).worst;
  assert.strictEqual(worst([]), 'none');
  assert.strictEqual(worst(['claude']), 'low');
  assert.strictEqual(worst(['claude', 'question']), 'normal');
  assert.strictEqual(worst(['claude', 'question', 'relay']), 'high');
  assert.strictEqual(worst(['oom', 'claude']), 'high');
});

test('beacon label goes through oneLine and is cut at 40 characters', () => {
  const label = (v) => stateOf({ ...base, label: v }).label;
  assert.strictEqual(label('Home\nroom\t  one'), 'Home room one');
  assert.strictEqual(label('x'.repeat(100)), 'x'.repeat(40));
  assert.strictEqual(label('x'.repeat(40)), 'x'.repeat(40));
  assert.strictEqual(label(undefined), '');
  assert.strictEqual(label(7), '7');
});

test('the time is ISO UTC, every is a number, and up is true only for true', () => {
  const s = stateOf(base);
  assert.strictEqual(s.sent, '2027-01-02T12:00:00.000Z');
  assert.strictEqual(s.every, 60);
  assert.strictEqual(s.up, true);
  assert.strictEqual(stateOf({ ...base, up: false }).up, false);
  assert.strictEqual(stateOf({ ...base, up: 'yes' as any }).up, false);
});
