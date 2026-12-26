// The session host: owns each session's pty-bridge.py and the claude in it, so a relay restart does not
// touch them. The supervisor (relay/supervisor.ts) starts it once, and the relay connects to it over a
// local socket (relay/host-link.ts). When the relay restarts, the new one connects, gets each session's
// output so far, and carries on with the same processes.
//
// It lives as long as whoever started it: when its stdin closes, it ends every session and stops. So
// stopping the relay for good still ends the sessions, and the next start brings them back with
// claude --resume (relay/sessions.ts).
//
// A session that cannot start, such as one whose command line is too long (E2BIG), gets its error as output
// and an exit, and every other session keeps running.
//
// It loads once and runs until you stop the relay, so a change here or in pty-bridge.py needs a stop
// and start by hand. Keep it small: it knows nothing of the room, only processes and bytes.
//
// With a session user (relay/session-user.ts, in the container), each session's pty-bridge.py and its
// claude run as that user through setpriv, with no capabilities, so a session cannot open this socket,
// read this process's environment, or signal it. A host whose code on disk is from before the session user,
// as after a rollback, starts with no capabilities (relay/session-user.ts behind and bare).
//
// The socket is in a folder only you can open, and one connection is served at a time: a new one
// replaces the last. Each message is one line of JSON.
// The list reply says the VERSION of these messages the host speaks. A host from before VERSION says
// none, and counts as 1. OPS says the version each message to the host came in, so a newer relay sends
// an older host only what it knows (relay/host-link.ts). A new message to the host, or a new meaning for
// one, raises VERSION, and a new message goes in OPS with the new number.
//   to the host:   { op: 'list' }, { op: 'spawn', id, cwd, env, cmd, cols, rows, meta },
//                  { op: 'write', id, data (base64) }, { op: 'resize', id, cols, rows },
//                  { op: 'hangup', id }, { op: 'kill', id, signal },
//                  { op: 'end', id, pid }  ends one job of that session (relay/jobs.ts), and only a job, never the session
//   from the host: { op: 'list', version, sessions: [{ id, meta, cols, rows, exited, code, out (base64), jobs }] },
//                  { op: 'out', id, data (base64) }, { op: 'exit', id, code },
//                  { op: 'jobs', id, count, since, stuck: [{ pid, command, since }] }  when the commands its
//                  claude started and that still run change, or one becomes stuck (relay/jobs.ts). jobs in the list is the last of these, or null.
import { spawn } from 'child_process';
import fs from 'fs';
import net from 'net';
import os from 'os';
import path from 'path';
import * as jobs from './jobs.ts';
import * as sessionUser from './session-user.ts';

const KEEP = 256 * 1024;
const BRIDGE = path.join(import.meta.dirname, 'pty-bridge.py');
const ENDING = 3000;
const VERSION = 3;
const OPS = { list: 1, spawn: 1, write: 1, resize: 1, hangup: 1, kill: 1, end: 3 };

