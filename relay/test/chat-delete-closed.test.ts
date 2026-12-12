// The first run of a relay that deletes closed tickets' chat channels removes the ones an older relay archived.
// The test writes the old kind of chat file between two runs of the relay, which is also how a restart keeps the board.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import fs from 'fs';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
const { relay, makeRepo } = require('./helpers.ts');

const LINE = 'Deleted 2 chat channels of closed tickets that an older relay had archived.';

test('channels of tickets that closed before the change are deleted once, when the relay starts', async (t) => {
  const first = await relay();
  const home = first.home;
  t.after(async () => { await first.kill().catch(() => {}); await first.remove(); });
  const repo = makeRepo(home);
  const file = path.join(home, '.office-world', 'chat.json');
  const file1 = async (title) => (await first.call('POST', '/tickets', { title, repo })).body.ticket;
  const [old, older, open] = [await file1('Old'), await file1('Older'), await file1('Open')];
  assert.strictEqual((await first.call('POST', '/chat', { name: 'random' })).status, 201);
  for (const x of [old, older, open]) assert.strictEqual((await first.call('POST', '/chat/' + x.id, { text: 'Made on first use.' })).status, 201);
  await first.kill();

  const board = JSON.parse(fs.readFileSync(file, 'utf8'));
  const at = new Date().toISOString();
  for (const b of Object.values<any>(board)) {
    for (const r of b.rooms) if (r.name === old.id || r.name === older.id) r.archived = { at, why: 'the ticket was rejected' };
    b.rooms.push({ name: 'failure-lint', kind: 'failure', ticket: null, ticketAt: null, title: null, createdAt: at, createdBy: 'relay', seq: 1, archived: { at, why: 'x' }, failure: { key: 'lint', prs: [], tickets: [] }, posts: [] });
  }
  fs.writeFileSync(file, JSON.stringify(board));

  const R = await relay({}, home);
  t.after(async () => { await R.kill().catch(() => {}); });
  const rooms = async () => (await R.call('GET', '/chat')).body.rooms.map((r) => r.name);
  assert.deepStrictEqual((await rooms()).sort(), ['failure-lint', 'office', 'random', open.id].sort());
  const news = async () => (await R.call('GET', '/chat/office')).body.posts.map((p) => p.text).filter((x) => /^Deleted /.test(x));
  assert.deepStrictEqual(await news(), [LINE]);
  await R.kill();
  const again = await relay({}, home);
  t.after(async () => { await again.kill().catch(() => {}); });
  assert.deepStrictEqual((await again.call('GET', '/chat/office')).body.posts.map((p) => p.text).filter((x) => /^Deleted /.test(x)), [LINE], 'a second start deletes nothing more');
});
