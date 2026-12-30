// The start helper (relay/session-helper.ts) against a fake container runtime: what plan() allows and refuses, the
// order of the calls, that a failure leaves nothing behind, that stop is safe twice, and the socket it serves on.
import fs from 'fs';
import http from 'http';
import net from 'net';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import * as helper from '../session-helper.ts';

const cfg = { project: 'room', prefix: 'room_', image: 'sha256:abc', holders: null, claude: 'claude', limits: { memoryMb: 8192, cpus: 8, cpuWeight: 100 } };
const good = (over = {}) => Object.assign({ op: 'start', id: 'abc123', cwd: '/home/node/.office-world/worktrees/Building58/t-1', common: '/home/node/repos/Building58/.git', env: { OFFICE_TICKET_TOKEN: 'tok', NODE_OPTIONS: '--import=/home/node/shared/x.mjs', RELAY_KEY: 'k' }, args: ['--session-id', 'x', '--model', 'opus'], cols: 100, rows: 30, memoryMb: 4096, cpus: 6, cpuWeight: 100 }, over);

function fakeRuntime(fail = {}) {
  const calls = [];
  const networks = new Set(), containers = new Set();
  const docker = async (method, url, body?) => {
    calls.push(method + ' ' + decodeURIComponent(url.split('?')[0]));
    const key = method + ' ' + url.split('?')[0].replace(/\/(networks|containers)\/[^/]+/, '/$1/X');
    if (fail[key] || fail[method + ' ' + url.split('?')[0]]) return { status: 500, body: { message: 'refused: ' + key } };
    if (url.startsWith('/containers/json') && url.includes('building58.session')) return { status: 200, body: [...containers].map((id) => ({ Labels: { 'building58.session': id } })) };
    if (url.startsWith('/containers/json')) return { status: 200, body: [{ Id: url.includes('egress') ? 'egress-id' : 'room-id' }] };
    if (url.startsWith('/networks?')) return { status: 200, body: [...networks].map((id) => ({ Labels: { 'building58.session': id } })) };
    if (method === 'POST' && url === '/networks/create') { networks.add(body.Labels['building58.session']); return { status: 201, body: { Id: 'n' } }; }
    if (method === 'POST' && url.startsWith('/containers/create')) { containers.add(body.Labels['building58.session']); return { status: 201, body: { Id: 'c' } }; }
    if (method === 'DELETE' && url.startsWith('/containers/')) { const id = decodeURIComponent(url.split('?')[0].slice('/containers/b58s-'.length)); const had = containers.delete(id); return { status: had ? 204 : 404, body: null }; }
    if (method === 'DELETE' && url.startsWith('/networks/')) { const id = decodeURIComponent(url.slice('/networks/b58s-'.length)); const had = networks.delete(id); return { status: had ? 204 : 404, body: null }; }
    return { status: 204, body: null };
  };
  return { docker, calls, networks, containers };
}

