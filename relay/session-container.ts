// A container for each session, the relay's side (epic 2284, part 5b; the design is docs/design/session-containers.md, the
// page for the person is docs/manual/session-containers.md). Off until the setting Run each Dev session in its own
// container is on, and a session that starts while it is off runs as before. That is the way back: turn it off.
//
// The relay never holds the container runtime's socket. It asks the start helper (relay/session-helper.ts, its own
// compose service) over ROOM_SESSION_HELPER_SOCKET, with one line of JSON and one line back:
//   { op: 'start', id, cwd, common?, env, args, cols, rows, memoryMb, cpus, cpuWeight }  ->  { ok, why? }
//   { op: 'stop', id }  ->  { ok }            (it ends the container and removes its network, and may be sent twice)
//   { op: 'sweep', keep: [id] }  ->  { ok, removed }   (removes every session container not in keep)
// The helper fixes the image, the mounts, the user, the network, the program and the limits. A request names its session, its
// checkout, the arguments of claude (the session id to start or resume, --model, --append-system-prompt, --settings), the
// environment names the helper allows, and limits it may ask to lower: it is held to the helper's own (relay/session-helper.ts).
//
// scope(role) says which roles run in a container. The first build is Devs only; reviewers come next, and the Lead, the
// manager and the security officer stay outside until the Devs have run for a week with the setting on.
// requestOf(m, ...) turns the host's spawn message into that start request: the session's own address for the relay
// (inside() points the hook and ticket URLs at the room's forwarder, which the session's network reaches), and the limits
// of part 1's settings, as cpus, cpuWeight and memoryMb. A setting on with no helper socket fails closed: the session
// does not start, and says why, so it never quietly runs outside a container.
// commonOf(cwd) is the .git folder of the repo behind a worktree, which the container mounts too, since git needs it. Only that
// folder: the repo's own files and other checkouts are not mounted.
// holderSock(holders, id) is where the pty holder in the container listens, in a folder both sides mount.
import { execFileSync } from 'child_process';
import net from 'net';
import os from 'os';
import path from 'path';

const ROLES = ['dev'];
const FORWARD_PORT = 8800;
const idOf = (id) => String(id).replace(/[^A-Za-z0-9_.-]/g, '_').slice(0, 64);
const holderSock = (holders, id) => path.join(holders, idOf(id), 'h.sock');
const scope = (role) => ROLES.includes(role);

function limitsOf(get, role, cores?) {
  if (!get('sessionContainer') || !scope(role)) return null;
  const usable = Math.max(1, (cores || os.availableParallelism()) - Math.max(0, get('relayReservedCores')));
  return { memoryMb: get('sessionMemoryMb'), cpuWeight: get('sessionCpuWeight'), cpus: usable };
}

function commonOf(cwd) {
  try {
    const dir = execFileSync('git', ['-C', cwd, 'rev-parse', '--path-format=absolute', '--git-common-dir'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 }).trim();
    return !dir || path.basename(dir) !== '.git' || path.dirname(dir) === cwd ? null : dir;
  } catch (e) { return null; }
}

function inside(env, port?) {
  const to = 'http://room:' + (port || FORWARD_PORT);
  const out = Object.assign({}, env);
  for (const [k, v] of Object.entries(out)) if (/^OFFICE_.*URL$/.test(k) && typeof v === 'string') out[k] = v.replace(/^http:\/\/(127\.0\.0\.1|localhost):\d+/, to);
  return out;
}

function requestOf(m, env?) {
  const c = m.container;
  return { op: 'start', id: m.id, cwd: m.cwd, common: m.common || undefined, env: inside(m.env, Number((env || process.env).ROOM_FORWARD_PORT) || FORWARD_PORT), args: m.claudeArgs, cols: m.cols, rows: m.rows, memoryMb: c.memoryMb, cpus: c.cpus, cpuWeight: c.cpuWeight };
}

function call(socket, req, ms?) {
  return new Promise<any>((resolve) => {
    const answer = (r) => { clearTimeout(timer); conn.destroy(); resolve(r); };
    let pending = '';
    const conn = net.createConnection(socket);
    const timer = setTimeout(() => answer({ ok: false, why: 'the start helper did not answer in ' + Math.round((ms || 60000) / 1000) + ' seconds' }), ms || 60000);
    conn.setEncoding('utf8');
    conn.on('connect', () => conn.write(JSON.stringify(req) + '\n'));
    conn.on('data', (d) => { pending += d; const i = pending.indexOf('\n'); if (i >= 0) { try { answer(JSON.parse(pending.slice(0, i))); } catch (e) { answer({ ok: false, why: 'the start helper sent a line that is not JSON' }); } } });
    conn.on('error', (e: any) => answer({ ok: false, why: 'the start helper is not reachable at ' + socket + ': ' + e.message }));
    conn.on('close', () => answer({ ok: false, why: 'the start helper closed the connection' }));
  });
}

const helperOf = (env?) => (env || process.env).ROOM_SESSION_HELPER_SOCKET || null;
const holdersOf = (env?) => (env || process.env).ROOM_SESSION_HOLDERS || null;

export { commonOf, scope, limitsOf, inside, requestOf, call, helperOf, holdersOf, holderSock, idOf, ROLES };
