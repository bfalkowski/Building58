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
const plan = require('../gates-plan.ts');
const alert = require('../alert.ts');
const waits = require('../waits.ts');

const MIN = 60000, HOUR = 3600000, T0 = 1800000000000, COLLECT = 2 * MIN, REMIND = 4 * HOUR;
const mergeItem = (n) => ({ id: 'merge ' + n, kind: 'merge', line: 'Merge PR #' + n + ' yourself: it changes a protected file.', pr: 'https://github.com/o/r/pull/' + n, link: { url: 'https://github.com/o/r/pull/' + n } });
const triageItem: any = { id: 'triage', kind: 'triage', line: 'Approve 2 tickets in Triage.', ticket: '7', link: { ticket: '7' } };
const step = (state, items, now) => plan.planOf({ gates: plan.gatesOf(items, 'c'), state, now: T0 + now, collectMs: COLLECT, remindMs: REMIND });

test('the plan: one gate opens, the digest waits for the collect time and then goes once', () => {
  let r = step(null, [mergeItem(5)], 0);
  assert.strictEqual(r.send, null);
  r = step(r.state, [mergeItem(5)], COLLECT - 1);
  assert.strictEqual(r.send, null);
  r = step(r.state, [mergeItem(5)], COLLECT);
  assert.strictEqual(r.send.gates.length, 1);
  const state = plan.sent(r.state, r.send.gates, T0 + COLLECT);
  assert.strictEqual(step(state, [mergeItem(5)], COLLECT + MIN).send, null);
});

test('the plan: a second gate inside the collect time joins the digest, and a gate that is not a gate is left out', () => {
  let r = step(null, [mergeItem(5), { id: 'x', kind: 'stuck', line: 'x' }], 0);
  r = step(r.state, [mergeItem(5), triageItem, { id: 'x', kind: 'stuck', line: 'x' }], MIN);
  assert.strictEqual(r.send, null);
  r = step(r.state, [mergeItem(5), triageItem], COLLECT);
  assert.deepStrictEqual(r.send.gates.map((g) => g.kind), ['merge', 'triage']);
  assert.strictEqual(plan.digestOf(r.send.gates, 'http://h').title, 'waits on you for 2 things');
  assert.strictEqual(plan.digestOf(r.send.gates, 'http://h').body, 'Merge PR #5; Approve tickets in Triage');
});

test('the plan: a gate that opens after a digest makes a new digest after the collect time, not at once', () => {
  let r = step(null, [mergeItem(5)], 0);
  r = step(r.state, [mergeItem(5)], COLLECT);
  const state = plan.sent(r.state, r.send.gates, T0 + COLLECT);
  r = step(state, [mergeItem(5), mergeItem(6)], COLLECT + MIN);
  assert.strictEqual(r.send, null);
  r = step(r.state, [mergeItem(5), mergeItem(6)], COLLECT + MIN + COLLECT);
  assert.strictEqual(r.send.gates.length, 2);
});

test('the plan: an answered gate leaves the list, and a gate that comes back is new', () => {
  let r = step(null, [mergeItem(5), mergeItem(6)], 0);
  r = step(r.state, [mergeItem(5), mergeItem(6)], COLLECT);
  const state = plan.sent(r.state, r.send.gates, T0 + COLLECT);
  r = step(state, [mergeItem(6)], COLLECT + MIN);
  assert.strictEqual(r.send, null, 'a smaller list sends nothing');
  r = step(r.state, [mergeItem(6)], COLLECT + REMIND);
  assert.deepStrictEqual(r.send.gates.map((g) => g.item), ['merge 6']);
  r = step(r.state, [], COLLECT + REMIND + MIN);
  assert.deepStrictEqual(r.state, plan.fresh());
  r = step(r.state, [mergeItem(5)], COLLECT + REMIND + 2 * MIN);
  assert.strictEqual(r.state.newAt, T0 + COLLECT + REMIND + 2 * MIN);
});

test('the plan: a reminder goes after the limit and not before, and 0 sends none', () => {
  let r = step(null, [mergeItem(5)], 0);
  r = step(r.state, [mergeItem(5)], COLLECT);
  const state = plan.sent(r.state, r.send.gates, T0 + COLLECT);
  assert.strictEqual(step(state, [mergeItem(5)], COLLECT + REMIND - 1).send, null);
  assert.strictEqual(step(state, [mergeItem(5)], COLLECT + REMIND).send.gates.length, 1);
  const none = plan.planOf({ gates: plan.gatesOf([mergeItem(5)], 'c'), state, now: T0 + COLLECT + 99 * HOUR, collectMs: COLLECT, remindMs: 0 });
  assert.strictEqual(none.send, null);
});

test('the plan: a digest that failed waits before it is tried again', () => {
  let r = step(null, [mergeItem(5)], 0);
  r = step(r.state, [mergeItem(5)], COLLECT);
  const state = plan.failed(r.state, T0 + COLLECT, MIN);
  assert.strictEqual(step(state, [mergeItem(5)], COLLECT + MIN - 1).send, null);
  assert.strictEqual(step(state, [mergeItem(5)], COLLECT + MIN).send.gates.length, 1);
});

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