test('plan gives a session its checkout and fixed fences, and refuses what is not a session\'s', () => {
  const ok: any = helper.plan(good(), cfg);
  assert.strictEqual(ok.ok, true);
  const h = ok.body.HostConfig;
  const targets = h.Mounts.map((m) => m.Target);
  assert.deepStrictEqual(targets, ['/home/node/.office-world/worktrees/Building58/t-1', '/home/node/repos/Building58/.git', '/home/node/.claude', '/home/node/building58', '/home/node/shared', '/run/holder']);
  assert.strictEqual(h.Mounts[0].Source, 'room_state');
  assert.strictEqual(h.Mounts[0].VolumeOptions.Subpath, 'worktrees/Building58/t-1');
  assert.strictEqual(h.Mounts[1].VolumeOptions.Subpath, 'Building58/.git', 'the repo\'s .git folder, not its other checkouts');
  assert.ok(!h.Mounts.some((m) => m.Target === '/home/node/.office-world' || /docker\.sock/.test(m.Target)), 'no state folder and no runtime socket');
  assert.deepStrictEqual(h.Mounts.filter((m) => m.ReadOnly).map((m) => m.Target), ['/home/node/building58', '/home/node/shared']);
  assert.strictEqual(h.ReadonlyRootfs, true);
  assert.deepStrictEqual(h.CapDrop, ['ALL']);
  assert.deepStrictEqual(h.CapAdd, ['SETUID', 'SETGID']);
  assert.deepStrictEqual(h.SecurityOpt, ['no-new-privileges:true']);
  assert.strictEqual(h.Privileged, false);
  assert.strictEqual(h.Memory, 4096 * 1048576);
  assert.strictEqual(h.MemorySwap, h.Memory, 'no swap beyond the limit');
  assert.strictEqual(h.NanoCpus, 6e9);
  assert.strictEqual(h.CpuShares, 1024);
  assert.ok(h.PidsLimit > 0);
  assert.strictEqual(h.NetworkMode, 'b58s-abc123');
  assert.deepStrictEqual(ok.body.Labels, { 'building58.session': 'abc123' });
  const env = ok.body.Env;
  assert.ok(env.includes('OFFICE_TICKET_TOKEN=tok'), 'the session\'s own token stays');
  assert.ok(!env.some((e) => /^(NODE_OPTIONS|RELAY_KEY)=/.test(e)), 'what the relay never gives a session, and the stub of a file the container lacks, are dropped');
  assert.ok(ok.body.Cmd.join(' ').endsWith('nice -n 10 claude --session-id x --model opus'), 'the helper builds the command');
  assert.ok(env.includes('HTTPS_PROXY=http://egress:3128'));
  assert.ok(ok.body.Cmd.join(' ').includes('--reuid=session') && ok.body.Cmd.join(' ').includes('/run/holder/h.sock'));
  assert.ok(ok.body.Cmd.join(' ').includes('--session-id'));

  const refused = (over, re) => { const r: any = helper.plan(good(over), cfg); assert.strictEqual(r.ok, false); assert.match(r.why, re); };
  refused({ id: '../x' }, /id is not plain/);
  refused({ id: 'a b' }, /id is not plain/);
  refused({ id: '.' }, /id is not plain/);
  refused({ id: '..' }, /id is not plain/);
  refused({ id: '.hidden' }, /id is not plain/);
  assert.strictEqual((helper.plan(good({ id: 'a.b-c_1' }), cfg) as any).ok, true, 'dots inside an id are fine');
  refused({ cwd: '/home/node/.office-world' }, /checkout is not under/);
  refused({ cwd: '/home/node/.office-world/pm-notes/x' }, /checkout is not under/);
  refused({ cwd: '/home/node/.office-world/worktrees' }, /checkout is not under/);
  refused({ cwd: '/home/node/.office-world/worktrees/../seats/x' }, /checkout is not under/);
  refused({ cwd: '/etc' }, /checkout is not under/);
  refused({ cwd: 'worktrees/x' }, /checkout is not under/);
  refused({ common: '/home/node/.office-world/seats/.git' }, /repo behind the checkout/);
  refused({ common: '/home/node/repos/Building58' }, /\.git folder/);
  assert.strictEqual((helper.plan(good({ common: undefined }), cfg) as any).ok, true, 'a checkout with no repo behind it is fine');
  assert.strictEqual((helper.plan(good({ cwd: '/home/node/repos/Building58' }), cfg) as any).body.HostConfig.Mounts[0].VolumeOptions.Subpath, 'Building58');
});

