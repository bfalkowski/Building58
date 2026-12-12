// Dismissing an item on Needs you (relay/needs-dismissed.ts): it stays gone while its cause is the same, and
// comes back when the cause changes. A manager note must name a key or ids, and leaves when they close.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import test from 'node:test';
import assert from 'node:assert';
const H = require('./helpers.ts');

const GET = 'GET', POST = 'POST';
test('a manager note leaves when its ticket closes, is refused with no key or ids, and a dismissed one returns only on a new cause', async (t) => {
  const R = await H.relay({ RELAY_MANAGER_WATCH_SECONDS: '1' });
  t.after(R.stop);
  const repo = H.makeRepo(R.home);
  const ticket = (await R.call(POST, '/tickets', { title: 'A', body: 'Do a.', repo })).body.ticket;
  const s = (await R.call(POST, '/terminals', { cwd: repo, role: 'manager', title: 'Manager' })).body;
  const token = { 'X-Office-Token': await H.until(() => { try { return H.sessionToken(s.sessionId); } catch (e) { return null; } }, 'the token') };
  const note = (body) => R.call(POST, '/manager/note', body, token);
  const items = async () => (await R.call(GET, '/needs-you')).body.items.filter((i) => i.kind === 'manager-note');

  const refused = await note({ text: 'Ticket ' + ticket.id + ' is stuck. Look at it.' });
  assert.strictEqual(refused.status, 400);
  assert.strictEqual(refused.body.error, 'bad_note');

  assert.strictEqual((await note({ text: 'Look at it.', ids: ['stall'] })).status, 400);

  const ok = await note({ text: 'Ticket ' + ticket.id + ' is stuck. Look at it.', ids: [ticket.id] });
  assert.strictEqual(ok.status, 200);
  assert.deepStrictEqual(ok.body.tickets, [ticket.id]);
  assert.strictEqual((await items()).length, 1);

  await R.call(POST, '/tickets/' + ticket.id + '/move', { to: 'rejected' });
  await H.until(async () => (await items()).length === 0, 'the note to leave when its ticket closed');

  await note({ text: 'Look at the setting.', key: 'k1' });
  const [first] = await items();
  assert.ok(first.id && first.cause);
  assert.strictEqual((await R.call(POST, '/needs-you/dismiss', { id: first.id, cause: 'old' })).status, 409);
  assert.strictEqual((await R.call(POST, '/needs-you/dismiss', { id: 'nope', cause: 'x' })).status, 404);
  assert.strictEqual((await R.call(POST, '/needs-you/dismiss', { id: first.id, cause: first.cause }, token)).status, 403);
  assert.strictEqual((await R.call(POST, '/needs-you/dismiss', { id: first.id, cause: first.cause })).status, 200);
  assert.strictEqual((await items()).length, 0, 'dismissed');

  await note({ text: 'Look at the setting.', key: 'k1' });
  assert.strictEqual((await items()).length, 0, 'the same cause stays gone');
  await note({ text: 'Now look at the other setting.', key: 'k1' });
  assert.strictEqual((await items()).length, 1, 'a new cause shows again');
});
