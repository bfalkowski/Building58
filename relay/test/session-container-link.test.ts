// The relay's link to the session host (relay/host-link.ts) never sends a container session to a host from before
// containers, which would ignore the field and run the session outside one.
import fs from 'fs';
import net from 'net';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import { createRequire } from 'node:module';
import * as link from '../host-link.ts';
const require = createRequire(import.meta.url);
const { until } = require('./helpers.ts');

test('a session that asks for a container is refused by an old host, and one with no container is sent', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'link-'));
  const sock = path.join(dir, 'host.sock');
  const seen = [];
  const server = net.createServer((c) => {
    c.setEncoding('utf8');
    c.on('data', (d) => { for (const l of String(d).split('\n').filter(Boolean)) { const m = JSON.parse(l); seen.push(m); if (m.op === 'list') c.write(JSON.stringify({ op: 'list', version: 4, sessions: [] }) + '\n'); } });
  });
  await new Promise<void>((r) => server.listen(sock, r));
  process.env.RELAY_HOST_SOCKET = sock;
  t.after(() => { delete process.env.RELAY_HOST_SOCKET; link.close(); server.close(); });
  await link.connect(() => {});
  const events = [];
  const handlers = { out: (b) => events.push(['out', String(b)]), exit: (code) => events.push(['exit', code]) };
  link.spawn({ id: 'x1', cwd: '/', env: {}, cmd: ['sh'], cols: 80, rows: 24, meta: {}, container: { memoryMb: 512, cpus: 1, cpuWeight: 100 } }, handlers);
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
  assert.deepStrictEqual(events.map((e) => e[0]), ['out', 'exit']);
  assert.match(String(events[0][1]), /from before containers/);
  assert.strictEqual(events[1][1], 1);
  assert.ok(!seen.some((m) => m.op === 'spawn'), 'nothing was sent to the old host');

  link.spawn({ id: 'x2', cwd: '/', env: {}, cmd: ['sh'], cols: 80, rows: 24, meta: {} }, handlers);
  await until(() => seen.some((m) => m.op === 'spawn' && m.id === 'x2'), 'a session with no container goes to the old host as before');
});