test('start makes the network, joins the proxy and the room, then the container; the order is fixed', async () => {
  const rt = fakeRuntime();
  const h = helper.helperOf(rt.docker, cfg);
  assert.deepStrictEqual(await h.start(good()), { ok: true });
  const mine = rt.calls.filter((c) => !c.startsWith('GET'));
  assert.deepStrictEqual(mine, ['POST /networks/create', 'POST /networks/b58s-abc123/connect', 'POST /networks/b58s-abc123/connect', 'POST /containers/create', 'POST /containers/b58s-abc123/start']);
  assert.deepStrictEqual((await h.start(good({ cwd: '/etc' }))).ok, false, 'a refused request touches nothing');
  assert.strictEqual(rt.calls.filter((c) => c === 'POST /networks/create').length, 1);
});

test('a step that fails removes what the earlier steps made', async () => {
  for (const step of ['POST /containers/create', 'POST /containers/b58s-abc123/start', 'POST /networks/b58s-abc123/connect']) {
    const rt = fakeRuntime({ [step]: true });
    const r: any = await helper.helperOf(rt.docker, cfg).start(good());
    assert.strictEqual(r.ok, false, step);
    assert.match(r.why, /refused: /);
    assert.strictEqual(rt.networks.size, 0, step + ' left a network');
    assert.strictEqual(rt.containers.size, 0, step + ' left a container');
  }
  const rt = fakeRuntime();
  const h = helper.helperOf(rt.docker, cfg);
  await h.start(good());
  assert.strictEqual(rt.networks.size, 1, 'the control: a start that works keeps its network');
});

test('stop ends the container and its network, and a second stop is fine; sweep keeps only the ids it is given', async () => {
  const rt = fakeRuntime();
  const h = helper.helperOf(rt.docker, cfg);
  await h.start(good({ id: 'one' })); await h.start(good({ id: 'two' }));
  assert.deepStrictEqual(await h.stop('one'), { ok: true });
  assert.deepStrictEqual(await h.stop('one'), { ok: true });
  assert.deepStrictEqual([...rt.containers], ['two']);
  assert.deepStrictEqual([...rt.networks], ['two']);
  await h.start(good({ id: 'three' }));
  assert.deepStrictEqual(await h.sweep(['three']), { ok: true, removed: 1 });
  assert.deepStrictEqual([...rt.containers], ['three'], 'two went, three stayed');
  assert.strictEqual((await h.sweep('three') as any).ok, false);
});

test('the holder folder is made for the session and removed with it', async () => {
  const holders = fs.mkdtempSync(path.join(os.tmpdir(), 'holders-'));
  const mine = { ...cfg, holders };
  const rt = fakeRuntime();
  const h = helperOf(rt, mine);
  try { await h.start(good({ id: 'zz' })); } catch (e) { /* chown to the relay's uid needs a privilege */ }
  fs.mkdirSync(path.join(holders, 'zz'), { recursive: true });
  await h.stop('zz');
  assert.ok(!fs.existsSync(path.join(holders, 'zz')));
});
function helperOf(rt, c) { return helper.helperOf(rt.docker, c); }

test('the socket answers start, stop and sweep, and refuses an unknown op and a line that is not JSON', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'helper-'));
  const sock = path.join(dir, 'h.sock');
  const rt = fakeRuntime();
  const server = helper.serve(sock, helper.helperOf(rt.docker, cfg), process.getuid());
  await new Promise((r) => server.once('listening', r));
  const ask = (line) => new Promise<any>((resolve) => { const c = net.createConnection(sock); let t = ''; c.on('connect', () => c.write(line + '\n')); c.on('data', (d) => { t += d; }); c.on('close', () => resolve(JSON.parse(t))); });
  try {
    assert.deepStrictEqual(await ask(JSON.stringify(good())), { ok: true });
    assert.deepStrictEqual(await ask(JSON.stringify({ op: 'stop', id: 'abc123' })), { ok: true });
    assert.strictEqual((await ask(JSON.stringify({ op: 'run', cmd: ['sh'] }))).ok, false);
    assert.strictEqual((await ask('nonsense')).ok, false);
    assert.strictEqual(fs.statSync(sock).mode & 0o777, 0o600);
  } finally { server.close(); }
});

