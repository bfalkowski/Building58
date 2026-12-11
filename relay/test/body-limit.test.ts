// A body over the limit gets the 413 answer, not a reset connection, and the connection closes after it
// so a client that keeps sending is not read forever (readJson in relay/server.ts).
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import net from 'net';
import test from 'node:test';
import assert from 'node:assert';
const { relay, until } = require('./helpers.ts');

test('a body over the limit is answered with 413 and the connection closes', async (t) => {
  const R = await relay();
  t.after(async () => { await R.stop(); });
  const big = JSON.stringify({ action: 'noop', pad: 'x'.repeat(2 * 1024 * 1024) });
  const r = await fetch(R.base + '/commands', { method: 'POST', headers: { Authorization: 'Bearer test-key', 'Content-Type': 'application/json' }, body: big, signal: AbortSignal.timeout(30000) });
  assert.strictEqual(r.status, 413);
  assert.strictEqual(r.headers.get('connection'), 'close');
  assert.strictEqual((await r.json()).message, 'The body is too large.');
});

test('a body that never ends is answered with 413, and the relay then closes the connection', async (t) => {
  const R = await relay();
  t.after(async () => { await R.stop(); });
  const c = net.createConnection(R.port, '127.0.0.1');
  t.after(() => c.destroy());
  let said = '', closed = false;
  c.on('data', (d) => { said += d; });
  c.on('error', () => {});
  c.on('close', () => { closed = true; });
  await new Promise<any>((r) => c.once('connect', r));
  c.write('POST /channels/t/commands HTTP/1.1\r\nHost: x\r\nAuthorization: Bearer test-key\r\nContent-Type: application/json\r\nContent-Length: 999999999\r\n\r\n');
  const chunk = Buffer.alloc(64 * 1024, 'x');
  const feed = setInterval(() => { if (!c.destroyed) c.write(chunk); }, 1);
  t.after(() => clearInterval(feed));
  await until(() => closed, 'the relay to close the connection');
  assert.match(said, /^HTTP\/1\.1 413 /);
  assert.match(said, /connection: close/i);
});
