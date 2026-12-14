// The room page trades the relay key in its address for an HttpOnly, SameSite=Strict cookie, and routes
// and streams accept that cookie in place of ?key=.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
const { relay } = require('./helpers.ts');

test('The relay key cookie', async (t) => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-root-')));
  fs.mkdirSync(path.join(root, 'office'), { recursive: true });
  fs.writeFileSync(path.join(root, 'office', 'index.html'), 'x');
  const R = await relay({ RELAY_ROOT: root });
  t.after(async () => { await R.stop(); fs.rmSync(root, { recursive: true, force: true }); });
  const at = (p, headers?) => fetch('http://127.0.0.1:' + R.port + p, { redirect: 'manual', headers });
  const name = 'relay_key_' + R.port;
  const first = await at('/office/index.html?channel=t&key=test-key-for-the-relay-tests');
  const set = first.headers.get('set-cookie') || '';
  const cookie = set.split(';')[0];

  await t.test('a valid key in the address sets the cookie and redirects with no key in the address', () => {
    assert.strictEqual(first.status, 302);
    assert.strictEqual(first.headers.get('location'), '/office/index.html?channel=t');
    assert.ok(set.startsWith(name + '=test-key-for-the-relay-tests'));
    assert.ok(/;\s*HttpOnly/.test(set) && /;\s*SameSite=Strict/.test(set));
  });
  await t.test('a wrong key sets no cookie and does not redirect', async () => {
    const r = await at('/office/index.html?channel=t&key=nope');
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.headers.get('set-cookie'), null);
  });
  await t.test('the cookie opens a route and the event stream', async () => {
    assert.strictEqual((await at('/channels/t', { Cookie: cookie })).status, 200);
    const ctl = new AbortController();
    const s = await fetch('http://127.0.0.1:' + R.port + '/channels/t/stream', { headers: { Cookie: cookie }, signal: ctl.signal });
    assert.strictEqual(s.status, 200);
    ctl.abort();
    await s.body.cancel().catch(() => {});
  });
  await t.test('no cookie, a wrong cookie or a cookie from another port gets 401 or 403', async () => {
    for (const h of [{}, { Cookie: name + '=wrong' }, { Cookie: 'relay_key_1=test-key-for-the-relay-tests' }, { Cookie: name + '=%E0%A4%A' }]) {
      assert.strictEqual((await at('/channels/t', h)).status, 401);
    }
  });
  await t.test('a page load with a wrong cookie clears it, and one with the right cookie or none does not', async () => {
    const wrong = await at('/office/index.html', { Cookie: name + '=old' });
    assert.strictEqual(wrong.status, 200);
    const clear = wrong.headers.get('set-cookie') || '';
    assert.ok(clear.startsWith(name + '=;') && /;\s*Max-Age=0/.test(clear) && /;\s*HttpOnly/.test(clear));
    assert.strictEqual((await at('/office/index.html', { Cookie: cookie })).headers.get('set-cookie'), null);
    assert.strictEqual((await at('/office/index.html')).headers.get('set-cookie'), null);
    assert.strictEqual((await at('/office/index.html', { Cookie: 'relay_key_1=old' })).headers.get('set-cookie'), null);
  });
  await t.test('the redirect keeps the other parameters, and only a page gets one', async () => {
    const r = await at('/office/index.html?a=1&key=test-key-for-the-relay-tests&b=2');
    assert.strictEqual(r.headers.get('location'), '/office/index.html?a=1&b=2');
    const other = await at('/office/x.js?key=test-key-for-the-relay-tests');
    assert.strictEqual(other.headers.get('set-cookie'), null);
    // node:http, not fetch: Bun's fetch turns a path that starts with // into one slash before it sends it.
    const twoSlashes = await new Promise<any>((resolve, reject) => require('http').get({ host: '127.0.0.1', port: R.port, path: '//office/index.html?key=test-key-for-the-relay-tests' }, (res) => { res.resume(); resolve(res.statusCode); }).on('error', reject));
    assert.strictEqual(twoSlashes, 404);
  });
  await t.test('an empty ?key= with the cookie works', async () => {
    assert.strictEqual((await at('/channels/t?key=', { Cookie: cookie })).status, 200);
  });
  await t.test('the cookie from a request with another origin gets 403, a key in the header or address does not', async () => {
    const foreign = { Cookie: cookie, Origin: 'http://localhost:9999' };
    const r = await fetch('http://127.0.0.1:' + R.port + '/channels/t', { method: 'POST', headers: { ...foreign, 'Content-Type': 'text/plain' }, body: '{}' });
    assert.strictEqual(r.status, 403);
    assert.strictEqual((await at('/channels/t', foreign)).status, 403);
    assert.strictEqual((await at('/channels/t', { ...foreign, Authorization: 'Bearer test-key-for-the-relay-tests' })).status, 200);
    assert.strictEqual((await at('/channels/t?key=test-key-for-the-relay-tests', foreign)).status, 200);
    assert.strictEqual((await at('/channels/t', { Cookie: cookie, Origin: 'http://127.0.0.1:' + R.port })).status, 200);
  });
  await t.test('POST /sign-out clears the cookie, right or wrong, and needs no key', async () => {
    const out = (headers, method = 'POST') => fetch('http://127.0.0.1:' + R.port + '/sign-out', { method, headers });
    for (const h of [{ Cookie: cookie }, { Cookie: name + '=old' }, {}]) {
      const r = await out(h);
      assert.strictEqual(r.status, 200);
      assert.deepStrictEqual(await r.json(), { ok: true });
      const clear = r.headers.get('set-cookie') || '';
      assert.ok(clear.startsWith(name + '=;') && /;\s*Max-Age=0/.test(clear) && /;\s*HttpOnly/.test(clear) && /;\s*SameSite=Strict/.test(clear) && /;\s*Path=\//.test(clear));
    }
    assert.strictEqual((await out({ 'X-Forwarded-Proto': 'https' })).headers.get('set-cookie').includes('; Secure'), true);
  });
  await t.test('POST /sign-out refuses a request from another site or address, and a GET', async () => {
    const out = (headers, method = 'POST') => fetch('http://127.0.0.1:' + R.port + '/sign-out', { method, headers });
    for (const h of [{ Origin: 'http://localhost:9999' }, { Origin: 'https://example.com' }, { 'Sec-Fetch-Site': 'cross-site' }]) {
      const r = await out(h);
      assert.strictEqual(r.status, 403, JSON.stringify(h));
      assert.strictEqual(r.headers.get('set-cookie'), null);
    }
    const odd = await new Promise<any>((resolve) => {
      const q = require('http').request({ host: '127.0.0.1', port: R.port, path: '/sign-out', method: 'POST', headers: { Host: 'example.com' } }, (r) => { r.resume(); resolve(r); });
      q.end();
    });
    assert.strictEqual(odd.statusCode, 403);
    assert.strictEqual(odd.headers['set-cookie'], undefined);
    const get = await out({}, 'GET');
    assert.strictEqual(get.status, 404);
    assert.strictEqual(get.headers.get('set-cookie'), null);
  });
  await t.test('?key= and the Bearer header still work', async () => {
    assert.strictEqual((await at('/channels/t?key=test-key-for-the-relay-tests')).status, 200);
    assert.strictEqual((await at('/channels/t', { Authorization: 'Bearer test-key-for-the-relay-tests' })).status, 200);
  });
});
