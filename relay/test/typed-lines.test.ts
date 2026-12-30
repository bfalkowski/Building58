// The person's own lines to a Dev (relay/words.ts typing, relay/ticket-history.ts typed and typedBy): a line is kept on the
// ticket's history with its time when the person sends Enter, never a half line, never a line that looks like a key, and
// only for the ticket it was typed about.
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';

const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'typed-lines-')));
Object.assign(process.env, { RELAY_STATE_DIR: dir });
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
const words = await import('../words.ts');
const history = await import('../ticket-history.ts');

const T = { id: 'T-1', createdAt: '2026-12-01T10:00:00.000Z' };

test('typing hands back only whole lines it kept', () => {
  words.reset();
  assert.deepStrictEqual(words.typing('c/t1', 'Also cover b.t'), [], 'no Enter yet');
  assert.deepStrictEqual(words.typing('c/t1', 'xt\r'), ['Also cover b.txt']);
  assert.deepStrictEqual(words.typing('c/t1', '\r'), [], 'an empty line is nothing');
  assert.deepStrictEqual(words.typing('c/t1', 'ghp_' + 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8\r'), [], 'a key is not kept');
  assert.strictEqual(words.safe('plain words'), true);
});

test('a typed line is kept on its own ticket with its time', () => {
  history.typed('c', T, 'Also cover b.txt.', '2026-12-01T12:00:00.000Z');
  history.typed('c', { id: 'T-2', createdAt: T.createdAt }, 'Other ticket.', '2026-12-01T12:01:00.000Z');
  history.typed('c', T, '   ', '2026-12-01T12:02:00.000Z');
  assert.deepStrictEqual(history.typedBy('c', 'T-1', T.createdAt), [{ at: '2026-12-01T12:00:00.000Z', text: 'Also cover b.txt.' }]);
  assert.deepStrictEqual(history.typedBy('c', 'T-1', 'another createdAt'), [], 'a reused number is another ticket');
});

test('a short answer or a slash command is not kept, and only the newest lines stay without pushing out other steps', () => {
  const U = { id: 'U-1', createdAt: T.createdAt };
  history.add('c', U, { stage: 'filed', by: 'you' });
  history.typed('c', U, '1', '2026-12-02T00:00:00.000Z');
  history.typed('c', U, '/clear', '2026-12-02T00:00:01.000Z');
  for (let i = 0; i < 25; i++) history.typed('c', U, 'line number ' + i, '2026-12-02T01:00:' + String(i).padStart(2, '0') + '.000Z');
  const kept = history.typedBy('c', 'U-1', T.createdAt);
  assert.strictEqual(kept.length, 10);
  assert.strictEqual(kept[0].text, 'line number 15');
  assert.strictEqual(kept.at(-1).text, 'line number 24');
  assert.ok(history.allOf('c').find((x) => x.id === 'U-1').entries.some((e) => e.stage === 'filed'));
});

test('only a Dev with a task on a ticket keeps a typed line, and never a key', async () => {
  const { keepTyped } = await import('../typed-line.ts');
  const got: any[] = [];
  const run = (t, task, text) => keepTyped({ t, task, text, safe: words.safe, add: (ticket, line) => got.push([ticket, line]) });
  const task = { ticket: 'T-5', ticketAt: T.createdAt };
  assert.strictEqual(run({ task: 'k1' }, task, 'Also cover b.txt.'), true);
  assert.deepStrictEqual(got, [[{ id: 'T-5', createdAt: T.createdAt }, 'Also cover b.txt.']]);
  assert.strictEqual(run({ task: 'k1', reviewOf: 'pr' }, task, 'Also cover b.txt.'), false, 'a reviewer');
  assert.strictEqual(run({}, task, 'Also cover b.txt.'), false, 'a session with no task');
  assert.strictEqual(run({ task: 'k1' }, null, 'Also cover b.txt.'), false, 'a task the relay lost');
  assert.strictEqual(run({ task: 'k1' }, { ticket: null }, 'Also cover b.txt.'), false, 'a task with no ticket');
  assert.strictEqual(run({ task: 'k1' }, task, 'ghp_' + 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8'), false, 'a key');
  assert.strictEqual(got.length, 1);
});