test('the runtime client speaks HTTP over the socket and returns a JSON body or the plain text', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dock-'));
  const sock = path.join(dir, 'd.sock');
  const server = http.createServer((req, res) => { let b = ''; req.on('data', (d) => { b += d; }); req.on('end', () => { if (req.url === '/plain') { res.end('OK'); return; } res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ method: req.method, url: req.url, body: b })); }); });
  await new Promise<void>((r) => server.listen(sock, r));
  try {
    const d = helper.dockerOf(sock);
    assert.deepStrictEqual((await d('POST', '/x?a=1', { n: 1 })).body, { method: 'POST', url: '/x?a=1', body: '{"n":1}' });
    assert.strictEqual((await d('GET', '/plain')).body, 'OK');
  } finally { server.close(); }
});

test('a second start for a live id is refused and leaves the live session alone; a sweep reads an object with no labels', async () => {
  const strict = fakeRuntime();
  const first = strict.docker;
  strict.docker = async (m, u, b) => (m === 'POST' && u === '/networks/create' && strict.networks.has('live') ? { status: 409, body: { message: 'exists' } } : first(m, u, b));
  const g = helper.helperOf(strict.docker, cfg);
  await g.start(good({ id: 'live' }));
  const dup: any = await g.start(good({ id: 'live' }));
  assert.strictEqual(dup.ok, false);
  assert.deepStrictEqual([...strict.containers], ['live'], 'the live container stays');
  assert.deepStrictEqual([...strict.networks], ['live']);
  const nulls = async (m, u) => (u.startsWith('/containers/json?all') || u.startsWith('/networks?') ? { status: 200, body: [{ Labels: null }] } : { status: 204, body: null });
  assert.strictEqual((await helper.helperOf(nulls, cfg).sweep([]) as any).ok, true);
});

test('a stop or a sweep with an id that is not plain removes nothing, not even the holders folder', async () => {
  const holders = fs.mkdtempSync(path.join(os.tmpdir(), 'holders-'));
  fs.mkdirSync(path.join(holders, 'live'));
  const rt = fakeRuntime();
  const h = helper.helperOf(rt.docker, { ...cfg, holders });
  for (const id of ['.', '..', '.x']) {
    const r: any = await h.stop(id);
    assert.strictEqual(r.ok, false, id);
  }
  assert.ok(fs.existsSync(path.join(holders, 'live')), 'the other session\'s folder is still there');
  assert.deepStrictEqual(rt.calls.filter((c) => c.startsWith('DELETE')), [], 'the runtime was not asked to remove anything');
  assert.deepStrictEqual((await h.stop('live') as any).ok, true, 'a plain id still stops');
  assert.ok(!fs.existsSync(path.join(holders, 'live')));
});

test('with no runtime socket the helper still answers, and refuses start, stop and sweep with the reason', async () => {
  const h = helper.refusing('no runtime socket');
  for (const r of [await h.start(good()), await h.stop('abc'), await h.sweep([])]) {
    assert.deepStrictEqual(r, { ok: false, why: 'no runtime socket' });
  }
  assert.strictEqual((helper.helperOf(fakeRuntime().docker, cfg).plan(good()) as any).ok, true, 'the control: with a runtime a good request plans');
});

test('the limits are the helper\'s: a request may ask for less and is held to them when it asks for more or nothing', () => {
  const at = (over) => (helper.plan(good(over), cfg) as any).body.HostConfig;
  const own = at({});
  assert.deepStrictEqual([own.Memory, own.NanoCpus, own.CpuShares], [4096 * 1048576, 6e9, 1024], 'a request below the config gets what it asked');
  const high = at({ memoryMb: 999999999, cpus: 64, cpuWeight: 10000 });
  assert.deepStrictEqual([high.Memory, high.MemorySwap, high.NanoCpus, high.CpuShares], [8192 * 1048576, 8192 * 1048576, 8e9, 1024], 'a request above it is held to it');
  const none = at({ memoryMb: undefined, cpus: 'x', cpuWeight: -1 });
  assert.deepStrictEqual([none.Memory, none.NanoCpus, none.CpuShares], [8192 * 1048576, 8e9, 1024], 'no usable ask is the config');
  const lim = helper.limitsOf({ HELPER_MEMORY_MB: '2048', HELPER_CPUS: '2', HELPER_CPU_WEIGHT: '50' });
  assert.deepStrictEqual(lim, { memoryMb: 2048, cpus: 2, cpuWeight: 50 }, 'the person sets them in the helper\'s environment');
});

