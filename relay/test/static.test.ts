// The relay serves the pages from its root by an allow-list (F8): the top index.html, a world's folder (one with a
// world.json), shared/ and docs/openapi.json, each with a known type. It refuses everything else, such as a file left
// at the top, a folder that is not a world, dot folders, relay/ and node_modules/. /health without the key says only
// that the relay is up. It answers a malformed escape with 404, and in a channel name, under the
// API's /channels/ route, with 400 bad_channel, so this file also holds that one API case.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
const { relay } = require('./helpers.ts');

test('The static server', async (t) => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-root-')));
  const put = (rel, text = 'x') => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), text); };
  ['office/index.html', 'node_modules/eslint/package.json', 'office/node_modules/x/index.js', '.git/config', 'relay/server.ts',
    'index.html', 'shared/theme.js', 'docs/openapi.json', 'docs/notes.md', 'notes.md', 'backup.env.txt', 'export.json', 'office/data.bin', 'office/deep/page.js', 'office/baked/room.glb',
    'scratch/index.html', 'scratch/notes.md'].forEach((f) => put(f));
  put('office/world.json', JSON.stringify({ name: 'Office', channel: 'office' }));
  const R = await relay({ RELAY_ROOT: root });
  t.after(async () => { await R.stop(); fs.rmSync(root, { recursive: true, force: true }); });
  // node:http, not fetch: Bun's fetch turns a path that starts with // into one slash before it sends it.
  const get = (p) => new Promise<any>((resolve, reject) => require('http').get({ host: '127.0.0.1', port: R.port, path: p }, (res) => { res.resume(); resolve(res.statusCode); }).on('error', reject));

  await t.test('serves a page', async () => {
    assert.strictEqual(await get('/office/index.html'), 200);
  });
  await t.test('refuses node_modules, at the top or deeper, in any case', async () => {
    assert.strictEqual(await get('/node_modules/eslint/package.json'), 404);
    assert.strictEqual(await get('/node_modules/'), 404);
    assert.strictEqual(await get('/office/node_modules/x/index.js'), 404);
    assert.strictEqual(await get('/%6Eode_modules/eslint/package.json'), 404);
    assert.strictEqual(await get('/Node_Modules/eslint/package.json'), 404);
    assert.strictEqual(await get('/node_module%C5%BF/eslint/package.json'), 404);  // a long s, which macOS reads as s
  });
  await t.test('still refuses dot folders and relay/', async () => {
    assert.strictEqual(await get('/.git/config'), 404);
    assert.strictEqual(await get('/relay/server.ts'), 404);
  });
  await t.test('refuses relay/ in any case', async () => {
    assert.strictEqual(await get('/RELAY/server.js'), 404);
    assert.strictEqual(await get('/Relay/server.js'), 404);
    assert.strictEqual(await get('/%72elay/server.js'), 404);
    assert.strictEqual(await get('/relay'), 404);
  });
  await t.test('refuses a symlink to node_modules and one outside the root, and serves one that stays inside', async () => {
    const outside = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-outside-')));
    t.after(() => fs.rmSync(outside, { recursive: true, force: true }));
    fs.writeFileSync(path.join(outside, 'a.js'), 'x');
    fs.writeFileSync(path.join(root, 'node_modules/eslint/a.js'), 'x');
    fs.symlinkSync(path.join(root, 'node_modules'), path.join(root, 'office/lnk'));
    fs.symlinkSync(outside, path.join(root, 'office/out'));
    fs.symlinkSync(path.join(root, 'office/deep'), path.join(root, 'office/same'));
    assert.strictEqual(await get('/office/lnk/eslint/a.js'), 404);
    assert.strictEqual(await get('/office/out/a.js'), 404);
    assert.strictEqual(await get('/office/same/page.js'), 200);
  });
  await t.test('serves the allow-list: the top page, a world\'s files, shared/ and docs/openapi.json', async () => {
    for (const p of ['/', '/index.html', '/office/', '/office/deep/page.js', '/office/baked/room.glb', '/shared/theme.js', '/docs/openapi.json']) assert.strictEqual(await get(p), 200, p);
    assert.strictEqual(await get('/office'), 301);
  });
  await t.test('refuses a file left at the top, a folder that is not a world, other docs, and an unknown type', async () => {
    for (const p of ['/notes.md', '/backup.env.txt', '/export.json', '/scratch/index.html', '/scratch/notes.md', '/scratch', '/docs/notes.md', '/docs/', '/office/data.bin']) assert.strictEqual(await get(p), 404, p);
  });
  await t.test('/health without the key says only that the relay is up; with the key it names the channels', async () => {
    const at = (headers?) => fetch('http://127.0.0.1:' + R.port + '/health', { headers }).then((r) => r.json());
    assert.deepStrictEqual(await at(), { ok: true });
    assert.deepStrictEqual(await at({ Authorization: 'Bearer wrong' }), { ok: true });
    const keyed = await at({ Authorization: 'Bearer test-key-for-the-relay-tests' });
    assert.ok(Array.isArray(keyed.channels) && 'world' in keyed, JSON.stringify(keyed));
  });
  await t.test('answers 404, not 500, to a malformed escape', async () => {
    assert.strictEqual(await get('/%E0%A4%A'), 404);
    assert.strictEqual(await get('/office/%'), 404);
  });
  await t.test('answers 404, not 500 or the root page, to a path that starts with two slashes', async () => {
    assert.strictEqual(await get('//'), 404);
    assert.strictEqual(await get('//x'), 404);
    assert.strictEqual(await get('///office/index.html'), 404);
    assert.strictEqual(await get('//['), 404);
  });
  await t.test('answers 400 bad_channel, not 500, to a malformed escape in a channel name', async () => {
    const r = await fetch('http://127.0.0.1:' + R.port + '/channels/%E0%A4%A/tickets', { headers: { Authorization: 'Bearer test-key-for-the-relay-tests' } });
    assert.strictEqual(r.status, 400);
    assert.strictEqual((await r.json()).error, 'bad_channel');
  });
});
