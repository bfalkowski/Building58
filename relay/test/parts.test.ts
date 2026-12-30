// A ticket whose merged PR says "part N of M" does not close until the later parts are tickets.
import test from 'node:test';
import assert from 'node:assert';
import { needsItems, partOf, laterOf, owed, prText } from '../parts.ts';

const t = (id, status, blockedBy?) => ({ id, status, blockedBy: blockedBy || [] });

test('partOf reads "part N of M" from a title or a body', () => {
  assert.deepStrictEqual(partOf('899: Do it, part 1 of 3'), { n: 1, of: 3 });
  assert.deepStrictEqual(partOf('This is Part 2 of 4.'), { n: 2, of: 4 });
  assert.strictEqual(partOf('899: Do it, part 1'), null);
  assert.strictEqual(partOf('part 3 of 3'), null);
  assert.strictEqual(partOf(''), null);
});

test('laterOf counts the open and done tickets that wait on it, one after the other', () => {
  const all = [t('A', 'started'), t('B', 'ready', ['A']), t('C', 'triage', ['B']), { ...t('D', 'rejected', ['A']), closedAs: 'closed' }, t('E', 'ready')];
  assert.strictEqual(laterOf(all[0], all), 2);
});

test('part 1 of 3 with no later ticket stays open and says how many are missing', () => {
  const all = [t('A', 'started')];
  const line = owed(all[0], all, 'x: part 1 of 3');
  assert.match(line, /2 of the 2 later parts are not on the Board/);
});

test('part 1 of 3 with one later ticket still owes one', () => {
  const all = [t('A', 'started'), t('B', 'ready', ['A'])];
  assert.match(owed(all[0], all, 'part 1 of 3'), /1 of the 2 later parts is not on the Board/);
});

test('part 1 of 3 with both later tickets closes', () => {
  const all = [t('A', 'started'), t('B', 'ready', ['A']), t('C', 'ready', ['B'])];
  assert.strictEqual(owed(all[0], all, 'part 1 of 3'), null);
});

test('a PR that is not a part closes as before', () => {
  assert.strictEqual(owed(t('A', 'started'), [], 'Does it all.'), null);
});

test('prText keeps only the part a PR states of itself', () => {
  assert.strictEqual(prText({ title: 'a', body: 'b\nc' }), '');
  assert.strictEqual(prText({ title: 'a', body: '\n\n  Part 1 of 3\nmore' }), 'Part 1 of 3');
  assert.strictEqual(prText({ title: 'a', body: null }), '');
  assert.strictEqual(prText({ title: 'Part 2 of 3: the reader', body: '' }), 'Part 2 of 3');
});

test('a PR that quotes "part 1 of 3" in a sentence has no parts, one that states it does', () => {
  const quoted = { title: 'B58-1 2099: A merged part stays Started', body: 'Summary\n\nFixes the jam where a merged "part 1 of 3" stayed Started. See part 1 of 3 in the log.' };
  const all = [t('A', 'started')];
  assert.strictEqual(owed(all[0], all, prText(quoted)), null);
  assert.strictEqual(owed(all[0], all, prText({ title: 'Quotes "part 1 of 3" in a title', body: '' })), null);
  assert.strictEqual(owed(all[0], all, prText({ title: 'Fixes the jam where part 1 of 3 stays open', body: 'x' })), null);
  assert.match(owed(all[0], all, prText({ title: 'B58-1 2099: Do it, part 1 of 3', body: 'x' })), /part 1 of 3/);
  assert.match(owed(all[0], all, prText({ title: 'Do it', body: 'Part 1 of 3\n\nThe rest.' })), /part 1 of 3/);
  assert.match(owed(all[0], all, prText({ title: 'Do it', body: '## Part 1 of 3: the reader' })), /part 1 of 3/);
  assert.strictEqual(owed(all[0], all, prText({ title: 'Do it', body: 'Summary\nPart 1 of 3' })), null);
  assert.strictEqual(owed(all[0], all, prText({ title: '"part 1 of 3" is read wrong', body: '"Part 1 of 3" stayed open' })), null);
  assert.strictEqual(owed(all[0], all, prText({ title: 'Fixes "part 1 of 3"', body: '' })), null);
});

test('a part the PM set aside counts, a true rejection does not', () => {
  const base = [t('A', 'started'), t('B', 'ready', ['A'])];
  const aside = [...base, t('C', 'rejected', ['B'])];
  assert.strictEqual(owed(aside[0], aside, 'part 1 of 3'), null);
  const closed = [...base, { ...t('C', 'rejected', ['B']), closedAs: 'closed' }];
  assert.match(owed(closed[0], closed, 'part 1 of 3'), /1 of the 2 later parts is not on the Board/);
});

test('a part that was never filed leaves one missing, the same board with it filed owes nothing', () => {
  const never = [t('A', 'started'), t('B', 'ready', ['A'])];
  assert.match(owed(never[0], never, 'part 1 of 3'), /1 of the 2/);
  assert.strictEqual(owed(never[0], [...never, t('C', 'ready', ['A'])], 'part 1 of 3'), null);
});

test('prText reads a title that starts with the part and a bold first line, not a sentence that ends with it', () => {
  assert.strictEqual(prText({ title: 'Part 1 of 3 - the reader', body: '' }), 'Part 1 of 3');
  assert.strictEqual(prText({ title: 'x', body: '**Part 1 of 3**' }), 'Part 1 of 3');
  assert.strictEqual(prText({ title: 'Fixes the jam where part 1 of 3', body: '' }), '');
  assert.strictEqual(prText({ title: 'Do it (part 2 of 3)', body: '' }), 'part 2 of 3');
});

test('a parts hold shows on Needs you once it is a day old, not before', () => {
  const now = Date.parse('2026-12-30T12:00:00Z'), day = 24 * 60 * 60 * 1000;
  const held = (ticket, since) => ({ channel: 'c', ticket, since, line: 'Its PR says part 1 of 3.' });
  const items = needsItems([held('2099', now - day - 1), held('2100', now - day + 60000)], now);
  assert.strictEqual(items.length, 1);
  assert.strictEqual(items[0].ticket, '2099');
  assert.strictEqual(items[0].id, needsItems([held('2099', now - day - 1)], now + 1000)[0].id);
  assert.match(items[0].line, /2099 is Started with its PR merged.*part 1 of 3/);
});
