// Requests from another site to a route that calls localOnly: the key alone is not enough. One route
// from each module that calls it gets the same five refused requests. A module that calls localOnly
// and is not in ROUTES fails the last test here.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import fs from 'fs';
import http from 'http';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
const { relay, makeRepo } = require('./helpers.ts');
const openapi = require('../../docs/openapi.json');

const ROUTES: Record<string, any[]> = {
  about: ['GET', '/about'],
  'acceptance-run': ['POST', '/acceptance/run', { scenario: 'x', pr: 'y' }],
  'waits-route': ['GET', '/waits'],
  autopilot: ['POST', '/autopilot', { on: false }],
  chat: ['POST', '/chat', { text: 'hi' }],
  checkouts: ['POST', '/checkouts/abcdef/clean', {}],
  config: ['POST', '/settings', {}],
  coo: ['POST', '/officers/coo/ask', { text: 'hi' }],
  epics: ['POST', '/epics', { name: 'x', tickets: [] }],
  failures: ['POST', '/rerun', {}],
  floor: ['POST', '/floor/stop', {}],
  games: ['POST', '/play', {}],
  huddles: ['POST', '/huddle', {}],
  jams: ['POST', '/jams', {}],
  lessons: ['POST', '/lessons', {}],
  'lead-commands': ['POST', '/lead/tell', { text: 'hi' }],
  'lead-stuck': ['POST', '/stuck', {}],
  'manager-watch': ['POST', '/manager/note', { text: 'hi' }],
  metrics: ['GET', '/metrics'],
  'needs-you': ['POST', '/needs-you/dismiss', {}],
  'old-relays': ['POST', '/old-relays/1/stop', {}],
  pause: ['POST', '/pause', {}],
  shadow: ['GET', '/shadow'],
  'pr-watch': ['GET', '/pr-watch'],
  ready: ['POST', '/ready', {}],
  reviews: ['POST', '/reviews', {}],
  rules: ['POST', '/rules', {}],
  security: ['POST', '/officers/security/ask', { text: 'hi' }],
  tasks: ['POST', '/tasks/abcdef/clean', {}],
  terminal: ['POST', '/terminals/failed', {}],
  tickets: ['POST', '/tickets/ask', {}],
  update: ['POST', '/update', {}],
};

test('a route that calls localOnly answers only the room page on this computer', async (t) => {
  const R = await relay();
  t.after(() => R.stop());
  const send = (method, route, payload, headers) => new Promise<any>((resolve, reject) => {
    const body = payload === undefined ? '' : JSON.stringify(payload);
    const req = http.request({ host: '127.0.0.1', port: R.port, method, path: '/channels/t' + route,
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body), ...headers } }, (res) => {
      let text = '';
      res.on('data', (d) => { text += d; });
      res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(text) }));
    });
    req.on('error', reject);
    req.end(body);
  });
  const here = { Host: '127.0.0.1:' + R.port };
  const key = { Authorization: 'Bearer test-key-for-the-relay-tests' };
  const refused = {
    'an Origin of another site': { Origin: 'https://example.com' },
    'an Origin on this computer but another port': { Origin: 'http://localhost:' + (R.port + 1) },
    'Sec-Fetch-Site: cross-site': { 'Sec-Fetch-Site': 'cross-site' },
    'Sec-Fetch-Site: same-site': { 'Sec-Fetch-Site': 'same-site' },
    'a Host that is not localhost': { Host: 'evil.example:' + R.port },
  };
  for (const [module, [method, route, payload]] of Object.entries(ROUTES)) {
    await t.test(method + ' ' + route + ' (' + module + ')', async (t2) => {
      const known = openapi.paths['/channels/{channel}' + route.replace(/\/[0-9a-f]{6}\//, '/{id}/').replace(/\/\d+\/stop$/, '/{pid}/stop').replace(/^\/officers\/\w+\//, '/officers/{role}/')];
      assert.ok(known && known[method.toLowerCase()], 'the route is in docs/openapi.json');
      for (const [what, extra] of Object.entries(refused)) {
        await t2.test(what + ' gets 403 even with the key', async () => {
          const r = await send(method, route, payload, { ...here, ...key, ...extra });
          assert.strictEqual(r.status, 403, JSON.stringify(r.body));
          assert.strictEqual(r.body.error, 'local_only');
        });
      }
    });
  }
});

test('a route that runs commands starts nothing for another site, and the room page still starts a session', async (t) => {
  const R = await relay();
  t.after(() => R.stop());
  const repo = makeRepo(R.home);
  const post = (headers) => new Promise<any>((resolve, reject) => {
    const body = JSON.stringify({ cwd: repo });
    const req = http.request({ host: '127.0.0.1', port: R.port, method: 'POST', path: '/channels/t/terminals',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body), ...headers } }, (res) => {
      let text = '';
      res.on('data', (d) => { text += d; });
      res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(text) }));
    });
    req.on('error', reject);
    req.end(body);
  });
  const page = 'http://127.0.0.1:' + R.port;
  const here = { Host: '127.0.0.1:' + R.port };
  const key = { Authorization: 'Bearer test-key-for-the-relay-tests' };
  const sessions = async () => (await R.call('GET', '/terminals')).body.terminals.length;
  const other = await post({ ...here, ...key, Origin: 'https://example.com' });
  assert.strictEqual(other.status, 403, JSON.stringify(other.body));
  assert.strictEqual(await sessions(), 0, 'nothing was started');
  const r = await post({ ...here, ...key, Origin: page, 'Sec-Fetch-Site': 'same-origin' });
  assert.strictEqual(r.status, 201, JSON.stringify(r.body));
  assert.strictEqual(await sessions(), 1);
});

test('every module that answers 403 local_only has a route in ROUTES', () => {
  const dir = path.join(import.meta.dirname, '..');
  const modules = fs.readdirSync(dir).filter((f) => !['server.js', 'server.ts', 'worker.ts'].includes(f) && /\.(c|m)?[jt]s$/.test(f) && fs.readFileSync(path.join(dir, f), 'utf8').includes("'local_only'")).map((f) => f.replace(/\.(c|m)?[jt]s$/, ''));
  assert.deepStrictEqual(modules.filter((m) => !ROUTES[m]), [], 'add a route to ROUTES');
  assert.deepStrictEqual(Object.keys(ROUTES).filter((m) => !modules.includes(m)), [], 'remove a module that is gone');
});
