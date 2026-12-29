// 2160: the cutover route answers the person, refuses a session and a body without a boolean, and says no_mirror while the mirror is off.
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import * as H from './helpers.ts';

test('with the mirror on: the person cuts over and goes back; a session and a bad body are refused', async (t) => {
  const R = await H.relay({ RELAY_TICKET_MIRROR: path.join(import.meta.dirname, 'ticket-mirror-store.ts'), RELAY_TICKET_COMPARE: 'off' });
  t.after(R.stop);
  const repo = H.makeRepo(R.home);
  await R.call('POST', '/tickets', { title: 'Mirrored', repo });
  const bad = await R.call('POST', '/ticket-mirror/cutover', { swapped: 'yes' });
  assert.deepStrictEqual([bad.status, bad.body.error], [400, 'bad_body']);
  const session = (await R.call('POST', '/terminals', { cwd: repo })).body;
  const token = await H.until(() => { try { return { 'X-Office-Token': H.sessionToken(session.sessionId) }; } catch (e) { return null; } }, 'the token');
  assert.strictEqual((await R.call('POST', '/ticket-mirror/cutover', { swapped: true }, token)).status, 401);
  const out = await H.until(async () => { const r = await R.call('POST', '/ticket-mirror/cutover', { swapped: true }); return r.status === 200 ? r : null; }, 'the queue to empty');
  assert.deepStrictEqual([out.body.ok, out.body.swapped, out.body.applied], [true, true, false]);
  const back = await R.call('POST', '/ticket-mirror/cutover', { swapped: false });
  assert.deepStrictEqual([back.status, back.body.swapped], [200, false]);
});

test('with the mirror off: no_mirror', async (t) => {
  const R = await H.relay({});
  t.after(R.stop);
  const off = await R.call('POST', '/ticket-mirror/cutover', { swapped: true });
  assert.deepStrictEqual([off.status, off.body.error], [404, 'no_mirror']);
});
