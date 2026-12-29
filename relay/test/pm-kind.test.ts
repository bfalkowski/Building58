// The PM sets a kind (relay/tickets.ts edit, article 5): only at PM trust Close and merge, only on a Triage ticket with no
// kind, only a known kind other than jam, with why, and the relay notes it. The person approves a ticket whose kind the PM set.
import test from 'node:test';
import assert from 'node:assert';
import * as H from './helpers.ts';
import { refusal } from '../pm-approve.ts';
import { sortBrief } from '../pm-check-brief.ts';

test('the PM sets a kind only at rung 4, on a Triage ticket with none, a known kind but jam', async (t) => {
  const R = await H.relay({});
  t.after(R.stop);
  const repo = H.makeRepo(R.home);
  const start = async (extra?) => (await R.call('POST', '/terminals', { cwd: repo, ...extra })).body;
  const tokenOf = (s) => H.until(() => { try { return { 'X-Office-Token': H.sessionToken(s.sessionId) }; } catch (e) { return null; } }, 'the token');
  const pmT = await tokenOf(await start({ role: 'pm', title: 'PM: an idea' }));
  const workerT = await tokenOf(await start());
  const rung = (n) => R.call('POST', '/settings', { values: { pmTrust: n } });
  const file = async (title, kind = 'tests') => (await R.call('POST', '/tickets', { title, repo, priority: 'normal', kind }, workerT)).body.ticket.id;
  const unkind = async (id) => assert.strictEqual((await R.call('POST', '/tickets/' + id + '/edit', { kind: '' })).status, 200);
  const ticket = async (id) => (await R.call('GET', '/tickets/' + id)).body.ticket;
  const setKind = (id, kind, who = pmT, why: any = 'It fixes a defect.') => R.call('POST', '/tickets/' + id + '/edit', { kind, why }, who);
  const a = await file('Untyped A'), b = await file('Untyped B'), c = await file('Untyped C'), d = await file('Typed', 'docs');
  for (const id of [a, b, c]) await unkind(id);

  await t.test('rung 3 refuses, and the ticket keeps no kind', async () => {
    await rung(3);
    const r = await setKind(a, 'bug');
    assert.strictEqual(r.status, 403);
    assert.match(r.body.message, /Close and merge/);
    assert.ok(!(await ticket(a)).kind);
  });

  await t.test('rung 4 sets a known kind, notes it, and a worker is still refused', async () => {
    await rung(4);
    assert.strictEqual((await setKind(a, 'bug', workerT)).status, 403);
    const r = await setKind(a, 'bug');
    assert.strictEqual(r.status, 200);
    assert.deepStrictEqual(r.body.edited, ['kind']);
    const now = await ticket(a);
    assert.strictEqual(now.kind, 'bug');
    assert.match(now.notes[now.notes.length - 1].text, /set the kind to bug\. Why: It fixes a defect/);
  });

  await t.test('the refusals: a kind already set, jam, a new kind, no why, clearing, another field', async () => {
    assert.strictEqual((await setKind(a, 'docs')).status, 403);
    assert.strictEqual((await setKind(d, 'bug')).status, 403);
    assert.strictEqual((await setKind(b, 'jam')).status, 403);
    assert.strictEqual((await setKind(b, 'madeup')).status, 400);
    assert.strictEqual((await setKind(b, 'bug', pmT, '')).status, 400);
    assert.strictEqual((await setKind(b, '')).status, 403);
    assert.strictEqual((await R.call('POST', '/tickets/' + b + '/edit', { kind: 'bug', labels: ['x'], why: 'w' }, pmT)).status, 403);
    assert.ok(!(await ticket(b)).kind);
    assert.strictEqual((await ticket(d)).kind, 'docs');
  });

  await t.test('a ticket that is not in Triage is refused', async () => {
    assert.strictEqual((await R.call('POST', '/tickets/' + c + '/move', { to: 'ready' })).status, 200);
    const r = await setKind(c, 'bug');
    assert.strictEqual(r.status, 403);
    assert.match(r.body.message, /only on a ticket in Triage/);
  });

  await t.test('the person approves a ticket whose kind the PM set', () => {
    assert.match(refusal({ id: 'T-1', status: 'triage', kind: 'docs', kindBy: 'PM' }, ['docs']), /person approves/);
    assert.strictEqual(refusal({ id: 'T-1', status: 'triage', kind: 'docs' }, ['docs']), null);
  });
});

test('the sort brief tells the PM to set a kind at rung 4 and not below', () => {
  const all = [{ id: 'T-1', status: 'triage', title: 'x' }];
  const at = (rung) => sortBrief({ all, rung, cli: 'ticket.ts' });
  assert.match(at(4), /edit ID --kind KIND --why/);
  assert.doesNotMatch(at(3), /--kind KIND/);
});
