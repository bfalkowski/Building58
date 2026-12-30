// The session host: owns each session's pty-bridge.py and the claude in it, so a relay restart does not
// touch them. The supervisor (relay/supervisor.ts) starts it once, and the relay connects to it over a
// local socket (relay/host-link.ts). When the relay restarts, the new one connects, gets each session's
// output so far, and carries on with the same processes.
//
// Each session runs as host > pty-holder.py > pty-bridge.py > claude. The holder (relay/pty-holder.py) runs as
// the host's user, listens on its own socket in the host's private folder, keeps the last KEEP bytes of the
// session's output, and starts the bridge with pipes. A session cannot open that folder, and the bridge's
// fds never reach it. The host talks to each holder in frames (the header of pty-holder.py), and learns a
// session's exit code from the holder, which waits for the bridge itself.
//
// It lives as long as whoever started it: when its stdin closes, it ends every session and stops. So
// stopping the relay for good still ends the sessions, and the next start brings them back with
// claude --resume (relay/sessions.ts). A host that was started by a handoff (below) has no stdin to
// watch: the supervisor keeps a watch connection to it, and when that closes it does the same.
//
// A session that cannot start, such as one whose command line is too long (E2BIG), gets its error as output
// and an exit, and every other session keeps running.
//
// The connection that asks for a handoff is not the relay's, so the host sends it nothing but the handoff reply, and the supervisor
// skips any other line a host from before this change sends it, so a busy session never turns a handoff into "undefined". The same goes for the adopt and commit steps, and the old host skips any other line a new host sends it.
//
// Update hands the host over without ending a session. A change to this file (or to jobs.ts, session-user.ts or
// pty-holder.py) does not wait for a stop and start by hand: when the relay restarts for an Update, the
// supervisor (relay/supervisor.ts) sends { op: 'handoff' } and this host does, in this order:
//   1. starts a new host from the code on disk (RELAY_HOST_HANDOFF_FILE names another file, for the tests),
//      with the same environment, in the same folder, on a new socket there, and OFFICE_HOST_HANDOFF=1;
//   2. sends it { op: 'adopt', epoch, sessions: [{ id, meta, cols, rows, out (base64), offset, sock, exited, code }] }
//      and the new host answers ack (it reached every holder) or nak with a reason;
//   3. on ack sends commit, and the new host attaches to each holder with the epoch, from the offset its
//      snapshot ends at, so no output is lost or repeated. A holder serves the highest epoch, and tells the
//      host it replaces. The new host answers done, or nak;
//   4. on done replies to the supervisor with the new socket and the new host's pid, leaves its socket
//      and the folder to the new host, and exits without ending a session.
// Each wait is HANDOFF_ACK_MS (RELAY_HOST_HANDOFF_MS in the tests). On a nak, a time-out or the new host
// stopping, this host stops the new one, takes every holder back with a higher epoch, and keeps serving all
// its sessions, and the reply to the supervisor says why. A new host that does not know adopt, such as one from
// older code, never answers, and that is a time-out. While a handoff runs, no exit is told to a connection
// and no session is dropped, so the new host finds each one. Out of scope: a new pty-bridge.py for a live session.
//
// A session that a host from before the holder started has no holder, so its host cannot hand it over:
// the host before this one is replaced by a stop and start, as before.
//
// A change to pty-bridge.py or pty-holder.py is used by each session that starts after it. A live session keeps
// its own.
//
// With a session user (relay/session-user.ts, in the container), each session's pty-bridge.py and its
// claude run as that user through setpriv, with no capabilities, so a session cannot open this socket,
// read this process's environment, or signal it. The holder and the host keep their user. A host whose code
// on disk is from before the session user, as after a rollback, starts with no capabilities
// (relay/session-user.ts behind and bare), a new host started by a handoff too.
//
// The socket is in a folder only you can open, and one connection is served at a time: a new one
// replaces the last, once it sends its first message. A watch connection does not replace it.
// Each message is one line of JSON.
// The list reply says the VERSION of these messages the host speaks. A host from before VERSION says
// none, and counts as 1. OPS says the version each message to the host came in, so a newer relay sends
// an older host only what it knows (relay/host-link.ts). A new message to the host, or a new meaning for
// one, raises VERSION, and a new message goes in OPS with the new number.
//   to the host:   { op: 'list' }, { op: 'spawn', id, cwd, env, cmd, cols, rows, meta },
//                  { op: 'write', id, data (base64) }, { op: 'resize', id, cols, rows },
//                  { op: 'hangup', id }, { op: 'kill', id, signal },
//                  A spawn may carry cgroup: { root, memoryMax, cpuWeight, reservedCores } (relay/session-cgroup.ts): the session
//                  and every program it starts run in their own cgroup, end together, and an exit says oom: { memoryMb } when
//                  the system ended them for memory. With no cgroup, or one that cannot be made, the session runs as before and
//                  says so in its output. An older host ignores the field, so VERSION stays.
//                  A spawn may carry container: { memoryMb, cpus, cpuWeight } (VERSION 5, relay/session-container.ts): the session runs in its own
//                  container, started by the start helper (ROOM_SESSION_HELPER_SOCKET), with its pty holder inside it. The host dials the
//                  holder's socket in ROOM_SESSION_HOLDERS and speaks the same frames. It never starts the session outside a container
//                  when it was asked for one: with no helper, a refusal or no holder socket in CONTAINER_START_MS the session ends with
//                  exit code 1 and says why. The host stops the container (and its network) when the session ends and when the host
//                  ends. A container's pids are not this host's, so jobs, signals by pid and the memory-kill note do not apply to it.
//                  { op: 'end', id, pid }  ends one job of that session (relay/jobs.ts), and only a job, never the session
//                  { op: 'handoff' }  from the supervisor, never the relay: hand every session to a new host. The reply is
//                  { op: 'handoff', ok, why, socket, pid, count }. { op: 'adopt', ... }, { op: 'commit' } and { op: 'watch' }
//                  are the steps of the new host's side, and only a host started by a handoff answers adopt.
//   from the host: { op: 'list', version, sessions: [{ id, meta, cols, rows, exited, code, out (base64), jobs }] },
//                  { op: 'out', id, data (base64) }, { op: 'exit', id, code, oom? } (oom: { memoryMb } after a memory kill; relay/tasks.ts notes it on the task, and
//                  one the relay missed stays in the next list as oom), { op: 'limit', id, why } when a session starts with no cgroup, the handoff snapshot also carries each session's cg,
//                  { op: 'jobs', id, count, since, stuck: [{ pid, command, since }] }  when the commands its
//                  claude started and that still run change, or one becomes stuck (relay/jobs.ts). jobs in the list is the last of these, or null.
import { spawn } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import net from 'net';
import os from 'os';
import path from 'path';
import * as jobs from './jobs.ts';
import * as sessionUser from './session-user.ts';
import * as cgroups from './session-cgroup.ts';
import * as containers from './session-container.ts';

