// A session's token claims no other session's id: its SessionStart may move its own desk only to an id no other desk holds,
// and its later hooks move no other desk (relay/server.ts, relay/terminal.ts noteHook).
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import test from 'node:test';
import assert from 'node:assert';
import crypto from 'node:crypto';
const H = require('./helpers.ts');

test('a session token cannot take another session\'s id through SessionStart', async (t) => {
  const R = await H.relay({});
  t.after(R.stop);
  const repo = H.makeRepo(R.home);
  const a = (await R.call('POST', '/terminals', { cwd: repo })).body;
  const b = (await R.call('POST', '/terminals', { cwd: repo })).body;
  const token = async (s) => ({ 'X-Office-Token': await H.until(() => { try { return H.sessionToken(s.sessionId); } catch (e) { return null; } }, 'the token') });
  const asA = await token(a), asB = await token(b);
  const post = (headers, event) => R.call('POST', '/commands', { action: 'hook', event, wait: false }, headers);
  const desk = async (id) => (await R.call('GET', '/terminals')).body.terminals.find((x) => x.id === id);

  assert.notStrictEqual((await post(asB, { hook_event_name: 'UserPromptSubmit', session_id: b.sessionId.slice(0, 12) })).status, 403);
  await H.until(async () => (await desk(b.id)).state === 'working', 'B to be working');

  const claim = await post(asA, { hook_event_name: 'SessionStart', source: 'resume', session_id: b.sessionId.slice(0, 12), full_session_id: b.sessionId });
  assert.strictEqual(claim.status, 403, JSON.stringify(claim.body));
  const stop = await post(asA, { hook_event_name: 'Stop', session_id: b.sessionId.slice(0, 12) });
  assert.strictEqual(stop.status, 403);
  await post(asA, { hook_event_name: 'UserPromptSubmit', session_id: a.sessionId.slice(0, 12) });
  await H.until(async () => (await desk(a.id)).state === 'working', 'A to be working, so the hooks before it were handled');
  assert.strictEqual((await desk(b.id)).state, 'working', 'B stays busy');
  assert.strictEqual((await desk(a.id)).sessionId, a.sessionId, 'A keeps its own id');
});

test('a session token still moves its own desk to a new id', async (t) => {
  const R = await H.relay({});
  t.after(R.stop);
  const repo = H.makeRepo(R.home);
  const a = (await R.call('POST', '/terminals', { cwd: repo })).body;
  const token = { 'X-Office-Token': await H.until(() => { try { return H.sessionToken(a.sessionId); } catch (e) { return null; } }, 'the token') };
  const fresh = crypto.randomUUID();
  const moved = await R.call('POST', '/commands', { action: 'hook', wait: false, event: { hook_event_name: 'SessionStart', source: 'clear', session_id: fresh.slice(0, 12), full_session_id: fresh } }, token);
  assert.notStrictEqual(moved.status, 403, JSON.stringify(moved.body));
  await H.until(async () => (await R.call('GET', '/terminals')).body.terminals.find((x) => x.id === a.id).sessionId === fresh, 'the desk to take the new id');
});

test('a hook finds its desk by its terminal, or by one prefix, and never by the first of two', async (t) => {
  const R = await H.relay({});
  t.after(R.stop);
  const repo = H.makeRepo(R.home);
  const a = (await R.call('POST', '/terminals', { cwd: repo })).body;
  const b = (await R.call('POST', '/terminals', { cwd: repo })).body;
  const desk = async (id) => (await R.call('GET', '/terminals')).body.terminals.find((x) => x.id === id);
  const shared = b.sessionId.slice(0, 12);
  const twin = shared + crypto.randomUUID().slice(12);
  await R.hook({ hook_event_name: 'SessionStart', source: 'resume', session_id: shared, full_session_id: twin, terminal: a.id });
  await H.until(async () => (await desk(a.id)).sessionId === twin, 'A to take the twin id');

  await R.hook({ hook_event_name: 'UserPromptSubmit', session_id: shared });
  await R.hook({ hook_event_name: 'UserPromptSubmit', session_id: a.sessionId.slice(0, 12), terminal: b.id });
  await R.hook({ hook_event_name: 'UserPromptSubmit', session_id: shared, terminal: a.id });
  await H.until(async () => (await desk(a.id)).state === 'working', 'A to be working through its terminal');
  assert.strictEqual((await desk(b.id)).state, 'idle', 'two matches and a wrong terminal moved nothing');
});
