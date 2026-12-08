'use strict';
// The room runs on Bun (docs/constitution.md article 9, ticket 1386). Started on Node, the relay says so and stops. A
// relay that an older supervisor on Node starts after Update still runs, and asks for a restart on Bun. The relay
// and its session host run on the supervisor's Bun. A relay on Bun reaches other hosts through the egress proxy,
// because it asks them with fetch only.
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const https = require('https');
const { execFileSync, spawn } = require('child_process');
const test = require('node:test');
const assert = require('node:assert');
const proxy = require('../egress-proxy.js');
const { relay, withoutRoom, bun, until, ROOT } = require('./helpers.js');

const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'runtime-test-')));
const BUN = bun();
const freePort = () => new Promise((resolve) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = /** @type {net.AddressInfo} */ (s.address()).port; s.close(() => resolve(p)); }); });
const onNode = (home, port, extra) => {
  const env = { ...withoutRoom(process.env), HOME: home, HOST: '127.0.0.1', PORT: String(port), RELAY_KEY: 'test-key', RELAY_RESUME: '0', RELAY_LEAD: '0', RELAY_PM_SEAT: '0', RELAY_MANAGER_SEAT: '0', RELAY_ROLLBACK: '0', ...extra };
  const child = spawn(process.execPath, [path.join(ROOT, 'relay', 'server.js')], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  const r = { child, out: '' };
  child.stdout.on('data', (d) => { r.out += d; }); child.stderr.on('data', (d) => { r.out += d; });
  return r;
};

test('a relay started on Node says the room runs on Bun, and stops with code 1', async (t) => {
  const home = tmp();
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const r = onNode(home, await freePort());
  const code = await new Promise((resolve) => r.child.on('close', resolve));
  assert.strictEqual(code, 1, r.out);
  assert.match(r.out, /^Building58 runs on Bun\. Install Bun 1\.4 or later \(https:\/\/bun\.sh\), then start the room with npm run office/m);
});

test('a relay that an older supervisor starts on Node after Update runs, and asks for a restart on Bun', async (t) => {
  const home = tmp(), port = await freePort();
  const r = onNode(home, port, { RELAY_WORKER: '1' });
  t.after(() => { r.child.kill(); fs.rmSync(home, { recursive: true, force: true }); });
  await until(() => /Relay on http:\/\/127\.0\.0\.1:\d+, on Node \d/.test(r.out), 'the relay on Node to listen');
  assert.match(r.out, /This relay runs on Node, since a supervisor from before Building58 moved to Bun started it\. Stop the room and start it again with npm run office/);
  const res = await fetch('http://127.0.0.1:' + port + '/health');
  assert.strictEqual(res.status, 200);
});

test('a real relay, its supervisor and its session host all run on Bun', async (t) => {
  const R = await relay();
  t.after(async () => { await R.kill().catch(() => {}); await R.remove(); });
  assert.match(R.output(), /Relay on http:\/\/127\.0\.0\.1:\d+, on Bun \d/);
  assert.strictEqual((await R.call('GET', '/terminals')).status, 200);
  const args = (pid) => execFileSync('ps', ['-o', 'args=', '-p', String(pid)], { encoding: 'utf8' }).trim().split(/\s+/);
  assert.strictEqual(path.basename(args(R.child.pid)[0]), 'bun', 'the supervisor runs on bun');
  const kids = execFileSync('ps', ['-o', 'args=', '--ppid', String(R.child.pid)], { encoding: 'utf8' }).trim().split('\n').map((l) => l.trim().split(/\s+/));
  const on = (script) => kids.filter((a) => a.some((x) => x.endsWith(script))).map((a) => path.basename(a[0]));
  assert.deepStrictEqual(on('relay/server.js'), ['bun'], 'the relay runs on bun: ' + JSON.stringify(kids));
  assert.deepStrictEqual(on('relay/session-host.js'), ['bun'], 'the session host runs on bun: ' + JSON.stringify(kids));
});

test('a fetch on Bun goes through HTTPS_PROXY to the egress proxy, which refuses a host off the list', async (t) => {
  const dir = tmp();
  const key = path.join(dir, 'key.pem'), cert = path.join(dir, 'cert.pem');
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-days', '1', '-subj', '/CN=api.github.com', '-addext', 'subjectAltName=DNS:api.github.com,DNS:evil.example'], { stdio: 'ignore' });
  const upstream = https.createServer({ key: fs.readFileSync(key), cert: fs.readFileSync(cert) }, (req, res) => res.end('listed host answered'));
  await new Promise((r) => upstream.listen(0, '127.0.0.1', () => r(null)));
  const portOf = (s) => /** @type {net.AddressInfo} */ (s.address()).port;
  const dialed = [], lines = [];
  const server = proxy.createProxy({ hosts: new Set(['api.github.com']), enforce: true, write: (l) => lines.push(l), connect: (port, host) => { dialed.push(host + ':' + port); return net.connect(portOf(upstream), '127.0.0.1'); } });
  await new Promise((r) => server.listen(0, '127.0.0.1', () => r(null)));
  t.after(() => { server.close(); server.closeAllConnections(); upstream.close(); upstream.closeAllConnections(); fs.rmSync(dir, { recursive: true, force: true }); });
  const ask = (url) => new Promise((resolve) => {
    const code = 'fetch(process.argv[1], { signal: AbortSignal.timeout(10000) }).then((r) => r.text()).then((t) => console.log("ANSWER " + t), (e) => console.log("FAILED " + e.message))';
    const child = spawn(BUN, ['-e', code, url], { env: { PATH: process.env.PATH, HTTPS_PROXY: 'http://127.0.0.1:' + portOf(server), NODE_EXTRA_CA_CERTS: cert } });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.on('close', () => resolve(out.trim()));
  });
  assert.strictEqual(await ask('https://api.github.com/'), 'ANSWER listed host answered');
  assert.deepStrictEqual(dialed, ['api.github.com:443'], 'Bun asked the proxy, with no NODE_USE_ENV_PROXY');
  assert.match(await ask('https://evil.example/'), /^FAILED /);
  assert.deepStrictEqual(dialed, ['api.github.com:443'], 'the host off the list is never dialed');
  assert.match(lines.join('\n'), /Egress: refused evil\.example:443/);
});

test('the relay asks other hosts with fetch only: Bun\'s node:https and node:tls skip HTTPS_PROXY', () => {
  const files = execFileSync('git', ['ls-files', 'relay', 'shared', 'office'], { cwd: ROOT, encoding: 'utf8' }).split('\n')
    .filter((f) => /\.(js|mts|ts)$/.test(f) && !f.startsWith('relay/test/') && !f.startsWith('office/vendor/'));
  const bad = [];
  for (const f of files) {
    const text = fs.readFileSync(path.join(ROOT, f), 'utf8');
    if (/require\(\s*['"](node:)?(https|tls)['"]\s*\)|from\s+['"](node:)?(https|tls)['"]/.test(text)) bad.push(f + ': loads https or tls');
    if (/\bhttps?\.(request|get)\s*\(/.test(text)) bad.push(f + ': calls http.request or http.get');
  }
  assert.deepStrictEqual(bad, [], 'use fetch, which reads HTTPS_PROXY on Node (with NODE_USE_ENV_PROXY) and on Bun');
});
