// relay/websocket.js on its own: the handshake key from RFC 6455, and each way a frame from the page can be
// right or wrong. A page's frames are masked, so the tests build them the way a browser does.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { EventEmitter } = require('node:events');
const { reader, acceptKey, frame, accept, MAX_MESSAGE } = require('../websocket.js');

const mask = Buffer.from([1, 2, 3, 4]);
function fromPage(opcode, payload, options) {
  const o = options || {}, data = Buffer.from(payload), n = data.length;
  const head = n < 126 ? [(o.fin === false ? 0 : 0x80) | (o.rsv || 0) | opcode, (o.unmasked ? 0 : 0x80) | n]
    : n < 65536 ? [(o.fin === false ? 0 : 0x80) | opcode, (o.unmasked ? 0 : 0x80) | 126, n >> 8, n & 255] : null;
  const body = Buffer.from(data).map((b, i) => b ^ mask[i & 3]);
  return Buffer.concat([Buffer.from(head), o.unmasked ? Buffer.alloc(0) : mask, o.unmasked ? data : body]);
}
function tooLong() {
  const head = Buffer.alloc(10);
  head[0] = 0x81; head[1] = 0xff; head.writeBigUInt64BE(BigInt(MAX_MESSAGE) + 1n, 2);
  return head;
}
function watch() {
  const seen = { text: [], ping: [], close: [], fail: [] };
  const feed = reader({ text: (t) => seen.text.push(t), ping: (d) => seen.ping.push(d.toString()), close: (c) => seen.close.push(c), fail: (c, why) => seen.fail.push([c, why]) });
  return { seen, feed };
}

test('the handshake answer is the one RFC 6455 gives for its example key', () => {
  assert.strictEqual(acceptKey('dGhlIHNhbXBsZSBub25jZQ=='), 's3pPLMBiTxaQ9kYGzzhZRbK+xOo=');
});

test('a text frame, one split over three frames, and one split across reads each come out whole', () => {
  const { seen, feed } = watch();
  feed(fromPage(1, 'a'));
  feed(Buffer.concat([fromPage(1, 'he', { fin: false }), fromPage(0, 'l', { fin: false }), fromPage(0, 'lo')]));
  const split = fromPage(1, 'in two');
  feed(split.subarray(0, 3)); feed(split.subarray(3));
  assert.deepStrictEqual(seen.text, ['a', 'hello', 'in two']);
});

test('a ping can come in the middle of a split message, and a letter that takes two bytes survives', () => {
  const { seen, feed } = watch();
  feed(Buffer.concat([fromPage(1, 'x', { fin: false }), fromPage(9, 'hi'), fromPage(0, 'é')]));
  assert.deepStrictEqual(seen.ping, ['hi']);
  assert.deepStrictEqual(seen.text, ['xé']);
});

test('a 200 byte message, which has a two byte length, comes out whole', () => {
  const { seen, feed } = watch();
  feed(fromPage(1, 'k'.repeat(200)));
  assert.deepStrictEqual(seen.text, ['k'.repeat(200)]);
});

test('each broken frame fails the connection with its own code, and nothing after it is read', () => {
  const cases = [
    ['an unmasked frame', fromPage(1, 'x', { unmasked: true }), 1002],
    ['a reserved bit', fromPage(1, 'x', { rsv: 0x40 }), 1002],
    ['a binary frame', fromPage(2, 'x'), 1003],
    ['an opcode that is not used', fromPage(3, 'x'), 1002],
    ['a continuation with nothing before it', fromPage(0, 'x'), 1002],
    ['a text frame inside a split message', Buffer.concat([fromPage(1, 'a', { fin: false }), fromPage(1, 'b')]), 1002],
    ['a split control frame', fromPage(9, 'x', { fin: false }), 1002],
    ['text that is not UTF-8', fromPage(1, Buffer.from([0xff, 0xfe])), 1007],
    ['a message over the limit', tooLong(), 1009]
  ];
  for (const [what, bytes, code] of cases) {
    const { seen, feed } = watch();
    feed(bytes); feed(fromPage(1, 'after'));
    assert.deepStrictEqual(seen.fail.map((f) => f[0]), [code], what);
    assert.deepStrictEqual(seen.text, [], what + ': nothing after it is read');
  }
  assert.ok(MAX_MESSAGE >= 65536, 'the limit is more than a big paste');
});

test('a close frame gives its code, and a close with no body gives 1005', () => {
  const { seen, feed } = watch();
  feed(fromPage(8, Buffer.from([0x03, 0xe8])));
  const again = watch();
  again.feed(fromPage(8, ''));
  assert.deepStrictEqual(seen.close, [1000]);
  assert.deepStrictEqual(again.seen.close, [1005]);
});

test('a frame the relay sends is not masked and carries its text', () => {
  const f = frame(1, Buffer.from('ok'));
  assert.deepStrictEqual([...f], [0x81, 2, 0x6f, 0x6b]);
});

test('a frame that comes with the handshake is read only after accept has returned, so its callbacks can use what accept returns', async () => {
  const socket = Object.assign(new EventEmitter(), { writable: true, destroyed: false, write() {}, end() {}, setNoDelay() {}, setTimeout() {}, destroy() { this.destroyed = true; } });
  const req = { headers: { 'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==' } };
  for (const bytes of [fromPage(1, 'keys'), fromPage(2, 'x'), fromPage(8, '')]) {
    let returned = false;
    const early = [];
    const conn = accept(req, socket, bytes, { text: () => early.push(returned ? null : 'text'), closed: () => early.push(returned ? null : 'closed') });
    returned = true;
    assert.ok(conn && typeof conn.close === 'function');
    await Promise.resolve();
    assert.deepStrictEqual(early.filter(Boolean), [], 'no callback ran before accept returned');
    conn.close(1000, '');
  }
});

test('a close reason is cut on a character boundary, so a browser takes the code', () => {
  const sent = [];
  const socket = Object.assign(new EventEmitter(), { writable: true, destroyed: false, write() {}, end(b) { sent.push(b); }, setNoDelay() {}, setTimeout() {}, destroy() {} });
  const conn = accept({ headers: { 'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==' } }, socket, null, { text() {}, closed() {} });
  conn.close(1008, 'é'.repeat(80));
  const reason = sent[0].subarray(4);
  assert.ok(reason.length <= 100);
  assert.doesNotThrow(() => new TextDecoder('utf-8', { fatal: true }).decode(reason));
});
