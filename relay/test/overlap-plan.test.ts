// Which open tasks share a file and which ticket gets the note (relay/overlap-plan.ts).
import test from 'node:test';
import assert from 'node:assert';
import { pairsOf, toNote, noteFor, overlapsOf } from '../overlap-plan.ts';

const row = (ticket, began, files, repo = '/r') => ({ ticket, began, files, repo });

test('one shared file gives one note, on the later ticket, naming the file and the other ticket', () => {
  const rows = [row('10', 1, ['a.ts', 'b.ts']), row('11', 2, ['b.ts', 'c.ts'])];
  const notes = toNote(rows, () => []);
  assert.strictEqual(notes.length, 1);
  assert.strictEqual(notes[0].ticket, '11');
  assert.match(notes[0].text, /^Overlap with 10: the file b\.ts /);
});

test('no shared file gives no note', () => {
  assert.deepStrictEqual(toNote([row('10', 1, ['a.ts']), row('11', 2, ['b.ts'])], () => []), []);
});

test('the order of the rows does not move the note to the earlier ticket', () => {
  const notes = toNote([row('11', 2, ['b.ts']), row('10', 1, ['b.ts'])], () => []);
  assert.deepStrictEqual(notes.map((n) => n.ticket), ['11']);
});

test('on a tie in start time the higher ticket id is the later one', () => {
  assert.strictEqual(pairsOf([row('10', 5, ['x']), row('9', 5, ['x'])])[0].later, '9');
});

test('a ticket that already has the note for the pair is not noted again, and a new pair is', () => {
  const rows = [row('10', 1, ['a']), row('11', 2, ['a']), row('12', 3, ['a'])];
  const had = { 12: [{ text: noteFor(pairsOf(rows).find((p) => p.later === '12' && p.other === '10')) }] };
  const notes = toNote(rows, (id) => had[id] || []);
  assert.deepStrictEqual(notes.map((n) => n.ticket + '<-' + n.other).sort(), ['11<-10', '12<-11']);
});

test('tasks of different repos are not a pair, and one ticket is not a pair with itself', () => {
  assert.deepStrictEqual(pairsOf([row('10', 1, ['a'], '/r1'), row('11', 2, ['a'], '/r2')]), []);
  assert.deepStrictEqual(pairsOf([row('10', 1, ['a']), row('10', 2, ['a'])]), []);
});

test('a long list of files is cut and counted', () => {
  const files = ['1', '2', '3', '4', '5', '6', '7'];
  assert.match(noteFor({ other: '10', files }), /7 files: 1, 2, 3, 4, 5 and 2 more/);
});

test('each side of a pair knows the other, and which one rebases', () => {
  const by = overlapsOf([row('10', 1, ['a']), row('11', 2, ['a'])]);
  assert.deepStrictEqual(by.get('11'), [{ ticket: '10', files: ['a'], later: true }]);
  assert.deepStrictEqual(by.get('10'), [{ ticket: '11', files: ['a'], later: false }]);
});

test('the pair names the earlier ticket as the other one, whatever the order of the rows', () => {
  assert.deepStrictEqual(pairsOf([row('11', 2, ['a']), row('10', 1, ['a'])]).map((p) => [p.later, p.other]), [['11', '10']]);
  assert.deepStrictEqual(pairsOf([row('9', 5, ['x']), row('10', 5, ['x'])]).map((p) => [p.later, p.other]), [['9', '10']]);
});

test('five files are all named, and six name five and count one more', () => {
  assert.match(noteFor({ other: '10', files: ['1', '2', '3', '4', '5'] }), /^Overlap with 10: 5 files: 1, 2, 3, 4, 5 changes in both\./);
  assert.match(noteFor({ other: '10', files: ['1', '2', '3', '4', '5', '6'] }), /6 files: 1, 2, 3, 4, 5 and 1 more changes/);
});

test('a ticket that shares files with two others lists both', () => {
  const by = overlapsOf([row('10', 1, ['a']), row('11', 2, ['b']), row('12', 3, ['a', 'b'])]);
  assert.deepStrictEqual(by.get('12').map((o) => o.ticket).sort(), ['10', '11']);
});
