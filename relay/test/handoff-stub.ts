// A new host that misbehaves, for relay/test/host-handoff.test.ts. The session host starts it in place of its own
// code (RELAY_HOST_HANDOFF_FILE) with the new socket as argument. MODE says how:
//   nak     answers adopt with a nak
//   silent  listens and never answers
//   exit    stops at once
//   late    answers adopt with an ack, then on commit takes every holder over and never answers
import fs from 'fs';
import net from 'net';

const [socket] = process.argv.slice(2);
const mode = process.env.HANDOFF_STUB_MODE;
if (mode === 'exit') process.exit(3);
const frame = (kind, body) => { const b = Buffer.from(JSON.stringify(body)); const h = Buffer.alloc(5); h.write(kind, 0, 'latin1'); h.writeUInt32BE(b.length, 1); return Buffer.concat([h, b]); };
let adopted = null;
const server = net.createServer((c) => {
  let pending = '';
  c.on('error', () => {});
  c.on('data', (d) => {
    pending += d;
    const lines = pending.split('\n'); pending = lines.pop();
    for (const line of lines) {
      const m = JSON.parse(line);
      if (m.op === 'adopt' && mode === 'nak') c.write(JSON.stringify({ op: 'nak', why: 'stub says no' }) + '\n');
      if (m.op === 'adopt' && mode === 'late') { adopted = m; c.write(JSON.stringify({ op: 'ack', pid: process.pid }) + '\n'); }
      if (m.op === 'commit' && mode === 'late') for (const s of adopted.sessions) { const h = net.createConnection(s.sock); h.on('error', () => {}); h.on('connect', () => h.write(frame('A', { epoch: adopted.epoch, from: s.offset }))); }
    }
  });
});
server.listen(socket, () => { fs.chmodSync(socket, 0o600); process.stdout.write('ready\n'); });
