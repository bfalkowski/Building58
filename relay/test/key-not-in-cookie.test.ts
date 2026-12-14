// The relay key never goes in a cookie (F6): a browser sends a cookie for localhost to every port on
// localhost, so a server a session starts there could read it. A page load with ?key= sets no cookie,
// the cookie older relays set opens nothing, and a page load clears it.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
const { relay } = require('./helpers.ts');

test('The relay key is not in a cookie', async (t) => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-root-')));
  fs.mkdirSync(path.join(root, 'office'), { recursive: true });
  fs.writeFileSync(path.join(root, 'office', 'index.html'), 'x');
  fs.writeFileSync(path.join(root, 'office', 'world.json'), JSON.stringify({ name: 'Office', channel: 'office' }));
  const R = await relay({ RELAY_ROOT: root });
  t.after(async () => { await R.stop(); fs.rmSync(root, { recursive: true, force: true }); });
  const at = (p, headers?) => fetch('http://127.0.0.1:' + R.port + p, { redirect: 'manual', headers });
  const old = 'relay_key_' + R.port + '=test-key-for-the-relay-tests';

  await t.test('a page load with the right key in the address sets no cookie and serves the page', async () => {
    const r = await at('/office/index.html?channel=t&key=test-key-for-the-relay-tests');
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.headers.get('set-cookie'), null);
    assert.strictEqual(await r.text(), 'x');
  });
  await t.test('the cookie older relays set opens no route and no event stream', async () => {
    const r = await at('/channels/t', { Cookie: old });
    assert.strictEqual(r.status, 401);
    assert.strictEqual((await r.json()).message, 'Send the relay key as "Authorization: Bearer <key>" or ?key=<key>.');
    assert.strictEqual((await at('/channels/t/stream', { Cookie: old })).status, 401);
  });
  await t.test('a page load clears the old cookie, right or wrong, and sets nothing without one', async () => {
    for (const c of [old, 'relay_key_' + R.port + '=wrong']) {
      const clear = (await at('/office/index.html', { Cookie: c })).headers.get('set-cookie') || '';
      assert.match(clear, new RegExp('^relay_key_' + R.port + '=; .*Max-Age=0'));
    }
    assert.strictEqual((await at('/office/index.html')).headers.get('set-cookie'), null);
    assert.strictEqual((await at('/office/index.html', { Cookie: 'relay_key_1=old' })).headers.get('set-cookie'), null);
  });
  await t.test('POST /sign-out is gone: the page forgets the key itself', async () => {
    assert.strictEqual((await fetch('http://127.0.0.1:' + R.port + '/sign-out', { method: 'POST' })).status, 404);
  });
  await t.test('?key= and the Bearer header work, and the event stream takes the header', async () => {
    assert.strictEqual((await at('/channels/t?key=test-key-for-the-relay-tests')).status, 200);
    assert.strictEqual((await at('/channels/t', { Authorization: 'Bearer test-key-for-the-relay-tests' })).status, 200);
    const ctl = new AbortController();
    const s = await fetch('http://127.0.0.1:' + R.port + '/channels/t/stream', { headers: { Authorization: 'Bearer test-key-for-the-relay-tests' }, signal: ctl.signal });
    assert.strictEqual(s.status, 200);
    ctl.abort();
  });
});
