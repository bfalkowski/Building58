// Wake conditions through a real relay (ticket 1489): park a ticket on another ticket closing, close that ticket, and Needs you
// shows one item while the parked ticket stays Parked. A date in the past gives one item, an unknown target never does.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import test from 'node:test';
import assert from 'node:assert';
const H = require('./helpers.ts');

test('a parked ticket with a wake condition reaches Needs you once and stays Parked', async (t) => {
  const R = await H.relay({});
  t.after(R.stop);
  const repo = H.makeRepo(R.home);
  const file = async (title) => (await R.call('POST', '/tickets', { title, repo, priority: 'normal' })).body.ticket.id;
  const get = async (id) => (await R.call('GET', '/tickets/' + id)).body.ticket;
  const move = (id, body) => R.call('POST', '/tickets/' + id + '/move', body);
  const items = async () => (await R.call('GET', '/needs-you')).body.items.filter((i) => i.kind === 'wake');
  const pause = await file('Pause'), other = await file('Other'), lost = await file('Lost'), dated = await file('Dated'), none = await file('None');

  await t.test('a condition that does not parse is refused and the ticket stays where it was', async () => {
    const r = await move(pause, { to: 'parked', reason: 'later', wake: { kind: 'date', target: 'soon' } });
    assert.strictEqual(r.status, 400);
    assert.strictEqual(r.body.error, 'bad_wake');
    assert.notStrictEqual((await get(pause)).status, 'parked');
  });

  await t.test('parked on another ticket closing: no item while it is open', async () => {
    assert.strictEqual((await move(pause, { to: 'parked', reason: 'waits on Other', wake: { kind: 'ticket', target: other } })).status, 200);
    assert.strictEqual((await move(lost, { to: 'parked', reason: 'waits on a ghost', wake: { kind: 'ticket', target: 'T-404' } })).status, 200);
    assert.strictEqual((await move(none, { to: 'parked', reason: 'no condition' })).status, 200);
    const now = await get(pause);
    assert.deepStrictEqual([now.status, now.wake, now.wakeState], ['parked', { kind: 'ticket', target: other }, 'not-met']);
    assert.strictEqual((await get(lost)).wakeState, 'unknown');
    assert.deepStrictEqual(await items(), []);
  });

  await t.test('the other ticket closes: one item with the reason, and a second read adds none', async () => {
    assert.strictEqual((await move(other, { to: 'done', pr: 'https://github.com/o/r/pull/1' })).status, 200);
    const first = await items(), second = await items();
    assert.strictEqual(first.length, 1);
    assert.strictEqual(first[0].ticket, pause);
    assert.match(first[0].line, /waits on Other/);
    assert.deepStrictEqual(second.map((i) => i.id), first.map((i) => i.id));
    const now = await get(pause);
    assert.deepStrictEqual([now.status, now.wakeState], ['parked', 'met'], 'the ticket does not move by itself');
    assert.strictEqual((await get(lost)).wakeState, 'unknown', 'an unknown target never counts as met');
  });

  await t.test('a date in the past gives one item, and moving the ticket out ends its item', async () => {
    assert.strictEqual((await move(dated, { to: 'parked', reason: 'until then', wake: { kind: 'date', target: '2020-01-01' } })).status, 200);
    assert.deepStrictEqual((await items()).map((i) => i.ticket).sort(), [pause, dated].sort());
    assert.strictEqual((await move(pause, { to: 'ready' })).status, 200);
    const now = await get(pause);
    assert.deepStrictEqual([now.status, now.wake ?? null, now.wakeState ?? null], ['ready', null, null]);
    assert.deepStrictEqual((await items()).map((i) => i.ticket), [dated]);
  });
});

test('a ticket cannot wake on itself', async (t) => {
  const R = await H.relay({});
  t.after(R.stop);
  const repo = H.makeRepo(R.home);
  const id = (await R.call('POST', '/tickets', { title: 'Self', repo, priority: 'normal' })).body.ticket.id;
  const r = await R.call('POST', '/tickets/' + id + '/move', { to: 'parked', reason: 'x', wake: { kind: 'ticket', target: id } });
  assert.strictEqual(r.status, 400);
  assert.strictEqual((await R.call('POST', '/tickets/' + id + '/move', { to: 'parked', reason: 'x', wake: { kind: 'ticket', target: 'T-404' } })).status, 200, 'control: another id is taken');
});

test('the person sets, changes and clears the wake of a ticket that is already Parked', async (t) => {
  const R = await H.relay({});
  t.after(R.stop);
  const repo = H.makeRepo(R.home);
  const id = (await R.call('POST', '/tickets', { title: 'Later', repo, priority: 'normal' })).body.ticket.id;
  const edit = (body) => R.call('POST', '/tickets/' + id + '/edit', body);
  const get = async () => (await R.call('GET', '/tickets/' + id)).body.ticket;
  assert.strictEqual((await edit({ wake: { kind: 'date', target: '2020-01-01' } })).status, 409, 'refuse: not parked');
  assert.strictEqual((await R.call('POST', '/tickets/' + id + '/move', { to: 'parked', reason: 'no condition yet' })).status, 200);
  assert.strictEqual((await edit({ wake: { kind: 'date', target: 'soon' } })).status, 400);
  assert.strictEqual((await edit({ wake: { kind: 'ticket', target: id } })).status, 400);
  assert.strictEqual((await edit({ wake: { kind: 'date', target: '2999-01-01' } })).status, 200);
  assert.deepStrictEqual([(await get()).status, (await get()).wakeState], ['parked', 'not-met']);
  assert.strictEqual((await edit({ wake: { kind: 'date', target: '2020-01-01' } })).status, 200, 'changed');
  const items = (await R.call('GET', '/needs-you')).body.items.filter((i) => i.kind === 'wake');
  assert.deepStrictEqual(items.map((i) => i.ticket), [id]);
  assert.strictEqual((await edit({ wake: null })).status, 200, 'cleared');
  assert.strictEqual((await R.call('GET', '/needs-you')).body.items.filter((i) => i.kind === 'wake').length, 0);
  assert.strictEqual((await get()).status, 'parked');
});
