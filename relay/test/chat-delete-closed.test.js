// A closed ticket's chat channel is deleted after RELAY_CHAT_DELETE_DAYS days, with its summary on the ticket.
// The test ages a channel by rewriting its archive time in the chat file between two runs of the relay,
// which is also how a restart keeps the time.
'use strict';
const fs = require('fs');
const path = require('path');
const test = require('node:test');
const assert = require('node:assert');
const { relay, makeRepo, until } = require('./helpers.js');

const DAY = 24 * 60 * 60 * 1000;

test('a closed ticket\'s chat channel is deleted after the time, once its summary is on the ticket', async (t) => {
  const first = await relay();
  const home = first.home;
  t.after(async () => { await first.kill().catch(() => {}); await first.remove(); });
  const repo = makeRepo(home);
  const file = path.join(home, '.office-world', 'chat.json');
  const file1 = async (title) => (await first.call('POST', '/tickets', { title, repo })).body.ticket;
  const [old, recent, open] = [await file1('Old'), await file1('Recent'), await file1('Open')];
  assert.strictEqual((await first.call('POST', '/chat', { name: 'random' })).status, 201);
  await first.call('POST', '/chat/' + old.id, { text: 'Theo found it.' });
  for (const x of [recent, open]) assert.strictEqual((await first.call('POST', '/chat/' + x.id, { text: 'Made on first use.' })).status, 201);
  for (const x of [old, recent]) assert.strictEqual((await first.call('POST', '/tickets/' + x.id + '/move', { to: 'rejected' })).status, 200);
  await first.kill();

  const board = JSON.parse(fs.readFileSync(file, 'utf8'));
  for (const b of Object.values(board)) for (const r of b.rooms) {
    if (r.name === old.id) r.archived.at = new Date(Date.now() - 8 * DAY).toISOString();
    if (r.name === recent.id) r.archived.at = new Date(Date.now() - 6 * DAY).toISOString();
    if (r.name === 'office') r.archived = { at: new Date(Date.now() - 99 * DAY).toISOString(), why: 'x' };
    if (r.name === 'random') r.archived = { at: new Date(Date.now() - 99 * DAY).toISOString(), why: 'x' };
  }
  fs.writeFileSync(file, JSON.stringify(board));

  const R = await relay({ RELAY_CHAT_RETRY_MS: '200' }, home);
  t.after(async () => { await R.kill().catch(() => {}); });
  const rooms = async () => (await R.call('GET', '/chat')).body.rooms.map((r) => r.name);
  await until(async () => !(await rooms()).includes(old.id), 'the old channel to be deleted');
  assert.deepStrictEqual((await rooms()).sort(), ['office', 'random', recent.id, open.id].sort());
  const summary = (await R.call('GET', '/tickets/' + old.id)).body.ticket.chatSummary;
  assert.match(summary, new RegExp('^Chat #' + old.id + ' was deleted .* UTC because it was archived more than 7 days ago\\. It had 1 post from the person'));
  assert.strictEqual((await R.call('GET', '/tickets/' + recent.id)).body.ticket.chatSummary, undefined);
  const office = (await R.call('GET', '/chat/office')).body.posts.map((p) => p.text);
  assert.ok(office.includes('Deleted #' + old.id + ' because it was archived more than 7 days ago. A short summary is on ' + old.id + '.'));
});