const KEEP = 256 * 1024;
const BRIDGE = path.join(import.meta.dirname, 'pty-bridge.py');
const HOLDER = path.join(import.meta.dirname, 'pty-holder.py');
const ENDING = 3000;
const HANDOFF_ACK_MS = 5000;
const VERSION = 5;
const CONTAINER_VERSION = 5;
const CONTAINER_START_MS = 60000;
const OPS = { list: 1, spawn: 1, write: 1, resize: 1, hangup: 1, kill: 1, end: 3, handoff: 4, adopt: 4, commit: 4, watch: 4 };
const HEAD = 5;
const CODE = ['session-host.ts', 'jobs.ts', 'session-user.ts', 'session-cgroup.ts', 'session-container.ts', 'pty-holder.py'];

const ackMs = () => (Number(process.env.RELAY_HOST_HANDOFF_MS) > 0 ? Number(process.env.RELAY_HOST_HANDOFF_MS) : HANDOFF_ACK_MS);
const frame = (kind, payload?) => { const body = payload === undefined ? Buffer.alloc(0) : Buffer.isBuffer(payload) ? payload : Buffer.from(typeof payload === 'string' ? payload : JSON.stringify(payload)); const h = Buffer.alloc(HEAD); h.write(kind, 0, 'latin1'); h.writeUInt32BE(body.length, 1); return Buffer.concat([h, body]); };
const quiet = (fn) => { try { fn(); return true; } catch (e) { return false; } };
const withLimit = (promise, ms, why) => { let t; return Promise.race([promise, new Promise((_, no) => { t = setTimeout(() => no(new Error(why)), ms); })]).finally(() => clearTimeout(t)); };

