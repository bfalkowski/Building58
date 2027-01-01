// The start helper (compose.yaml, service sessions; design: docs/design/session-containers.md, choice 1b). It is the only
// program that holds the container runtime's socket, and it does three things for the relay, over its own socket
// (HELPER_SOCKET, mode 0600, owned by HELPER_CLIENT_UID, the relay's user, so a session cannot open it):
//   start  one container for one session, on its own internal network, and nothing else
//   stop   end that container and remove its network (the same call twice is fine)
//   sweep  remove every session container and network whose id is not in keep
// The request names a session id (letters, digits, _ . -, not starting with a dot), its checkout, the arguments of claude, the
// session's environment, and limits it may ask to lower. Nothing else decides what runs. The program is fixed here (nice, then
// the helper's claude, HELPER_CLAUDE, default claude): a request has no command, and one that carries cmd is refused. Its
// arguments are one of --resume or --session-id with a plain id, and, each once, --model (a plain name), --append-system-prompt
// (text) and --settings (a JSON object, or a file under the shared folder), and nothing else. The environment is an allow list
// of names (ENV_NAMES, ENV_PATTERNS): any other name is dropped. The limits are the helper's own, from HELPER_MEMORY_MB,
// HELPER_CPUS and HELPER_CPU_WEIGHT (the sessions service in compose.yaml, with defaults from this computer when unset). A request
// may ask for less, and is held to them when it asks for more or for nothing. The image (the helper's own), the mounts, the
// user, the capabilities and the network are fixed here. plan() refuses an id that is not plain, a checkout outside ROOTS, a
// repo behind a worktree that is not a .git folder under ROOTS, a path with a dot segment, a command, and an argument off the list.
//
// What a session container holds (plan()):
//   the checkout at its own path, read and write, the .git folder of the repo behind a worktree (not its other checkouts) at its own path when it is named, Claude Code's
//   folder (the sign-in, and the transcripts the relay reads), the Building58 folder read only (the ticket tool), the shared
//   folder read only, and the folder of its pty holder (HELPER_HOLDERS, a volume the relay mounts too). It does not hold
//   the state folder, the relay's .env, a docker socket or any of the relay's tokens. The root is read only, /tmp and the
//   session's home are memory, every capability is dropped but setuid and setgid (the holder drops to the session user), and
//   no-new-privileges is on. Memory, memory plus swap, cpus, cpu shares and pids are limited.
// Its network is its own and internal. The egress service and the room are joined to it, as `egress` and `room`, so the
// proxy sees the session by network, and the session reaches the proxy and the relay's forwarder and nothing else.
// A start for an id that already has a network is refused and touches nothing, so a second start cannot end a live session.
// With no runtime socket (a Kubernetes pod, deploy/k8s) it still listens and refuses every request with the reason, so the room's
// session never starts outside a container and says why.
// Every container and network it makes has the label building58.session=<id>. Any failure on the way removes what was made.
// Tests: relay/test/session-helper.test.ts (a fake runtime), relay/test/session-container-real.test.ts (the real one).
import fs from 'fs';
import net from 'net';
import os from 'os';
import path from 'path';

const SESSION = { user: 'session', uid: 1001, gid: 1001, home: '/home/session' };
const RELAY_UID = 1000;
const KEEP = 256 * 1024;
const STATE = '/home/node/.office-world';
const ROOTS = [
  { volume: 'state', mount: STATE + '/worktrees', sub: 'worktrees' },
  { volume: 'repos', mount: '/home/node/repos', sub: '' },
];
const FIXED = [
  { volume: 'claude', target: '/home/node/.claude', sub: '', ro: false },
  { volume: 'building58', target: '/home/node/building58', sub: '', ro: true },
  { volume: 'shared', target: '/home/node/shared', sub: '', ro: true },
];
const HOLDER_DIR = '/run/holder';
const ENV_NAMES = ['OFFICE_TERMINAL_ID', 'OFFICE_CHANNEL', 'OFFICE_PANEL_CHANNEL', 'OFFICE_TICKET_TOKEN', 'OFFICE_TICKET_URL', 'OFFICE_HOOK_URL', 'OFFICE_SEAT', 'OFFICE_PLAY',
  'ROOM_ROLE', 'ROOM_TICKET', 'ROOM_SESSION', 'GH_CONFIG_DIR', 'GH_TOKEN', 'GITHUB_TOKEN', 'GIT_CONFIG_COUNT', 'CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_API_KEY', 'CLAUDE_CONFIG_DIR',
  'LANG', 'LC_ALL', 'TERM', 'COLORTERM', 'TZ', 'TEST_SLOTS'];
