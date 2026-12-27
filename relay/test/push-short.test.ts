// Every push is a short title (50 characters at most, with the room's short name) and one sentence (120 at most), the
// title in ntfy's title field, one log line for each push with the time, the title and the result, and no topic or address.
// A push for a high item alone is off by default, and a pause the person made sends none.
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import test from 'node:test';
import { until } from './helpers.ts';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const assert = require('node:assert');

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-push-short-')));
Object.assign(process.env, { RELAY_STATE_DIR: home, RELAY_SETTINGS_FILE: path.join(home, 'settings.json'), RELAY_PAUSE_FILE: path.join(home, 'pause.json'), RELAY_JAMS_FILE: path.join(home, 'jams.json'), RELAY_NEEDS_ALERT_FILE: path.join(home, 'needs-alert.json'), RELAY_DELIVERIES_FILE: path.join(home, 'deliveries.json') });
delete process.env.RELAY_NEEDS_ALERT_MS;
test.after(() => fs.rmSync(home, { recursive: true, force: true }));
const alert = require('../alert.ts');
const pause = require('../pause.ts');
const needsAlert = require('../needs-alert.ts');
const needsPlan = require('../needs-alert-plan.ts');
const quiet = require('../quiet-room.ts');
const config = require('../config.ts');
const rollback = require('../rollback-ticket.ts');
const gh = require('../gh.ts');

const TOPIC = 'private-topic-name'; // secret-check: allow
function fake() {
  const got: any[] = [];
  const server = http.createServer((req, res) => {
    let text = '';
    req.on('data', (c) => { text += c; });
    req.on('end', () => { got.push(JSON.parse(text)); res.writeHead(200).end('{}'); });
  });
  return new Promise<any>((resolve) => server.listen(0, '127.0.0.1', () => resolve({ got, url: 'http://127.0.0.1:' + (server.address() as any).port, close: () => server.close() })));
}
const fits = (m) => { assert.ok(m.title.length <= 50, 'title too long: ' + m.title); assert.ok(m.message.length <= 120, 'body too long: ' + m.message); assert.ok(m.message.length > 0 && m.title.length > 0); };
function logs() {
  const lines = []; const was = console.log;
  console.log = (...a) => { lines.push(a.join(' ')); };
  return { lines, stop: () => { console.log = was; } };
}
const T0 = 1800000000000, MIN = 60000;

test('each kind of push has a title of 50 and a body of 120 at most, the title in the title field, and one log line without topic or address', async (t) => {
  const hook = await fake();
  t.after(hook.close);
  Object.assign(process.env, { NTFY_URL: hook.url, NTFY_TOPIC: TOPIC, RELAY_ROOM_NAME: 'Building58', RELAY_NEEDS_ALERT_MS: String(15 * MIN) });
  t.after(() => { for (const k of ['NTFY_URL', 'NTFY_TOPIC', 'RELAY_NEEDS_ALERT_MS', 'RELAY_ROOM_NAME']) delete process.env[k]; if (pause.isPaused()) pause.resume('the clock', 'c'); });
  const log = logs();
  t.after(log.stop);

  const high = { id: 'main|1', kind: 'main', severity: 'high', ticket: '1927', line: 'x'.repeat(400) };
  for (const at of [0, 15 * MIN + 1]) await needsAlert.sweep(T0 + at, undefined, () => ['c'], () => [high]);
  assert.strictEqual(hook.got.length, 1);
  assert.strictEqual(hook.got[0].title, 'B58: 1927 main is red');
  assert.strictEqual(hook.got[0].message, 'Open the room and look at Needs you.');

  const facts = { now: T0, on: true, paused: false, limitReached: false, ready: [], prs: [{ ticket: '1927', pr: 'https://github.com/o/r/pull/9' }], idle: 'Nothing in Ready', activeAt: T0 - 31 * MIN, mergedAt: 0, quietMs: 30 * MIN, canPush: true };
  for (const i of [0, 1]) await quiet.sweep(T0 + i * MIN, undefined, () => ['qc'], async (c, now) => Object.assign({}, facts, { now }), async () => {});
  assert.strictEqual(hook.got.length, 2);
  assert.strictEqual(hook.got[1].title, 'B58: 1927 room is quiet');

  const count = (n) => until(() => hook.got.length >= n, 'push ' + n);
  pause.fromSignIn('c', 'Dev 0');
  await count(3);
  assert.strictEqual(hook.got[2].title, 'B58: sign-in rejected, paused');
  pause.resume('the person', 'c');
  await count(4);
  assert.strictEqual(hook.got[3].title, 'B58: room resumed');
  assert.strictEqual(pause.pause({ why: 'manager', reason: 'r'.repeat(300), until: null }, 'c').status, 200);
  await count(5);
  assert.strictEqual(hook.got[4].title, 'B58: manager paused the room');

  const rb = rollback.pushOf('1999', { failed: 'a'.repeat(40), running: 'b'.repeat(40) });
  await alert.send(rb.body, undefined, { title: rb.title });
  assert.strictEqual(hook.got[5].title, 'B58: 1999 Update rolled back');

  for (const m of hook.got) fits(m);
  const pushes = log.lines.filter((l) => /^Push /.test(l));
  assert.strictEqual(pushes.length, hook.got.length, 'one log line for each push');
  for (const l of pushes) {
    assert.match(l, /^Push \d{4}-\d\d-\d\dT[\d:.]+Z "B58: [^"]+" sent$/);
    assert.ok(!l.includes(TOPIC) && !l.includes(hook.url) && !/https?:/.test(l), 'a topic or address in the log: ' + l);
  }
});

