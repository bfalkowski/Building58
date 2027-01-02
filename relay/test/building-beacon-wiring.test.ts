// The building page send wired into a real relay (relay/building-beacon.ts, relay/config.ts): a stub page on a local https port
// sees the sends, the stop after 5 failures, the stop when the setting goes off and the send at shutdown; the publish token is
// never returned by a route and no route accepts it; and only the person's key changes the four settings.
import fs from 'fs';
import https from 'https';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import { execFileSync } from 'child_process';
import * as H from './helpers.ts';

const TOKEN = 'publish-token-0123456789abcdef', RELAY_KEY = 'test-key-for-the-relay-tests';
const KEYS = ['room', 'sent', 'every', 'up', 'needs', 'worst', 'label'];

async function stubPage(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stub-page-'));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', dir + '/k.pem', '-out', dir + '/c.pem', '-days', '2', '-subj', '/CN=localhost'], { stdio: 'ignore' });
  const seen: any[] = [];
  const page: any = { seen, status: 200 };
  const server = https.createServer({ key: fs.readFileSync(dir + '/k.pem'), cert: fs.readFileSync(dir + '/c.pem') }, (req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => { seen.push({ method: req.method, url: req.url, auth: req.headers.authorization, body }); res.statusCode = page.status; res.end('{}'); });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  page.url = 'https://localhost:' + (server.address() as any).port + '/rooms/r1/state';
  t.after(() => { server.close(); server.closeAllConnections(); fs.rmSync(dir, { recursive: true, force: true }); });
  return page;
}
const room = () => H.relay({ NODE_TLS_REJECT_UNAUTHORIZED: '0', RELAY_BUILDING_BEACON_MS: '100' });

test('the page sees the sends, the stop after 5 failures, the stop when the setting goes off, and the send at shutdown', async (t) => {
  const page = await stubPage(t);
  const R = await room();
  t.after(R.stop);
  const set = (values) => R.call('POST', '/settings', { values });

  await t.test('nothing is sent while the setting is off, though the address and the token are set', async () => {
    assert.strictEqual((await set({ buildingUrl: page.url, buildingToken: TOKEN, buildingLabel: 'Home\nroom' })).status, 200);
    await R.settled('tick:building-beacon', { fresh: true });
    await R.settled('tick:building-beacon', { fresh: true });
    assert.strictEqual(page.seen.length, 0);
  });

  await t.test('turned on, it sends the closed object with the token as bearer and nothing else', async () => {
    const shown = (await R.call('GET', '/settings')).body.settings.find((x) => x.name === 'buildingRoom').value;
    await set({ buildingSend: true });
    await H.until(() => page.seen.length > 0, 'the first send');
    const first = page.seen[0];
    assert.deepStrictEqual([first.method, first.url, first.auth], ['POST', '/rooms/r1/state', 'Bearer ' + TOKEN]);
    const body = JSON.parse(first.body);
    assert.deepStrictEqual(Object.keys(body), KEYS);
    assert.deepStrictEqual([body.up, body.label, body.every], [true, 'Home room', 0.1]);
    assert.match(body.room, /^[0-9a-f]{32}$/);
    assert.strictEqual(body.room, shown, 'Settings shows the id that the send carries');
    assert.ok(!first.body.includes(RELAY_KEY));
    assert.ok(page.seen.every((s) => s.method === 'POST' && s.url === '/rooms/r1/state'), 'no other request goes to the address');
  });

  await t.test('turned off, it sends no more', async () => {
    await set({ buildingSend: false });
    await R.settled('tick:building-beacon', { fresh: true });
    const n = page.seen.length;
    await R.settled('tick:building-beacon', { fresh: true });
    await R.settled('tick:building-beacon', { fresh: true });
    assert.strictEqual(page.seen.length, n);
  });

  await t.test('a page that answers 401 gets 5 sends, then none until a setting changes', async () => {
    page.status = 401;
    const before = page.seen.length;
    await set({ buildingSend: true });
    await H.until(() => page.seen.length >= before + 5, 'five failed sends');
    await R.settled('tick:building-beacon', { fresh: true });
    await R.settled('tick:building-beacon', { fresh: true });
    assert.strictEqual(page.seen.length, before + 5);
    assert.match(R.output(), /stopped after 5 failures in a row \(status 401\)/);
    assert.ok(!R.output().includes(TOKEN), 'the token is not in the log');
    page.status = 200;
    await set({ buildingLabel: 'Again' });
    await H.until(() => page.seen.length > before + 5, 'a send after the change');
  });

  await t.test('at shutdown it sends once with up false', async () => {
    await R.settled('tick:building-beacon', { fresh: true });
    await R.kill();
    const last = JSON.parse(page.seen[page.seen.length - 1].body);
    assert.strictEqual(last.up, false);
    assert.strictEqual(page.seen.filter((s) => !JSON.parse(s.body).up).length, 1);
  });
});

test('the room id is the same after a restart', async (t) => {
  const page = await stubPage(t);
  let R = await room();
  t.after(() => R.stop());
  await R.call('POST', '/settings', { values: { buildingUrl: page.url, buildingToken: TOKEN, buildingSend: true } });
  await H.until(() => page.seen.length > 0, 'a send');
  const id = JSON.parse(page.seen[0].body).room;
  await R.kill();
  const home = R.home;
  R = await H.relay({ NODE_TLS_REJECT_UNAUTHORIZED: '0', RELAY_BUILDING_BEACON_MS: '100' }, home);
  const n = page.seen.length;
  await H.until(() => page.seen.length > n, 'a send after the restart');
  assert.strictEqual(JSON.parse(page.seen[page.seen.length - 1].body).room, id);
});

