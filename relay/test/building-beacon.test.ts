// The sender of the building state (relay/building-beacon.ts) at the plan level: a stub post and a fake clock, no network.
import test from 'node:test';
import assert from 'node:assert';
import { createBeacon, FAILS, SHUTDOWN_MS } from '../building-beacon.ts';
import { fakeClock } from './fake-clock.ts';

const TOKEN = 'publish-token-0123456789abcdef', KEY = 'test-key-for-the-relay-tests', URL_ = 'https://page.example.com/rooms/r/state';
function make(over: any = {}) {
  const settings = { on: true, url: URL_, token: TOKEN, label: 'Home', ...(over.settings || {}) };
  const calls: any[] = [], logs: string[] = [];
  const clock = fakeClock();
  const answers = over.answers || [];
  const post = over.post || (async (url, options) => { calls.push({ url, options }); const a = answers.length ? answers.shift() : 200; if (a instanceof Error) throw a; return { status: a }; });
  const beacon = createBeacon({ read: () => settings, items: over.items || (() => [{ kind: 'question', title: 'Secret title' }]), room: () => 'r'.repeat(32), key: over.key ?? KEY, post, clock, log: (t) => { logs.push(t); } });
  return { beacon, settings, calls, logs, clock };
}

test('beacon sends nothing while the setting is off, and sends while it is on', async () => {
  const off = make({ settings: { on: false } });
  assert.strictEqual(await off.beacon.tick(), 'off');
  assert.strictEqual(await off.beacon.close(), 'off');
  assert.strictEqual(off.calls.length, 0);
  const noUrl = make({ settings: { url: '' } });
  assert.strictEqual(await noUrl.beacon.tick(), 'off');
  const noToken = make({ settings: { token: '' } });
  assert.strictEqual(await noToken.beacon.tick(), 'off');
  assert.strictEqual(noUrl.calls.length + noToken.calls.length, 0);
  const on = make();
  assert.strictEqual(await on.beacon.tick(), 'sent');
  assert.strictEqual(on.calls.length, 1);
});

test('a send is one POST of the closed object with the token as bearer, and nothing else goes to the address', async () => {
  const r = make();
  await r.beacon.tick();
  await r.beacon.close();
  assert.deepStrictEqual(r.calls.map((c) => [c.url, c.options.method]), [[URL_, 'POST'], [URL_, 'POST']]);
  const [first, last] = r.calls.map((c) => JSON.parse(c.options.body));
  assert.deepStrictEqual(Object.keys(first), ['room', 'sent', 'every', 'up', 'needs', 'worst', 'label']);
  assert.deepStrictEqual([first.up, first.needs, first.worst, first.label, last.up], [true, 1, 'normal', 'Home', false]);
  assert.strictEqual(r.calls[0].options.headers.Authorization, 'Bearer ' + TOKEN);
  assert.strictEqual(r.calls[0].options.redirect, 'error');
  assert.ok(!JSON.stringify(first).includes('Secret title'));
});

test('beacon never sends the relay key, and the relay key differs from the publish token', async () => {
  const same = make({ settings: { token: KEY } });
  assert.strictEqual(await same.beacon.tick(), 'refused');
  assert.strictEqual(same.calls.length, 0);
  assert.ok(!same.logs.join('').includes(KEY));
  assert.strictEqual(await same.beacon.close(), 'stopped', 'it stays stopped for the shutdown send too');
  const apart = make();
  await apart.beacon.tick();
  await apart.beacon.close();
  for (const c of apart.calls) assert.ok(!JSON.stringify(c).includes(KEY), 'the key is in no request');
  assert.notStrictEqual(TOKEN, KEY);
});

test('beacon stops after the retry limit when the page answers 401, and starts again when a setting changes', async () => {
  const r = make({ answers: Array(20).fill(401) });
  for (let i = 1; i < FAILS; i++) assert.strictEqual(await r.beacon.tick(), 'failed');
  assert.strictEqual(r.beacon.stopped(), false, 'one short of the limit still sends');
  assert.strictEqual(await r.beacon.tick(), 'failed');
  assert.strictEqual(r.calls.length, FAILS);
  assert.strictEqual(r.beacon.stopped(), true);
  assert.strictEqual(await r.beacon.tick(), 'stopped');
  assert.strictEqual(await r.beacon.close(), 'stopped');
  assert.strictEqual(r.calls.length, FAILS, 'nothing more is sent');
  assert.strictEqual(r.logs.length, 1);
  assert.ok(r.logs[0].includes('401') && !r.logs[0].includes(TOKEN) && !r.logs[0].includes('page.example.com'));
  r.beacon.changed();
  assert.strictEqual(await r.beacon.tick(), 'failed');
  assert.strictEqual(r.calls.length, FAILS + 1);
});

test('failures must be in a row: a success between them starts the count again, and a network error counts', async () => {
  const boom = Object.assign(new Error('boom'), { code: 'ECONNREFUSED' });
  const r = make({ answers: [500, boom, 503, 200, 500, 500, 500, 500] });
  const got: string[] = [];
  for (let i = 0; i < 8; i++) got.push(await r.beacon.tick() as string);
  assert.deepStrictEqual(got, ['failed', 'failed', 'failed', 'sent', 'failed', 'failed', 'failed', 'failed']);
  assert.strictEqual(r.beacon.stopped(), false, 'four failures after a success is under the limit');
  assert.strictEqual(await r.beacon.tick(), 'sent');
});

test('turning the setting off stops the sends, and turning it on sends again', async () => {
  const r = make();
  await r.beacon.tick();
  r.settings.on = false;
  assert.strictEqual(await r.beacon.tick(), 'off');
  assert.strictEqual(await r.beacon.close(), 'off');
  assert.strictEqual(r.calls.length, 1);
  r.settings.on = true;
  assert.strictEqual(await r.beacon.tick(), 'sent');
});

test('the shutdown send waits at most one second for a page that does not answer', async () => {
  let release = () => {};
  const hung = make({ post: () => new Promise((res) => { release = () => res({ status: 200 }); }) });
  let result: any = null;
  const closing = hung.beacon.close().then((v) => { result = v; });
  await Promise.resolve();
  hung.clock.advance(SHUTDOWN_MS - 1);
  await Promise.resolve();
  assert.strictEqual(result, null, 'not yet at 999 ms');
  hung.clock.advance(1);
  await closing;
  assert.strictEqual(result, 'late');
  release();
  const quick = make();
  assert.strictEqual(await quick.beacon.close(), 'sent');
  assert.strictEqual(quick.clock.pending(), 0, 'the one-second timer is cleared when the send is done');
});

test('a tick while the last send is still out sends nothing more', async () => {
  let release: any = () => {};
  const r = make({ post: () => new Promise((res) => { release = res; }) });
  const first = r.beacon.tick();
  assert.strictEqual(await r.beacon.tick(), 'busy');
  release({ status: 200 });
  assert.strictEqual(await first, 'sent');
});