const ENV_PATTERNS = [/^GIT_CONFIG_(KEY|VALUE)_\d{1,3}$/];
const SHARED_TARGET = '/home/node/shared';
const NICE = 10;
const ARG_FLAGS = { '--model': /^[A-Za-z0-9][A-Za-z0-9._:[\]-]{0,63}$/, '--append-system-prompt': (v) => v.length <= 65536, '--settings': (v) => settingsOk(v) };
const ID_ARG = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const PIDS = 1024;

function settingsOk(v) {
  if (v.length > 262144) return false;
  if (v.startsWith('/')) return cleanPath(v) && v.startsWith(SHARED_TARGET + '/');
  try { const o = JSON.parse(v); return !!o && typeof o === 'object' && !Array.isArray(o); } catch (e) { return false; }
}

function argsOf(args) {
  if (!Array.isArray(args) || args.length < 2 || args.length > 12 || args.length % 2 || !args.every((x) => typeof x === 'string' && !x.includes('\0'))) return null;
  if (!['--resume', '--session-id'].includes(args[0]) || !ID_ARG.test(args[1])) return null;
  const seen = new Set<string>();
  for (let i = 2; i < args.length; i += 2) {
    const ok = ARG_FLAGS[args[i]];
    if (!ok || seen.has(args[i]) || !(ok instanceof RegExp ? ok.test(args[i + 1]) : ok(args[i + 1]))) return null;
    seen.add(args[i]);
  }
  return args;
}

function limitsOf(env) {
  const cores = Math.max(1, os.availableParallelism() - 1);
  const num = (v, min, fallback) => (Number(v) >= min ? Number(v) : fallback);
  return { memoryMb: num(env.HELPER_MEMORY_MB, 64, Math.max(512, Math.floor(os.totalmem() / 1048576 / 2))), cpus: num(env.HELPER_CPUS, 0.1, cores), cpuWeight: num(env.HELPER_CPU_WEIGHT, 1, 100) };
}

const lowerOf = (asked, own, min) => { const n = Number(asked); return n >= min && n <= own ? n : own; };
const envOf = (given) => {
  const out = {};
  for (const [k, v] of Object.entries(given && typeof given === 'object' ? given : {})) if (typeof v === 'string' && (ENV_NAMES.includes(k) || ENV_PATTERNS.some((r) => r.test(k)))) out[k] = v;
  return out;
};

const idOk = (id) => typeof id === 'string' && /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,63}$/.test(id);
const nameOf = (id) => String(id).replace(/[^A-Za-z0-9_.-]/g, '_').slice(0, 64);
const cleanPath = (p) => typeof p === 'string' && path.isAbsolute(p) && p === path.posix.normalize(p) && !p.split('/').includes('..') && !p.includes('\0');

function rootOf(p, roots) {
  if (!cleanPath(p)) return null;
  for (const r of roots) {
    const rel = path.posix.relative(r.mount, p);
    if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) return { volume: r.volume, sub: path.posix.join(r.sub, rel) };
  }
  return null;
}

