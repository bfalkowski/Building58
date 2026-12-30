// The relay's side of the session host (relay/session-host.ts), which owns the sessions' processes.
// The supervisor names the host's socket in RELAY_HOST_SOCKET. A relay started without one starts a
// host of its own, whose sessions end with this relay.
//
// connect() asks the host what is running. Those sessions wait here, output and all, until
// relay/sessions.ts takes each one back with adopt(). The rest are hung up by dropUnclaimed().
//
// The host loads once, but this file reloads with every Update, so the host can be older than this
// relay. Its list reply says which version of the messages it speaks (relay/session-host.ts). When that
// is not this relay's, connect() says so in the log, versionGap() tells the Update panel, and a message
// the host's version does not know is not sent.
// versions() gives the relay's and the host's (null before the host answers), and held() the sessions this relay thinks
// it has, taken back or waiting to be, for the Health floor of Metrics (relay/uptime-plan.ts).
import * as hooks from './hooks.ts';
import net from 'net';
import * as host from './session-host.ts';
import * as liveness from './liveness.ts';

let conn = null, ready = false, closing = false, hostVersion = null, log: Function = () => {};
const heldBack = new Set();
const sessions = new Map();
const live = new Map();
const jobs = new Map();
let lost = () => {};
liveness.useJobs((id) => jobs.get(id) || null);

const jobOf = (j) => ({ count: Number(j.count) || 0, since: j.since || null, stuck: Array.isArray(j.stuck) ? j.stuck.filter((x) => x && Number.isInteger(x.pid)).map((x) => ({ pid: x.pid, command: String(x.command || ''), since: Number(x.since) || 0 })) : [] });
const knows = (op) => op === 'list' || (host.OPS[op] || Infinity) <= hostVersion;
function send(msg) {
  if (!conn || conn.destroyed) return;
  if (!knows(msg.op)) {
    if (!heldBack.has(msg.op)) { heldBack.add(msg.op); log('The relay did not send ' + msg.op + ' to the session host, which speaks version ' + hostVersion + ' of its messages and does not know it. Stop and start the office to use the new host.'); }
    return;
  }
  conn.write(JSON.stringify(msg) + '\n');
}
const versionGap = () => (hostVersion !== null && hostVersion !== host.VERSION ? { host: hostVersion, relay: host.VERSION } : null);
const versions = () => ({ relay: host.VERSION, host: hostVersion });
const held = () => sessions.size + live.size;
function gapWords() {
  const gap = versionGap();
  return gap && 'The session host runs version ' + gap.host + ' of its messages, and this relay speaks version ' + gap.relay + '. Stop and start the office to use the new host.';
}

function receive(m) {
  if (m.op === 'list') {
    hostVersion = Number.isInteger(m.version) && m.version > 0 ? m.version : 1;
    for (const s of m.sessions || []) {
      if (s.exited) { if (s.oom && s.meta && s.meta.channel) for (const fn of hooks.sessionCgroup.fns) fn(s.meta.channel, s.id, Object.assign({ kind: 'oom' }, s.oom)); continue; }
      live.set(s.id, { meta: s.meta, cols: s.cols, rows: s.rows, out: [Buffer.from(s.out || '', 'base64')] });
      if (s.jobs) jobs.set(s.id, jobOf(s.jobs));
    }
    ready = true;
    return;
  }
  const mine = sessions.get(m.id), waiting = live.get(m.id);
  if (m.op === 'jobs') { jobs.set(m.id, jobOf(m)); return; }
  if (m.op === 'limit') { if (mine && mine.handlers.limit) mine.handlers.limit(String(m.why || '')); return; }
  if (m.op === 'exit') jobs.delete(m.id);
  if (m.op === 'out') {
    const buf = Buffer.from(String(m.data || ''), 'base64');
    if (mine) mine.handlers.out(buf); else if (waiting) waiting.out.push(buf);
  } else if (m.op === 'exit') {
    if (mine) { sessions.delete(m.id); mine.handlers.exit(m.code, m.oom || null); } else live.delete(m.id);
  }
}

function attach(socket) {
  return new Promise<void>((resolve, reject) => {
    const c = net.createConnection(socket);
    let pending = '';
    c.setEncoding('utf8');
    c.on('connect', () => { conn = c; send({ op: 'list' }); });
    c.on('data', (d) => {
      pending += d;
      const lines = pending.split('\n'); pending = lines.pop();
      for (const line of lines) {
        let m; try { m = JSON.parse(line); } catch (e) { continue; }
        receive(m);
        if (m.op === 'list') resolve();
      }
    });
    c.on('error', (err) => { if (!ready) reject(err); });
    c.on('close', () => { if (ready && !closing) lost(); });
  });
}

async function connect(logTo) {
  if (logTo) log = logTo;
  let socket = process.env.RELAY_HOST_SOCKET;
  if (!socket) {
    const own = host.launch();
    if (!(await own.ready)) throw new Error('The session host did not start.');
    socket = own.socket;
  }
  for (let tries = 0; ; tries++) {
    try { await attach(socket); if (versionGap()) log(gapWords()); return; } catch (e) {
      if (tries >= 50) throw new Error('Could not reach the session host at ' + socket + ': ' + e.message);
      await new Promise((r) => setTimeout(r, 100));
    }
  }
}

function io(id) {
  return {
    write: (data) => send({ op: 'write', id, data: Buffer.from(data).toString('base64') }),
    resize: (cols, rows) => send({ op: 'resize', id, cols, rows }),
    hangup: () => send({ op: 'hangup', id }),
    kill: (signal) => send({ op: 'kill', id, signal }),
  };
}

function endJob(id, pid) { send({ op: 'end', id, pid }); return knows('end'); }

function spawn(opts, handlers) {
  if (!ready || !conn || conn.destroyed) return null;
  sessions.set(opts.id, { handlers });
  if (opts.container && !(hostVersion >= host.CONTAINER_VERSION)) {
    setImmediate(() => { sessions.delete(opts.id); handlers.out(Buffer.from('\r\nThis session was to run in a container, and the session host speaks version ' + hostVersion + ' of its messages, from before containers. Stop and start the office to use the new host. The session did not start.\r\n')); handlers.exit(1, null); });
    return io(opts.id);
  }
  send(Object.assign({ op: 'spawn' }, opts));
  return io(opts.id);
}

function peek(id) { return live.get(id) || null; }
function adopt(id, handlers) {
  const s = live.get(id);
  if (!s) return null;
  live.delete(id);
  sessions.set(id, { handlers });
  return { io: io(id), out: Buffer.concat(s.out), meta: s.meta, cols: s.cols, rows: s.rows };
}
function dropUnclaimed(log) {
  for (const [id, s] of live) { log('Ended a session nothing took back after the restart, in ' + ((s.meta && s.meta.cwd) || 'an unknown folder') + '.'); io(id).hangup(); }
  live.clear();
}
const onLost = (fn) => { lost = fn; };
function close() { closing = true; if (conn) conn.end(); }

const isReadyExport = () => ready && !!conn && !conn.destroyed;
export { connect, endJob, versions, held, versionGap, gapWords, spawn, peek, adopt, dropUnclaimed, onLost, close, isReadyExport as isReady };
