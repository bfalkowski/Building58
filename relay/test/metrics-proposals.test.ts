// Metrics counts each decided proposal of a Dev or a reviewer by outcome and source, once, when the PM decides it
// (relay/tickets.ts, relay/metrics-plan.ts). A decision that is refused counts nothing.
import test from 'node:test';
import { EXAMPLE } from '../ticket-form.ts';
import assert from 'node:assert';
import * as H from './helpers.ts';

const PR = 'https://github.com/o/r/pull/7';
test('the Metrics count of proposals follows each decision by outcome and source', async (t) => {
  const R = await H.relay({ RELAY_PROPOSALS: '1' });
  t.after(R.stop);
  const repo = H.makeRepo(R.home);
  const start = async (extra?) => (await R.call('POST', '/terminals', { cwd: repo, ...extra })).body;
  const tokenOf = async (s) => ({ 'X-Office-Token': await H.until(() => { try { return H.sessionToken(s.sessionId); } catch (e) { return null; } }, 'the token') });
  const dev = await tokenOf(await start());
  const reviewer = await tokenOf(await start({ role: 'reviewer', pr: PR, title: 'Review' }));
  const pm = await tokenOf(await start({ role: 'pm', title: 'PM: an idea' }));
  const file = (title, who) => R.call('POST', '/tickets', { title, repo, body: 'Words of ' + title + '.', priority: 'normal', kind: 'docs' }, who);
  const counts = async () => (await R.call('GET', '/metrics?range=7d')).body.proposals;
  assert.strictEqual((await counts()).total, 0);
  assert.strictEqual((await file('From the dev', dev)).status, 202);
  assert.strictEqual((await file('From the reviewer', reviewer)).status, 202);
  assert.strictEqual((await counts()).total, 0, 'a proposal waiting is not decided');
  const ids = (await R.call('GET', '/proposals')).body.proposals.map((p) => p.id);
  assert.strictEqual((await R.call('POST', '/proposals/' + ids[0], { decision: 'drop', why: 'Noise.' }, pm)).status, 200);
  assert.strictEqual((await R.call('POST', '/proposals/' + ids[0], { decision: 'drop', why: 'Noise.' }, pm)).status, 409);
  assert.strictEqual((await R.call('POST', '/proposals/' + ids[1], { decision: 'file', why: 'Needed.', checked: true, body: EXAMPLE }, pm)).status, 200);
  const c = await counts();
  assert.strictEqual(c.total, 2, 'the second decision of the same proposal counts nothing');
  const by = (outcome) => c.outcomes.find((o) => o.outcome === outcome);
  assert.deepStrictEqual(by('dropped').bySource.map((x) => x.count), [1, 0, 0]);
  assert.strictEqual(by('filed-ready').count + by('filed-triage').count, 1);
  assert.deepStrictEqual(c.sources.map((x) => x.count), [1, 1, 0]);
});
