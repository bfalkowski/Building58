// A session's tickets are refused at 100 in Triage. The refusal is logged and counted on Metrics. One ticket for each task: ticket-one-per-task.test.ts.
import test from 'node:test';
import assert from 'node:assert';
import * as H from './helpers.ts';

test('Triage takes 100 tickets from sessions, then refuses with a note hint, and Metrics counts it', async (t) => {
  const R = await H.relay({});
  t.after(R.stop);
  const repo = H.makeRepo(R.home);
  const manager = (await R.call('POST', '/terminals', { cwd: repo, role: 'manager' })).body;
  const token = await H.until(() => { try { return { 'X-Office-Token': H.sessionToken(manager.sessionId) }; } catch (e) { return null; } }, 'the token');
  const file = (n) => R.call('POST', '/tickets', { repo, title: 'Finding ' + n, body: 'Look.' }, token);

  for (let n = 1; n <= 21; n++) assert.strictEqual((await file(n)).status, 201, 'ticket ' + n + ' is filed past 20');
  for (let n = 22; n <= 100; n++) assert.strictEqual((await file(n)).status, 201);
  const refused = await file(101);
  assert.strictEqual(refused.status, 429, JSON.stringify(refused.body));
  assert.strictEqual(refused.body.error, 'triage_full');
  assert.match(refused.body.message, /100 tickets/);
  assert.match(refused.body.message, /note on the closest open ticket/);
  const metrics = (await R.call('GET', '/metrics?range=1d')).body;
  assert.strictEqual(metrics.refused.total, 1);
  assert.strictEqual(metrics.refused.counts.triage_full, 1);
  assert.strictEqual(metrics.refused.days.reduce((a, d) => a + d.triage_full, 0), 1);
  assert.match(await (await fetch(R.base + '/metrics?range=1d&format=csv', { headers: { Authorization: 'Bearer test-key-for-the-relay-tests' } })).text(), /refused_tickets,[^\n]*,triage_full,1/);
});
