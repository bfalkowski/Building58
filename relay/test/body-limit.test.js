// A body over the limit gets the 413 answer, not a reset connection (readJson in relay/server.js).
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { relay } = require('./helpers.js');

test('a body over the limit is answered with 413', async (t) => {
  const R = await relay();
  t.after(async () => { await R.stop(); });
  const big = JSON.stringify({ action: 'noop', pad: 'x'.repeat(2 * 1024 * 1024) });
  const r = await fetch(R.base + '/commands', { method: 'POST', headers: { Authorization: 'Bearer test-key', 'Content-Type': 'application/json' }, body: big, signal: AbortSignal.timeout(30000) });
  assert.strictEqual(r.status, 413);
  assert.strictEqual((await r.json()).message, 'The body is too large.');
});
