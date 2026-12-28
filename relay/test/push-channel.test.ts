// The one push channel (relay/alert.ts): which setting is in use, and that the pause, the Needs you push and the quiet-room push
// all reach it, whichever name set it. With none set nothing is sent and Needs you shows one item; a host off the egress list shows
// in the same item until a test message is taken. The topic and token are never in the status or the item.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import test from 'node:test';
const assert = require('node:assert');
const { until } = require('./helpers.ts');

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-push-channel-')));
Object.assign(process.env, { RELAY_DELIVERIES_FILE: path.join(home, 'deliveries.json'), RELAY_SETTINGS_FILE: path.join(home, 'settings.json'), RELAY_PAUSE_FILE: path.join(home, 'pause.json'), RELAY_JAMS_FILE: path.join(home, 'jams.json'), RELAY_NEEDS_ALERT_FILE: path.join(home, 'needs-alert.json'), RELAY_STATE_DIR: home, RELAY_ROOM_NAME: 'Room P' });
for (const k of ['NTFY_URL', 'NTFY_TOPIC', 'NTFY_TOKEN', 'RELAY_ALERT_URL']) delete process.env[k];
test.after(() => fs.rmSync(home, { recursive: true, force: true }));
const alert = require('../alert.ts');
const pause = require('../pause.ts');
const needsAlert = require('../needs-alert.ts');
const quiet = require('../quiet-room.ts');
const needsYou = require('../needs-you.ts');
const needsPlan = require('../needs-you-plan.ts');

const T_NOW = Date.UTC(2026, 11, 26, 9, 0);
const SECRET = 'tk_made_up_push_token', TOPIC = 'made-up-topic-name'; // secret-check: allow
function fake() {
  const got: any[] = [];
  const server = http.createServer((req, res) => {
    let text = '';
    req.on('data', (c) => { text += c; });
    req.on('end', () => { got.push({ auth: req.headers.authorization, url: req.url, text, body: JSON.parse(text) }); res.writeHead(200).end('{}'); });
  });
  return new Promise<any>((resolve) => server.listen(0, '127.0.0.1', () => resolve({ got, url: 'http://127.0.0.1:' + (server.address() as any).port, close: () => server.close() })));
}
const ENV = ['NTFY_URL', 'NTFY_TOPIC', 'NTFY_TOKEN', 'RELAY_ALERT_URL'];
const setEnv = (o) => { process.env.RELAY_NEEDS_ALERT_MS = String(15 * 60000); for (const k of ENV) delete process.env[k]; Object.assign(process.env, o); };
test.afterEach(() => { setEnv({}); if (pause.isPaused()) pause.resume('the person', 'c'); });

test('NTFY_TOPIC wins over RELAY_ALERT_URL, the old name still works alone, and none is no channel', () => {
  assert.strictEqual(alert.channelOf({}), null);
  assert.strictEqual(alert.channelOf({ NTFY_TOPIC: TOPIC, NTFY_URL: 'ftp://x' }), null, 'an address that is not http(s)');
  assert.strictEqual(alert.channelOf({ RELAY_ALERT_URL: 'not a url' }), null);
  assert.strictEqual(alert.channelOf({ NTFY_URL: 'https://ntfy.sh' }), null, 'a server without a topic is not a channel');
  assert.deepStrictEqual([alert.channelOf({ RELAY_ALERT_URL: 'https://hooks.slack.com/x' }).name, alert.channelOf({ NTFY_TOPIC: TOPIC }).url.hostname], ['RELAY_ALERT_URL', 'ntfy.sh']);
  const both = alert.status({ NTFY_TOPIC: TOPIC, RELAY_ALERT_URL: 'https://hooks.slack.com/x' });
  assert.deepStrictEqual([both.name, both.ignored, both.host, both.onEgress], ['NTFY_TOPIC', 'RELAY_ALERT_URL', 'ntfy.sh', true]);
  assert.strictEqual(alert.status({ NTFY_TOPIC: TOPIC }).ignored, null);
  assert.ok(!JSON.stringify(alert.status({ NTFY_TOPIC: TOPIC, NTFY_TOKEN: SECRET, RELAY_ALERT_URL: 'https://hooks.slack.com/' + SECRET })).match(new RegExp(TOPIC + '|' + SECRET)), 'a topic or token in the status');
});

