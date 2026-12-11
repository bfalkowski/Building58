// A session's tickets are refused at 100 in Triage and at 3 for one PR. Each refusal is logged and counted on Metrics.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import test from 'node:test';
import assert from 'node:assert';
const H = require('./helpers.js');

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
  assert.match(await (await fetch(R.base + '/metrics?range=1d&format=csv', { headers: { Authorization: 'Bearer test-key' } })).text(), /refused_tickets,[^\n]*,triage_full,1/);
});

test('the 4th ticket from one PR is refused with the first one\'s id, and other PRs and sessions with no PR are free', async (t) => {
  const R = await H.relay({});
  t.after(R.stop);
  const repo = H.makeRepo(R.home);
  const tokenOf = async (extra) => {
    const s = (await R.call('POST', '/terminals', { cwd: repo, ...extra })).body;
    return H.until(() => { try { return { 'X-Office-Token': H.sessionToken(s.sessionId) }; } catch (e) { return null; } }, 'the token');
  };
  const reviewer = await tokenOf({ role: 'reviewer', pr: 'https://github.com/o/r/pull/9', title: 'Review 9' });
  const other = await tokenOf({ role: 'reviewer', pr: 'https://github.com/o/r/pull/10', title: 'Review 10' });
  const noPr = await tokenOf({ role: 'pm', title: 'PM: idea' });
  const file = (n, token) => R.call('POST', '/tickets', { repo, title: 'Item ' + n, body: 'Look.', priority: 'normal', kind: 'bug' }, token);

  const ids = [];
  for (let n = 1; n <= 3; n++) { const r = await file(n, reviewer); assert.strictEqual(r.status, 201, JSON.stringify(r.body)); ids.push(r.body.ticket.id); }
  const fourth = await file(4, reviewer);
  assert.strictEqual(fourth.status, 429, JSON.stringify(fourth.body));
  assert.strictEqual(fourth.body.error, 'pr_tickets_full');
  assert.strictEqual(fourth.body.ticket, ids[0]);
  assert.match(fourth.body.message, new RegExp('ticket.ts note ' + ids[0]));
  assert.strictEqual((await file(5, other)).status, 201, 'another PR has its own three');
  const pmBody = 'What to build: a.\n\nAcceptance criteria:\n- b\n\nBlocked by: none\n\nOut of scope: c.';
  for (let n = 6; n <= 10; n++) assert.strictEqual((await R.call('POST', '/tickets', { repo, title: 'Idea ' + n, body: pmBody }, noPr)).status, 201);
  const metrics = (await R.call('GET', '/metrics?range=1d')).body;
  assert.strictEqual(metrics.refused.counts.pr_tickets_full, 1);
});
