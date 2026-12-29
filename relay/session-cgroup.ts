// One cgroup (v2) for each session, so a session and every program it starts share a CPU weight and a memory
// limit, and end together. Off until the setting Put each session in its own cgroup is on (relay/config.ts).
// The folder is ROOM_SESSION_CGROUP_DIR, else /sys/fs/cgroup (the container's own cgroup). It must be writable
// by the relay's user: a container mounts it read only by default, so the person changes the compose file
// (docs/manual/session-cgroups.md). With it read only, prepare() says why and sessions start as before, and the
// session's terminal and Health say so. Nothing is weakened: the setting stays off until it works.
//
// The layout, made by prepare(root, ...):
//   <root>/room      the relay, the session host and their other programs. cpu.weight 10000.
//   <root>/sessions  parent of every session. cpu.max leaves reservedCores cores to <root>/room, so no session
//                    can take that share, and cpu.weight 100.
//   <root>/sessions/<id>  one session: memory.max, memory.oom.group 1 (the system ends the whole session
//                    together), cpu.weight.
// The relay's user owns every folder and file, and a session user cannot write there, so a session cannot move
// itself out or raise its limit.
//
// create(root, id, limits) makes a session's folder. Its holder joins it first thing (procsFile(), written by
// the shell that starts it), so every program it starts inherits it. stop(root, id) kills the whole folder
// with cgroup.kill, reads how many programs the system ended for memory (memory.events oom_kill), and removes
// the folder. The kill is not instant, so a folder that still has programs is removed by the next sweep() (each
// spawn and the host's end), and view() hides one whose cgroup.events say populated 0. A program that exits while
// prepare() moves the relay's programs is skipped.
// usage(root, id) and view(root, ...) read memory.current, memory.max, cpu.stat and memory.events for Health.
// Every function returns a value and never throws.
import fs from 'fs';
import os from 'os';
import path from 'path';

const PERIOD = 100000;
const DEFAULT_ROOT = '/sys/fs/cgroup';
const rootOf = (env?) => (env || process.env).ROOM_SESSION_CGROUP_DIR || DEFAULT_ROOT;
const idOf = (id) => String(id).replace(/[^A-Za-z0-9_.-]/g, '_');
const dirOf = (root, id) => path.join(root, 'sessions', idOf(id));
const procsFile = (root, id) => path.join(dirOf(root, id), 'cgroup.procs');

const read = (file) => { try { return fs.readFileSync(file, 'utf8'); } catch (e) { return null; } };
const put = (file, text) => fs.writeFileSync(file, String(text));
const quiet = (fn) => { try { fn(); return true; } catch (e) { return false; } };
const field = (text, name) => { const m = text && text.match(new RegExp('^' + name + ' (\\d+)$', 'm')); return m ? Number(m[1]) : null; };
const num = (text) => { const n = Number((text || '').trim()); return Number.isFinite(n) && text !== null && text.trim() !== '' ? n : null; };

function limitsOf(get, env?) {
  if (!get('sessionCgroup')) return null;
  return { root: rootOf(env), memoryMax: get('sessionMemoryMb') * 1024 * 1024, cpuWeight: get('sessionCpuWeight'), reservedCores: get('relayReservedCores') };
}

