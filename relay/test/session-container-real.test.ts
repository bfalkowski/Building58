// The container for each session on the real server (ticket 2300). It needs the start helper (the sessions service of
// compose.yaml) and a checkout of the room's under the worktrees or repos folder, so it runs only when
// REAL_CONTAINER_CWD names that checkout and ROOM_SESSION_HELPER_SOCKET and ROOM_SESSION_HOLDERS are set (the room's
// container has them). Elsewhere it is skipped, and the setting Run each Dev session in its own container stays off
// until it passes on the real server (docs/manual/session-containers.md says how to run it).
// It starts real sessions through the real host and the real helper and checks, from inside each one, that its checkout is
// there and the state folder is not, that it holds no key of the relay, that it reaches no host but through the proxy and is refused
// one off the list, and that it is held to its memory limit; and, from outside, that nothing is left after it ends.
// A request names no command, so the helper must run with HELPER_CLAUDE=/opt/building58/relay/test/container-probe.sh (a stand-in
// for claude that runs the script this test leaves in the checkout), and REAL_CONTAINER_PROBE=1 says it does.
import fs from 'fs';
import net from 'net';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import { createRequire } from 'node:module';
import * as sc from '../session-container.ts';
import { launch } from '../session-host.ts';
const require = createRequire(import.meta.url);
const { until } = require('./helpers.ts');

const cwd = process.env.REAL_CONTAINER_CWD, helper = sc.helperOf(), holders = sc.holdersOf();
const ready = !!(cwd && helper && holders && process.env.REAL_CONTAINER_PROBE === '1');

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

async function run(t, id, script, limits) {
  const host = launch();
  t.after(() => new Promise<any>((r) => host.stop(r)));
  assert.strictEqual(await host.ready, true);
  const c = await connect(host.socket);
  t.after(() => c.close());
  const file = path.join(cwd, '.container-probe.sh');
  fs.writeFileSync(file, script);
  t.after(() => fs.rmSync(file, { force: true }));
  c.send({ op: 'spawn', id, cwd, env: { ROOM_ROLE: 'dev', OFFICE_TICKET_TOKEN: 'real-test' }, cmd: ['/bin/sh'], claudeArgs: ['--session-id', id], cols: 120, rows: 30, meta: { channel: 'real-test' }, container: limits });
  const exit = await until(() => c.got.find((m) => m.op === 'exit' && m.id === id), 'the session to end');
  return { exit, out: c.output(id) };
}

test('a session runs in its own container with its checkout and no state folder, and the container is gone when it ends', { skip: !ready && 'needs the start helper, REAL_CONTAINER_CWD and REAL_CONTAINER_PROBE (the real server)' }, async (t) => {
  const script = [
    'echo "host=$(hostname)"',
    'echo "user=$(id -u)"',
    'echo "checkout=$(test -d "$PWD/.git" -o -f "$PWD/.git" && echo yes || echo no)"',
    'echo "state=$(ls /home/node/.office-world >/dev/null 2>&1 && echo readable || echo absent)"',
    'echo "env=$(env | grep -c -e ^RELAY_KEY -e ^GITHUB_APP_PRIV -e ^RELAY_DATABASE)"',
    'echo "root=$(touch /usr/x 2>/dev/null && echo writable || echo readonly)"',
    'echo "direct=$(curl -s -m 5 --noproxy "*" -o /dev/null https://example.com && echo reached || echo blocked)"',
    'echo "listed=$(curl -s -m 10 -o /dev/null -w %{http_code} https://example.org 2>/dev/null)"',
    'echo "memory=$(cat /sys/fs/cgroup/memory.max)"',
    'echo end',
  ].join('; ');
  const { exit, out } = await run(t, 'real0001', script, { memoryMb: 512, cpus: 1, cpuWeight: 100 });
  assert.strictEqual(exit.code, 0, out);
  assert.match(out, /host=session/);
  assert.match(out, /user=1001/, 'the session user, not the relay\'s');
  assert.match(out, /checkout=yes/);
  assert.match(out, /state=absent/, 'no state folder');
  assert.match(out, /env=0/, 'none of the relay\'s keys');
  assert.match(out, /root=readonly/);
  assert.match(out, /direct=blocked/, 'no way out but the proxy');
  assert.match(out, /listed=(403|000)/, 'a host off the list is refused');
  assert.match(out, new RegExp('memory=' + 512 * 1048576));
  const after = await sc.call(helper, { op: 'sweep', keep: [] }, 30000);
  assert.deepStrictEqual(after, { ok: true, removed: 0 }, 'no container and no network was left for a sweep to remove');
});

test('a session that takes more memory than its limit is ended, and the room\'s share is not touched', { skip: !ready && 'needs the start helper, REAL_CONTAINER_CWD and REAL_CONTAINER_PROBE (the real server)' }, async (t) => {
  const { exit, out } = await run(t, 'real0002', 'python3 -c "x = bytearray(600 * 1024 * 1024); print(\\"survived\\")"; echo "code=$?"', { memoryMb: 128, cpus: 1, cpuWeight: 100 });
  assert.ok(!/survived/.test(out), out);
  assert.notStrictEqual(exit.code, undefined);
  assert.deepStrictEqual(await sc.call(helper, { op: 'sweep', keep: [] }, 30000), { ok: true, removed: 0 });
});
