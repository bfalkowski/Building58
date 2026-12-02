// terminal.typeIfSafe with a stand-in session: when the typed text stops being wanted before the settle
// ends, it writes the clear and no Enter. No relay, no fake claude, so no race with a real Enter.
const test = require('node:test');
const assert = require('node:assert');
const terminal = require('../terminal.js');

const session = () => {
  const writes = [];
  return {
    writes,
    t: { id: 'x', io: { write: (s) => writes.push(s) }, tail: Buffer.from('❯ ').toString('latin1'), state: 'idle', lastOutAt: 1, lastEnterAt: 0, sinceKey: '', heard: true, hooked: true },
  };
};
const settled = () => new Promise((resolve) => setTimeout(resolve, terminal.typeSettle(process.env.RELAY_TYPE_SETTLE_MS) + 100));

test('a brief no longer wanted when the settle ends is cleared and no Enter is pressed', async () => {
  const { t, writes } = session();
  let wanted = true;
  const results = [];
  terminal.typeIfSafe(t, 'half a brief', () => wanted, (p) => results.push(p));
  assert.strictEqual(writes.length, 1, 'the text went in first');
  assert.ok(writes[0].includes('half a brief'));
  wanted = false;
  await settled();
  assert.deepStrictEqual(results, ['dropped']);
  assert.strictEqual(writes[1], '\x15', 'the half-typed brief is taken out');
  assert.ok(!writes.includes('\r'), 'no Enter went in');
});

test('a brief still wanted when the settle ends gets Enter and no clear', async () => {
  const { t, writes } = session();
  const results = [];
  terminal.typeIfSafe(t, 'whole brief', () => true, (p) => results.push(p));
  await settled();
  assert.deepStrictEqual(results, [null]);
  assert.strictEqual(writes[1], '\r');
  assert.ok(!writes.includes('\x15'));
});
