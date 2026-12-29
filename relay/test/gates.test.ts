// The digest for the gates (relay/gates.ts, relay/gates-plan.ts, ticket 1943 part 1): one gate opens and one digest goes; a second gate
// inside the collect time joins it; an answered gate leaves the list; a reminder goes after the limit and not before; a gate has a row in the work table.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import test from 'node:test';
const assert = require('node:assert');

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-gates-')));
Object.assign(process.env, { RELAY_STATE_DIR: home, RELAY_SETTINGS_FILE: path.join(home, 'settings.json'), RELAY_GATES_FILE: path.join(home, 'gates.json'), RELAY_WAITS_FILE: path.join(home, 'waits.json'), RELAY_ROOM_NAME: 'Room G', RELAY_GATE_COLLECT_MS: String(2 * 60000), RELAY_GATE_REMIND_MS: String(4 * 3600000) });
test.after(() => fs.rmSync(home, { recursive: true, force: true }));
const gates = require('../gates.ts');
const alert = require('../alert.ts');
const waits = require('../waits.ts');

const MIN = 60000, HOUR = 3600000, T0 = 1800000000000, COLLECT = 2 * MIN, REMIND = 4 * HOUR;
const mergeItem = (n) => ({ id: 'merge ' + n, kind: 'merge', line: 'Merge PR #' + n + ' yourself: it changes a protected file.', pr: 'https://github.com/o/r/pull/' + n, link: { url: 'https://github.com/o/r/pull/' + n } });
const triageItem: any = { id: 'triage', kind: 'triage', line: 'Approve 2 tickets in Triage.', ticket: '7', link: { ticket: '7' } };

function webhook() {
  const got = [];
  const server = http.createServer((req, res) => {
    let text = '';
    req.on('data', (c) => { text += c; });
    req.on('end', () => { got.push(JSON.parse(text)); res.writeHead(200).end('ok'); });
  });
  return new Promise<any>((resolve) => server.listen(0, '127.0.0.1', () => resolve({ got, url: 'http://127.0.0.1:' + (server.address() as any).port + '/hook', close: () => server.close() })));
}

test('the relay: gates send one digest through the push channel, write rows, and drop the row when answered', async (t) => {
  const hook = await webhook();
  t.after(hook.close);
  process.env.RELAY_ALERT_URL = hook.url;
  t.after(() => { delete process.env.RELAY_ALERT_URL; });
  let items: any[] = [mergeItem(5)];
  const run = (at) => gates.sweep(T0 + at, (what, opts) => alert.sendRetry(what, process.env, [0], opts), () => ['c'], () => items);
  await run(0);
  items = [mergeItem(5), triageItem];
  await run(MIN);
  assert.strictEqual(hook.got.length, 0);
  assert.strictEqual(waits.list().filter((r) => r.item.kind === 'gate').length, 2);
  await run(COLLECT);
  assert.strictEqual(hook.got.length, 1, 'one digest, not one for each gate');
  assert.match(hook.got[0].what, /waits on you for 2 things: Merge PR #5; Approve tickets in Triage/);
  const row = waits.getItem('c', 'gate', 'merge 5');
  assert.strictEqual(row.owner, 'you');
  assert.strictEqual(row.step, 4);
  assert.match(row.reason, /protected file/);
  assert.deepStrictEqual(row.answers, ['merge the PR', 'close the PR', 'dismiss']);
  assert.strictEqual(row.since, new Date(T0).toISOString());
  assert.strictEqual(row.lookAt, new Date(T0 + COLLECT + REMIND).toISOString());
  items = [triageItem];
  await run(COLLECT + MIN);
  assert.strictEqual(waits.getItem('c', 'gate', 'merge 5'), null);
  await run(COLLECT + REMIND - 1);
  assert.strictEqual(hook.got.length, 1);
  await run(COLLECT + REMIND);
  assert.strictEqual(hook.got.length, 2);
  assert.match(hook.got[1].what, /waits on you for 1 thing: Approve tickets in Triage/);
});

test('the relay: with no push channel nothing is sent, and the first digest goes when one is set', async (t) => {
  const hook = await webhook();
  t.after(hook.close);
  const items = [mergeItem(9)];
  const run = (at) => gates.sweep(T0 + 100 * HOUR + at, (what, opts) => alert.sendRetry(what, process.env, [0], opts), () => ['c'], () => items);
  delete process.env.RELAY_ALERT_URL;
  await run(0);
  await run(COLLECT);
  assert.strictEqual(hook.got.length, 0);
  process.env.RELAY_ALERT_URL = hook.url;
  t.after(() => { delete process.env.RELAY_ALERT_URL; });
  await run(COLLECT + MIN);
  assert.strictEqual(hook.got.length, 1);
});

test('slot: the sweep marks the PR of the open slot ready and pushes at once, with the words of the slot, and a PR without a slot waits', async () => {
  const autopilot = require('../autopilot.ts');
  process.env.RELAY_ALERT_URL = 'http://127.0.0.1:1/unused';
  const sent: any[] = [];
  const ch = 'slotc';
  const items = [mergeItem(5), mergeItem(6)];
  const run = (at) => gates.sweep(T0 + at, async (what, opts) => { sent.push({ what, opts }); return true; }, () => [ch], () => items);
  autopilot.takeSlot(ch, items[0].pr, 8.64e15);
  await run(0);
  assert.strictEqual(sent.length, 0, 'a slot that is not ready yet waits for the collect time');
  autopilot.markSlotReady(ch, true);
  await run(1000);
  assert.strictEqual(sent.length, 1, 'ready: no wait for the collect time');
  assert.match(sent[0].what, /PR #5 is green and up to date now, approve and merge\./);
  assert.match(sent[0].what, /Merge PR #6/, 'the other gate keeps its short line');
  delete process.env.RELAY_ALERT_URL;
});

test('the relay: the safe default parks the ticket once at its limit, with the fake clock and no wait, and not when the setting is 0', async () => {
  const config = require('../config.ts');
  const items = [{ id: 'ticket-changed 7', kind: 'ticket-changed', line: 'Ticket 7 changed.', ticket: '7', link: { ticket: '7' } }, mergeItem(3)];
  const parked = [];
  const push = async () => true;
  const run = (at) => gates.sweep(T0 + 300 * HOUR + at, push, () => ['c'], () => items, async (channel, id) => { parked.push(channel + ' ' + id); return { ok: true }; });
  config.set({ values: { gateDefaultHours: 24 } });
  await run(0);
  await run(24 * HOUR - 1);
  assert.deepStrictEqual(parked, []);
  await run(24 * HOUR);
  await run(30 * HOUR);
  assert.deepStrictEqual(parked, ['c 7']);
  parked.length = 0;
  config.set({ values: { gateDefaultHours: 0 } });
  items.push({ id: 'ticket-changed 8', kind: 'ticket-changed', line: 'Ticket 8 changed.', ticket: '8', link: { ticket: '8' } });
  await run(40 * HOUR);
  await run(900 * HOUR);
  assert.deepStrictEqual(parked, []);
});
