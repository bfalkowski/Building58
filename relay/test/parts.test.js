// A ticket whose merged PR says "part N of M" does not close until the later parts are tickets.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { partOf, laterOf, owed, prText } = require('../parts.js');

const t = (id, status, blockedBy) => ({ id, status, blockedBy: blockedBy || [] });

test('partOf reads "part N of M" from a title or a body', () => {
  assert.deepStrictEqual(partOf('899: Do it, part 1 of 3'), { n: 1, of: 3 });
  assert.deepStrictEqual(partOf('This is Part 2 of 4.'), { n: 2, of: 4 });
  assert.strictEqual(partOf('899: Do it, part 1'), null);
  assert.strictEqual(partOf('part 3 of 3'), null);
  assert.strictEqual(partOf(''), null);
});

test('laterOf counts the open and done tickets that wait on it, one after the other', () => {
  const all = [t('A', 'started'), t('B', 'ready', ['A']), t('C', 'triage', ['B']), t('D', 'rejected', ['A']), t('E', 'ready')];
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

test('prText joins the title and the body on one line', () => {
  assert.strictEqual(prText({ title: 'a', body: 'b\nc' }), 'a b c');
});
