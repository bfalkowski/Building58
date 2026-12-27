// A proposal the PM leaves undecided is filed in Triage by the relay once its limit and the fresh session's time have passed (ticket 1942).
// One that is inside the limit stays on the PM's list and nothing is filed. See relay/wait-ladder.ts, relay/tickets.ts sweepProposals.
import fs from 'fs';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import * as H from './helpers.ts';

const TICK = { RELAY_PROPOSALS: '1', RELAY_AUTOPILOT_TICK_MS: '100' };
async function proposed(t, extra) {
  const R = await H.relay({ ...TICK, ...extra });
  t.after(R.stop);
  const repo = H.makeRepo(R.home);
  const dev = (await R.call('POST', '/terminals', { cwd: repo })).body;
  const token = { 'X-Office-Token': await H.until(() => { try { return H.sessionToken(dev.sessionId); } catch (e) { return null; } }, 'the token') };
  const made = await R.call('POST', '/tickets', { title: 'Radio clips at high volume', body: 'Clips peak.', repo, priority: 'normal', kind: 'bug' }, token);
  assert.strictEqual(made.status, 202, JSON.stringify(made.body));
  return R;
}

test('a proposal the PM leaves past the limit and the asking time is filed in Triage and its proposer told; one inside the limit is not', async (t) => {
  const early = await proposed(t, { RELAY_PROPOSAL_LIMIT_MS: '3600000' });
  const late = await proposed(t, { RELAY_PROPOSAL_LIMIT_MS: '800', RELAY_ASK_LIMIT_MS: '800' });
  const filed = await H.until(async () => (await late.call('GET', '/tickets')).body.tickets.find((x) => x.title === 'Radio clips at high volume'), 'the relay to file the proposal');
  assert.strictEqual(filed.status, 'triage');
  assert.deepStrictEqual((await late.call('GET', '/proposals')).body.proposals, [], 'it left the PM\'s list');
  const told = await H.until(() => (JSON.parse(fs.readFileSync(path.join(late.home, '.office-world', 'deliveries.json'), 'utf8')).t || []).find((x) => x.key === 'proposal P1'), 'the proposer to be told');
  assert.match(told.text, /in Triage/);
  assert.deepStrictEqual((await early.call('GET', '/tickets')).body.tickets, [], 'inside its limit nothing is filed');
  assert.deepStrictEqual((await early.call('GET', '/proposals')).body.proposals.map((p) => p.id), ['P1']);
});