test('a longer title or body is cut at a word with no error, on ntfy and on a webhook', async (t) => {
  const hook = await fake();
  t.after(hook.close);
  const env = { NTFY_URL: hook.url, NTFY_TOPIC: TOPIC };
  const log = logs();
  t.after(log.stop);
  assert.strictEqual(await alert.send('word '.repeat(60), env, { title: 'long '.repeat(30) }), true);
  const m = hook.got[0];
  fits(m);
  assert.ok(/word$/.test(m.message) && /long$/.test(m.title), 'cut at a word');
  const wh = await fake();
  t.after(wh.close);
  assert.strictEqual(await alert.send('word '.repeat(60), { RELAY_ALERT_URL: wh.url + '/hook' }, { title: 'long '.repeat(30) }), true);
  const w = wh.got[0];
  assert.ok(w.what.length <= 50 - 5 + 2 + 120, 'webhook text too long: ' + w.what.length);
  assert.ok(w.what.startsWith('long long') && !w.what.includes('B58'), 'the room is added once, by the body');
  const g = gh.limitPush(T0);
  fits({ title: 'B58: ' + g.title, message: g.body });
  assert.strictEqual(alert.clamp('one two three', 7), 'one two');
  assert.strictEqual(alert.clamp('short', 7), 'short');
  assert.strictEqual(alert.clamp('abcdefghij', 4), 'abcd');
});

test('a push for a high item alone gives none with the default settings, a pause by the person gives none, a quiet room gives one', async (t) => {
  const hook = await fake();
  t.after(hook.close);
  Object.assign(process.env, { NTFY_URL: hook.url, NTFY_TOPIC: TOPIC });
  delete process.env.RELAY_NEEDS_ALERT_MS;
  const log = logs();
  t.after(() => { log.stop(); delete process.env.NTFY_URL; delete process.env.NTFY_TOPIC; });
  assert.strictEqual(config.get('needsAlertMinutes'), 0);
  const high = { id: 'main|2', kind: 'main', severity: 'high', line: 'x' };
  for (const at of [0, 15 * MIN + 1, 100 * MIN]) await needsAlert.sweep(T0 + at, undefined, () => ['c'], () => [high]);
  assert.strictEqual(hook.got.length, 0, 'no push for a high item');

  assert.strictEqual(pause.pause({ until: null }, 'c').status, 200);
  pause.resume('the person', 'c');
  assert.strictEqual(await alert.paused({ why: 'person', since: T0 }), false);
  assert.strictEqual(await alert.resumed({ why: 'person', since: T0 }, 'the person'), false);
  assert.strictEqual(hook.got.length, 0, 'no push for the person\'s pause or resume');

  const facts = { now: T0, on: true, paused: false, limitReached: false, ready: ['5'], prs: [], idle: 'x', activeAt: T0 - 31 * MIN, mergedAt: 0, quietMs: 30 * MIN, canPush: true };
  for (const i of [0, 1]) await quiet.sweep(T0 + i * MIN, undefined, () => ['q2'], async (c, now) => Object.assign({}, facts, { now }), async () => {});
  assert.strictEqual(hook.got.length, 1);
  assert.strictEqual(hook.got[0].title, 'B58: 5 room is quiet');
  assert.ok(needsPlan.titleOf({ kind: 'question', pr: 'https://github.com/o/r/pull/77' }).startsWith('PR 77 '));
});
