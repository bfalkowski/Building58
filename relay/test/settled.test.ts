// The settled event: with RELAY_TEST_SETTLED=1 the relay prints one "SETTLED <what>" line on stdout for each finished
// step (relay/settled.ts), and R.settled(what) in helpers.ts waits for the next one, with no poll. With it off the relay prints none.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert';
const { relay, makeRepo } = require('./helpers.ts');

test('a test waits for the relay to finish a hook and a typed message, and an event that never comes fails naming it', async (t) => {
  const R = await relay();
  t.after(() => R.stop());
  const sent = R.hook({ hook_event_name: 'Stop', session_id: 'abc123abc123' });
  await R.settled('hook:Stop');
  await sent;
  const repo = makeRepo(R.home);
  const term = await R.start({ cwd: repo });
  await R.call('POST', '/terminals/' + term.id + '/input', { data: 'hello\r' });
  await R.settled('typed:' + term.id);
  await assert.rejects(R.settled('hook:SessionEnd', { limit: 300 }), /hook:SessionEnd/);
  await assert.rejects(R.settled('hook:Stop', { limit: 300 }), /Timed out waiting for the settled event "hook:Stop"/);
});

test('an event that settled before the wait is still found, once', async (t) => {
  const R = await relay();
  t.after(() => R.stop());
  await R.hook({ hook_event_name: 'Stop', session_id: 'abc123abc123' });
  await R.hook({ hook_event_name: 'Stop', session_id: 'abc123abc123' });
  await R.settled('hook:Stop', { limit: 5000 });
  await R.settled('hook:Stop', { limit: 5000 });
  await assert.rejects(R.settled('hook:Stop', { limit: 300 }), /hook:Stop/);
});

test('with RELAY_TEST_SETTLED off the relay prints no settled line', async (t) => {
  const off = await relay({ RELAY_TEST_SETTLED: '0' });
  const on = await relay();
  t.after(() => Promise.all([off.stop(), on.stop()]));
  for (const R of [off, on]) await R.hook({ hook_event_name: 'Stop', session_id: 'abc123abc123' });
  await on.settled('hook:Stop');
  assert.match(on.output(), /^SETTLED hook:Stop$/m);
  assert.doesNotMatch(off.output(), /SETTLED/);
});

test('with Autopilot on the relay says each finished tick, and settledUntil waits for a state across ticks and fails naming the event', async (t) => {
  const R = await relay({ RELAY_AUTOPILOT_TICK_MS: '200' });
  t.after(() => R.stop());
  assert.strictEqual((await R.call('POST', '/autopilot', { on: true })).status, 200);
  await R.settled('tick:autopilot');
  const ticks = () => (R.output().match(/^SETTLED tick:autopilot$/gm) || []).length;
  const before = ticks();
  await R.settled('tick:autopilot', { fresh: true });
  await R.settled('tick:autopilot', { fresh: true });
  assert.ok(ticks() >= before + 2, 'two more ticks after the wait began');
  const on = await R.settledUntil('tick:autopilot', async () => (await R.call('GET', '/autopilot')).body.on === true, 'Autopilot to say it is on');
  assert.strictEqual(on, true);
  await assert.rejects(R.settledUntil('hook:SessionEnd', async () => false, 'a state that never comes', { limit: 300 }), /hook:SessionEnd/);
});

test('the PM seat says seat:pm and its typed brief says sent:<id> and delivered:<id> once a turn began, and each fails naming itself when it does not come', async (t) => {
  const R = await relay({ RELAY_PM_SEAT: '1' });
  t.after(() => R.stop());
  await R.settled('seat:pm');
  const channel = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', '..', 'office', 'world.json'), 'utf8')).channel;
  const key = { Authorization: 'Bearer test-key-for-the-relay-tests' };
  const room = 'http://127.0.0.1:' + R.port + '/channels/' + channel;
  const pm = (await (await fetch(room + '/terminals', { headers: key })).json()).terminals.find((x) => x.role === 'pm' && x.standing);
  await R.settled('sent:' + pm.id);
  await assert.rejects(R.settled('sent:' + pm.id, { limit: 300 }), /Timed out waiting for the settled event "sent:/);
  await assert.rejects(R.settled('delivered:' + pm.id, { limit: 300 }), /delivered:/);
  for (const hook_event_name of ['UserPromptSubmit', 'Stop']) await fetch(room + '/commands', { method: 'POST', headers: { ...key, 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'hook', wait: false, event: { hook_event_name, session_id: pm.sessionId.slice(0, 12) } }) });
  await R.settled('delivered:' + pm.id);
  await assert.rejects(R.settled('seat:pm', { limit: 300 }), /seat:pm/);
});

test('a refresh that ends says refresh:<id>:end, and a refresh that never started does not', async (t) => {
  const R = await relay({ RELAY_SCREEN_QUIET_MS: '1', RELAY_ENTER_SETTLES_MS: '1' });
  t.after(async () => { await R.kill().catch(() => {}); await R.remove(); });
  const repo = makeRepo(R.home);
  const lead = (await R.call('POST', '/terminals', { cwd: repo })).body;
  const hook = (event) => R.hook({ hook_event_name: event, session_id: lead.sessionId.slice(0, 12) });
  await R.call('POST', '/terminals/lead', { terminal: lead.id });
  await R.settled('sent:' + lead.id);
  await hook('UserPromptSubmit'); await hook('Stop');
  await assert.rejects(R.settled('refresh:' + lead.id + ':end', { limit: 300 }), /refresh:.*:end/);
  const start = await R.call('POST', '/terminals/lead', { refresh: true });
  assert.strictEqual(start.status, 200, JSON.stringify(start.body));
  assert.strictEqual((await R.call('POST', '/terminals/lead', { refresh: false })).status, 200);
  await R.settled('refresh:' + lead.id + ':end');
});
