// 1970: GET /waits (relay/waits-route.ts) on a real relay. The person's key and the manager's token read the work table, and another session's token gets 403.
import test from 'node:test';
import assert from 'node:assert';
import * as H from './helpers.ts';

test('GET /waits answers the person and the manager token, and a session token gets 403', async (t) => {
  const R = await H.relay({});
  t.after(R.stop);
  const repo = H.makeRepo(R.home);
  const token = async (role?: string) => {
    const s = (await R.call('POST', '/terminals', { cwd: repo, ...(role ? { role, title: 'Manager' } : {}) })).body;
    return { 'X-Office-Token': await H.until(() => { try { return H.sessionToken(s.sessionId); } catch (e) { return null; } }, 'the token') };
  };
  const manager = await token('manager'), dev = await token();

  const person = await R.call('GET', '/waits');
  assert.strictEqual(person.status, 200);
  assert.strictEqual(person.body.ok, true);
  assert.ok(Array.isArray(person.body.waits));
  assert.strictEqual((await R.call('GET', '/waits', undefined, manager)).status, 200, 'the manager reads it');
  const refused = await R.call('GET', '/waits', undefined, dev);
  assert.strictEqual(refused.status, 403, 'a Dev\'s session token is refused');
  assert.strictEqual(refused.body.error, 'person_only');
  assert.strictEqual((await R.call('POST', '/waits', {})).status, 405, 'only GET');
});

test('GET /waits lists the rows of the room, the soonest look again first', async (t) => {
  const R = await H.relay({});
  t.after(R.stop);
  const hold = (await R.call('POST', '/pause', {})).body;
  assert.ok(hold, 'the room pauses');
  const rows = (await R.call('GET', '/waits')).body.waits;
  assert.ok(rows.some((r) => r.item.kind === 'room' && r.item.id === 'pause' && r.channel === '*'), 'the pause is a row of the whole room');
  const times = rows.map((r) => Date.parse(r.lookAt));
  assert.deepStrictEqual(times, times.slice().sort((a, b) => a - b));
  for (const r of rows) assert.deepStrictEqual(Object.keys(r).sort(), ['channel', 'code', 'item', 'lookAt', 'owner', 'pr', 'reason', 'since', 'state', 'step', 'tries']);
});