test('the publish token is never returned by a route, a bad value is refused, and a token equal to the relay key sends nothing', async (t) => {
  const page = await stubPage(t);
  const R = await room();
  t.after(R.stop);
  assert.strictEqual((await R.call('POST', '/settings', { values: { buildingUrl: 'http://page.example.com/x' } })).status, 400, 'http is refused');
  assert.strictEqual((await R.call('POST', '/settings', { values: { buildingUrl: 'https://user:pw@page.example.com/x' } })).status, 400);
  assert.strictEqual((await R.call('POST', '/settings', { values: { buildingToken: 'short' } })).status, 400);
  assert.strictEqual((await R.call('POST', '/settings', { values: { buildingToken: 'has a space in it 0123456789' } })).status, 400);
  assert.strictEqual((await R.call('POST', '/settings', { values: { buildingUrl: page.url, buildingToken: TOKEN, buildingSend: false } })).status, 200);
  const got = await R.call('POST', '/settings', { values: { buildingSend: false } });
  const all = [JSON.stringify((await R.call('GET', '/settings')).body), JSON.stringify(got.body)];
  for (const text of all) assert.ok(!text.includes(TOKEN), 'no route answers with the token');
  const row = (await R.call('GET', '/settings')).body.settings.find((s) => s.name === 'buildingToken');
  assert.deepStrictEqual([row.value, row.set], ['', true]);
  assert.ok(!R.output().includes(TOKEN));
  await R.call('POST', '/settings', { values: { buildingToken: RELAY_KEY, buildingSend: true } });
  await R.settled('tick:building-beacon', { fresh: true });
  await R.settled('tick:building-beacon', { fresh: true });
  assert.strictEqual(page.seen.length, 0);
  assert.match(R.output(), /publish token is the relay key/);
});

test('no route accepts the publish token: every route refuses it with 401 or 403, through the tunnel and on localhost', async (t) => {
  const R = await H.relay({});
  t.after(R.stop);
  await R.call('POST', '/settings', { values: { buildingUrl: 'https://page.example.com/x', buildingToken: TOKEN } });
  const routes = JSON.parse(fs.readFileSync(path.join(H.ROOT, 'relay', 'api-routes.json'), 'utf8')).filter((r) => r.path.startsWith('/channels/{channel}'));
  assert.ok(routes.length > 100);
  const tunnel = { 'cf-connecting-ip': '203.0.113.7', 'cf-ray': 'abc', host: 'room.example.com' };
  const bad: string[] = [];
  for (const r of routes) {
    const p = r.path.replace('{channel}', 't').replace(/\{[^}]+\}/g, 'x');
    for (const [where, extra] of [['localhost', {}], ['tunnel', tunnel]] as any) {
      for (const [how, suffix, headers] of [['bearer', '', { Authorization: 'Bearer ' + TOKEN }], ['office token', '', { 'X-Office-Token': TOKEN }], ['query key', (p.includes('?') ? '&' : '?') + 'key=' + TOKEN, {}]] as any) {
        const res = await fetch('http://127.0.0.1:' + R.port + p + suffix, { method: r.method, headers: { 'Content-Type': 'application/json', ...headers, ...extra }, body: r.method === 'GET' ? undefined : '{}', signal: AbortSignal.timeout(10000) }).catch(() => null);
        if (!res || ![401, 403].includes(res.status)) bad.push(where + ' ' + how + ' ' + r.method + ' ' + p + ' ' + (res ? res.status : 'no answer'));
      }
    }
  }
  assert.deepStrictEqual(bad, []);
  const control = await R.call('GET', '/settings');
  assert.strictEqual(control.status, 200, 'the relay key, which the token must not stand in for, is accepted');
});

test('only the person\'s own key changes the building settings: the manager and the Lead get 403, and nothing changes', async (t) => {
  const R = await H.relay({});
  t.after(R.stop);
  const repo = H.makeRepo(R.home);
  const values = { buildingSend: true, buildingUrl: 'https://page.example.com/x', buildingToken: TOKEN, buildingLabel: 'Mine' };
  for (const role of ['manager', 'lead', undefined]) {
    const s = (await R.call('POST', '/terminals', { cwd: repo, ...(role ? { role, title: role } : {}) })).body;
    const headers = { 'X-Office-Token': await H.until(() => { try { return H.sessionToken(s.sessionId); } catch (e) { return null; } }, 'the token') };
    for (const [method, body] of [['POST', { values }], ['POST', { reset: ['buildingSend'] }], ['GET', undefined]] as any) {
      const r = await R.call(method, '/settings', body, headers);
      assert.strictEqual(r.status, 403, String(role) + ' ' + method);
    }
  }
  const mine = (await R.call('GET', '/settings')).body.settings.filter((s) => s.name.startsWith('building'));
  assert.deepStrictEqual(mine.map((s) => [s.name, s.from]), [['buildingSend', 'default'], ['buildingRoom', 'default'], ['buildingUrl', 'default'], ['buildingToken', 'default'], ['buildingLabel', 'default']]);
  assert.strictEqual(mine[0].value, false);
  assert.strictEqual((await R.call('POST', '/settings', { values })).status, 200, 'the person\'s key turns it on');
  assert.strictEqual((await R.call('GET', '/settings')).body.settings.find((s) => s.name === 'buildingSend').value, true);
});