function dial(socket, until, stopped?) {
  return new Promise<any>((resolve, reject) => {
    const once = () => {
      if (stopped && stopped()) { reject(new Error(stopped())); return; }
      if (Date.now() >= until) { reject(new Error('it did not listen in time')); return; }
      const c = net.createConnection(socket);
      c.once('connect', () => resolve(c));
      c.once('error', () => { c.destroy(); setTimeout(once, 20); });
    };
    once();
  });
}

function lines(conn) {
  const queue = [], waiting = [];
  let pending = '', closed = false;
  conn.setEncoding('utf8');
  conn.on('data', (d) => {
    pending += d;
    const parts = pending.split('\n'); pending = parts.pop();
    for (const l of parts) { let m; try { m = JSON.parse(l); } catch (e) { continue; } if (waiting.length) waiting.shift().ok(m); else queue.push(m); }
  });
  const done = () => { closed = true; for (const w of waiting.splice(0)) w.no(new Error('the connection closed')); };
  conn.on('close', done); conn.on('error', () => {});
  return { next: () => new Promise<any>((ok, no) => { if (queue.length) ok(queue.shift()); else if (closed) no(new Error('the connection closed')); else waiting.push({ ok, no }); }) };
}

function holderLink(conn, on) {
  let pending = Buffer.alloc(0);
  conn.on('data', (d) => {
    pending = Buffer.concat([pending, d]);
    while (pending.length >= HEAD) {
      const n = pending.readUInt32BE(1);
      if (pending.length < HEAD + n) return;
      const kind = pending.toString('latin1', 0, 1), payload = pending.subarray(HEAD, HEAD + n);
      pending = pending.subarray(HEAD + n);
      on(kind, payload);
    }
  });
}