test('the Needs you item: shown with no channel or a host off the egress list, gone for ntfy.sh and after a test message is taken', async (t) => {
  const none = alert.problem({});
  assert.match(none, /^The room cannot reach you: no push channel is set\./);
  assert.strictEqual(alert.problem({ NTFY_TOPIC: TOPIC }), null, 'ntfy.sh is on the list');
  assert.strictEqual(alert.problem({ RELAY_NEEDS_PUSH: '0' }), null, 'the test relays hide it');
  assert.match(alert.problem({ RELAY_ALERT_URL: 'https://example.invalid/hook' }), /example\.invalid.*not in relay\/egress-hosts\.json/);
  const hook = await fake();
  t.after(hook.close);
  setEnv({ NTFY_URL: hook.url, NTFY_TOPIC: TOPIC });
  assert.match(alert.problem(), /127\.0\.0\.1.*not in relay\/egress-hosts\.json/);
  const r = await alert.test();
  assert.strictEqual(r.ok, true);
  assert.strictEqual(alert.problem(), null, 'a test message was taken');
  assert.ok(!(alert.problem({}) || '').includes(TOPIC));
  assert.strictEqual(needsPlan.listOf({ seats: [], tasks: [], push: [{ id: 'push-channel', line: none }] })[0].kind, 'push-channel');
  assert.deepStrictEqual(needsPlan.listOf({ seats: [], tasks: [], push: [] }), []);
});

test('with none set nothing is sent, the test says so, and Needs you shows the one item', async () => {
  setEnv({});
  assert.strictEqual(await alert.send('hello'), false);
  assert.strictEqual(await alert.paused({ why: 'person', since: T_NOW }), false);
  const r = await alert.test();
  assert.deepStrictEqual([r.ok, /No push channel is set/.test(r.message)], [false, true]);
  const shown = needsYou.itemsOf('c', T_NOW).shown.filter((i) => i.kind === 'push-channel');
  assert.strictEqual(shown.length, 1);
  assert.match(shown[0].line, /^The room cannot reach you: no push channel is set/);
});

for (const [name, env] of [['NTFY_TOPIC', (url) => ({ NTFY_URL: url, NTFY_TOPIC: TOPIC, NTFY_TOKEN: SECRET })], ['RELAY_ALERT_URL', (url) => ({ RELAY_ALERT_URL: url + '/' + TOPIC })]] as const) {
  test('with only ' + name + ' set, the pause, the Needs you push and the quiet-room push all reach it', async (t) => {
    const hook = await fake();
    t.after(hook.close);
    setEnv(env(hook.url));
    assert.strictEqual(needsYou.itemsOf('c', T_NOW).shown.filter((i) => i.kind === 'push-channel').length, 1, 'the host is off the egress list until a test is taken');
    assert.strictEqual((await alert.test()).ok, true);
    assert.strictEqual(needsYou.itemsOf('c', T_NOW).shown.filter((i) => i.kind === 'push-channel').length, 0);

    assert.strictEqual(pause.pause({ why: 'manager', reason: 'Main red', until: null }, 'c').status, 200);
    await until(() => hook.got.length === 2, 'the pause push');
    assert.match(JSON.stringify(hook.got[1].body), /paused the room/);

    const T0 = T_NOW, MIN = 60000;
    const high = { id: 'main|' + name, cause: 'red', kind: 'main', severity: 'high', line: 'Look at the failed CI run on main' };
    for (const at of [0, 15 * MIN + 1]) await needsAlert.sweep(T0 + at, undefined, () => ['c'], () => [high]);
    assert.ok(hook.got.some((g) => /Open the room and look at Needs you/.test(JSON.stringify(g.body))), 'the Needs you push');

    const facts = { now: T0, on: true, paused: false, limitReached: false, ready: [], prs: [{ ticket: '1', pr: 'https://github.com/o/r/pull/9' }], idle: 'Nothing in Ready', activeAt: T0 - 31 * MIN, mergedAt: 0, quietMs: 30 * MIN, canPush: true };
    for (const i of [0, 1]) await quiet.sweep(T0 + i * MIN, undefined, () => ['qc-' + name], async (c, now) => Object.assign({}, facts, { now }), async () => {});
    assert.ok(hook.got.some((g) => /Autopilot has stopped with work left/.test(JSON.stringify(g.body))), 'the quiet-room push');

    const sent = hook.got.map((g) => g.text).join('');
    assert.ok(!sent.includes('sk-ant'), 'a key in a push');
    if (name === 'NTFY_TOPIC') {
      assert.ok(hook.got.every((g) => g.auth === 'Bearer ' + SECRET), 'the token is the header');
      assert.ok(!sent.includes(SECRET), 'the token is never in a body');
      assert.strictEqual(hook.got.find((g) => /paused the room/.test(g.text)).body.title, 'Room P: manager paused the room');
    }
  });
}
