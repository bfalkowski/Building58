// F7: a web page the person visits can send requests to the relay on localhost. The relay starts only with a key
// of 24 characters or more, answers with no CORS headers, so a page on another site cannot read its answers,
// and after 10 different wrong keys from one address within a minute refuses every key from that address for a minute.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import test from 'node:test';
import assert from 'node:assert';
import path from 'path';
import { spawnSync } from 'child_process';
const { relay, bun, withoutRoom, until, sessionToken } = require('./helpers.ts');
const { guesses, LIMIT, WINDOW_MS, HOLD_MS } = require('../key-guesses.ts');

test('the count: 10 misses within a minute hold the address for a minute, and only that address', () => {
  let now = 0;
  const g = guesses(() => now);
  for (let i = 0; i < LIMIT - 1; i++) g.miss('a', 'k' + i);
  assert.strictEqual(g.heldFor('a'), 0, '9 misses do not hold');
  g.miss('a', 'k9');
  assert.strictEqual(g.heldFor('a'), 60);
  assert.strictEqual(g.heldFor('b'), 0, 'another address is not held');
  now += HOLD_MS - 1000; assert.strictEqual(g.heldFor('a'), 1);
  now += 1000; assert.strictEqual(g.heldFor('a'), 0, 'free after a minute');
  for (let i = 0; i < LIMIT - 1; i++) { g.miss('c', 'k' + i); now += WINDOW_MS / (LIMIT - 1) + 1; }
  g.miss('c', 'k9');
  assert.strictEqual(g.heldFor('c'), 0, 'misses spread over more than a minute do not hold');
  for (let i = 0; i < 50; i++) g.miss('d', 'the same wrong key');
  assert.strictEqual(g.heldFor('d'), 0, 'one wrong key sent again and again is one miss');
});

test('the relay does not start with a key under 24 characters, and says how to make one', () => {
  for (const key of ['pick-a-key', 'x'.repeat(23)]) {
    const r = spawnSync(bun(), ['relay/server.ts'], { cwd: path.join(import.meta.dirname, '..', '..'), encoding: 'utf8', timeout: 20000,
      env: { ...withoutRoom(process.env), HOST: '127.0.0.1', PORT: '0', RELAY_KEY: key } });
    assert.strictEqual(r.status, 1, key);
    assert.match(r.stderr, new RegExp('RELAY_KEY has ' + key.length + ' characters\\. Use a key of 24 or more, so a web page cannot guess it\\. Make one with: openssl rand -hex 16'));
  }
});

test('bun run office refuses a short key before it starts a relay', () => {
  const r = spawnSync(bun(), ['relay/office.ts'], { cwd: path.join(import.meta.dirname, '..', '..'), encoding: 'utf8', timeout: 20000,
    env: { ...withoutRoom(process.env), RELAY_URL: 'http://127.0.0.1:9', RELAY_KEY: 'pick-a-key' } });
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /^RELAY_KEY has 10 characters\. Use a key of 24 or more, so a web page cannot guess it\. For example: RELAY_KEY=\$\(openssl rand -hex 16\) bun run office/);
});

test('the relay sends no CORS headers, and a preflight gets none', async (t) => {
  const R = await relay();
  t.after(async () => { await R.stop(); await R.remove(); });
  const from = { Origin: 'https://example.com', Authorization: 'Bearer test-key-for-the-relay-tests' };
  for (const r of [await fetch(R.base + '/tickets', { headers: from }), await fetch('http://127.0.0.1:' + R.port + '/health', { headers: from }),
    await fetch(R.base + '/tickets', { method: 'OPTIONS', headers: { Origin: 'https://example.com', 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Private-Network': 'true' } })]) {
    assert.deepStrictEqual([...r.headers.keys()].filter((k) => k.startsWith('access-control-')), [], r.url);
  }
});

test('after 10 wrong keys from one address, every key from it gets 429 for a minute, the right one too; a session with its token is not held', async (t) => {
  const R = await relay();
  t.after(async () => { await R.kill().catch(() => {}); await R.remove(); });
  const term = (await R.call('POST', '/terminals', { cwd: R.home })).body;
  const token = await until(() => { try { return sessionToken(term.sessionId); } catch (e) { return null; } }, 'the session\'s token');
  const at = (q, headers?) => fetch(R.base + '/tickets' + q, { headers });
  const session = { 'X-Office-Token': token, Authorization: 'Bearer sessions-use-their-token' };
  for (let i = 0; i < 20; i++) assert.strictEqual((await at('', session)).status, 200, 'a session sends a token and a stand-in key: not a guess');
  for (let i = 0; i < 9; i++) assert.strictEqual((await at('?key=guess-' + i)).status, 401);
  assert.strictEqual((await at('?key=test-key-for-the-relay-tests')).status, 200, '9 wrong keys do not hold');
  const tenth = await at('', { Authorization: 'Bearer guess-9' });
  assert.strictEqual(tenth.status, 401, 'the 10th wrong key is still answered 401');
  for (const r of [await at('?key=test-key-for-the-relay-tests'), await at('', { Authorization: 'Bearer test-key-for-the-relay-tests' }), await at('?key=guess-10'),
    await fetch('http://127.0.0.1:' + R.port + '/office/?channel=t&key=test-key-for-the-relay-tests', { redirect: 'manual' })]) {
    assert.strictEqual(r.status, 429, r.url);
    assert.strictEqual(r.headers.get('retry-after'), '60');
    if (r.url.includes('/tickets')) assert.deepStrictEqual(await r.json(), { ok: false, error: 'too_many_wrong_keys', message: 'Too many wrong relay keys came from this address within a minute, so the relay refuses every key from it for a minute. Try again after the seconds in Retry-After.', retryAfter: 60 });
  }
  assert.strictEqual((await at('', session)).status, 200, 'the session with its token still works');
  assert.strictEqual((await at('')).status, 401, 'a request with no key is answered as before');
  const ws = await new Promise<number>((resolve) => {
    const q = require('http').request({ host: '127.0.0.1', port: R.port, path: '/channels/t/terminals/' + term.id + '/keys?key=test-key-for-the-relay-tests', headers: { Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==' } });
    q.on('upgrade', (res, socket) => { socket.destroy(); resolve(res.statusCode); });
    q.on('response', (res) => { res.resume(); resolve(res.statusCode); });
    q.end();
  });
  assert.strictEqual(ws, 429, 'the keys WebSocket too');
});

test('a page opened with a wrong key sends it again and again, and is not held: the right key still works', async (t) => {
  const R = await relay();
  t.after(async () => { await R.stop(); await R.remove(); });
  for (let i = 0; i < 30; i++) assert.strictEqual((await fetch(R.base + '/tickets', { headers: { Authorization: 'Bearer not-the-key' } })).status, 401);
  assert.strictEqual((await fetch(R.base + '/tickets', { headers: { Authorization: 'Bearer test-key-for-the-relay-tests' } })).status, 200);
});