function plan(req, cfg) {
  const fail = (why) => ({ ok: false, why });
  if (!req || typeof req !== 'object') return fail('the request is not an object');
  if (!idOk(req.id)) return fail('the session id is not plain');
  const roots = cfg.roots || ROOTS;
  const checkout = rootOf(req.cwd, roots);
  if (!checkout) return fail('the checkout is not under a folder a session may have');
  const common = req.common ? rootOf(req.common, roots) : null;
  if (req.common && (!common || path.posix.basename(req.common) !== '.git')) return fail('the repo behind the checkout is not a .git folder under a folder a session may have');
  if (req.cmd !== undefined) return fail('a request names no command: the helper runs its own');
  const args = argsOf(req.args);
  if (!args) return fail('the arguments are not a session id to start or resume and the flags the helper allows');
  const own = cfg.limits || limitsOf({});
  const memoryMb = lowerOf(req.memoryMb, own.memoryMb, 64), cpus = lowerOf(req.cpus, own.cpus, 0.1), cpuWeight = lowerOf(req.cpuWeight, own.cpuWeight, 1);
  const cols = Math.min(1000, Math.max(1, Math.floor(Number(req.cols)) || 80)), rows = Math.min(1000, Math.max(1, Math.floor(Number(req.rows)) || 24));
  const name = nameOf(req.id), net = 'b58s-' + name, v = (x) => cfg.prefix + x;
  const mount = (volume, target, sub, ro) => ({ Type: 'volume', Source: v(volume), Target: target, ReadOnly: !!ro, VolumeOptions: { Subpath: sub || undefined } as any });
  const mounts = [mount(checkout.volume, req.cwd, checkout.sub, false)];
  if (common) mounts.push(mount(common.volume, req.common, common.sub, false));
  for (const f of FIXED) mounts.push(mount(f.volume, f.target, f.sub, f.ro));
  mounts.push(mount('holders', HOLDER_DIR, name, false));
  const bridge = ['setpriv', '--reuid=' + SESSION.user, '--regid=' + SESSION.user, '--init-groups', '--inh-caps=-all', '--ambient-caps=-all', '--no-new-privs', '--', 'python3', '/opt/building58/relay/pty-bridge.py', String(cols), String(rows), 'nice', '-n', String(NICE), cfg.claude || 'claude'].concat(args);
  const holder = ['setpriv', '--reuid=' + RELAY_UID, '--regid=' + RELAY_UID, '--init-groups', '--inh-caps=+setuid,+setgid', '--ambient-caps=+setuid,+setgid', '--', 'python3', '/opt/building58/relay/pty-holder.py', HOLDER_DIR + '/h.sock', String(KEEP)].concat(bridge);
  const env = envOf(req.env);
  Object.assign(env, { HOME: SESSION.home, USER: SESSION.user, LOGNAME: SESSION.user, HTTPS_PROXY: 'http://egress:3128', https_proxy: 'http://egress:3128', NO_PROXY: 'room,localhost,127.0.0.1,::1', no_proxy: 'room,localhost,127.0.0.1,::1', NODE_USE_ENV_PROXY: '1', ROOM_SESSION_CONTAINER: '1' });
  const labels = { 'building58.session': req.id };
  const body = {
    Image: cfg.image, User: '0', Hostname: 'session', WorkingDir: req.cwd, Cmd: holder, Labels: labels,
    Env: Object.entries(env).filter(([, x]) => typeof x === 'string').map(([k, x]) => k + '=' + x),
    NetworkingConfig: { EndpointsConfig: { [net]: {} } },
    HostConfig: {
      AutoRemove: true, ReadonlyRootfs: true, Init: true, NetworkMode: net,
      CapDrop: ['ALL'], CapAdd: ['SETUID', 'SETGID'], SecurityOpt: ['no-new-privileges:true'], Privileged: false,
      Memory: Math.round(memoryMb * 1048576), MemorySwap: Math.round(memoryMb * 1048576), NanoCpus: Math.round(cpus * 1e9), CpuShares: Math.max(2, Math.round(cpuWeight * 1024 / 100)), PidsLimit: PIDS,
      Tmpfs: { '/tmp': 'rw,size=1g,mode=1777', [SESSION.home]: 'rw,size=1g,mode=0700,uid=' + SESSION.uid + ',gid=' + SESSION.gid },
      Mounts: mounts,
    },
  };
  return { ok: true, name, net, labels, body };
}

