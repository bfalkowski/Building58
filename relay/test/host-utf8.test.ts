// A character of more than one byte can fall across the edge of two chunks on the host socket, in either
// direction (relay/session-host.ts, relay/host-link.ts). It must arrive whole.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import fs from 'fs';
import net from 'net';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import { launch } from '../session-host.ts';
const { until } = require('./helpers.ts');

const TITLE = 'Café 日本語 🎉';
const cut = (line, at) => { const b = Buffer.from(line); const i = b.indexOf(Buffer.from(at)) + 1; return [b.subarray(0, i), b.subarray(i)]; };
const twoChunks = async (c, line, at) => {
  const [a, b] = cut(line, at);
  await new Promise<any>((r) => c.write(a, r));
  await new Promise<any>((r) => setImmediate(r));
  c.write(b);
};

test('the host reads a character split across two chunks whole', async (t) => {
  const host = launch();
  t.after(() => new Promise<any>((r) => host.stop(r)));
  assert.strictEqual(await host.ready, true);
  const c = net.createConnection(host.socket);
  c.setEncoding('utf8');
  t.after(() => c.destroy());
  let pending = '';
  const lists = [];
  c.on('data', (d) => { pending += d; const lines = pending.split('\n'); pending = lines.pop(); for (const l of lines) { const m = JSON.parse(l); if (m.op === 'list') lists.push(m); } });
  await new Promise<any>((r) => c.once('connect', r));
  const spawn = JSON.stringify({ op: 'spawn', id: 'cccccccccccc', cwd: process.cwd(), env: process.env, cmd: ['/bin/sh', '-c', 'exec cat'], cols: 80, rows: 24, meta: { title: TITLE } }) + '\n';
  await twoChunks(c, spawn, 'é');
  c.write(JSON.stringify({ op: 'list' }) + '\n');
  const list = await until(() => lists[0], 'the list');
  assert.strictEqual(list.sessions[0].meta.title, TITLE);
});

test('the relay reads a character split across two chunks whole', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hostutf8-')), socket = path.join(dir, 'host.sock');
  let first;
  const seen = new Promise<any>((r) => { first = r; });
  const server = net.createServer((conn) => {
    conn.once('data', async () => {
      const line = JSON.stringify({ op: 'list', version: 1, sessions: [{ id: 'dddddddddddd', meta: { title: TITLE }, cols: 80, rows: 24, exited: false, out: '' }] }) + '\n';
      const [a, b] = cut(line, 'é');
      conn.write(a);
      await seen;
      conn.write(b);
    });
  });
  await new Promise<void>((r) => server.listen(socket, r));
  const make = net.createConnection;
  net.createConnection = (...args) => { const c = make.apply(net, args); c.once('data', first); return c; };
  const link = require('../host-link.ts');
  process.env.RELAY_HOST_SOCKET = socket;
  t.after(() => { net.createConnection = make; link.close(); server.close(); delete process.env.RELAY_HOST_SOCKET; fs.rmSync(dir, { recursive: true, force: true }); });
  await link.connect(() => {});
  assert.strictEqual(link.peek('dddddddddddd').meta.title, TITLE);
});