function serve(socket) {
  const sessions = new Map<any, any>();
  const folder = path.dirname(socket);
  const adopting = process.env.OFFICE_HOST_HANDOFF === '1';
  delete process.env.OFFICE_HOST_HANDOFF;
  let client = null, watcher = null, handing = false, incoming = null, epoch = 1, counter = 0;
  const send = (msg) => { if (client && !client.destroyed) client.write(JSON.stringify(msg) + '\n'); };
  const tell = (to, msg) => { if (to && !to.destroyed) to.write(JSON.stringify(msg) + '\n'); };

  const out = (s, buf) => {
    s.out.push(buf); s.outSize += buf.length; s.offset += buf.length;
    while (s.outSize > KEEP && s.out.length > 1) s.outSize -= s.out.shift().length;
    send({ op: 'out', id: s.id, data: buf.toString('base64') });
  };
  const drop = (s) => { sessions.delete(s.id); if (s.conn && !s.conn.destroyed) { s.conn.end(frame('D')); } };
  function finish(s, code) {
    if (s.exited) return;
    s.exited = true; s.code = code;
    if (s.ct) halt(s);
    const oom = ended(s);
    if (client && !client.destroyed && !handing) { send(Object.assign({ op: 'exit', id: s.id, code }, oom ? { oom } : {})); drop(s); }
  }
  const say = (s, text) => out(s, Buffer.from(text));
  const halt = (s) => { const helper = containers.helperOf(); return helper ? containers.call(helper, { op: 'stop', id: s.id }, 20000) : Promise.resolve(null); };
  function ended(s) {
    if (s.oom) return s.oom;
    if (!s.cg) return null;
    const r = cgroups.stop(s.cg, s.id);
    if (r.oomKills <= 0) return null;
    const mb = r.memoryMax ? Math.round(r.memoryMax / 1048576) : null;
    say(s, '\r\nThis session hit its memory limit' + (mb ? ' of ' + mb + ' MB' : '') + ', and the system ended it and every program it started.\r\n');
    return (s.oom = { memoryMb: mb });
  }
  function place(m, note) {
    const c = m.cgroup;
    if (!c || typeof c.root !== 'string' || !(c.memoryMax > 0)) return null;
    const ready = cgroups.prepare(c.root, { reservedCores: Number(c.reservedCores) || 0 });
    if (ready.ok) cgroups.sweep(c.root, [...sessions.keys(), m.id]);
    const made = ready.ok ? cgroups.create(c.root, m.id, { memoryMax: c.memoryMax, cpuWeight: Number(c.cpuWeight) || 100 }) : ready;
    if (made.ok) return c.root;
    note.why = made.why;
    note.late.push('\r\nThis session runs with no cgroup limit: ' + made.why + '\r\n');
    return null;
  }

  function attach(s, at, from) {
    return new Promise<void>((resolve, reject) => {
      const conn = net.createConnection(s.sock);
      let settled = false;
      const fail = (err) => { if (!settled) { settled = true; reject(err); conn.destroy(); } };
      conn.on('error', (err) => fail(err));
      conn.on('connect', () => { conn.write(frame('A', { epoch: at, from })); });
      holderLink(conn, (kind, payload) => {
        if (kind === 'T') {
          const info = JSON.parse(payload.toString());
          s.pid = s.ct ? null : info.pid; s.child = { pid: info.pid, kill: (sig) => holderSend(s, 'S', { signal: os.constants.signals[sig || 'SIGTERM'] }) };
          if (s.conn && s.conn !== conn) s.conn.destroy();
          s.conn = conn; s.attached = true; settled = true; resolve();
        } else if (kind === 'N') fail(new Error('the holder serves a newer host'));
        else if (s.conn !== conn) return;
        else if (kind === 'O') out(s, Buffer.from(payload));
        else if (kind === 'X') finish(s, JSON.parse(payload.toString()).code);
      });
      conn.on('close', () => {
        fail(new Error('the holder closed'));
        if (s.conn === conn && !s.exited && !s.moving) finish(s, null);
      });
    });
  }
  function holderSend(s, kind, payload?) {
    const f = frame(kind, payload);
    if (s.conn && !s.conn.destroyed) s.conn.write(f); else if (!s.attached && !s.exited) s.early.push(f);
  }

  function startInContainer(m) {
    const helper = containers.helperOf(), holders = containers.holdersOf();
    const s: any = { id: m.id, meta: m.meta, cols: m.cols, rows: m.rows, sock: holders ? containers.holderSock(holders, m.id) : null, holder: null, out: [], outSize: 0, offset: 0, exited: false, code: null, conn: null, attached: false, early: [], child: null, cg: null, ct: true };
    sessions.set(m.id, s);
    const refuse = (why) => { say(s, '\r\nCould not start the container: ' + why + '\r\n'); send({ op: 'limit', id: m.id, why: 'container: ' + why }); finish(s, 1); };
    if (!helper || !holders) { refuse('this room has no start helper (ROOM_SESSION_HELPER_SOCKET and ROOM_SESSION_HOLDERS), so the session does not run outside a container.'); return; }
    const until = Date.now() + CONTAINER_START_MS;
    containers.call(helper, containers.requestOf(m), CONTAINER_START_MS).then(async (r) => {
      if (!r.ok) throw new Error(r.why || 'the helper refused');
      const probe = await dial(s.sock, until, () => (s.exited ? 'the session ended' : null));
      probe.destroy();
      await attach(s, 1, 0);
      for (const f of s.early.splice(0)) s.conn.write(f);
    }).catch((err) => { halt(s); if (!s.exited) refuse(err.message); });
  }

  function start(m) {
    if (sessions.has(m.id)) return;
    if (m.container) { startInContainer(m); return; }
    const run = sessionUser.launch(['python3', BRIDGE, String(m.cols), String(m.rows)].concat(m.cmd), m.env);
    const note: any = { late: [] };
    const cg = place(m, note);
    const sock = path.join(folder, 'h' + process.pid + '-' + (++counter) + '-' + Math.random().toString(36).slice(2, 8) + '.sock');
    let holder;
    const holderCmd = ['python3', HOLDER, sock, String(KEEP)].concat(run.cmd);
    const launch = cg ? ['sh', '-c', 'echo $$ > "$0" || echo "Could not join the session\'s cgroup" >&2; exec "$@"', cgroups.procsFile(cg, m.id)].concat(holderCmd) : holderCmd;
    try { holder = spawn(launch[0], launch.slice(1), { cwd: m.cwd, env: run.env, stdio: ['ignore', 'pipe', 'inherit'] }); } catch (err) {
      if (cg) cgroups.stop(cg, m.id);
      send({ op: 'out', id: m.id, data: Buffer.from('\r\nCould not start the terminal: ' + err.message + '\r\n').toString('base64') });
      send({ op: 'exit', id: m.id, code: 1 });
      return;
    }
    const s: any = { id: m.id, meta: m.meta, cols: m.cols, rows: m.rows, sock, holder, out: [], outSize: 0, offset: 0, exited: false, code: null, conn: null, attached: false, early: [], child: null, cg };
    sessions.set(m.id, s);
    for (const text of note.late) say(s, text);
    if (note.why) send({ op: 'limit', id: m.id, why: note.why });
    holder.on('error', (err: any) => { say(s, '\r\nCould not start the terminal: ' + (err.code === 'ENOENT' ? 'python3 was not found.' : err.message) + '\r\n'); finish(s, 1); });
    holder.on('close', (code) => { if (!s.attached) { if (!s.exited) say(s, '\r\nCould not start the terminal: its holder stopped.\r\n'); finish(s, code === null ? 1 : code); } });
    holder.stdout.once('data', () => {
      attach(s, 1, 0).then(() => { for (const f of s.early.splice(0)) s.conn.write(f); }, (err) => { say(s, '\r\nCould not reach the terminal: ' + err.message + '\r\n'); finish(s, 1); });
    });
    holder.stdout.resume();
  }

  const view = (x) => ({ id: x.id, meta: x.meta, cols: x.cols, rows: x.rows, exited: x.exited, code: x.code, oom: x.oom || null, out: Buffer.concat(x.out).toString('base64'), jobs: x.jobs || null });

  function handle(m, conn) {
    const s = sessions.get(m.id);
    if (m.op === 'list') {
      send({ op: 'list', version: VERSION, sessions: [...sessions.values()].map(view) });
      for (const x of sessions.values()) if (x.exited) drop(x);
    } else if (m.op === 'spawn') start(m);
    else if (m.op === 'handoff') handOff(conn);
    else if (m.op === 'adopt') adopt(m, conn);
    else if (m.op === 'commit') commit(conn);
    else if (!s || s.exited) return;
    else if (m.op === 'write') holderSend(s, 'W', Buffer.from(String(m.data), 'base64'));
    else if (m.op === 'resize') { s.cols = m.cols; s.rows = m.rows; holderSend(s, 'R', m.cols + ' ' + m.rows); }
    else if (m.op === 'hangup') holderSend(s, 'H');
    else if (m.op === 'end') { if (!s.ct) jobs.endIn(s, Number(m.pid), () => {}); }
    else if (m.op === 'kill') holderSend(s, 'S', { signal: os.constants.signals[m.signal || 'SIGTERM'] || 15 });
  }

  jobs.watch(() => [...sessions.values()].filter((s) => !s.exited && !s.ct), (s, j) => { s.jobs = j; send({ op: 'jobs', id: s.id, count: j.count, since: j.since, stuck: j.stuck }); });

  function probe(sock, until) {
    return dial(sock, until).then((c) => new Promise<void>((resolve, reject) => {
      holderLink(c, (kind) => { if (kind === 'P') { c.destroy(); resolve(); } });
      c.on('error', reject); c.on('close', () => reject(new Error('the holder closed')));
      c.write(frame('P'));
    }));
  }

  function adopt(m, conn) {
    if (!adopting || incoming || !Array.isArray(m.sessions)) { tell(conn, { op: 'nak', why: 'this host takes no sessions' }); return; }
    const list = m.sessions;
    const bad = list.find((x) => !x || typeof x.id !== 'string' || typeof x.sock !== 'string' || (x.ct ? path.dirname(path.dirname(x.sock)) !== containers.holdersOf() : path.dirname(x.sock) !== folder));
    if (bad) { tell(conn, { op: 'nak', why: 'a session in the snapshot is not one of this folder\'s' }); return; }
    incoming = { epoch: Number(m.epoch) || 1, sessions: list.map((x) => {
      const buf = Buffer.from(String(x.out || ''), 'base64');
      return { id: x.id, meta: x.meta, cols: x.cols, rows: x.rows, sock: x.sock, out: buf.length ? [buf] : [], outSize: buf.length, offset: Number(x.offset) || 0, exited: !!x.exited, code: x.exited ? x.code : null, conn: null, attached: false, early: [], child: null, cg: typeof x.cg === 'string' ? x.cg : null, ct: !!x.ct, snap: x };
    }) };
    const until = Date.now() + ackMs();
    Promise.all(incoming.sessions.filter((s) => !s.snap.exited).map((s) => probe(s.sock, until))).then(
      () => tell(conn, { op: 'ack', pid: process.pid }),
      (err) => { incoming = null; tell(conn, { op: 'nak', why: 'could not reach a session\'s holder: ' + err.message }); }
    );
  }
  function commit(conn) {
    if (!incoming) { tell(conn, { op: 'nak', why: 'nothing to commit' }); return; }
    const { sessions: list, epoch: at } = incoming;
    Promise.all(list.map((s) => (s.exited ? Promise.resolve(sessions.set(s.id, s)) : attach(s, at, s.offset).then(() => { sessions.set(s.id, s); })))).then(
      () => { epoch = at; tell(conn, { op: 'done' }); },
      (err) => tell(conn, { op: 'nak', why: 'could not take a session over: ' + err.message })
    );
  }

  async function handOff(conn) {
    const reply = (msg) => tell(conn, Object.assign({ op: 'handoff' }, msg));
    if (handing) { reply({ ok: false, why: 'a handoff is already running' }); return; }
    handing = true;
    const limit = ackMs(), next = epoch + 1;
    const snapshot = [...sessions.values()];
    const newSocket = path.join(folder, 'host-' + process.pid + '-' + Date.now().toString(36) + '.sock');
    let child = null, exitedEarly = null, link = null, committed = false;
    const abort = async (why) => {
      if (committed) {
        epoch = next + 1;
        await Promise.all(snapshot.map(async (s) => { s.moving = true; try { await attach(s, epoch, s.offset); } catch (e) { finish(s, null); } s.moving = false; }));
      }
      if (child && child.exitCode === null) { quiet(() => child.kill('SIGKILL')); }
      quiet(() => fs.rmSync(newSocket, { force: true }));
      if (link) link.destroy();
      handing = false;
      reply({ ok: false, why });
    };
    try {
      const file = process.env.RELAY_HOST_HANDOFF_FILE || import.meta.filename;
      let start: any = { cmd: [process.execPath, file, newSocket], env: Object.assign({}, process.env, { OFFICE_HOST_HANDOFF: '1' }) };
      if (sessionUser.behind(import.meta.dirname)) start = sessionUser.bare(start.cmd, start.env);
      child = spawn(start.cmd[0], start.cmd.slice(1), { env: start.env, stdio: [0, 1, 'inherit'], detached: true });
      child.once('exit', (code, signal) => { exitedEarly = 'the new host stopped' + (code !== null ? ' with exit code ' + code : ' on ' + signal); });
      child.once('error', (err) => { exitedEarly = 'the new host did not start: ' + err.message; });
      const phase = (what) => withLimit(Promise.race([what, new Promise((_, no) => child.once('exit', () => no(new Error(exitedEarly))))]), limit, 'no answer from the new host within ' + limit + ' ms');
      link = await phase(dial(newSocket, Date.now() + limit, () => exitedEarly));
      const reader = lines(link);
      link.write(JSON.stringify({ op: 'adopt', epoch: next, sessions: snapshot.map((s) => ({ id: s.id, meta: s.meta, cols: s.cols, rows: s.rows, out: Buffer.concat(s.out).toString('base64'), offset: s.offset, sock: s.sock, exited: s.exited, code: s.code, cg: s.cg || null, ct: !!s.ct })) }) + '\n');
      const answer = async () => { for (;;) { const m = await reader.next(); if (m.op === 'ack' || m.op === 'nak' || m.op === 'done') return m; } };
      const ack = await phase(answer());
      if (ack.op !== 'ack') throw new Error(ack.op === 'nak' ? 'the new host refused: ' + ack.why : 'the new host answered ' + ack.op);
      committed = true;
      link.write(JSON.stringify({ op: 'commit' }) + '\n');
      const done = await phase(answer());
      if (done.op !== 'done') throw new Error(done.op === 'nak' ? 'the new host refused: ' + done.why : 'the new host answered ' + done.op);
      link.destroy();
      quiet(() => fs.rmSync(socket, { force: true }));
      server.close();
      if (!conn.destroyed) conn.end(JSON.stringify({ op: 'handoff', ok: true, socket: newSocket, pid: child.pid, count: snapshot.length }) + '\n', () => process.exit(0));
      else process.exit(0);
    } catch (err) { await abort(err.message); }
  }

  const server = net.createServer((conn) => {
    conn.setEncoding('utf8');
    let pending = '';
    conn.on('data', (d) => {
      pending += d;
      const parts = pending.split('\n'); pending = parts.pop();
      for (const line of parts) {
        let m; try { m = JSON.parse(line); } catch (e) { continue; }
        if (!m || typeof m !== 'object') continue;
        if (m.op === 'watch') { watcher = conn; continue; }
        if (client !== conn && !['handoff', 'adopt', 'commit'].includes(m.op)) { if (client) client.destroy(); client = conn; }
        handle(m, conn);
      }
    });
    conn.on('error', () => {});
    conn.on('close', () => {
      if (client === conn) client = null;
      if (watcher === conn) { watcher = null; end(); }
    });
  });
  server.listen(socket, () => {
    fs.chmodSync(socket, 0o600);
    const swept = !adopting && containers.helperOf() ? containers.call(containers.helperOf(), { op: 'sweep', keep: [] }, 30000) : Promise.resolve(null);
    swept.then(() => process.stdout.write('ready\n'));
  });

  let ending = false;
  function end() {
    if (ending) return;
    ending = true;
    server.close();
    const left = () => [...sessions.values()].filter((s) => !s.exited);
    const signal = (s, sig) => { holderSend(s, 'S', { signal: os.constants.signals[sig] }); if (s.pid) quiet(() => process.kill(s.pid, sig)); };
    for (const s of left()) { signal(s, 'SIGTERM'); if (s.holder && !s.attached) quiet(() => s.holder.kill('SIGTERM')); }
    const started = Date.now();
    const timer = setInterval(() => {
      if (left().length && Date.now() - started < ENDING) return;
      for (const s of left()) { signal(s, 'SIGKILL'); if (s.holder && !s.attached) quiet(() => s.holder.kill('SIGKILL')); }
      for (const s of sessions.values()) if (s.cg) { cgroups.stop(s.cg, s.id); cgroups.sweep(s.cg); }
      clearInterval(timer);
      quiet(() => fs.rmSync(folder, { recursive: true, force: true }));
      Promise.allSettled([...sessions.values()].filter((s) => s.ct).map(halt)).then(() => process.exit(0));
    }, 50);
  }
  if (!adopting) { process.stdin.on('end', end); process.stdin.on('error', end); process.stdin.resume(); }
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
  let closed = false, handing = false, handed = false, watch = null;
  const waiters = [];
  const mark = () => { closed = true; for (const w of waiters.splice(0)) w(); };
  child.stdout.on('end', mark); child.stdout.on('close', mark); child.stdout.resume();
  child.once('exit', () => { if (!handing && !handed) mark(); });
  const host: any = { socket, child, pid: child.pid, ready, gone: () => closed };
  host.stop = (done) => {
    if (closed) { done(); return; }
    waiters.push(done);
    if (watch) watch.destroy(); else child.stdin.end();
    setTimeout(() => { if (!closed) { try { process.kill(host.pid, 'SIGKILL'); } catch (e) { mark(); } } }, ENDING + 2000).unref();
  };
  host.handoff = async () => {
    if (closed || handing) return { ok: false, why: 'there is no host to hand over' };
    handing = true;
    let c = null;
    try {
      c = await dial(host.socket, Date.now() + 2000);
      const reader = lines(c);
      c.write(JSON.stringify({ op: 'handoff' }) + '\n');
      const r = await withLimit((async () => { for (;;) { const m = await reader.next(); if (m.op === 'handoff') return m; } })(), 2 * ackMs() + 2000, 'the host did not answer in ' + Math.round((2 * ackMs() + 2000) / 1000) + ' seconds, so it may be from before the handoff');
      if (!r.ok) return { ok: false, why: String(r.why || 'the host refused without saying why') };
      handed = true;
      host.socket = r.socket; host.pid = r.pid;
      watch = await dial(r.socket, Date.now() + 2000).then((w) => { w.write(JSON.stringify({ op: 'watch' }) + '\n'); w.on('error', () => {}); return w; }, () => null);
      return { ok: true, count: r.count };
    } catch (err) {
      return { ok: false, why: err.message };
    } finally {
      handing = false;
      if (c) c.destroy();
      if (!handed && child.exitCode !== null) mark();
    }
  };
  return host;
}

function codeOnDisk(dir?) {
  const h = crypto.createHash('sha256');
  for (const f of CODE) { try { h.update(f + '\0').update(fs.readFileSync(path.join(dir || import.meta.dirname, f))); } catch (e) { h.update('missing'); } }
  return h.digest('hex');
}

if (import.meta.main) serve(process.argv[2]);

export { launch, codeOnDisk, VERSION, CONTAINER_VERSION, OPS, HANDOFF_ACK_MS };
