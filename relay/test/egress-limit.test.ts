// The limit as the room's tools meet it: a client that reads HTTPS_PROXY, as Node does in the room with NODE_USE_ENV_PROXY,
// reaches a host on the list through the enforcing proxy (relay/egress-proxy.ts) and cannot reach one off it, and the
// refusal is logged by host. And compose.yaml puts the room on a network with no other route out, keeps its page
// reachable through the front on 127.0.0.1 only, and leaves the host list in the one file.
import fs from 'fs';
import https from 'https';
import net from 'net';
import os from 'os';
import path from 'path';
import { execFileSync, spawn } from 'child_process';
import test from 'node:test';
import assert from 'node:assert';
import * as proxy from '../egress-proxy.ts';
import * as front from '../front-forward.ts';

const ROOT = path.join(import.meta.dirname, '..', '..');
const compose = fs.readFileSync(path.join(ROOT, 'compose.yaml'), 'utf8');

function certificate(hosts) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'egress-limit-'));
  const key = path.join(dir, 'key.pem'), cert = path.join(dir, 'cert.pem');
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-days', '1', '-subj', '/CN=' + hosts[0], '-addext', 'subjectAltName=' + hosts.map((h) => 'DNS:' + h).join(',')], { stdio: 'ignore' });
  return { dir, key: fs.readFileSync(key), cert: fs.readFileSync(cert), certFile: cert };
}

function inside(env, url) {
  const code = 'fetch(process.argv[1], { signal: AbortSignal.timeout(10000) }).then((r) => r.text()).then((t) => console.log("ANSWER " + t), (e) => console.log("FAILED " + (e.cause ? e.cause.message : e.message)))';
  return new Promise<any>((resolve) => {
    const child = spawn(process.execPath, ['-e', code, url], { env: Object.assign({ PATH: process.env.PATH, NODE_USE_ENV_PROXY: '1' }, env) });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.on('close', () => resolve(out.trim()));
  });
}

test('a client on HTTPS_PROXY reaches a listed host, cannot reach one off the list, and each refusal is logged by host', async (t) => {
  const c = certificate(['api.anthropic.com', 'evil.example']);
  const upstream = https.createServer({ key: c.key, cert: c.cert }, (req, res) => res.end('listed host answered'));
  await new Promise<void>((r) => upstream.listen(0, '127.0.0.1', r));
  const dialed = [], lines = [];
  const server = proxy.createProxy({ hosts: new Set(['api.anthropic.com']), enforce: true, write: (l) => lines.push(l), lookup: async () => ['203.0.113.10'], connect: (port, address, host) => { dialed.push(host + ':' + port); return net.connect((upstream.address() as import('net').AddressInfo).port, '127.0.0.1'); } });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => { server.close(); server.closeAllConnections(); upstream.close(); upstream.closeAllConnections(); fs.rmSync(c.dir, { recursive: true, force: true }); });
  const env = { HTTPS_PROXY: 'http://127.0.0.1:' + (server.address() as any).port, NODE_EXTRA_CA_CERTS: c.certFile };

  assert.strictEqual(await inside(env, 'https://api.anthropic.com/'), 'ANSWER listed host answered');
  assert.deepStrictEqual(dialed, ['api.anthropic.com:443']);
  assert.deepStrictEqual(lines, []);

  assert.match(await inside(env, 'https://evil.example/'), /^FAILED /);
  assert.deepStrictEqual(dialed, ['api.anthropic.com:443'], 'the host off the list is never dialed');
  assert.strictEqual(lines.length, 1);
  assert.match(lines[0], / Egress: refused evil\.example:443$/);
});

test('the front passes each connection to the room\'s forwarder and nothing else', async (t) => {
  const room = net.createServer((s) => s.pipe(s));
  await new Promise<void>((r) => room.listen(0, '127.0.0.1', r));
  const server = front.createFront({ host: '127.0.0.1', port: (room.address() as import('net').AddressInfo).port });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const s = net.connect((server.address() as any).port, '127.0.0.1');
  t.after(() => { s.destroy(); server.close(); room.close(); });
  const echoed = await new Promise<any>((resolve) => { s.once('data', (d) => resolve(String(d))); s.write('page'); });
  assert.strictEqual(echoed, 'page');
});

function service(name) {
  const m = new RegExp('^  ' + name + ':\\n((?:    .*\\n|\\s*\\n|      .*\\n)*)', 'm').exec(compose);
  assert.ok(m, 'compose.yaml has the service ' + name);
  return m[1].split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
}
const networksOf = (block) => { const m = /^ {4}networks:\n((?: {6}- \w+\n)+)/m.exec(block); return m ? m[1].match(/\w+/g) : []; };

test('compose.yaml puts the room on a network with no other route out, and the front publishes its page on 127.0.0.1 only', () => {
  assert.match(compose, /^networks:\n(?:\s*#.*\n)* {2}inside:\n {4}internal: true\n {2}outside:\n/m);
  assert.deepStrictEqual(networksOf(service('room')), ['inside'], 'the room is on the internal network alone');
  assert.deepStrictEqual(networksOf(service('egress')).sort(), ['inside', 'outside']);
  assert.deepStrictEqual(networksOf(service('front')).sort(), ['inside', 'outside']);
  assert.doesNotMatch(service('room'), /^ {4}ports:/m, 'Docker publishes no port from an internal network');
  assert.doesNotMatch(service('egress'), /^ {4}ports:/m);
  assert.match(service('front'), /^ {4}ports:\n {6}- "127\.0\.0\.1:\$\{ROOM_PORT:-8787\}:8800"$/m);
  assert.doesNotMatch(service('front'), /env_file/);
  assert.doesNotMatch(service('egress'), /env_file/);
  assert.match(service('room'), /NODE_USE_ENV_PROXY: "1"/);
  assert.match(service('room'), /HTTPS_PROXY: http:\/\/egress:3128/);
});

test('compose.yaml sets the switch to enforce, and the host list in the one file', () => {
  assert.match(compose, /EGRESS_MODE: \$\{EGRESS_MODE:-enforce\}/);
  const hosts = JSON.parse(fs.readFileSync(path.join(ROOT, 'relay', 'egress-hosts.json'), 'utf8'));
  for (const h of hosts) assert.ok(!compose.includes(h), 'compose.yaml does not name ' + h);
});
