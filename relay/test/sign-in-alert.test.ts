// The alert for a Claude sign-in failure (relay/alert.ts, relay/pause.ts fromSignIn): nine sessions failing at once
// send one alert to RELAY_ALERT_URL with the room's name, the reason, the time and a link, and no token or key. With
// RELAY_ALERT_URL unset no request is made, and a webhook that is down or refuses is logged and does not stop the pause.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import test from 'node:test';
const { mock } = test;
const assert = require('node:assert');
const { until } = require('./helpers.ts');

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-sign-in-alert-')));
const KEY = 'sk-ant-oat01-' + 'made-up-token-value';
Object.assign(process.env, { RELAY_DELIVERIES_FILE: path.join(home, 'deliveries.json'), RELAY_SETTINGS_FILE: path.join(home, 'settings.json'), RELAY_PAUSE_FILE: path.join(home, 'pause.json'), RELAY_JAMS_FILE: path.join(home, 'jams.json'), RELAY_STATE_DIR: home, RELAY_ROOM_NAME: 'Room C', RELAY_KEY: KEY, CLAUDE_CODE_OAUTH_TOKEN: KEY, ANTHROPIC_API_KEY: KEY, PORT: '41017' });
delete process.env.RELAY_REMOTE_URL;
test.after(() => fs.rmSync(home, { recursive: true, force: true }));
const pause = require('../pause.ts');
const alert = require('../alert.ts');

function webhook(status?) {
  const got = [];
  const server = http.createServer((req, res) => {
    let text = '';
    req.on('data', (c) => { text += c; });
    req.on('end', () => { got.push({ method: req.method, url: req.url, headers: req.headers, text }); res.writeHead(status || 200).end('ok'); });
  });
  return new Promise<any>((resolve) => server.listen(0, '127.0.0.1', () => resolve({ got, url: 'http://127.0.0.1:' + (server.address() as any).port + '/topic', close: () => server.close() })));
}
mock.timers.enable({ apis: ['Date'], now: Date.now() });
test.after(() => mock.timers.reset());
const reset = () => { if (pause.isPaused()) pause.resume('the person', 'c'); mock.timers.tick(11 * 60 * 1000); };
const resetQuietly = () => { const url = process.env.RELAY_ALERT_URL; delete process.env.RELAY_ALERT_URL; reset(); if (url) process.env.RELAY_ALERT_URL = url; };
const failNine = () => Array.from({ length: 9 }, (_, i) => pause.fromSignIn('c', 'Dev ' + i));

test('nine failing sessions send one alert with the name, the reason, the time and the link, and no token or key', async (t) => {
  const hook = await webhook();
  t.after(hook.close);
  process.env.RELAY_ALERT_URL = hook.url;
  t.after(() => { delete process.env.RELAY_ALERT_URL; reset(); });
  const before = Date.now();
  assert.deepStrictEqual(failNine(), [true, true, true, true, true, true, true, true, true].map((_, i) => i === 0));
  await until(() => hook.got.length > 0, 'the alert to arrive');
  assert.strictEqual(hook.got.length, 1);
  const a = hook.got[0], b = JSON.parse(a.text);
  assert.strictEqual(a.method, 'POST');
  assert.strictEqual(a.url, '/topic');
  assert.strictEqual(b.room, 'Room C');
  assert.strictEqual(b.what, 'sign-in rejected, paused: Run claude setup-token, put it in .env, restart, resume.');
  assert.ok(Date.parse(b.at) >= before - 1000 && Date.parse(b.at) <= Date.now());
  assert.strictEqual(b.link, 'http://localhost:41017');
  assert.match(b.text, /Room C.*sign-in.*localhost:41017/);
  assert.strictEqual(a.headers.title, undefined);
  assert.ok(!a.text.includes(KEY) && !JSON.stringify(a.headers).includes(KEY), 'a token or key in the alert');
  assert.strictEqual(pause.view().why, 'sign-in');
  pause.resume('the person', 'c');
  await until(() => hook.got.length === 2, 'the resume push');
  assert.strictEqual(pause.fromSignIn('c', 'Dev 0'), false);
  assert.strictEqual(hook.got.length, 2, 'the person resumed a moment ago, so a redrawn screen is not a new failure');
  resetQuietly();
  assert.strictEqual(pause.fromSignIn('c', 'Dev 0'), true);
  await until(() => hook.got.length > 1, 'the alert of the next failure');
});

test('a room name outside Latin-1 still sends', async (t) => {
  const hook = await webhook();
  t.after(hook.close);
  process.env.RELAY_ALERT_URL = hook.url;
  process.env.RELAY_ROOM_NAME = '办公室';
  t.after(() => { delete process.env.RELAY_ALERT_URL; process.env.RELAY_ROOM_NAME = 'Room C'; });
  assert.strictEqual(await alert.send('x'), true);
  assert.strictEqual(JSON.parse(hook.got[0].text).room, '办公室');
});

test('a link to a room in remote mode is its address with no path or query', () => {
  const b = alert.body('x', Date.now(), { RELAY_REMOTE_URL: 'https://room.example.com/path?key=secret' });
  assert.strictEqual(b.link, 'https://room.example.com');
  assert.strictEqual(b.room, 'Building58');
});

test('with RELAY_ALERT_URL unset, or not an address, no request is made and the room still pauses', async (t) => {
  const hook = await webhook();
  t.after(hook.close);
  t.after(reset);
  for (const v of [undefined, '', 'not an address', 'ftp://127.0.0.1:' + new URL(hook.url).port + '/x']) {
    reset();
    if (v === undefined) delete process.env.RELAY_ALERT_URL; else process.env.RELAY_ALERT_URL = v;
    assert.strictEqual(await alert.send('x'), false);
  }
  delete process.env.RELAY_ALERT_URL;
  assert.strictEqual(pause.fromSignIn('c', 'Dev'), true);
  assert.strictEqual(pause.view().why, 'sign-in');
  assert.strictEqual(hook.got.length, 0);
});

test('a webhook that refuses, or is not there, is logged and the room still pauses', async (t) => {
  const refusing = await webhook(500);
  t.after(refusing.close);
  const errors = [];
  const was = console.error;
  console.error = (...a) => errors.push(a.join(' '));
  t.after(() => { console.error = was; delete process.env.RELAY_ALERT_URL; reset(); });
  const gone = await webhook();
  const goneUrl = gone.url;
  gone.close();
  for (const url of [refusing.url + '?secret=hunter2', goneUrl + '?secret=hunter2']) {
    resetQuietly();
    errors.length = 0;
    process.env.RELAY_ALERT_URL = url;
    assert.strictEqual(pause.fromSignIn('c', 'Dev'), true);
    assert.strictEqual(pause.view().paused, true);
    await until(() => errors.length > 0, 'the failed send to be logged');
    assert.strictEqual(errors.length, 1);
    assert.match(errors[0], /Alert: the send to 127\.0\.0\.1 failed/);
    assert.ok(!errors[0].includes('hunter2'), 'the address is not logged');
  }
});

test('a session does not get RELAY_ALERT_URL, since a webhook address can be a secret', () => {
  const env = require('../session-env.ts').build({ RELAY_ALERT_URL: 'https://hooks.example.com/T0/B0/xyz', EDITOR: 'vi' }, {});
  assert.deepStrictEqual(env, { EDITOR: 'vi' });
});
