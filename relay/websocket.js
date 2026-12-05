// A WebSocket for the relay, written here so no package is needed (RFC 6455, the part the room page uses).
// It does the handshake, reads the frames a page sends (always masked: text, in pieces, with ping, pong and
// close) and writes frames back. A binary frame, an unmasked one, a frame with reserved bits and a message
// over MAX_MESSAGE close the connection with the code the RFC gives. The caller decides who may connect.
'use strict';
const crypto = require('crypto');

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_MESSAGE = 1024 * 1024;
const PING_MS = 15000;
const TEXT = 0x1, BINARY = 0x2, CLOSE = 0x8, PING = 0x9, PONG = 0xa;

const acceptKey = (key) => crypto.createHash('sha1').update(key + GUID).digest('base64');
const wantsSocket = (req) => req.method === 'GET' && String(req.headers.upgrade || '').toLowerCase() === 'websocket'
  && /(^|,)\s*upgrade\s*(,|$)/i.test(req.headers.connection || '') && req.headers['sec-websocket-version'] === '13'
  && /^[A-Za-z0-9+/]{22}==$/.test(req.headers['sec-websocket-key'] || '');

function frame(opcode, payload) {
  const n = payload.length, head = n < 126 ? Buffer.from([0x80 | opcode, n]) : n < 65536 ? Buffer.from([0x80 | opcode, 126, n >> 8, n & 255]) : null;
  if (!head) throw new Error('A frame this relay sends is under 64 KB.');
  return Buffer.concat([head, payload]);
}

function refuse(socket, status, words, error, message) {
  const body = JSON.stringify({ ok: false, error, message });
  socket.end('HTTP/1.1 ' + status + ' ' + words + '\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: ' + Buffer.byteLength(body) + '\r\nConnection: close\r\nCache-Control: no-store\r\n\r\n' + body);
}

function reader(on) {
  let buf = Buffer.alloc(0), pieces = null, size = 0, dead = false;
  const utf8 = new TextDecoder('utf-8', { fatal: true });
  const fail = (code, why) => { dead = true; on.fail(code, why); };
  function one() {
    if (buf.length < 2) return false;
    const b0 = buf[0], b1 = buf[1], fin = !!(b0 & 0x80), op = b0 & 0xf;
    if (b0 & 0x70) { fail(1002, 'A frame used a reserved bit.'); return false; }
    if (!(b1 & 0x80)) { fail(1002, 'A frame from the page must be masked.'); return false; }
    let n = b1 & 0x7f, at = 2;
    if (n === 126) { if (buf.length < 4) return false; n = buf.readUInt16BE(2); at = 4; }
    else if (n === 127) { if (buf.length < 10) return false; const big = buf.readBigUInt64BE(2); if (big > BigInt(MAX_MESSAGE)) { fail(1009, 'A message is over ' + MAX_MESSAGE + ' bytes.'); return false; } n = Number(big); at = 10; }
    if (op >= 0x8 && (n > 125 || !fin)) { fail(1002, 'A control frame is short and whole.'); return false; }
    if (size + n > MAX_MESSAGE) { fail(1009, 'A message is over ' + MAX_MESSAGE + ' bytes.'); return false; }
    if (buf.length < at + 4 + n) return false;
    const mask = buf.subarray(at, at + 4), data = Buffer.from(buf.subarray(at + 4, at + 4 + n));
    for (let i = 0; i < n; i++) data[i] ^= mask[i & 3];
    buf = buf.subarray(at + 4 + n);
    if (op === PING) { on.ping(data); return true; }
    if (op === PONG) return true;
    if (op === CLOSE) { dead = true; on.close(data.length >= 2 ? data.readUInt16BE(0) : 1005); return false; }
    if (op !== TEXT && op !== 0) { fail(op === BINARY ? 1003 : 1002, 'Only text frames are used here.'); return false; }
    if (op === TEXT) { if (pieces) { fail(1002, 'A new message began inside another.'); return false; } pieces = []; size = 0; }
    else if (!pieces) { fail(1002, 'A continuation came with nothing to continue.'); return false; }
    pieces.push(data); size += n;
    if (fin) {
      let text;
      try { text = utf8.decode(Buffer.concat(pieces)); } catch (e) { fail(1007, 'A text message was not UTF-8.'); return false; }
      pieces = null; size = 0;
      on.text(text);
    }
    return true;
  }
  return (chunk) => { if (dead) return; buf = Buffer.concat([buf, chunk]); while (!dead && one()); };
}

function accept(req, socket, head, on) {
  socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + acceptKey(req.headers['sec-websocket-key']) + '\r\n\r\n');
  socket.setNoDelay(true);
  socket.setTimeout(0);
  let over = false, heard = true;
  const write = (buf) => { if (!socket.destroyed && socket.writable) socket.write(buf); };
  const end = (keep) => { if (over) return; over = true; clearInterval(beat); if (!keep) socket.destroy(); else setTimeout(() => socket.destroy(), 1000).unref(); on.closed(); };
  const conn = {
    send: (text) => write(frame(TEXT, Buffer.from(text))),
    close(code, why) {
      if (over) return;
      let cut = Math.min(100, Buffer.byteLength(String(why || '')));
      const whole = Buffer.from(String(why || ''));
      while (cut > 0 && cut < whole.length && (whole[cut] & 0xc0) === 0x80) cut--;
      const reason = whole.subarray(0, cut), body = Buffer.alloc(2 + reason.length);
      body.writeUInt16BE(code, 0); reason.copy(body, 2);
      if (!socket.destroyed && socket.writable) socket.end(frame(CLOSE, body));
      end(true);
    }
  };
  const beat = setInterval(() => { if (!heard) { end(); return; } heard = false; write(frame(PING, Buffer.alloc(0))); }, PING_MS);
  beat.unref();
  const feed = reader({
    text: (text) => { heard = true; on.text(text); },
    ping: (data) => { heard = true; write(frame(PONG, data)); },
    close: () => conn.close(1000, ''),
    fail: (code, why) => conn.close(code, why)
  });
  socket.on('data', (chunk) => { heard = true; feed(chunk); });
  socket.on('close', () => end());
  socket.on('error', () => end());
  if (head && head.length) queueMicrotask(() => feed(head));
  return conn;
}

module.exports = { accept, refuse, wantsSocket, acceptKey, reader, frame, MAX_MESSAGE };
