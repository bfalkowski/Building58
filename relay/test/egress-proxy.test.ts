// The egress proxy (relay/egress-proxy.ts): CONNECT to a listed host on 443 is tunneled; any other host is
// tunneled and logged "would refuse" in log mode, and answered 403 and logged in enforce mode, the default. In
// both modes another port, an address as the target, and a name with no public address get 403, and the proxy
// dials the address it checked. Its lines reach the relay's log (relay/egress-tail.ts), and compose.yaml sends
// the room's HTTPS through it.
import fs from 'fs';
import net from 'net';
import { spawn } from 'child_process';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import * as proxy from '../egress-proxy.ts';
import * as tail from '../egress-tail.ts';

const ROOT = path.join(import.meta.dirname, '..', '..');
const HOSTS = new Set(['api.anthropic.com', 'github.com', 'inside.example', 'metadata.example', 'mapped.example', 'local6.example', 'mixed.example', 'nowhere.example']);
const DNS = {
  'inside.example': ['10.0.0.5'],
  'metadata.example': ['169.254.169.254'],
  'mapped.example': ['::ffff:127.0.0.1'],
  'local6.example': ['fd00::1'],
  'mixed.example': ['192.168.1.9', '203.0.113.7'],
  'nowhere.example': []
};
const freePort = () => new Promise<any>((r) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as import('net').AddressInfo).port; s.close(() => r(p)); }); });
const fakeLookup = async (host) => (host in DNS ? DNS[host] : ['203.0.113.10']);
const open = new Set<any>();
const track = (s) => { open.add(s); s.on('close', () => open.delete(s)); return s; };
const closeAll = (...servers) => { for (const s of open) s.destroy(); for (const s of servers) s.close(); };

async function start(opts) {
  const lines = [], dialed = [];
  const echo = net.createServer((s) => { track(s); s.pipe(s); });
  await new Promise<void>((r) => echo.listen(0, '127.0.0.1', r));
  const connect = (port, address, host) => { dialed.push(host + ':' + port + ' at ' + address); return net.connect((echo.address() as import('net').AddressInfo).port, '127.0.0.1'); };
  const server = proxy.createProxy(Object.assign({ hosts: HOSTS, connect, lookup: fakeLookup, write: (l) => lines.push(l) }, opts));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const close = () => closeAll(server, echo);
  return { port: (server.address() as any).port, lines, dialed, close };
}

function connectVia(port, authority) {
  return new Promise<any>((resolve) => {
    const s = track(net.connect(port, '127.0.0.1', () => s.write('CONNECT ' + authority + ' HTTP/1.1\r\nHost: ' + authority + '\r\n\r\n')));
    let got = '';
    s.on('data', (d) => {
      got += d;
      if (!got.includes('\r\n\r\n')) return;
      const status = Number(got.split(' ')[1]);
      if (status !== 200) { resolve({ status, s }); return; }
      s.removeAllListeners('data');
      s.once('data', (echoed) => { resolve({ status, echoed: String(echoed), s }); });
      s.write('ping');
    });
    s.on('error', () => {});
  });
}

test('a listed host on 443 is tunneled and not logged', async () => {
  const p = await start({ enforce: true });
  const r = await connectVia(p.port, 'api.anthropic.com:443');
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.echoed, 'ping');
  assert.deepStrictEqual(p.dialed, ['api.anthropic.com:443 at 203.0.113.10']);
  assert.deepStrictEqual(p.lines, []);
  r.s.destroy(); p.close();
});

test('in log mode a host off the list is tunneled and its first connection logged once as would refuse', async () => {
  const p = await start({ enforce: false });
  const a = await connectVia(p.port, 'evil.example:443');
  const b = await connectVia(p.port, 'evil.example:443');
  assert.strictEqual(a.status, 200);
  assert.strictEqual(b.status, 200);
  assert.strictEqual(p.lines.length, 1);
  assert.match(p.lines[0], /Egress: would refuse evil\.example:443$/);
  a.s.destroy(); b.s.destroy(); p.close();
});

