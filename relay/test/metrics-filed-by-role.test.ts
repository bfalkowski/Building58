// New tickets per merged PR counts every ticket a session files, by role: a Dev, a reviewer and the PM file
// as proposals the PM later decides, the manager files direct, and none of them is counted a second time when
// the proposal is filed. A ticket the person files is not a session ticket (relay/tickets.ts, relay/metrics-plan.ts).
import test from 'node:test';
import { EXAMPLE } from '../ticket-form.ts';
import assert from 'node:assert';
import * as H from './helpers.ts';

const PR = 'https://github.com/o/r/pull/7';
test('the Metrics count of new tickets shows each role that filed, and not the person', async (t) => {
  const R = await H.relay({ RELAY_PROPOSALS: '1' });
  t.after(R.stop);
  const repo = H.makeRepo(R.home);
  const start = async (extra?) => (await R.call('POST', '/terminals', { cwd: repo, ...extra })).body;
  const tokenOf = async (s) => ({ 'X-Office-Token': await H.until(() => { try { return H.sessionToken(s.sessionId); } catch (e) { return null; } }, 'the token') });
  const dev = await tokenOf(await start());
  const reviewer = await tokenOf(await start({ role: 'reviewer', pr: PR, title: 'Review' }));
  const manager = await tokenOf(await start({ role: 'manager', title: 'Manager' }));
  const by = async (role) => (await R.call('GET', '/metrics?range=7d')).body.newTickets.byRole.find((x) => x.role === role).count;
  const file = (title, who?) => R.call('POST', '/tickets', { title, repo, body: 'Words of ' + title + '.', priority: 'normal', kind: 'docs' }, who);

  assert.strictEqual((await file('Own one')).status, 201);
  assert.deepStrictEqual([await by('dev'), await by('reviewer'), await by('pm'), await by('manager')], [0, 0, 0, 0], 'the person is not a session');
  const first = await file('From the dev', dev); assert.strictEqual(first.status, 202, JSON.stringify(first.body));
  assert.strictEqual((await file('From the reviewer', reviewer)).status, 202);
  assert.strictEqual((await file('From the manager', manager)).status, 201);
  assert.deepStrictEqual([await by('dev'), await by('reviewer'), await by('manager')], [1, 1, 1]);
  assert.strictEqual((await R.call('GET', '/metrics?range=7d')).body.newTickets.total, 3);
  assert.strictEqual((await file('From the dev', dev)).body.again, true);
  assert.strictEqual(await by('dev'), 1, 'the same proposal again is not a new ticket');
  const pm = await tokenOf(await start({ role: 'pm', title: 'PM: an idea' }));
  const proposed = (await R.call('GET', '/proposals')).body.proposals;
  assert.strictEqual((await R.call('POST', '/proposals/' + proposed[0].id, { decision: 'file', why: 'Needed.', checked: true, body: EXAMPLE }, pm)).status, 200);
  assert.deepStrictEqual([await by('dev'), await by('reviewer'), await by('pm'), await by('manager')], [1, 1, 0, 1], 'filing a proposal is not a second ticket, nor the PM\'s');
});
