// The settled event: with RELAY_TEST_SETTLED=1 the relay prints one "SETTLED <what>" line on stdout for each finished
// step (relay/settled.ts), and R.settled(what) in helpers.ts waits for the next one, with no poll. With it off the relay prints none.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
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
