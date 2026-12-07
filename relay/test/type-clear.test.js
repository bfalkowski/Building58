// terminal.typeIfSafe with a stand-in session: when the typed text stops being wanted before the settle
// ends, it writes the clear and no Enter. No relay, no fake claude, so no race with a real Enter.
const test = require('node:test');
const assert = require('node:assert');
const terminal = require('../terminal.js');

const session = () => {
  const writes = [];
  return {
    writes,
    t: { id: 'x', io: { write: (s) => writes.push(s) }, shown: '❯ ', shownAt: 1, fed: 1, hiddenAt: 0, tail: '', state: 'idle', lastOutAt: 1, lastEnterAt: 0, sinceKey: '', heard: true, hooked: true },
  };
};
const typed = (t, text, wanted) => new Promise((resolve) => terminal.typeIfSafe(t, text, wanted, resolve));

test('a brief no longer wanted when the settle ends is cleared and no Enter is pressed', async () => {
  const { t, writes } = session();
  let wanted = true;
  const finished = typed(t, 'half a brief', () => wanted);
  assert.strictEqual(writes.length, 1, 'the text went in first');
  assert.ok(writes[0].includes('half a brief'));
  wanted = false;
  assert.strictEqual(await finished, 'dropped');
  assert.strictEqual(writes[1], '\x15', 'the half-typed brief is taken out');
  assert.ok(!writes.includes('\r'), 'no Enter went in');
});

test('a brief still wanted when the settle ends gets Enter and no clear', async () => {
  const { t, writes } = session();
  assert.strictEqual(await typed(t, 'whole brief', () => true), null);
  assert.strictEqual(writes[1], '\r');
  assert.ok(!writes.includes('\x15'));
});
