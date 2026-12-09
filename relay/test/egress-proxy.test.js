'use strict';
// The egress proxy (relay/egress-proxy.js): CONNECT to a listed host on 443 is tunneled; any other host is
// tunneled and logged "would refuse" in log mode, and answered 403 and logged in enforce mode. Its lines reach
// the relay's log (relay/egress-tail.js), and compose.yaml sends the room's HTTPS through it.
const fs = require('fs');
const net = require('net');
const { spawn } = require('child_process');
const os = require('os');
const path = require('path');
const test = require('node:test');
const assert = require('node:assert');
const proxy = require('../egress-proxy.js');
const tail = require('../egress-tail.js');

const ROOT = path.join(__dirname, '..', '..');
const HOSTS = new Set(['api.anthropic.com', 'github.com']);
const open = new Set();
const track = (s) => { open.add(s); s.on('close', () => open.delete(s)); return s; };
const closeAll = (...servers) => { for (const s of open) s.destroy(); for (const s of servers) s.close(); };

async function start(opts) {
  const lines = [], dialed = [];
  const echo = net.createServer((s) => { track(s); s.pipe(s); });
  await new Promise((r) => echo.listen(0, '127.0.0.1', r));
  const connect = (port, host) => { dialed.push(host + ':' + port); return net.connect(echo.address().port, '127.0.0.1'); };
  const server = proxy.createProxy(Object.assign({ hosts: HOSTS, connect, write: (l) => lines.push(l) }, opts));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const close = () => closeAll(server, echo);
  return { port: server.address().port, lines, dialed, close };
}

function connectVia(port, authority) {
  return new Promise((resolve) => {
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
  assert.deepStrictEqual(p.dialed, ['api.anthropic.com:443']);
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

test('a plain request gets 405', async () => {
  const p = await start({ enforce: true });
  const r = await fetch('http://127.0.0.1:' + p.port + '/', { signal: AbortSignal.timeout(5000) });
  assert.strictEqual(r.status, 405);
  p.close();
});

test('an upstream that cannot be reached gives 502, not a hang', async () => {
  const server = proxy.createProxy({ hosts: HOSTS, enforce: true, connect: () => net.connect(1, '127.0.0.1') });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  assert.strictEqual((await connectVia(server.address().port, 'github.com:443')).status, 502);
  closeAll(server);
});

test('the list file holds the hosts the ticket names, and RELAY_ACCESS_TEAM is added to them', () => {
  const hosts = proxy.loadHosts({ RELAY_ACCESS_TEAM: 'https://MyTeam.cloudflareaccess.com/' });
  for (const h of ['api.anthropic.com', 'github.com', 'api.github.com', 'codeload.github.com', 'objects.githubusercontent.com', 'registry.npmjs.org', 'myteam.cloudflareaccess.com']) assert.ok(hosts.has(h), h);
  assert.strictEqual(hosts.size, 7);
  assert.strictEqual(proxy.loadHosts({}).size, 6);
  assert.strictEqual(proxy.loadHosts({ RELAY_ACCESS_TEAM: 'bad host/x' }).size, 6, 'a team that is no host name adds nothing');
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
  const next = () => new Promise((r) => { wake = r; });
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
  const line = new Promise((resolve) => { heard = resolve; });
  const f = tail.follow(path.join(dir, 'refused.log'), (l) => heard(l));
  fs.appendFileSync(real, 'a refusal the folder never hears of\n');
  await line;
  f.close();
  assert.strictEqual(await line, 'a refusal the folder never hears of');
});

test('compose.yaml sends the room through the egress service, which holds no token and starts in log mode', () => {
  const text = fs.readFileSync(path.join(ROOT, 'compose.yaml'), 'utf8');
  const block = (name) => new RegExp('^  ' + name + ':\\n((?:    .*\\n|\\n)+)', 'm').exec(text)[1];
  const room = block('room'), egress = block('egress');
  assert.match(room, /HTTPS_PROXY: http:\/\/egress:3128/);
  assert.match(room, /NO_PROXY: localhost,127\.0\.0\.1/);
  assert.match(room, /EGRESS_LOG: \/home\/node\/egress\/refused\.log/);
  assert.match(room, /CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1"/);
  assert.match(room, /condition: service_healthy/);
  assert.match(egress, /EGRESS_MODE: \$\{EGRESS_MODE:-log\}/);
  assert.match(egress, /relay\/egress-proxy\.js/);
  assert.doesNotMatch(egress, /env_file/, 'the proxy must not receive .env, where the tokens are');
  assert.match(fs.readFileSync(path.join(ROOT, 'Dockerfile'), 'utf8'), /install -d -o node -g node [^\n]*\/home\/node\/egress/);
});

const freePort = () => new Promise((r) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });

test('the room forwarder prints a line the proxy appends to EGRESS_LOG in its own output', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'egress-'));
  const file = path.join(dir, 'refused.log');
  const env = Object.assign({}, process.env, { PORT: String(await freePort()), FORWARD_PORT: String(await freePort()), HOST: '127.0.0.1', HOME: dir, RELAY_KEY: 'test-key-for-egress', EGRESS_LOG: file, TEST_SLOTS: '0' });
  const child = spawn(process.execPath, [path.join(ROOT, 'relay', 'container-forward.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  const waiting = [];
  const check = () => { for (const w of waiting.slice()) if (out.includes(w.text)) { waiting.splice(waiting.indexOf(w), 1); w.resolve(); } };
  const saw = (text) => new Promise((resolve) => { waiting.push({ text, resolve }); check(); });
  child.stdout.on('data', (d) => { out += d; check(); });
  try {
    await saw('Forwarding port');
    proxy.fileLog(file, 1024)('12:00:00 Egress: would refuse wiring.example:443');
    await saw('Egress: would refuse wiring.example:443');
  } finally {
    child.kill('SIGTERM');
    await new Promise((r) => child.once('exit', r));
  }
});
