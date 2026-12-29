// Approve all Ready: one press marks every Ready ticket with no person's approval as approved by you,
// so Autopilot and the Lead can start it. Tickets from before approvals were kept have none.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import fs from 'fs';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
const { relay, makeRepo, until, sessionToken } = require('./helpers.ts');

test('Approve all Ready', async (t) => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(require('os').tmpdir(), 'office-test-')));
  const repo = makeRepo(home), at = new Date().toISOString();
  const old = (id, extra?) => Object.assign({ id, title: 'Old ' + id, body: '', priority: 'normal', repo, status: 'ready', createdBy: 'Worker on something', createdAt: at, updatedAt: at, blockedBy: [] }, extra);
  fs.mkdirSync(path.join(home, '.office-world'), { recursive: true });
  fs.writeFileSync(path.join(home, '.office-world', 'tickets.json'), JSON.stringify({ t: { next: 5, tickets: [
    old('T-1'), old('T-2', { approvedBy: 'none' }), old('T-3', { approvedBy: 'Lead' }), old('T-4', { status: 'triage' })
  ] } }));
  const R = await relay(null, home);
  t.after(R.stop);
  const get = async () => (await R.call('GET', '/tickets')).body.tickets;
  const byId = async (id) => (await get()).find((x) => x.id === id);

  await t.test('the Board says which Ready tickets no person approved', async () => {
    assert.deepStrictEqual((await get()).filter((x) => x.status === 'ready' && !x.approved).map((x) => x.id), ['T-1', 'T-2', 'T-3']);
  });
  await t.test('a session cannot approve them', async () => {
    const s = (await R.call('POST', '/terminals', { cwd: repo })).body;
    const token = { 'X-Office-Token': await until(() => { try { return sessionToken(s.sessionId); } catch (e) { return null; } }, 'its token') };
    assert.strictEqual((await R.call('POST', '/tickets/approve-ready', {}, token)).status, 401);
    assert.strictEqual((await byId('T-1')).approved, false);
  });
  await t.test('it approves only the tickets the button showed', async () => {
    const r = await R.call('POST', '/tickets/approve-ready', { ids: ['T-2', 'T-4', 'T-9'] });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.deepStrictEqual(r.body.approved, ['T-2'], 'T-4 is in Triage and T-9 is not there');
    assert.strictEqual((await byId('T-1')).approved, false, 'T-1 was not shown, so it waits');
    assert.strictEqual((await R.call('POST', '/tickets/approve-ready', { ids: 'T-1' })).status, 400, 'ids is a list');
  });
  await t.test('with no list, one press approves every Ready ticket left, and nothing in Triage', async () => {
    const r = await R.call('POST', '/tickets/approve-ready', {});
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.deepStrictEqual(r.body.approved, ['T-1', 'T-3']);
    for (const id of ['T-1', 'T-2', 'T-3']) {
      const x = await byId(id);
      assert.strictEqual(x.approvedBy, 'you'); assert.strictEqual(x.approved, true);
    }
    assert.strictEqual((await byId('T-4')).status, 'triage');
    assert.strictEqual((await byId('T-4')).approved, false);
    assert.deepStrictEqual((await R.call('POST', '/tickets/approve-ready', {})).body.approved, [], 'nothing left to approve');
  });
});

test('a low Ready ticket with an old approval starts again after a fresh yes (T-1737)', async (t) => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(require('os').tmpdir(), 'office-test-')));
  const repo = makeRepo(home);
  const ago = (d) => (d > 14 ? '2020-01-01T00:00:00.000Z' : '2999-01-01T00:00:00.000Z');
  const low = (id, d) => ({ id, title: 'Low ' + id, body: '', priority: 'low', repo, status: 'ready', createdBy: 'you', approvedBy: 'you', approvedAt: ago(d), createdAt: '2020-01-01T00:00:00.000Z', updatedAt: '2020-01-01T00:00:00.000Z', blockedBy: [] });
  fs.mkdirSync(path.join(home, '.office-world'), { recursive: true });
  fs.writeFileSync(path.join(home, '.office-world', 'tickets.json'), JSON.stringify({ t: { next: 4, tickets: [low('T-1', 15), low('T-2', 13)] } }));
  const R = await relay(null, home);
  t.after(R.stop);
  const byId = async (id) => (await R.call('GET', '/tickets')).body.tickets.find((x) => x.id === id);
  assert.match((await byId('T-1')).heldBack, /approval is old/, 'refuse: 15 days');
  assert.strictEqual((await byId('T-2')).heldBack, null, 'allow: 13 days');
  const r = await R.call('POST', '/tickets/approve-ready', {});
  assert.deepStrictEqual(r.body.approved, ['T-1'], 'the fresh ticket is left alone');
  assert.strictEqual((await byId('T-1')).heldBack, null, 'a fresh approval lets it start');
  const steps = (await byId('T-1')).history.map((h) => h.stage);
  assert.ok(steps.includes('renewed'), 'the renewal is its own step, so an older PM answer is not reused: ' + steps);
  assert.ok(!(await byId('T-2')).history.some((h) => h.stage === 'renewed'), 'control: a fresh approval has none');
});