function prepare(root, o: { cores?: number, reservedCores: number }) {
  const cores = o.cores || os.availableParallelism();
  const sessions = path.join(root, 'sessions'), room = path.join(root, 'room');
  const have = (read(path.join(root, 'cgroup.subtree_control')) || '').split(/\s+/);
  if (fs.existsSync(sessions) && have.includes('cpu') && have.includes('memory')) return { ok: true, why: null };
  const controllers = (read(path.join(root, 'cgroup.controllers')) || '').split(/\s+/);
  const missing = ['cpu', 'memory'].filter((c) => !controllers.includes(c));
  if (missing.length) return { ok: false, why: 'The cgroup folder ' + root + ' has no ' + missing.join(' or ') + ' controller.' };
  const moved: string[] = [];
  let step = 'make ' + room;
  try {
    fs.mkdirSync(room, { recursive: true });
    step = 'move the relay\'s programs into ' + room;
    for (const pid of (read(path.join(root, 'cgroup.procs')) || '').split(/\s+/).filter(Boolean)) { try { put(path.join(room, 'cgroup.procs'), pid); moved.push(pid); } catch (e) { if (e.code !== 'ESRCH') throw e; } }
    step = 'enable cpu and memory in ' + root;
    put(path.join(root, 'cgroup.subtree_control'), '+cpu +memory');
    step = 'make ' + sessions;
    fs.mkdirSync(sessions, { recursive: true });
    put(path.join(sessions, 'cgroup.subtree_control'), '+cpu +memory');
    const usable = Math.max(1, cores - Math.max(0, o.reservedCores));
    put(path.join(sessions, 'cpu.max'), Math.round(usable * PERIOD) + ' ' + PERIOD);
    put(path.join(sessions, 'cpu.weight'), 100);
    put(path.join(room, 'cpu.weight'), 10000);
    return { ok: true, why: null };
  } catch (e) {
    quiet(() => put(path.join(root, 'cgroup.subtree_control'), '-cpu -memory'));
    quiet(() => fs.rmdirSync(sessions));
    for (const pid of moved) quiet(() => put(path.join(root, 'cgroup.procs'), pid));
    quiet(() => fs.rmdirSync(room));
    return { ok: false, why: 'Could not ' + step + ': ' + (e.code === 'EROFS' ? 'the cgroup folder is read only. ' : '') + e.message };
  }
}

function create(root, id, limits: { memoryMax: number, cpuWeight: number }) {
  const dir = dirOf(root, id);
  try {
    fs.mkdirSync(dir, { recursive: true });
    put(path.join(dir, 'memory.max'), limits.memoryMax);
    put(path.join(dir, 'memory.oom.group'), 1);
    put(path.join(dir, 'cpu.weight'), limits.cpuWeight);
    return { ok: true, why: null, dir };
  } catch (e) {
    quiet(() => fs.rmdirSync(dir));
    return { ok: false, why: 'Could not make the cgroup of the session: ' + e.message, dir: null };
  }
}

function usage(root, id) {
  const dir = dirOf(root, id);
  if (!fs.existsSync(dir)) return null;
  const events = read(path.join(dir, 'memory.events')), cpu = read(path.join(dir, 'cpu.stat'));
  return {
    id: String(id),
    memory: num(read(path.join(dir, 'memory.current'))),
    memoryMax: num(read(path.join(dir, 'memory.max'))),
    oomKills: field(events, 'oom_kill') || 0,
    cpuMs: field(cpu, 'usage_usec') === null ? null : Math.round(field(cpu, 'usage_usec') / 1000),
  };
}

function stop(root, id) {
  const dir = dirOf(root, id), u = usage(root, id);
  if (!u) return { oomKills: 0, memoryMax: null, removed: true };
  quiet(() => put(path.join(dir, 'cgroup.kill'), 1));
  const removed = quiet(() => fs.rmdirSync(dir));
  return { oomKills: u.oomKills, memoryMax: u.memoryMax, removed };
}

const dirs = (parent) => { try { return fs.readdirSync(parent, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name); } catch (e) { return []; } };

function sweep(root, keep: string[] = []) {
  const parent = path.join(root, 'sessions'), kept = new Set(keep.map(idOf));
  let n = 0;
  for (const name of dirs(parent)) {
    if (kept.has(name)) continue;
    const dir = path.join(parent, name);
    if (quiet(() => fs.rmdirSync(dir))) n++; else quiet(() => put(path.join(dir, 'cgroup.kill'), 1));
  }
  return n;
}

function view(root, enabled) {
  const parent = path.join(root, 'sessions');
  const ready = fs.existsSync(parent);
  const rows = ready ? dirs(parent).map((name) => usage(root, name)).filter((u) => u && !/^populated 0$/m.test(read(path.join(dirOf(root, u.id), 'cgroup.events')) || '')) : [];
  const mb = (n) => (n === null ? null : Math.round(n / 1048576 * 10) / 10);
  return {
    enabled: !!enabled,
    ready,
    sessions: rows.map((u) => ({ id: u.id, memoryMb: mb(u.memory), limitMb: mb(u.memoryMax), cpuSeconds: u.cpuMs === null ? null : Math.round(u.cpuMs / 1000), oomKills: u.oomKills })),
  };
}

export { rootOf, limitsOf, prepare, create, stop, sweep, usage, view, procsFile, dirOf, PERIOD };
