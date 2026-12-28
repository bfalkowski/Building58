// A PM that says a ticket cannot start until another is done answers later with --of: the relay records the ticket as
// blocked by that one, in place and not rejected, so it starts by itself when that one is done. At Advise only the advice
// is written. A ticket that already waits for it cannot wait for it back.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import test from 'node:test';
import assert from 'node:assert';
const H = require('./helpers.ts');

const sid = (s) => s.sessionId.slice(0, 12);

async function room(t) {
  const R = await H.relay({});
  t.after(R.stop);
  const repo = H.makeRepo(R.home);
  const ready = async (title, extra?) => (await R.call('POST', '/tickets', { title, body: 'Do ' + title + '.', repo, ...extra })).body.ticket.id;
  const pm = await R.start({ cwd: repo, role: 'pm', title: 'PM: an idea' });
  await R.hook({ hook_event_name: 'UserPromptSubmit', session_id: sid(pm) });
  await R.hook({ hook_event_name: 'Stop', session_id: sid(pm) });
  const token = await H.until(() => { try { return { 'X-Office-Token': H.sessionToken(pm.sessionId) }; } catch (e) { return null; } }, 'the PM token');
  const ticket = async (id) => (await R.call('GET', '/tickets/' + id)).body.ticket;
  const later = (id, of) => R.call('POST', '/tickets/' + id + '/advice', { answer: 'later', of, why: 'It waits for the merge of ' + of + '.' }, token);
  return { R, ready, ticket, later };
}

test('later blocks the ticket by the other one at Hold and propose, and refuses a loop', async (t) => {
  const { R, ready, ticket, later } = await room(t);
  assert.strictEqual((await R.call('POST', '/settings', { values: { pmTrust: 2 } })).status, 200);
  const first = await ready('Part 1');
  const third = await ready('Part 3');
  const set = await later(third, first);
  assert.strictEqual(set.status, 200, JSON.stringify(set.body));
  assert.strictEqual(set.body.did, 'blocked');
  const after = await ticket(third);
  assert.deepStrictEqual([after.status, after.blockedBy, after.waitingFor], ['ready', [first], [first]]);
  const loop = await later(first, third);
  assert.strictEqual(loop.status, 409, 'the part before it cannot wait for the part after it');
  assert.deepStrictEqual((await ticket(first)).blockedBy, []);
});

test('later at Advise only writes the advice', async (t) => {
  const { R, ready, ticket, later } = await room(t);
  assert.strictEqual((await R.call('POST', '/settings', { values: { pmTrust: 1 } })).status, 200);
  const first = await ready('Part 1');
  const third = await ready('Part 3');
  assert.strictEqual((await later(third, first)).status, 200);
  assert.deepStrictEqual((await ticket(third)).blockedBy, []);
});