function serve(socket) {
  const sessions = new Map<any, any>();
  let client = null;
  const send = (msg) => { if (client && !client.destroyed) client.write(JSON.stringify(msg) + '\n'); };

  function start(m) {
    if (sessions.has(m.id)) return;
    const run = sessionUser.launch(['python3', BRIDGE, String(m.cols), String(m.rows)].concat(m.cmd), m.env);
    let child;
    try { child = spawn(run.cmd[0], run.cmd.slice(1), { cwd: m.cwd, env: run.env, stdio: ['pipe', 'pipe', 'pipe', 'pipe'] }); } catch (err) {
      send({ op: 'out', id: m.id, data: Buffer.from('\r\nCould not start the terminal: ' + err.message + '\r\n').toString('base64') });
      send({ op: 'exit', id: m.id, code: 1 });
      return;
    }
    const s = { id: m.id, meta: m.meta, cols: m.cols, rows: m.rows, child, out: [], outSize: 0, exited: false, code: null };
    sessions.set(m.id, s);
    const out = (buf) => {
      s.out.push(buf); s.outSize += buf.length;
      while (s.outSize > KEEP && s.out.length > 1) s.outSize -= s.out.shift().length;
      send({ op: 'out', id: s.id, data: buf.toString('base64') });
    };
    child.stdin.on('error', () => {});
    child.stdio[3].on('error', () => {});
    child.stdout.on('data', out);
    child.stderr.on('data', out);
    child.on('error', (err: any) => out(Buffer.from('\r\nCould not start the terminal: ' + (err.code === 'ENOENT' ? run.cmd[0] + ' was not found.' : err.message) + '\r\n')));
    child.on('close', (code) => {
      s.exited = true; s.code = code;
      if (client && !client.destroyed) { send({ op: 'exit', id: s.id, code }); sessions.delete(s.id); }
    });
  }

  function handle(m) {
    const s = sessions.get(m.id);
    if (m.op === 'list') {
      send({ op: 'list', version: VERSION, sessions: [...sessions.values()].map((x) => ({ id: x.id, meta: x.meta, cols: x.cols, rows: x.rows, exited: x.exited, code: x.code, out: Buffer.concat(x.out).toString('base64'), jobs: x.jobs || null })) });
      for (const x of sessions.values()) if (x.exited) sessions.delete(x.id);
    } else if (m.op === 'spawn') start(m);
    else if (!s || s.exited) return;
    else if (m.op === 'write') s.child.stdin.write(Buffer.from(String(m.data), 'base64'));
    else if (m.op === 'resize') { s.cols = m.cols; s.rows = m.rows; s.child.stdio[3].write(m.cols + ' ' + m.rows + '\n'); }
    else if (m.op === 'hangup') s.child.stdin.end();
    else if (m.op === 'end') jobs.endIn(s, Number(m.pid), () => {});
    else if (m.op === 'kill') { try { s.child.kill(m.signal || 'SIGTERM'); } catch (e) { /* gone */ } }
  }

  jobs.watch(() => [...sessions.values()].filter((s) => !s.exited), (s, j) => { s.jobs = j; send({ op: 'jobs', id: s.id, count: j.count, since: j.since, stuck: j.stuck }); });

  const server = net.createServer((conn) => {
    if (client) client.destroy();
    client = conn;
    let pending = '';
    conn.setEncoding('utf8');
    conn.on('data', (d) => {
      pending += d;
      const lines = pending.split('\n'); pending = lines.pop();
      for (const line of lines) { let m; try { m = JSON.parse(line); } catch (e) { continue; } if (m && typeof m === 'object') handle(m); }
    });
    conn.on('error', () => {});
    conn.on('close', () => { if (client === conn) client = null; });
  });
  server.listen(socket, () => { fs.chmodSync(socket, 0o600); process.stdout.write('ready\n'); });

  let ending = false;
  function end() {
    if (ending) return;
    ending = true;
    server.close();
    const left = () => [...sessions.values()].filter((s) => !s.exited);
    for (const s of left()) { try { s.child.kill('SIGTERM'); } catch (e) { /* gone */ } }
    const started = Date.now();
    const timer = setInterval(() => {
      if (left().length && Date.now() - started < ENDING) return;
      for (const s of left()) { try { s.child.kill('SIGKILL'); } catch (e) { /* gone */ } }
      clearInterval(timer);
      try { fs.rmSync(path.dirname(socket), { recursive: true, force: true }); } catch (e) { /* gone */ }
      process.exit(0);
    }, 50);
  }
  process.stdin.on('end', end); process.stdin.on('error', end); process.stdin.resume();
  for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(sig, end);
}

function launch() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-host-'));
  const socket = path.join(dir, 'host.sock');
  let start = { cmd: [process.execPath, import.meta.filename, socket], env: process.env };
  if (sessionUser.behind(import.meta.dirname)) start = sessionUser.bare(start.cmd, process.env);
  const child = spawn(start.cmd[0], start.cmd.slice(1), { env: start.env, stdio: ['pipe', 'pipe', 'inherit'], detached: true });
  child.stdin.on('error', () => {});
  const ready = new Promise((resolve) => {
    child.stdout.once('data', () => resolve(true));
    child.once('exit', () => resolve(false));
  });
  const stop = (done) => {
    if (child.exitCode !== null || child.signalCode) { done(); return; }
    child.once('exit', () => done());
    child.stdin.end();
    setTimeout(() => { if (child.exitCode === null) child.kill('SIGKILL'); }, ENDING + 2000).unref();
  };
  return { socket, child, ready, stop };
}

if (import.meta.main) serve(process.argv[2]);

export { launch, VERSION, OPS };
