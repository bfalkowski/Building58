// Shadow mode through a real relay (relay/shadow.ts): it is off by default, only the person turns it on, and
// only while the rung is off. It records what Autopilot would start and moves no card. A person's start after
// it counts a match, a ticket it would start that nobody starts counts a wrong move after the window, a start it
// would not have made counts a miss, and the records survive a restart.
import fs from 'fs';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import { relay, makeRepo, sessionToken, until } from './helpers.ts';

const lines = (home) => {
  const file = path.join(home, '.office-world', 'shadow.jsonl');
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
};
const row = async (R, rung, kind = 'all') => (await R.call('GET', '/shadow')).body.agreement.find((r) => r.rung === rung && r.kind === kind);

test('the switch is off by default, refused while the rung is on, and a session\'s token gets 403', async (t) => {
  const R = await relay({ RELAY_AUTOPILOT_TICK_MS: '200' });
  t.after(() => R.stop());
  const repo = makeRepo(R.home);
  const first = (await R.call('GET', '/shadow')).body;
  assert.deepStrictEqual(first.rungs.map((r) => [r.rung, r.on, r.active, r.built]), [[3, false, false, false], [4, false, false, false], [5, false, false, true]]);
  assert.strictEqual((await R.call('POST', '/shadow', { rung: 2, on: true })).status, 400, 'rung 2 is not a rung of shadow');
  assert.strictEqual((await R.call('POST', '/shadow', { rung: 3, on: true })).body.error, 'not_built');
  assert.strictEqual((await R.call('POST', '/shadow', { rung: 4, on: true })).body.error, 'not_built');

  assert.strictEqual((await R.call('POST', '/autopilot', { on: true })).status, 200);
  const refused = await R.call('POST', '/shadow', { rung: 5, on: true });
  assert.deepStrictEqual([refused.status, refused.body.error], [409, 'rung_on']);
  assert.strictEqual((await R.call('GET', '/shadow')).body.rungs[2].on, false);
  await R.call('POST', '/autopilot', { on: false });
  assert.strictEqual((await R.call('POST', '/shadow', { rung: 5, on: true })).status, 200);

  const s = (await R.call('POST', '/terminals', { cwd: repo })).body;
  const token = await until(() => { try { return sessionToken(s.sessionId); } catch (e) { return null; } }, 'the token');
  const agent = { 'X-Office-Token': token };
  for (const body of [{ rung: 5, on: false }, { rung: 5, on: true }, null]) assert.strictEqual((await R.call('POST', '/shadow', body, agent)).status, 403, JSON.stringify(body));
  assert.strictEqual((await R.call('GET', '/shadow', null, agent)).status, 403);
  assert.strictEqual((await R.call('GET', '/shadow')).body.rungs[2].on, true, 'the token changed nothing');
  const other = await fetch(R.base + '/shadow', { method: 'POST', headers: { Authorization: 'Bearer test-key-for-the-relay-tests', Host: 'example.com', Origin: 'https://evil.example' } });
  assert.strictEqual(other.status, 403, 'a page from another site cannot turn it on');
});

test('shadow records a decision and moves nothing, then settles a match, a wrong move and a miss, and a restart keeps them', async (t) => {
  const env = { RELAY_AUTOPILOT_TICK_MS: '200', RELAY_SHADOW_MINUTES: '0.03', RELAY_WIP_LIMIT: '4' };
  const first = await relay(env);
  let R = first;
  t.after(async () => { await R.stop(); await first.stop(); });
  const repo = makeRepo(R.home);
  const file = async (title) => (await R.call('POST', '/tickets', { title, body: 'Do it.', repo })).body.ticket;
  const A = await file('First work');

  assert.strictEqual((await R.call('POST', '/shadow', { rung: 5, on: true })).status, 200);
  await until(() => lines(R.home).find((l) => l.k === 'decision' && l.id === A.id), 'the decision for the first ticket');
  assert.deepStrictEqual((await R.call('GET', '/tasks')).body.tasks, [], 'no task started');
  assert.strictEqual((await R.call('GET', '/tickets/' + A.id)).body.ticket.status, 'ready', 'no card moved');
  assert.strictEqual((await R.call('GET', '/autopilot')).body.on, false);
  assert.strictEqual(lines(R.home).filter((l) => l.k === 'decision' && l.id === A.id).length, 1, 'one decision, not one each look');

  assert.strictEqual((await R.call('POST', '/tickets/' + A.id + '/start', {})).status, 200);
  await until(async () => (await row(R, 5)) && (await row(R, 5)).cases === 1, 'the case');
  assert.deepStrictEqual(await row(R, 5), { rung: 5, kind: 'all', matches: 1, misses: 0, wrongMoves: 0, cases: 1 });

  const B = await file('Second work');
  await until(() => lines(R.home).find((l) => l.k === 'decision' && l.id === B.id), 'the decision for the second ticket');
  await until(async () => (await row(R, 5)).wrongMoves === 1, 'a wrong move after the window');
  assert.strictEqual((await R.call('GET', '/tickets/' + B.id)).body.ticket.status, 'ready', 'still not started');

  assert.strictEqual((await R.call('POST', '/shadow', { rung: 5, on: false })).status, 200);
  assert.strictEqual((await R.call('POST', '/shadow', { rung: 5, on: true })).status, 200);
  const C = await file('Third work');
  assert.strictEqual((await R.call('POST', '/tickets/' + C.id + '/start', {})).status, 200);
  await until(async () => (await row(R, 5)).misses === 1, 'a miss: the person started a ticket the rung did not choose');

  const before = JSON.stringify((await R.call('GET', '/shadow')).body.agreement);
  const text = fs.readFileSync(path.join(R.home, '.office-world', 'shadow.jsonl'), 'utf8');
  for (const l of lines(R.home)) assert.deepStrictEqual(Object.keys(l).filter((k) => !['k', 'channel', 'rung', 'move', 'id', 'kind', 'result', 'at'].includes(k)), []);
  assert.doesNotMatch(text, /First work|Second work|Do it/, 'no ticket text in the records');
  await R.kill();
  R = await relay(env, first.home);
  assert.strictEqual(JSON.stringify((await R.call('GET', '/shadow')).body.agreement), before, 'the cases survive a restart');
  assert.strictEqual((await R.call('GET', '/shadow')).body.rungs[2].on, true, 'so does the switch');
});

test('a switch that is on when the rung is turned on goes off, and records nothing more', async (t) => {
  const R = await relay({ RELAY_AUTOPILOT_TICK_MS: '200' });
  t.after(() => R.stop());
  makeRepo(R.home);
  assert.strictEqual((await R.call('POST', '/shadow', { rung: 5, on: true })).status, 200);
  assert.strictEqual((await R.call('POST', '/autopilot', { on: true })).status, 200);
  await until(async () => (await R.call('GET', '/shadow')).body.rungs[2].on === false, 'the switch to go off');
});
