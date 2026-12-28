// 2159: a relay with the ticket mirror on answers the compare route for the person and refuses a session, and Health has the mirror line; with it off, both say so.
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import * as H from './helpers.ts';

const KEY = { Authorization: 'Bearer test-key-for-the-relay-tests' };
const health = async (R) => (await fetch(R.base.replace(/\/channels\/.*$/, '') + '/health', { headers: KEY })).json();

test('with the mirror on: the person compares, a session is refused, and /health and Metrics have the mirror line', async (t) => {
  const R = await H.relay({ RELAY_TICKET_MIRROR: path.join(import.meta.dirname, 'ticket-mirror-store.ts'), RELAY_TICKET_COMPARE: 'off' });
  t.after(R.stop);
  const repo = H.makeRepo(R.home);
  const made = (await R.call('POST', '/tickets', { title: 'Mirrored', repo })).body.ticket;
  await H.until(async () => { const m = (await health(R)).mirror; return m && m.tickets === 1 && m.queue === 0; }, 'the mirror to take the ticket');
  assert.strictEqual((await health(R)).mirror.compare, null);
  const ok = await R.call('POST', '/ticket-mirror/compare', {});
  assert.strictEqual(ok.status, 200, JSON.stringify(ok.body));
  assert.deepStrictEqual([ok.body.ok, ok.body.count, ok.body.differences], [true, 0, []]);
  const line = (await health(R)).mirror;
  assert.deepStrictEqual([line.tickets, line.queue, line.oldest, line.compare.count], [1, 0, null, 0]);
  assert.strictEqual((await R.call('GET', '/metrics')).body.health.mirror.compare.count, 0);
  assert.strictEqual((await R.call('GET', '/ticket-mirror/compare')).status, 404, 'only POST');
  const session = (await R.call('POST', '/terminals', { cwd: repo })).body;
  const token = await H.until(() => { try { return { 'X-Office-Token': H.sessionToken(session.sessionId) }; } catch (e) { return null; } }, 'the token');
  assert.strictEqual((await R.call('POST', '/ticket-mirror/compare', {}, token)).status, 401, 'a session is refused');
  assert.ok(made.id);
});

test('with the mirror off: the route says no_mirror and Health has no mirror line', async (t) => {
  const R = await H.relay({});
  t.after(R.stop);
  const off = await R.call('POST', '/ticket-mirror/compare', {});
  assert.deepStrictEqual([off.status, off.body.error], [404, 'no_mirror']);
  assert.strictEqual((await health(R)).mirror, null);
});
