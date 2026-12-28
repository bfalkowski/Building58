// An Update that changes the session host's code restarts the relay, and the supervisor (relay/supervisor.ts) hands the
// live sessions to a new host first. The relay here is a stand-in that starts a session on its first run, exits with
// RESTART, and on its second run checks the session on the socket it was given: the same process, its output so far,
// and it still takes input. The supervisor runs in a group of its own, and each test kills the whole group at its end, pass, fail or
// time out, so the stand-in relay and the session host under it never outlive it (ticket 2163: one ran 26 hours at 92 percent of a core). A change to a file that is not the host's does not start a handoff.
import { createRequire } from 'node:module';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawn } from 'child_process';
import test from 'node:test';
import assert from 'node:assert';
import { survivors } from './leaks.ts';

const require = createRequire(import.meta.url);
const { until } = require('./helpers.ts');
const RELAY = path.join(import.meta.dirname, '..');
const COPIES = ['session-host.ts', 'jobs.ts', 'session-user.ts', 'pty-holder.py', 'pty-bridge.py', 'rollback.ts', 'clean.ts'];
const STAND_IN = `
import fs from 'fs';
import net from 'net';
const dir = process.env.HANDOFF_DIR;
const note = (o) => fs.appendFileSync(dir + '/notes.jsonl', JSON.stringify(o) + '\\n');
const dial = () => new Promise((resolve) => { const x = net.createConnection(process.env.RELAY_HOST_SOCKET); x.once('connect', () => resolve(x)); x.once('error', () => setTimeout(() => resolve(dial()), 50)); });
const c = await dial();
const got = [];
let pending = '';
c.on('data', (d) => { pending += d; const l = pending.split('\\n'); pending = l.pop(); for (const x of l) got.push(JSON.parse(x)); });
const send = (m) => c.write(JSON.stringify(m) + '\\n');
const until = async (fn) => { for (let i = 0; i < 200; i++) { const v = fn(); if (v) return v; await new Promise((r) => setTimeout(r, 50)); } throw new Error('timed out'); };
const text = (id) => got.filter((m) => m.op === 'out' && m.id === id).map((m) => Buffer.from(m.data, 'base64').toString()).join('');
if (process.env.RELAY_STARTS === '1') {
  send({ op: 'spawn', id: 'aaaaaaaaaaaa', cwd: process.cwd(), env: process.env, cmd: ['/bin/sh', '-c', 'echo "pid $$"; exec cat'], cols: 80, rows: 24, meta: {} });
  const pid = Number((await until(() => text('aaaaaaaaaaaa').match(/pid (\\d+)/)))[1]);
  send({ op: 'write', id: 'aaaaaaaaaaaa', data: Buffer.from('one\\r').toString('base64') });
  await until(() => /one/.test(text('aaaaaaaaaaaa').replace(/pid \\d+/, '')));
  note({ run: 1, pid, socket: process.env.RELAY_HOST_SOCKET, handoff: process.env.RELAY_HOST_HANDOFF });
  await until(() => fs.existsSync(dir + '/go'));
  process.exit(75);
}
send({ op: 'list' });
const list = await until(() => got.find((m) => m.op === 'list'));
send({ op: 'write', id: 'aaaaaaaaaaaa', data: Buffer.from('two\\r').toString('base64') });
await until(() => /two/.test(text('aaaaaaaaaaaa')));
note({ run: 2, socket: process.env.RELAY_HOST_SOCKET, handoff: process.env.RELAY_HOST_HANDOFF, before: Buffer.from(list.sessions[0].out, 'base64').toString(), ids: list.sessions.map((s) => s.id) });
process.exit(0);
`;

async function run(t, changeHost, extra?) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-sup-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const f of COPIES) fs.copyFileSync(path.join(RELAY, f), path.join(dir, f));
  fs.writeFileSync(path.join(dir, 'server.ts'), STAND_IN);
  const env: any = { ...process.env };
  for (const k of Object.keys(env)) if (/^(RELAY_|ROOM_SESSION_|ROOM_SHARED_)/.test(k)) delete env[k];
  const mark = 'handoff-' + process.pid + '-' + path.basename(dir);
  Object.assign(env, { TEST_RUN_ID: mark, HANDOFF_DIR: dir, RELAY_TERMINAL: '1', RELAY_HOST_HANDOFF_MS: '4000' }, extra);
  const child = spawn(process.execPath, [path.join(import.meta.dirname, 'handoff-supervisor.ts')], { env, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
  let log = '';
  child.stdout.on('data', (d) => { log += d; }); child.stderr.on('data', (d) => { log += d; });
  const stop = () => { try { process.kill(-child.pid, 'SIGKILL'); } catch (e) { /* already gone */ } };
  t.after(stop);
  const noteFile = path.join(dir, 'notes.jsonl');
  const done = new Promise<number>((r) => child.once('exit', (code) => r(code)));
  await until(() => fs.existsSync(noteFile), 'the first relay to start its session');
  if (changeHost) fs.appendFileSync(path.join(dir, changeHost), '\n');
  fs.writeFileSync(path.join(dir, 'go'), '');
  const code = await done;
  const notes = fs.readFileSync(noteFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  stop();
  await until(() => survivors(mark).length === 0, 'the supervisor\'s group, and everything it started, to be gone');
  return { code, notes, log };
}

test('Update with a changed session host hands the live session to a new host, and the relay after it finds it running', async (t) => {
  const r = await run(t, 'session-host.ts');
  assert.strictEqual(r.code, 0, r.log);
  const [one, two] = r.notes;
  assert.strictEqual(one.handoff, 'capable');
  assert.strictEqual(two.handoff, 'ok');
  assert.notStrictEqual(two.socket, one.socket, 'the relay is told the new host\'s socket');
  assert.deepStrictEqual(two.ids, ['aaaaaaaaaaaa']);
  assert.match(two.before, new RegExp('pid ' + one.pid)); assert.match(two.before, /one/);
  assert.match(r.log, /The session host handed its 1 session to a new host, on the code on disk\. No session ended\./);
});

test('Update with the host\'s code as it was starts no handoff, and the session still runs on the same host', async (t) => {
  const r = await run(t, null);
  const [one, two] = r.notes;
  assert.strictEqual(two.socket, one.socket);
  assert.strictEqual(two.handoff, 'capable');
  assert.doesNotMatch(r.log, /handed its/);
  assert.deepStrictEqual(two.ids, ['aaaaaaaaaaaa']);
});

test('when the new host refuses, the supervisor logs why, the session stays on its host, and the relay is told the handoff failed', async (t) => {
  const r = await run(t, 'session-host.ts', { RELAY_HOST_HANDOFF_FILE: path.join(import.meta.dirname, 'handoff-stub.ts'), HANDOFF_STUB_MODE: 'nak' });
  const [one, two] = r.notes;
  assert.strictEqual(two.handoff, 'failed');
  assert.strictEqual(two.socket, one.socket);
  assert.deepStrictEqual(two.ids, ['aaaaaaaaaaaa']);
  assert.match(two.before, new RegExp('pid ' + one.pid));
  assert.match(r.log, /could not hand its sessions to a new host: the new host refused: stub says no\. Every session stays on the host it has/);
});