const parse = (text) => { try { return text ? JSON.parse(text) : null; } catch (e) { return text; } };

function dockerOf(socketPath) {
  return async (method, url, body?) => {
    const init: any = { method, unix: socketPath, headers: body === undefined ? {} : { 'Content-Type': 'application/json' } };
    if (body !== undefined) init.body = JSON.stringify(body);
    const res = await fetch('http://docker' + url, init);
    return { status: res.status, body: parse(await res.text()) };
  };
}

const q = (o) => encodeURIComponent(JSON.stringify(o));
const said = (r) => (r.body && r.body.message) || String(r.body || r.status);

function helperOf(docker, cfg) {
  const holders = cfg.holders;
  const peers = async () => {
    const found = {};
    for (const service of ['room', 'egress']) {
      const r = await docker('GET', '/containers/json?filters=' + q({ label: ['com.docker.compose.project=' + cfg.project, 'com.docker.compose.service=' + service] }));
      if (r.status !== 200 || !Array.isArray(r.body) || !r.body.length) throw new Error('the ' + service + ' container of project ' + cfg.project + ' was not found');
      found[service] = r.body[0].Id;
    }
    return found;
  };

  async function stop(id) {
    if (!idOk(id)) return { ok: false, why: 'the session id is not plain' };
    const name = nameOf(id), net = 'b58s-' + name;
    const problems = [];
    const done = async (what, fn) => { try { const r = await fn(); if (r && r.status >= 400 && r.status !== 404 && r.status !== 409) problems.push(what + ': ' + said(r)); } catch (e) { problems.push(what + ': ' + e.message); } };
    await done('remove the container', () => docker('DELETE', '/containers/' + encodeURIComponent('b58s-' + name) + '?force=1'));
    const ids = await peers().catch(() => null);
    if (ids) for (const service of ['egress', 'room']) await done('leave the network', () => docker('POST', '/networks/' + encodeURIComponent(net) + '/disconnect', { Container: ids[service], Force: true }));
    await done('remove the network', () => docker('DELETE', '/networks/' + encodeURIComponent(net)));
    if (holders) { try { fs.rmSync(path.join(holders, name), { recursive: true, force: true }); } catch (e) { problems.push('remove its folder: ' + e.message); } }
    return problems.length ? { ok: false, why: problems.join('; ') } : { ok: true };
  }

  async function start(req) {
    const p: any = plan(req, cfg);
    if (!p.ok) return p;
    let made = false;
    try {
      const ids = await peers();
      let r = await docker('POST', '/networks/create', { Name: p.net, Internal: true, Labels: p.labels });
      if (r.status >= 300) return { ok: false, why: 'make the network: ' + said(r) };
      made = true;
      if (holders) { const dir = path.join(holders, p.name); fs.mkdirSync(dir, { recursive: true }); fs.chownSync(dir, RELAY_UID, RELAY_UID); fs.chmodSync(dir, 0o700); }
      for (const [service, alias] of [['egress', 'egress'], ['room', 'room']]) {
        r = await docker('POST', '/networks/' + encodeURIComponent(p.net) + '/connect', { Container: ids[service], EndpointConfig: { Aliases: [alias] } });
        if (r.status >= 300) throw new Error('join the ' + service + ' service to the network: ' + said(r));
      }
      r = await docker('POST', '/containers/create?name=' + encodeURIComponent('b58s-' + p.name), p.body);
      if (r.status >= 300) throw new Error('make the container: ' + said(r));
      r = await docker('POST', '/containers/' + encodeURIComponent('b58s-' + p.name) + '/start');
      if (r.status >= 300) throw new Error('start the container: ' + said(r));
      return { ok: true };
    } catch (e) {
      if (!made) return { ok: false, why: e.message };
      const undone = await stop(req.id);
      return { ok: false, why: e.message + (undone.ok ? '' : ' (and it could not remove what it made: ' + undone.why + ')') };
    }
  }

  async function sweep(keep) {
    if (!Array.isArray(keep)) return { ok: false, why: 'keep is not a list' };
    const kept = new Set(keep.map(nameOf));
    const r = await docker('GET', '/containers/json?all=1&filters=' + q({ label: ['building58.session'] }));
    const n = await docker('GET', '/networks?filters=' + q({ label: ['building58.session'] }));
    const ids = new Set<string>();
    for (const c of Array.isArray(r.body) ? r.body : []) ids.add((c.Labels || {})['building58.session']);
    for (const x of Array.isArray(n.body) ? n.body : []) ids.add((x.Labels || {})['building58.session']);
    let removed = 0;
    for (const id of ids) if (idOk(id) && !kept.has(nameOf(id))) { if ((await stop(id)).ok) removed++; }
    return { ok: true, removed };
  }

  return { plan: (req) => plan(req, cfg), start, stop, sweep };
}