test('in enforce mode a host off the list gets 403, is never dialed, and each refusal is logged', async () => {
  const p = await start({ enforce: true });
  const a = await connectVia(p.port, 'evil.example:443');
  const b = await connectVia(p.port, 'evil.example:443');
  assert.strictEqual(a.status, 403);
  assert.strictEqual(b.status, 403);
  assert.deepStrictEqual(p.dialed, []);
  assert.strictEqual(p.lines.filter((l) => /Egress: refused evil\.example:443$/.test(l)).length, 2);
  p.close();
});

test('a listed host on another port, and a malformed target, count as off the list', async () => {
  const p = await start({ enforce: true });
  assert.strictEqual((await connectVia(p.port, 'github.com:22')).status, 403);
  assert.strictEqual((await connectVia(p.port, 'github.com')).status, 403);
  assert.strictEqual((await connectVia(p.port, 'GITHUB.COM.evil.example:443')).status, 403);
  assert.deepStrictEqual(p.dialed, []);
  assert.strictEqual((await connectVia(p.port, 'GitHub.com:443')).status, 200, 'host names compare without case');
  p.close();
});

for (const enforce of [true, false]) {
  const mode = enforce ? 'enforce' : 'log';
  test('in ' + mode + ' mode another port, an address as the target, and a name with no public address get 403 and are never dialed', async () => {
    const p = await start({ enforce });
    for (const [authority, why] of [['169.254.169.254:80', 'only port 443'], ['example.com:22', 'only port 443'], ['10.0.0.1:443', 'an address, not a name'],
      ['127.0.0.1:443', 'an address, not a name'], ['[::1]:443', 'an address, not a name'], ['169.254.169.254:443', 'an address, not a name'],
      ['inside.example:443', 'no public address'], ['metadata.example:443', 'no public address'], ['mapped.example:443', 'no public address'],
      ['local6.example:443', 'no public address']]) {
      assert.strictEqual((await connectVia(p.port, authority)).status, 403, authority);
      const logged = authority.replace(/^\[([^\]]+)\]/, '$1');
      assert.ok(p.lines.some((l) => l.endsWith('Egress: refused ' + logged + ' (' + why + ')')), authority + ' is logged as refused, ' + why);
    }
    assert.deepStrictEqual(p.dialed, []);
    p.close();
  });
}

test('a name with a private and a public address is dialed at the public one, and a name with no address gets 502', async () => {
  const p = await start({ enforce: true });
  const r = await connectVia(p.port, 'mixed.example:443');
  assert.strictEqual(r.status, 200);
  assert.deepStrictEqual(p.dialed, ['mixed.example:443 at 203.0.113.7']);
  assert.strictEqual((await connectVia(p.port, 'nowhere.example:443')).status, 502);
  r.s.destroy(); p.close();
});

test('the public address check', () => {
  for (const a of ['0.0.0.0', '10.1.2.3', '100.64.0.1', '127.0.0.1', '169.254.169.254', '172.16.0.1', '172.31.255.255', '192.168.0.1', '198.18.0.1',
    '224.0.0.1', '255.255.255.255', '::', '::1', 'fc00::1', 'fd12:3456::1', 'fe80::1', 'ff02::1', '::ffff:10.0.0.1', '::ffff:a9fe:a9fe', '64:ff9b::7f00:1', '2002:a00:1::1', 'not-an-address']) assert.strictEqual(proxy.isPublic(a), false, a);
  for (const a of ['8.8.8.8', '1.1.1.1', '172.32.0.1', '203.0.113.7', '2606:4700::1111', '::ffff:8.8.8.8', '64:ff9b::808:808']) assert.strictEqual(proxy.isPublic(a), true, a);
});

