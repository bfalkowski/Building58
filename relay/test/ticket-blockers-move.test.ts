// T-257: when the person approves a replace or merge, or rejects a ticket as replaced, they may move the
// tickets that wait on it to the replacing tickets. Without that, they keep waiting on a rejected ticket.
// "Replaced" is one thing: a ticket rejected with closedAs "replaced" and closedFor. There is no mark.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import test from 'node:test';
import assert from 'node:assert';
const H = require('./helpers.js');

test('the person may move the blockers of a replaced or merged ticket', async (t) => {
  const R = await H.relay({});
  t.after(R.stop);
  const repo = H.makeRepo(R.home);
  const file = async (title, blockedBy?) => (await R.call('POST', '/tickets', { title, repo, body: 'Words of ' + title + '.', priority: 'normal', ...(blockedBy ? { blockedBy } : {}) })).body.ticket.id;
  const ticket = async (id) => (await R.call('GET', '/tickets/' + id)).body.ticket;
  const ids: Record<string, any> = {};
  for (const title of ['Old', 'New1', 'New2', 'Waits', 'Dup', 'Keeper', 'Replaced', 'Other']) { ids[title] = await file(title); await H.sleep(5); }
  ids.WaitsOld = await file('WaitsOld', [ids.Old, ids.Other]);
  ids.WaitsDup = await file('WaitsDup', [ids.Dup]);
  ids.WaitsReplaced = await file('WaitsReplaced', [ids.Replaced]);
  ids.Loop = await file('Loop', [ids.Old]);
  const propose = (id, body) => R.call('POST', '/tickets/' + id + '/propose', body);
  const decide = (id, body) => R.call('POST', '/tickets/' + id + '/proposal', body);

  await t.test('approving a replace moves the blockers only when asked', async () => {
    assert.strictEqual((await propose(ids.Old, { action: 'replace', ids: [ids.New1, ids.New2], why: 'Split.' })).status, 200);
    assert.strictEqual((await propose(ids.New2, { action: 'blockers', ids: [ids.Loop] })).status, 200);
    assert.strictEqual((await decide(ids.New2, { decision: 'approve' })).status, 200);
    const r = await decide(ids.Old, { decision: 'approve', moveBlockers: true });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.deepStrictEqual(r.body.movedBlockers.sort(), [ids.Loop, ids.WaitsOld].sort());
    assert.deepStrictEqual((await ticket(ids.WaitsOld)).blockedBy, [ids.Other, ids.New1, ids.New2]);
    assert.deepStrictEqual((await ticket(ids.Loop)).blockedBy, [ids.New1], 'a ticket that New2 waits on does not come to wait on New2');
  });

  await t.test('approving a merge without asking leaves the blockers alone', async () => {
    assert.strictEqual((await propose(ids.Dup, { action: 'merge', ids: [ids.Keeper], why: 'Same.' })).status, 200);
    const r = await decide(ids.Dup, { decision: 'approve' });
    assert.strictEqual(r.status, 200);
    assert.deepStrictEqual(r.body.movedBlockers || [], []);
    assert.deepStrictEqual((await ticket(ids.WaitsDup)).blockedBy, [ids.Dup]);
  });

  await t.test('rejecting as replaced is the one way to say replaced, and may move the blockers', async () => {
    const r = await R.call('POST', '/tickets/' + ids.Replaced + '/move', { to: 'rejected', replacedBy: ids.New1, moveBlockers: true });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    const now = await ticket(ids.Replaced);
    assert.deepStrictEqual([now.status, now.closedAs, now.closedFor], ['rejected', 'replaced', [ids.New1]]);
    assert.deepStrictEqual(r.body.movedBlockers, [ids.WaitsReplaced]);
    assert.deepStrictEqual((await ticket(ids.WaitsReplaced)).blockedBy, [ids.New1]);
  });

  await t.test('replacedBy needs a rejection and a real other ticket, and there is no replaced mark', async () => {
    assert.strictEqual((await R.call('POST', '/tickets/' + ids.Other + '/move', { to: 'ready', replacedBy: ids.New1 })).body.error, 'bad_replaced');
    assert.strictEqual((await R.call('POST', '/tickets/' + ids.Other + '/move', { to: 'rejected', replacedBy: ids.Other })).body.error, 'bad_replaced');
    assert.strictEqual((await R.call('POST', '/tickets/' + ids.Other + '/move', { to: 'rejected', replacedBy: 'T-9999' })).body.error, 'bad_replaced');
    assert.strictEqual((await ticket(ids.Other)).status, 'ready');
    assert.strictEqual((await R.call('POST', '/tickets/' + ids.Other + '/edit', { mark: 'replaced', replacedBy: ids.New1 })).status, 400);
  });
});