async function configOf(docker, env) {
  const self = await docker('GET', '/containers/' + encodeURIComponent(env.HOSTNAME || '') + '/json');
  if (self.status !== 200) throw new Error('cannot read this container: ' + said(self));
  const labels = self.body.Config.Labels || {};
  const project = env.HELPER_PROJECT || labels['com.docker.compose.project'];
  if (!project) throw new Error('this container has no compose project');
  return { project, prefix: project + '_', image: self.body.Image, holders: env.HELPER_HOLDERS || '/run/session-holders', claude: env.HELPER_CLAUDE || 'claude', limits: limitsOf(env) };
}

function serve(socket, helper, uid) {
  fs.rmSync(socket, { force: true });
  const server = net.createServer((conn) => {
    let pending = '';
    conn.setEncoding('utf8');
    conn.on('data', async (d) => {
      pending += d;
      const i = pending.indexOf('\n');
      if (i < 0) return;
      const line = pending.slice(0, i);
      pending = '';
      let m, reply;
      try { m = JSON.parse(line); } catch (e) { m = null; }
      try {
        if (!m || typeof m !== 'object') reply = { ok: false, why: 'not JSON' };
        else if (m.op === 'start') reply = await helper.start(m);
        else if (m.op === 'stop') reply = typeof m.id === 'string' ? await helper.stop(m.id) : { ok: false, why: 'no id' };
        else if (m.op === 'sweep') reply = await helper.sweep(m.keep);
        else reply = { ok: false, why: 'unknown op' };
      } catch (e) { reply = { ok: false, why: e.message }; }
      conn.end(JSON.stringify(reply) + '\n');
    });
    conn.on('error', () => {});
  });
  server.listen(socket, () => { fs.chmodSync(socket, 0o600); fs.chownSync(socket, uid, uid); console.log('Start helper listening on ' + socket); });
  return server;
}

const refusing = (why) => { const answer: any = async () => ({ ok: false, why }); return { plan: answer, start: answer, stop: answer, sweep: answer }; };

if (import.meta.main) {
  const env = process.env;
  const runtime = env.DOCKER_SOCKET || '/var/run/docker.sock';
  const socket = env.HELPER_SOCKET || '/run/session-helper/helper.sock', uid = Number(env.HELPER_CLIENT_UID) || RELAY_UID;
  const quit = () => { for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => process.exit(0)); };
  if (!fs.existsSync(runtime)) {
    serve(socket, refusing('this room has no container runtime socket at ' + runtime + ', so it cannot start a session container'), uid);
    quit();
  } else {
    const docker = dockerOf(runtime);
    configOf(docker, env).then((cfg) => { serve(socket, helperOf(docker, cfg), uid); quit(); }, (e) => { console.error('Start helper: ' + e.message); process.exit(1); });
  }
}

export { plan, argsOf, envOf, limitsOf, helperOf, refusing, dockerOf, configOf, serve, rootOf, ROOTS, FIXED, HOLDER_DIR, nameOf };
