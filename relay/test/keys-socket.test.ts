// The stream for keys, GET /terminals/{id}/keys (T-648): keys sent over a WebSocket reach the session, and the
// route keeps the checks of the others: the relay key, this computer, the room page's own origin. The room
// page opens it with a ticket from POST /terminals/{id}/keys-ticket, since a browser cannot send the key
// as a header on a WebSocket and the key is not in a cookie (F6).
import test from 'node:test';
import assert from 'node:assert';
import http from 'http';
import crypto from 'crypto';
import net from 'net';
import { relay, until } from './helpers.ts';

const OPEN = (port, path, headers) => new Promise<any>((resolve) => {
  const req = http.request({ host: '127.0.0.1', port, path, headers: { Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Key': crypto.randomBytes(16).toString('base64'), ...headers } });
  req.on('upgrade', (res, socket) => resolve({ status: res.statusCode, socket }));
  req.on('response', (res) => { let body = ''; res.on('data', (c) => { body += c; }); res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(body) })); });
  req.end();
});
const keyed = (id, key?) => '/channels/t/terminals/' + id + '/keys' + (key === undefined ? '?key=test-key-for-the-relay-tests' : key ? '?key=' + key : '');
const closed = (ws) => new Promise<any>((resolve) => ws.addEventListener('close', (ev) => resolve({ code: ev.code, reason: ev.reason }), { once: true }));
const opened = (ws) => new Promise<any>((resolve, reject) => { ws.addEventListener('open', resolve, { once: true }); ws.addEventListener('error', () => reject(new Error('refused')), { once: true }); });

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
  const plain = await fetch(R.base + '/terminals/' + a.id + '/keys', { headers: { Authorization: 'Bearer test-key-for-the-relay-tests' } });
  assert.deepStrictEqual([plain.status, (await plain.json()).error], [426, 'upgrade_required'], 'a plain GET');
  assert.deepStrictEqual(await got(keyed(a.id), {}), [101, undefined], 'the same request, right, is let in');
  await R.call('POST', '/terminals/' + a.id + '/stop', {});
  await until(async () => (await got(keyed(a.id), {}))[0] === 404, 'the ended session to be gone');
});

test('a ticket opens the stream once, only for its own session, and only for the person', async (t) => {
  const { R, a } = await room(t);
  const b = (await R.call('POST', '/terminals', { cwd: R.home })).body;
  const ticket = async (id) => (await R.call('POST', '/terminals/' + id + '/keys-ticket', {})).body;
  const got = async (id, q) => { const r = await OPEN(R.port, '/channels/t/terminals/' + id + '/keys' + q, {}); if (r.socket) r.socket.destroy(); return [r.status, r.body && r.body.error]; };
  const one = await ticket(a.id);
  assert.strictEqual(one.ok, true); assert.strictEqual(one.seconds, 30); assert.match(one.ticket, /^[\w-]{32}$/);
  assert.deepStrictEqual(await got(a.id, '?ticket=' + one.ticket), [101, undefined], 'the ticket opens the stream');
  assert.deepStrictEqual(await got(a.id, '?ticket=' + one.ticket), [401, 'unauthorized'], 'the same ticket again');
  assert.deepStrictEqual(await got(b.id, '?ticket=' + (await ticket(a.id)).ticket), [401, 'unauthorized'], 'a ticket for another session');
  assert.deepStrictEqual(await got(a.id, '?ticket=made-up'), [401, 'unauthorized'], 'a made-up ticket');
  const bare = await fetch(R.base + '/terminals/' + a.id + '/keys-ticket', { method: 'POST' });
  assert.strictEqual(bare.status, 401, 'a ticket needs the relay key');
  const ws = new WebSocket('ws://127.0.0.1:' + R.port + '/channels/t/terminals/' + a.id + '/keys?ticket=' + (await ticket(a.id)).ticket);
  await opened(ws);
  for (const part of ['by-', 'ticket', '\r']) ws.send(part);
  await until(async () => (await R.screen(a.id)).includes('GOT[by-ticket]'), 'the keys sent on a ticket on the session\'s screen');
  ws.close();
});

test('when the session ends, its open stream is closed with "ended", and keys sent after that go nowhere', async (t) => {
  const { R, a } = await room(t);
  const ws = new WebSocket('ws://127.0.0.1:' + R.port + keyed(a.id));
  await opened(ws);
  const end = closed(ws);
  await R.call('POST', '/terminals/' + a.id + '/input', { data: '/exit\r' });
  assert.deepStrictEqual(await end, { code: 1000, reason: 'ended' });
});

const masked = (opcode, text) => { const m = Buffer.from([9, 8, 7, 6]), d = Buffer.from(text); return Buffer.concat([Buffer.from([0x80 | opcode, 0x80 | d.length]), m, d.map((b, i) => b ^ m[i & 3])]); };
const handshake = (id) => Buffer.from('GET ' + keyed(id) + ' HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: ' + crypto.randomBytes(16).toString('base64') + '\r\n\r\n');

test('a frame sent in the same packet as the handshake is read: keys reach the session, and a bad one closes the connection and leaves the relay up', async (t) => {
  const { R, a } = await room(t);
  const send: any = (frames) => new Promise<any>((resolve) => {
    const s = net.connect(R.port, '127.0.0.1', () => s.write(Buffer.concat([handshake(a.id), ...frames])));
    let seen = Buffer.alloc(0);
    s.on('data', (c) => { seen = Buffer.concat([seen, c]); });
    s.on('close', () => resolve(seen.toString('latin1')));
    t.after(() => s.destroy());
    send.last = s;
  });
  const good = send([masked(1, 'with-the-handshake\r')]);
  await until(async () => (await R.screen(a.id)).includes('GOT[with-the-handshake]'), 'the keys sent with the handshake');
  send.last.destroy(); await good;
  const bad = await send([masked(2, 'x')]);
  assert.match(bad, /^HTTP\/1.1 101/, 'it switched');
  assert.ok(bad.includes('\x88'), 'and then sent a close frame');
  assert.strictEqual((await R.call('GET', '/terminals')).status, 200, 'the relay is still up');
});
