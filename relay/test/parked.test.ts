// Parked (1356): waiting work keeps its approval, priority, order and blockers, and nothing starts it. Only the
// person moves a ticket into Parked or out of it; every session's token gets 403. Through a real relay.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import test from 'node:test';
import assert from 'node:assert';
const H = require('./helpers.ts');

test('a parked ticket keeps what it had, nothing starts it, and only the person moves it', async (t) => {
  const R = await H.relay({});
  t.after(R.stop);
  const repo = H.makeRepo(R.home);
  const start = async () => (await R.call('POST', '/terminals', { cwd: repo })).body;
  const tokenOf = (s) => H.until(() => { try { return { 'X-Office-Token': H.sessionToken(s.sessionId) }; } catch (e) { return null; } }, 'the token');
  const file = async (title, extra?) => (await R.call('POST', '/tickets', { title, repo, priority: 'normal', ...extra })).body.ticket.id;
  const get = async (id) => (await R.call('GET', '/tickets/' + id)).body.ticket;
  const move = (id, body, who?) => R.call('POST', '/tickets/' + id + '/move', body, who);
  const first = await file('First'), blocker = await file('Blocker'), mid = await file('Mid');
  const waits = await file('Waits', { blockedBy: [blocker] });
  assert.strictEqual((await R.call('POST', '/tickets/' + mid + '/edit', { priority: 'high' })).status, 200);
  const lead = await start(), dev = await start();
  await R.hook({ hook_event_name: 'UserPromptSubmit', session_id: lead.sessionId.slice(0, 12), title: '' });
  await H.until(async () => (await R.call('GET', '/terminals')).body.terminals.find((x) => x.id === lead.id && x.talked), 'the session to talk');
  assert.strictEqual((await R.call('POST', '/terminals/lead', { terminal: lead.id, board: true, starts: 1, total: 10 })).status, 200);
  const leadT = await tokenOf(lead), devT = await tokenOf(dev);
  const order = async () => (await R.call('GET', '/tickets')).body.tickets.map((x) => x.id);
  const before = await order();
  const read = await get(mid);

  assert.strictEqual((await R.call('GET', '/tickets')).body.statuses.includes('parked'), true);

  await t.test('a session cannot park a ticket', async () => {
    const r = await move(mid, { to: 'parked', reason: 'later' }, leadT);
    assert.strictEqual(r.status, 403);
    assert.match(r.body.message, /Only the person/);
    assert.strictEqual((await move(mid, { to: 'parked', reason: 'later' }, devT)).status, 401, 'a Dev\'s token does not reach the route at all');
    assert.strictEqual((await get(mid)).status, 'ready');
  });

  await t.test('the person parks it with a reason, and approval, priority, order and blockers stay', async () => {
    assert.strictEqual((await move(mid, { to: 'parked' })).status, 400, 'a reason is required');
    const r = await move(mid, { to: 'parked', reason: '  waits\non\tthe release  ' });
    assert.strictEqual(r.status, 200);
    const now = await get(mid);
    assert.strictEqual(now.status, 'parked');
    assert.strictEqual(now.parkedReason, 'waits on the release', 'cleaned to one line');
    assert.strictEqual(now.approved, true);
    assert.strictEqual(now.priority, 'high');
    assert.strictEqual(now.rank, read.rank);
    assert.deepStrictEqual(await order(), before);
  });

  await t.test('a parked blocker still holds back what waits for it', async () => {
    assert.strictEqual((await move(blocker, { to: 'parked', reason: 'later' })).status, 200);
    assert.deepStrictEqual((await get(waits)).waitingFor, [blocker]);
    assert.strictEqual((await move(blocker, { to: 'ready' })).status, 200);
  });

  await t.test('neither the Lead nor a Dev starts a parked ticket', async () => {
    for (const [who, status] of [[leadT, 409], [devT, 401], [undefined, 409]]) {
      const r = await R.call('POST', '/tickets/' + mid + '/start', {}, who);
      assert.strictEqual(r.status, status);
      if (status === 409) assert.strictEqual(r.body.error, 'not_ready');
      assert.strictEqual((await get(mid)).status, 'parked');
    }
    const tasks = (await R.call('GET', '/tasks')).body.tasks || [];
    assert.ok(!tasks.some((x) => x.ticket === mid), 'no task');
  });

  await t.test('a session cannot take it out of Parked', async () => {
    for (const to of ['ready', 'triage', 'rejected']) {
      assert.strictEqual((await move(mid, { to }, leadT)).status, 403, to);
      assert.strictEqual((await move(mid, { to }, devT)).status, 401, to);
    }
    assert.strictEqual((await get(mid)).status, 'parked');
  });

  await t.test('the person takes it out, and it is as approved as before', async () => {
    assert.strictEqual((await move(mid, { to: 'ready' })).status, 200);
    const now = await get(mid);
    assert.strictEqual(now.status, 'ready');
    assert.strictEqual(now.approved, true);
    assert.strictEqual(now.parkedReason == null, true);
    assert.deepStrictEqual(await order(), before);
  });

  await t.test('taking a parked ticket back to Triage clears its approval and its reason', async () => {
    const own = await file('Back to triage');
    assert.strictEqual((await get(own)).approved, true);
    assert.strictEqual((await move(own, { to: 'parked', reason: 'later' })).status, 200);
    assert.strictEqual((await get(own)).approved, true, 'parking keeps the approval');
    assert.strictEqual((await move(own, { to: 'triage' })).status, 200);
    const now = await get(own);
    assert.strictEqual(now.status, 'triage');
    assert.strictEqual(now.approved, false, 'Triage is where the person decides again');
    assert.strictEqual(now.parkedReason == null, true);
  });

  await t.test('from Triage it stays unapproved, and rejecting it clears the reason', async () => {
    const filed = (await R.call('POST', '/tickets', { title: 'From a Dev', priority: 'normal', kind: 'feature' }, devT)).body.ticket.id;
    assert.strictEqual((await move(filed, { to: 'parked', reason: 'later' })).status, 200);
    assert.strictEqual((await get(filed)).approved, false);
    assert.strictEqual((await move(filed, { to: 'ready' })).status, 200);
    assert.strictEqual((await get(filed)).approved, true, 'the person moving it to Ready approves it');
    assert.strictEqual((await move(first, { to: 'parked', reason: 'x' })).status, 200);
    assert.strictEqual((await move(first, { to: 'rejected' })).status, 200);
    const rejected = await get(first);
    assert.strictEqual(rejected.approved, false);
    assert.strictEqual(rejected.parkedReason == null, true);
  });
});
