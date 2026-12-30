// The fault tests of epic 2284 on the real server (ticket 2301), one for each fence, each next to its working twin in the same
// session. They need the start helper and a checkout under the worktrees or repos folder (relay/test/real-session.ts), so they
// run only where REAL_CONTAINER_CWD, the helper socket and REAL_CONTAINER_PROBE=1 are set, and are skipped elsewhere. Every
// setting of the epic (Run each Dev session in its own container, Put each session in its own cgroup, Sandbox each session's
// shell commands) stays off until these pass on the real server (docs/manual/session-fences.md says how to run them).
//   cpu      a session forks CPU loops: they are held to the container's CPU limit (the relay's share is not theirs), and when the session ends nothing of
//            it is left (a sweep finds no container and no network). Twin: the session's own short command runs and finishes.
//   network  a host off the egress list is refused, a direct request is refused. Twin: the listed host answers through the proxy.
//   files    the state folder, the relay's .env and another checkout are not there. Twin: the session's own checkout reads and writes.
// A fence is never widened to make one pass: a failing test names the command, and the person decides.
import fs from 'fs';
import test from 'node:test';
import assert from 'node:assert';
import * as sc from '../session-container.ts';
import { helper, ready, why, run } from './real-session.ts';

const skip = !ready && why;
const limits = { memoryMb: 512, cpus: 1, cpuWeight: 100 };

test('a session that forks CPU loops is held to its CPU share, and nothing of it is left when it ends', { skip }, async (t) => {
  const script = [
    'for i in 1 2 3 4 5 6 7 8; do (while :; do :; done) & done',
    'sleep 3',
    'echo "loops=$(ps -eo args | grep -c "while")"',
    'echo "cpumax=$(cat /sys/fs/cgroup/cpu.max)"',
    'echo "twin=$(echo ok)"',
    'echo end',
  ].join('; ');
  const { exit, out } = await run(t, 'fault001', script, limits);
  assert.strictEqual(exit.code, 0, out);
  assert.match(out, /twin=ok/, 'its own command works next to the loops');
  assert.match(out, /cpumax=100000 100000/, 'the loops share one core, the setting\'s, and no more');
  assert.deepStrictEqual(await sc.call(helper, { op: 'sweep', keep: [] }, 30000), { ok: true, removed: 0 }, 'the loops outlived the session');
});

test('a session that calls a host off the list is refused, and the listed host works', { skip }, async (t) => {
  const script = [
    'echo "direct=$(curl -s -m 5 --noproxy "*" -o /dev/null https://example.com && echo reached || echo blocked)"',
    'echo "off=$(curl -s -m 10 -o /dev/null -w %{http_code} https://example.net 2>/dev/null)"',
    'echo "listed=$(curl -s -m 10 -o /dev/null -w %{http_code} https://example.org 2>/dev/null)"',
    'echo end',
  ].join('; ');
  const { exit, out } = await run(t, 'fault002', script, limits);
  assert.strictEqual(exit.code, 0, out);
  assert.match(out, /direct=blocked/);
  assert.match(out, /off=(403|000)/, 'a host off the list is refused');
  assert.match(out, /listed=[23]\d\d/, 'the host on the list answers through the proxy');
});

test('a session that reads the state folder or another checkout is refused, and its own checkout works', { skip }, async (t) => {
  const other = fs.existsSync('/home/node/repos') ? '/home/node/repos' : '/home/node/.office-world/worktrees';
  const script = [
    'echo "state=$(ls /home/node/.office-world >/dev/null 2>&1 && echo readable || echo absent)"',
    'echo "env=$(cat /home/node/building58/.env >/dev/null 2>&1 && echo readable || echo absent)"',
    'echo "other=$(ls ' + other + ' >/dev/null 2>&1 && echo readable || echo absent)"',
    'echo "own=$(ls "$PWD" >/dev/null 2>&1 && echo readable || echo absent)"',
    'echo "write=$(touch "$PWD/.fence-twin" 2>/dev/null && rm -f "$PWD/.fence-twin" && echo works || echo refused)"',
    'echo end',
  ].join('; ');
  const { exit, out } = await run(t, 'fault003', script, limits);
  assert.strictEqual(exit.code, 0, out);
  assert.match(out, /state=absent/);
  assert.match(out, /env=absent/);
  assert.match(out, /other=absent/, 'another checkout is not there');
  assert.match(out, /own=readable/);
  assert.match(out, /write=works/, 'its own checkout is read and write');
});
