// The push for a high item left alone (relay/needs-alert.ts) with a real webhook: one push at the wait, one more after the
// second, none after that; none while the page's lease is held; dismissing stops it; a webhook that fails is retried.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import test from 'node:test';
const assert = require('node:assert');

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-needs-alert-')));
Object.assign(process.env, { RELAY_STATE_DIR: home, RELAY_SETTINGS_FILE: path.join(home, 'settings.json'), RELAY_NEEDS_ALERT_FILE: path.join(home, 'needs-alert.json'), RELAY_ROOM_NAME: 'Room N', RELAY_NEEDS_ALERT_MS: String(15 * 60000) });
test.after(() => fs.rmSync(home, { recursive: true, force: true }));
const needsAlert = require('../needs-alert.ts');
const lease = require('../needs-lease.ts');
const alert = require('../alert.ts');

function webhook(failFirst = 0) {
  const got = []; let seen = 0;
  const server = http.createServer((req, res) => {
    let text = '';
    req.on('data', (c) => { text += c; });
    req.on('end', () => { seen++; if (seen <= failFirst) { res.writeHead(503).end('down'); return; } got.push(JSON.parse(text)); res.writeHead(200).end('ok'); });
  });
  return new Promise<any>((resolve) => server.listen(0, '127.0.0.1', () => resolve({ got, count: () => seen, url: 'http://127.0.0.1:' + (server.address() as any).port + '/secret-topic', close: () => server.close() })));
}
const WAIT = 15 * 60000, T0 = 1800000000000;
const high = { id: 'main|run1', cause: 'red', kind: 'main', severity: 'high', line: 'Look at the failed CI run on main' };
const push = (hook) => (line, title) => alert.sendRetry(line, { ...process.env, RELAY_ALERT_URL: hook.url }, [0, 0], { title });
const sweep = (hook, at, items) => needsAlert.sweep(T0 + at, push(hook), () => ['c', 'd'], (channel) => (channel === 'c' ? items : items));

test('a high item left alone, in two channels, pushes twice, with the room and the line, and never a third time', async (t) => {
  const hook = await webhook();
  t.after(hook.close);
  for (const at of [0, WAIT - 1, WAIT, WAIT + 1, 2 * WAIT, 3 * WAIT, 9 * WAIT]) await sweep(hook, at, [high]);
  assert.strictEqual(hook.got.length, 2);
  assert.match(hook.got[0].text, /^Room N: main is red: Open the room and look at Needs you\./);
  assert.match(hook.got[1].what, /^main is red: Still waiting: open the room/);
  assert.ok(!JSON.stringify(hook.got).includes('secret-topic'), 'the webhook address is in a push');
  assert.ok(!fs.readFileSync(process.env.RELAY_NEEDS_ALERT_FILE, 'utf8').includes('secret-topic'), 'the webhook address is on disk');
});

test('dismissing the item between the pushes stops them', async (t) => {
  const hook = await webhook();
  t.after(hook.close);
  const item = { ...high, id: 'main|run2', cause: 'red2' };
  await sweep(hook, 100 * WAIT, [item]);
  await sweep(hook, 101 * WAIT, [item]);
  assert.strictEqual(hook.got.length, 1);
  await sweep(hook, 101 * WAIT + 1, []);
  await sweep(hook, 105 * WAIT, []);
  assert.strictEqual(hook.got.length, 1);
});

test('a held lease holds the push', async (t) => {
  const hook = await webhook();
  t.after(hook.close);
  const item = { ...high, id: 'main|run3', cause: 'red3' };
  const at = 200 * WAIT;
  await sweep(hook, at, [item]);
  lease.renew(T0 + at + WAIT - 1000);
  await sweep(hook, at + WAIT, [item]);
  assert.strictEqual(hook.got.length, 0, 'the page is open');
  await sweep(hook, at + WAIT + 100000, [item]);
  assert.strictEqual(hook.got.length, 0, 'the wait starts again when the lease lapses');
  await sweep(hook, at + 2 * WAIT + 100000, [item]);
  assert.strictEqual(hook.got.length, 1);
});

test('a webhook that fails is retried, then the push is tried again after a wait, and the count stays', async (t) => {
  const down = await webhook(5);
  t.after(down.close);
  const item = { ...high, id: 'main|run4', cause: 'red4' };
  const at = 300 * WAIT;
  await sweep(down, at, [item]);
  await sweep(down, at + WAIT, [item]);
  assert.strictEqual(down.count(), 3, 'three tries in one push');
  assert.strictEqual(down.got.length, 0);
  await sweep(down, at + WAIT + 1000, [item]);
  assert.strictEqual(down.count(), 3, 'not again before a wait');
  await sweep(down, at + 2 * WAIT, [item]);
  assert.strictEqual(down.count(), 6);
  assert.strictEqual(down.got.length, 1, 'the sixth try took it');
});

test('sendRetry takes the second try, and makes no request with no address', async (t) => {
  const flaky = await webhook(1);
  t.after(flaky.close);
  assert.strictEqual(await alert.sendRetry('x', { RELAY_ALERT_URL: flaky.url }, [0, 0]), true);
  assert.strictEqual(flaky.count(), 2);
  assert.strictEqual(await alert.sendRetry('x', {}, [0, 0]), false);
});