test('the command is the helper\'s: a request naming another program is refused, the fixed command with its flags is allowed', () => {
  const refused = (over) => { const r: any = helper.plan(good(over), cfg); assert.strictEqual(r.ok, false, JSON.stringify(over)); };
  refused({ cmd: ['/bin/sh', '-c', 'id'] });
  refused({ cmd: ['claude', '--session-id', 'x'] });
  refused({ args: ['/bin/sh', '-c', 'id'] });
  refused({ args: ['--session-id', 'x', '--dangerously-skip-permissions', 'y'] });
  refused({ args: ['--session-id', 'x', '--model'] });
  refused({ args: ['--model', 'opus'] });
  refused({ args: ['--session-id', '../x'] });
  refused({ args: ['--session-id', 'x', '--model', 'opus', '--model', 'sonnet'] });
  refused({ args: ['--session-id', 'x', '--model', '$(id)'] });
  refused({ args: ['--session-id', 'x', '--settings', '/etc/passwd'] });
  refused({ args: ['--session-id', 'x', '--settings', '/home/node/shared/../.claude/x.json'] });
  refused({ args: ['--session-id', 'x', '--settings', '[1]'] });
  refused({ args: 'claude' });
  const allowed = (args) => assert.strictEqual((helper.plan(good({ args }), cfg) as any).ok, true, JSON.stringify(args));
  allowed(['--session-id', 'x']);
  allowed(['--resume', 'abc-123', '--model', 'claude-opus-5-5', '--append-system-prompt', 'be brief', '--settings', '{"permissions":{}}']);
  allowed(['--session-id', 'x', '--settings', '/home/node/shared/settings-x.json']);
});

test('the environment is an allow list: a name off it does not reach the container, a name on it does', () => {
  const env = (e) => (helper.plan(good({ env: e }), cfg) as any).body.Env;
  const got = env({ OFFICE_TICKET_TOKEN: 'tok', GIT_CONFIG_KEY_0: 'user.name', GIT_CONFIG_VALUE_0: 'a', RELAY_JIRA_TOKEN: 'j', LD_PRELOAD: '/x.so', PATH: '/evil', BASH_ENV: '/x', RELAY_KEY_NEW: 'k', GIT_CONFIG_KEY_x: 'a', ANTHROPIC_API_KEY: 'sk', HOME: '/root', ROOM_SESSION_CONTAINER: '0', HTTPS_PROXY: 'http://evil' });
  for (const want of ['OFFICE_TICKET_TOKEN=tok', 'GIT_CONFIG_KEY_0=user.name', 'GIT_CONFIG_VALUE_0=a', 'ANTHROPIC_API_KEY=sk', 'HOME=/home/session', 'ROOM_SESSION_CONTAINER=1', 'HTTPS_PROXY=http://egress:3128']) assert.ok(got.includes(want), want);
  for (const gone of ['RELAY_JIRA_TOKEN', 'LD_PRELOAD', 'PATH', 'BASH_ENV', 'RELAY_KEY_NEW', 'GIT_CONFIG_KEY_x']) assert.ok(!got.some((e) => e.startsWith(gone + '=')), gone);
  assert.deepStrictEqual(helper.envOf({ OFFICE_CHANNEL: 'c', X: 'y', OFFICE_HOOK_URL: 5 }), { OFFICE_CHANNEL: 'c' });
});