test('the proxy starts in enforce mode when EGRESS_MODE is not set', async () => {
  const env = { PATH: process.env.PATH, EGRESS_PORT: String(await freePort()) };
  const child = spawn(process.execPath, [path.join(ROOT, 'relay', 'egress-proxy.ts')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  try {
    await new Promise<void>((resolve, reject) => {
      child.stdout.on('data', (d) => { out += d; if (out.includes('mode, port')) resolve(); });
      child.once('exit', () => reject(new Error('the proxy exited: ' + out)));
    });
  } finally {
    child.kill('SIGTERM');
  }
  assert.match(out, /Egress: enforce mode, port /);
});

test('a plain request gets 405', async () => {
  const p = await start({ enforce: true });
  const r = await fetch('http://127.0.0.1:' + p.port + '/', { signal: AbortSignal.timeout(5000) });
  assert.strictEqual(r.status, 405);
  p.close();
});

test('an upstream that cannot be reached gives 502, not a hang', async () => {
  const server = proxy.createProxy({ hosts: HOSTS, enforce: true, lookup: fakeLookup, connect: () => net.connect(1, '127.0.0.1') });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  assert.strictEqual((await connectVia((server.address() as any).port, 'github.com:443')).status, 502);
  closeAll(server);
});

test('the list file holds the hosts the ticket names, and RELAY_ACCESS_TEAM is added to them', () => {
  const hosts = proxy.loadHosts({ RELAY_ACCESS_TEAM: 'https://MyTeam.cloudflareaccess.com/' });
  for (const h of ['api.anthropic.com', 'github.com', 'api.github.com', 'codeload.github.com', 'objects.githubusercontent.com', 'registry.npmjs.org', 'ntfy.sh', 'cdn.playwright.dev', 'playwright.download.prss.microsoft.com', 'release-assets.githubusercontent.com', 'myteam.cloudflareaccess.com']) assert.ok(hosts.has(h), h);
  assert.strictEqual(hosts.size, 11);
  assert.strictEqual(proxy.loadHosts({}).size, 10);
  assert.strictEqual(proxy.loadHosts({ RELAY_ACCESS_TEAM: 'bad host/x' }).size, 10, 'a team that is no host name adds nothing');
});

test('a list that is not host names is refused', () => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'egress-')), 'hosts.json');
  fs.writeFileSync(f, '["ok.example", "*.bad"]');
  assert.throws(() => proxy.loadHosts({}, f), /JSON array of host names/);
});

test('a refusal written to the log file reaches the follower, once, and the file moves aside past its limit', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'egress-'));
  const file = path.join(dir, 'refused.log');
  fs.writeFileSync(file, 'old line\n');
  const got = [];
  let wake;
  const next = () => new Promise<any>((r) => { wake = r; });
  const f = tail.follow(file, (l) => { got.push(l); wake && wake(); });
  const write = proxy.fileLog(file, 60);
  let pending = next();
  write('first refusal');
  await pending;
  assert.deepStrictEqual(got, ['first refusal'], 'the old line is not repeated');
  pending = next();
  write('second refusal, long enough to pass the limit of sixty bytes together');
  await pending;
  pending = next();
  write('third refusal');
  await pending;
  assert.deepStrictEqual(got.slice(1), ['second refusal, long enough to pass the limit of sixty bytes together', 'third refusal']);
  assert.ok(fs.existsSync(file + '.1'), 'the full file was moved aside');
  f.close();
});

test('a line that no file system event announces still reaches the follower', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'egress-'));
  const real = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'egress-')), 'refused.log');
  fs.writeFileSync(real, '');
  fs.symlinkSync(real, path.join(dir, 'refused.log'));
  let heard;
  const line = new Promise<any>((resolve) => { heard = resolve; });
  const f = tail.follow(path.join(dir, 'refused.log'), (l) => heard(l));
  fs.appendFileSync(real, 'a refusal the folder never hears of\n');
  await line;
  f.close();
  assert.strictEqual(await line, 'a refusal the folder never hears of');
});

