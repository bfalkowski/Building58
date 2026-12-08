'use strict';
// Bun as a choice beside Node (relay/runtime.js, ticket 1386): RELAY_RUNTIME names the program the supervisor
// starts the relay with, a restart keeps it, and unset it is Node. What stays on Node gets the supervisor's Node.
// A relay on Bun reaches other hosts through the egress proxy, because it asks them with fetch only.
// The tests that start Bun need bun on PATH (CI installs it with docker/install-bun.sh), and are skipped without it.
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const https = require('https');
const { execFileSync, spawn } = require('child_process');
const test = require('node:test');
const assert = require('node:assert');
const runtime = require('../runtime.js');
const proxy = require('../egress-proxy.js');
const { relay, withoutRoom, ROOT } = require('./helpers.js');

const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'runtime-test-')));
const onPath = (name) => process.env.PATH.split(path.delimiter).map((d) => path.join(d, name)).find((f) => { try { fs.accessSync(f, fs.constants.X_OK); return true; } catch (e) { return false; } });
const BUN = onPath('bun');
const noBun = BUN ? false : 'bun is not on PATH';

test('relayCommand: Node unless RELAY_RUNTIME=bun finds Bun, and says why when it falls back', () => {
  const dir = tmp();
  const fake = path.join(dir, 'bun');
  fs.writeFileSync(fake, '#!/bin/sh\n', { mode: 0o755 });
  try {
    for (const env of [{}, { RELAY_RUNTIME: 'node' }, { RELAY_RUNTIME: '' }]) assert.deepStrictEqual(runtime.relayCommand(Object.assign({ PATH: dir }, env)), { runtime: 'node', bin: runtime.nodeBin({}), note: null });
    assert.deepStrictEqual(runtime.relayCommand({ PATH: dir, RELAY_RUNTIME: 'bun' }), { runtime: 'bun', bin: fake, note: null });
    assert.deepStrictEqual(runtime.relayCommand({ PATH: '/nowhere', RELAY_RUNTIME: ' Bun ', RELAY_BUN: fake }), { runtime: 'bun', bin: fake, note: null });
    const missing = runtime.relayCommand({ PATH: '/nowhere', RELAY_RUNTIME: 'bun' });
    assert.strictEqual(missing.runtime, 'node'); assert.match(missing.note, /bun is not on PATH, so the relay runs on Node/);
    assert.match(runtime.relayCommand({ PATH: dir, RELAY_RUNTIME: 'bun', RELAY_BUN: path.join(dir, 'gone') }).note, /RELAY_BUN names no program/);
    assert.match(runtime.relayCommand({ PATH: dir, RELAY_RUNTIME: 'deno' }).note, /RELAY_RUNTIME is node or bun/);
    assert.strictEqual(runtime.nodeBin({}), process.execPath, 'on Node, what stays on Node uses this Node');
    assert.match(runtime.name(), /^Node \d+\./);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

function supervise(env) {
  const dir = tmp();
  const worker = path.join(dir, 'worker.js');
  fs.writeFileSync(worker, [
    "const fs = require('fs'), path = require('path');",
    "const seen = path.join(__dirname, 'seen');",
    "const again = fs.existsSync(seen);",
    "fs.appendFileSync(seen, (process.versions.bun ? 'bun' : 'node') + ' ' + process.env.RELAY_NODE + '\\n');",
    'process.exit(again ? 0 : 75);',
  ].join('\n'));
  const code = 'require(' + JSON.stringify(path.join(ROOT, 'relay', 'supervisor.js')) + ').supervise(' + JSON.stringify(worker) + ')';
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['-e', code], { env: Object.assign(withoutRoom(process.env), { HOME: dir, RELAY_KEY: 'k' }, env), stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (d) => { out += d; }); child.stderr.on('data', (d) => { out += d; });
    child.on('close', (status) => {
      const seen = fs.existsSync(path.join(dir, 'seen')) ? fs.readFileSync(path.join(dir, 'seen'), 'utf8').trim().split('\n') : [];
      fs.rmSync(dir, { recursive: true, force: true });
      resolve({ status, out, seen });
    });
  });
}

test('the supervisor starts the relay on Node by default, and again on Node after a restart', async () => {
  const r = await supervise({});
  assert.strictEqual(r.status, 0, r.out);
  assert.deepStrictEqual(r.seen, ['node ' + process.execPath, 'node ' + process.execPath]);
  assert.match(r.out, /Starting the relay again/);
});

test('with RELAY_RUNTIME=bun the supervisor starts the relay on Bun, and again on Bun after a restart', { skip: noBun }, async () => {
  const r = await supervise({ RELAY_RUNTIME: 'bun' });
  assert.strictEqual(r.status, 0, r.out);
  assert.deepStrictEqual(r.seen, ['bun ' + process.execPath, 'bun ' + process.execPath], 'the relay on Bun is told where the supervisor\'s Node is');
});

test('with RELAY_RUNTIME=bun and no Bun, the relay runs on Node and the supervisor says why', async () => {
  const r = await supervise({ RELAY_RUNTIME: 'bun', RELAY_BUN: '/nowhere/bun' });
  assert.strictEqual(r.status, 0, r.out);
  assert.deepStrictEqual(r.seen, ['node ' + process.execPath, 'node ' + process.execPath]);
  assert.match(r.out, /RELAY_BUN names no program, so the relay runs on Node/);
});

test('a real relay on Bun answers, says it runs on Bun, and its session host runs on Node', { skip: noBun }, async (t) => {
  const R = await relay({ RELAY_RUNTIME: 'bun' });
  t.after(async () => { await R.kill().catch(() => {}); await R.remove(); });
  assert.match(R.output(), /Relay on http:\/\/127\.0\.0\.1:\d+, on Bun \d/);
  assert.strictEqual((await R.call('GET', '/terminals')).status, 200);
  const kids = execFileSync('ps', ['-o', 'args=', '--ppid', String(R.child.pid)], { encoding: 'utf8' }).trim().split('\n').map((l) => l.trim().split(/\s+/));
  const on = (script) => kids.filter((a) => a.some((x) => x.endsWith(script))).map((a) => path.basename(a[0]));
  assert.deepStrictEqual(on('relay/server.js'), ['bun'], 'the relay runs on bun: ' + JSON.stringify(kids));
  assert.deepStrictEqual(on('relay/session-host.js'), ['node'], 'the session host runs on node: ' + JSON.stringify(kids));
});

test('a fetch on Bun goes through HTTPS_PROXY to the egress proxy, which refuses a host off the list', { skip: noBun }, async (t) => {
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
