// The Lead's shadow answer for rung 3 (relay/shadow.ts answer, ticket.ts shadow start): it records a decision
// for an approved Ready ticket and does nothing else. A ticket that is not approved, a ticket that is not in
// Ready, an unknown one, a rung whose shadow is off and a session that is not the Lead are refused. The
// question the heartbeat asks is in stuck.test.ts.
import fs from 'fs';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import { relay, makeRepo, sessionToken, until } from './helpers.ts';

const lines = (home) => {
  const file = path.join(home, '.office-world', 'shadow.jsonl');
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
};

test('the Lead\'s shadow answer for rung 3 records a decision, moves no card, starts nothing, and refuses a ticket that is not approved', async (t) => {
  const R = await relay({ RELAY_AUTOPILOT_TICK_MS: '300', RELAY_SHADOW_MINUTES: '60' });
  t.after(() => R.stop());
  const repo = makeRepo(R.home);
  const session = async () => {
    const s = (await R.call('POST', '/terminals', { cwd: repo })).body;
    return { s, token: { 'X-Office-Token': await until(() => { try { return sessionToken(s.sessionId); } catch (e) { return null; } }, 'the token') } };
  };
  const lead = await session(), worker = await session();
  await R.hook({ hook_event_name: 'UserPromptSubmit', session_id: lead.s.sessionId.slice(0, 12), title: '' });
  assert.strictEqual((await R.call('POST', '/terminals/lead', { terminal: lead.s.id })).status, 200);
  const approved = (await R.call('POST', '/tickets', { title: 'Approved work', body: 'Do it.', repo })).body.ticket;
  const triage = (await R.call('POST', '/tickets', { title: 'Proposed work', body: 'Do it.', repo, priority: 'normal', kind: 'feature' }, worker.token)).body.ticket;
  assert.strictEqual(triage.status, 'triage', 'a session\'s ticket waits in Triage for the person');
  const answer = (id, who = lead.token, rung = 3) => R.call('POST', '/shadow/answer', { rung, id }, who);

  assert.strictEqual((await answer(approved.id)).body.error, 'not_active', 'refused while the shadow of rung 3 is off');
  assert.strictEqual((await R.call('POST', '/shadow', { rung: 3, on: true })).status, 200);
  assert.strictEqual((await answer(approved.id, worker.token)).status, 403, 'a session that is not the Lead');
  assert.strictEqual((await answer(approved.id, null)).status, 403, 'the person\'s key is not the Lead');
  assert.strictEqual((await answer('T-nope')).status, 404);
  const refused = await answer(triage.id);
  assert.deepStrictEqual([refused.status, refused.body.error], [409, 'not_approved']);
  assert.deepStrictEqual(lines(R.home), [], 'a refused answer records nothing');

  const ok = await answer(approved.id);
  assert.deepStrictEqual([ok.status, ok.body.recorded], [200, true]);
  assert.strictEqual((await answer(approved.id)).body.recorded, false, 'once for each ticket');
  assert.deepStrictEqual(lines(R.home).map((l) => [l.k, l.rung, l.move, l.id]), [['decision', 3, 'start', approved.id]]);
  assert.deepStrictEqual((await R.call('GET', '/tasks')).body.tasks, [], 'no task started');
  assert.strictEqual((await R.call('GET', '/tickets/' + approved.id)).body.ticket.status, 'ready', 'no card moved');
  assert.strictEqual((await R.call('GET', '/tickets/' + triage.id)).body.ticket.status, 'triage');
  assert.strictEqual((await R.call('POST', '/tickets/' + approved.id + '/start', {}, lead.token)).status, 401, 'the Lead\'s rights are as they were: no start grant, no start');

  assert.strictEqual((await answer(approved.id, lead.token, 5)).status, 400, 'rung 5 is Autopilot\'s own plan');
});