test('compose.yaml sends the room through the egress service, which holds no token and starts in enforce mode', () => {
  const text = fs.readFileSync(path.join(ROOT, 'compose.yaml'), 'utf8');
  const block = (name) => new RegExp('^  ' + name + ':\\n((?:    .*\\n|\\n)+)', 'm').exec(text)[1];
  const room = block('room'), egress = block('egress');
  assert.match(room, /HTTPS_PROXY: http:\/\/egress:3128/);
  assert.match(room, /NO_PROXY: localhost,127\.0\.0\.1/);
  assert.match(room, /EGRESS_LOG: \/home\/node\/egress\/refused\.log/);
  assert.match(room, /CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1"/);
  assert.match(room, /condition: service_healthy/);
  assert.match(egress, /EGRESS_MODE: \$\{EGRESS_MODE:-enforce\}/);
  assert.match(room, /EGRESS_MODE: \$\{EGRESS_MODE:-enforce\}/, 'the room reports the same mode as the proxy (relay/access.ts)');
  assert.match(egress, /relay\/egress-proxy\.ts/);
  assert.doesNotMatch(egress, /env_file/, 'the proxy must not receive .env, where the tokens are');
  assert.match(fs.readFileSync(path.join(ROOT, 'Dockerfile'), 'utf8'), /install -d -o node -g node [^\n]*\/home\/node\/egress/);
});


test('the room forwarder prints a line the proxy appends to EGRESS_LOG in its own output', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'egress-'));
  const file = path.join(dir, 'refused.log');
  const env = Object.assign({}, process.env, { PORT: String(await freePort()), FORWARD_PORT: String(await freePort()), HOST: '127.0.0.1', HOME: dir, RELAY_KEY: 'test-key-for-the-relay-tests-for-egress', EGRESS_LOG: file, TEST_SLOTS: '0' });
  const child = spawn(process.execPath, [path.join(ROOT, 'relay', 'container-forward.ts')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  const waiting = [];
  const check = () => { for (const w of waiting.slice()) if (out.includes(w.text)) { waiting.splice(waiting.indexOf(w), 1); w.resolve(); } };
  const saw = (text) => new Promise<any>((resolve) => { waiting.push({ text, resolve }); check(); });
  child.stdout.on('data', (d) => { out += d; check(); });
  try {
    await saw('Forwarding port');
    proxy.fileLog(file, 1024)('12:00:00 Egress: would refuse wiring.example:443');
    await saw('Egress: would refuse wiring.example:443');
  } finally {
    child.kill('SIGTERM');
    await new Promise<any>((r) => child.once('exit', r));
  }
});

function rawAnswer(port, authority) {
  return new Promise<string>((resolve) => {
    const s = track(net.connect(port, '127.0.0.1', () => s.write('CONNECT ' + authority + ' HTTP/1.1\r\nHost: ' + authority + '\r\n\r\n')));
    let got = '';
    s.on('data', (d) => { got += d; });
    s.on('close', () => resolve(got));
    s.on('error', () => {});
  });
}

test('a refused session gets one line naming the host, an allowed host gets none, and Health counts the refusal from the log', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'egress-line-'));
  const file = path.join(dir, 'refused.log');
  const p = await start({ enforce: true, write: proxy.fileLog(file, 1 << 20) });
  const refused = await rawAnswer(p.port, 'evil.example:443');
  assert.match(refused, /^HTTP\/1\.1 403 Egress refused evil\.example:443: the host is not on the list in relay\/egress-hosts\.json/);
  assert.strictEqual(refused.split('\r\n\r\n')[1].trim().split('\n').length, 1, 'one line in the body');
  assert.match(refused.split('\r\n\r\n')[1], /^Egress refused evil\.example:443/);
  const allowed = await connectVia(p.port, 'github.com:443');
  assert.strictEqual(allowed.status, 200);
  allowed.s.destroy();
  await rawAnswer(p.port, 'evil.example:443');
  await rawAnswer(p.port, 'github.com:22');
  const health = (await import('../egress-refused.ts')).view({ EGRESS_LOG: file, EGRESS_MODE: 'enforce' }, fs.statSync(file).mtimeMs);
  assert.strictEqual(health.mode, 'enforce');
  assert.deepStrictEqual(health.hosts.map((h) => [h.host, h.count]), [['evil.example:443', 2], ['github.com:22', 1]]);
  assert.deepStrictEqual(health.hosts[1].reasons, ['only port 443']);
  assert.ok(!health.hosts.some((h) => h.host === 'github.com:443'), 'an allowed host is not listed');
  p.close();
});
