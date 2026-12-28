// Desks is a setting (10 to 20 on the page, 4 to 20 allowed by relay/desks.ts) and Tickets at once goes to 10, but
// the desks must carry it: each ticket needs a Dev and one desk stays free for a review. The relay refuses a
// Tickets at once the desks cannot carry, and a Desks value that cannot carry the tickets, with 400 desks_too_few.
import test from 'node:test';
import assert from 'node:assert';
import { ticketsFit } from '../desks.ts';
import { relay, makeRepo, until } from './helpers.ts';

test('the rule: 9 desks carry 5 tickets, 10 desks carry 6 and refuse 8, 16 desks carry 8 and 10', () => {
  assert.strictEqual(ticketsFit(9, 5), null);
  assert.match(ticketsFit(9, 6), /at most 5 tickets/);
  assert.strictEqual(ticketsFit(10, 6), null);
  assert.match(ticketsFit(10, 8), /at most 6 tickets/);
  assert.strictEqual(ticketsFit(16, 8), null);
  assert.strictEqual(ticketsFit(14, 10), null);
  assert.strictEqual(ticketsFit(4, 1), null);
});

test('16 desks and 8 tickets at once start 8 tasks, and 10 desks refuse 8 tickets at once', { timeout: 120000 }, async (t) => {
  const R = await relay({ RELAY_AUTOPILOT_TICK_MS: '200', RELAY_WIP_LIMIT: '10' });
  t.after(() => R.stop());
  const repo = makeRepo(R.home);
  const refused = await R.call('POST', '/settings', { values: { desks: 10, autopilotAtOnce: 8 } });
  assert.strictEqual(refused.status, 400);
  assert.strictEqual(refused.body.error, 'desks_too_few');
  assert.match(refused.body.message, /at most 6/);
  assert.strictEqual((await R.call('POST', '/settings', { values: { autopilotAtOnce: 8 } })).status, 400, 'default desks refuse 8');
  const ok = await R.call('POST', '/settings', { values: { desks: 16, autopilotAtOnce: 8 } });
  assert.strictEqual(ok.status, 200, JSON.stringify(ok.body));
  assert.strictEqual((await R.call('GET', '/terminals')).body.desks, 16);
  assert.strictEqual((await R.call('GET', '/floor')).body.workerDesks, 13);
  const back = await R.call('POST', '/settings', { values: { desks: 10 } });
  assert.strictEqual(back.status, 400, 'fewer desks than the tickets need are refused');
  for (let i = 1; i <= 9; i++) await R.call('POST', '/tickets', { title: 'Work ' + i, body: 'Do it.', repo });
  await R.call('POST', '/autopilot', { on: true });
  await until(async () => (await R.call('GET', '/tasks')).body.tasks.length === 8, 'eight tasks to start');
  assert.strictEqual((await R.call('GET', '/tasks')).body.tasks.length, 8, 'and no ninth');
});
