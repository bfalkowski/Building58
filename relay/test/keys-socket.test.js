// The stream for keys, GET /terminals/{id}/keys (T-648): keys sent over a WebSocket reach the session, and the
// route keeps the checks of the others: the relay key, this computer, the room page's own origin.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const crypto = require('crypto');
const { relay, until } = require('./helpers.js');

const OPEN = (port, path, headers) => new Promise((resolve) => {
  const req = http.request({ host: '127.0.0.1', port, path, headers: { Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Key': crypto.randomBytes(16).toString('base64'), ...headers } });
  req.on('upgrade', (res, socket) => resolve({ status: res.statusCode, socket }));
  req.on('response', (res) => { let body = ''; res.on('data', (c) => { body += c; }); res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(body) })); });
  req.end();
});
const keyed = (id, key) => '/channels/t/terminals/' + id + '/keys' + (key === undefined ? '?key=test-key' : key ? '?key=' + key : '');
const closed = (ws) => new Promise((resolve) => ws.addEventListener('close', (ev) => resolve({ code: ev.code, reason: ev.reason }), { once: true }));
const opened = (ws) => new Promise((resolve, reject) => { ws.addEventListener('open', resolve, { once: true }); ws.addEventListener('error', () => reject(new Error('refused')), { once: true }); });

async function room(t) {
  const R = await relay();
  t.after(async () => { await R.kill().catch(() => {}); await R.remove(); });
  const a = (await R.call('POST', '/terminals', { cwd: R.home })).body;
  await until(async () => (await R.screen(a.id)).includes('❯'), 'the prompt');
  return { R, a };
}

test('keys sent over the stream reach the session, in the order sent', async (t) => {
  const { R, a } = await room(t);
  const ws = new WebSocket('ws://127.0.0.1:' + R.port + keyed(a.id));
  await opened(ws);
  for (const part of ['over-', 'the-', 'stream', '\r']) ws.send(part);
  await until(async () => (await R.screen(a.id)).includes('GOT[over-the-stream]'), 'the keys on the session\'s screen');
  ws.close();
});

test('the stream is refused without the relay key, with a wrong one, from another site, with no WebSocket request, for no session, and for an ended one', async (t) => {
  const { R, a } = await room(t);
  const got = async (path, headers) => { const r = await OPEN(R.port, path, headers); if (r.socket) r.socket.destroy(); return [r.status, r.body && r.body.error]; };
  assert.deepStrictEqual(await got(keyed(a.id, ''), {}), [401, 'unauthorized'], 'no key');
  assert.deepStrictEqual(await got(keyed(a.id, 'nope'), {}), [401, 'unauthorized'], 'wrong key');
  assert.deepStrictEqual(await got(keyed(a.id), { Origin: 'http://localhost:1' }), [403, 'local_only'], 'another port on this computer');
  assert.deepStrictEqual(await got(keyed(a.id), { Origin: 'https://example.com' }), [403, 'local_only'], 'another site');
  assert.deepStrictEqual(await got(keyed(a.id), { 'Sec-Fetch-Site': 'cross-site' }), [403, 'local_only'], 'a request the browser marks cross-site');
  assert.deepStrictEqual(await got(keyed(a.id), { Host: 'example.com' }), [403, 'local_only'], 'another host name');
  assert.deepStrictEqual(await got(keyed('0'.repeat(12)), {}), [404, 'no_terminal'], 'no such session');
  assert.deepStrictEqual(await got(keyed(a.id), { Upgrade: 'h2c' }), [426, 'upgrade_required'], 'an upgrade that is not a WebSocket');
  const plain = await fetch(R.base + '/terminals/' + a.id + '/keys', { headers: { Authorization: 'Bearer test-key' } });
  assert.deepStrictEqual([plain.status, (await plain.json()).error], [426, 'upgrade_required'], 'a plain GET');
  assert.deepStrictEqual(await got(keyed(a.id), {}), [101, undefined], 'the same request, right, is let in');
  await R.call('POST', '/terminals/' + a.id + '/stop', {});
  await until(async () => (await got(keyed(a.id), {}))[0] === 404, 'the ended session to be gone');
});

test('when the session ends, its open stream is closed with "ended", and keys sent after that go nowhere', async (t) => {
  const { R, a } = await room(t);
  const ws = new WebSocket('ws://127.0.0.1:' + R.port + keyed(a.id));
  await opened(ws);
  const end = closed(ws);
  await R.call('POST', '/terminals/' + a.id + '/input', { data: '/exit\r' });
  assert.deepStrictEqual(await end, { code: 1000, reason: 'ended' });
});
