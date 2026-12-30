// Shared by the real-server tests that start a session in its own container through the real host and helper
// (session-container-real.test.ts, session-fence-faults.test.ts). A request names no command, so the helper runs with
// HELPER_CLAUDE=/opt/building58/relay/test/container-probe.sh, which runs the script this leaves in the checkout.
// ready is false, and the tests skip, unless REAL_CONTAINER_CWD, the helper socket, the holders folder and REAL_CONTAINER_PROBE=1 are set.
import fs from 'fs';
import net from 'net';
import path from 'path';
import { createRequire } from 'node:module';
import * as sc from '../session-container.ts';
import { launch } from '../session-host.ts';
const require = createRequire(import.meta.url);
const { until } = require('./helpers.ts');

export const cwd = process.env.REAL_CONTAINER_CWD;
export const helper = sc.helperOf();
export const holders = sc.holdersOf();
export const ready = !!(cwd && helper && holders && process.env.REAL_CONTAINER_PROBE === '1');
export const why = 'needs the start helper, REAL_CONTAINER_CWD and REAL_CONTAINER_PROBE (the real server)';

function connect(socket) {
  return new Promise<any>((resolve, reject) => {
    const c = net.createConnection(socket), got = [];
    let pending = '';
    c.on('data', (d) => { pending += d; const l = pending.split('\n'); pending = l.pop(); for (const x of l) got.push(JSON.parse(x)); });
    c.on('error', reject);
    c.on('connect', () => resolve({ got, send: (m) => c.write(JSON.stringify(m) + '\n'), close: () => c.end(),
      output: (id) => got.filter((m) => m.op === 'out' && m.id === id).map((m) => Buffer.from(m.data, 'base64').toString()).join('') }));
  });
}

export async function run(t, id, script, limits) {
  const host = launch();
  t.after(() => new Promise<any>((r) => host.stop(r)));
  if (await host.ready !== true) throw new Error('the session host did not start');
  const c = await connect(host.socket);
  t.after(() => c.close());
  const file = path.join(cwd, '.container-probe.sh');
  fs.writeFileSync(file, script);
  t.after(() => fs.rmSync(file, { force: true }));
  c.send({ op: 'spawn', id, cwd, env: { ROOM_ROLE: 'dev', OFFICE_TICKET_TOKEN: 'real-test' }, cmd: ['/bin/sh'], claudeArgs: ['--session-id', id], cols: 120, rows: 30, meta: { channel: 'real-test' }, container: limits });
  const exit = await until(() => c.got.find((m) => m.op === 'exit' && m.id === id), 'the session to end');
  return { exit, out: c.output(id) };
}
