// 2197 part 3: a person's mention of the room user in a Jira comment becomes a note, with a fake Jira.
import { createRequire } from 'node:module';
import test from 'node:test';
import assert from 'node:assert';
const require = createRequire(import.meta.url);
const jira = require('../ticket-stores/jira.ts');
const { start } = require('./fake-jira.ts');
const { run } = require('../jira-assign.ts');

const fakes: any[] = [];
test.after(() => Promise.all(fakes.map((f) => f.close())));
const BEFORE = Date.parse('2026-12-28T09:00:00Z');
const mention = (...paras: string[]) => ({ type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'mention', attrs: { id: 'acct-room', text: '@Room' } }, { type: 'text', text: ' ' + paras.join('') }] }] });
const plain = (text) => ({ type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });

async function room() {
  const f = await start(); fakes.push(f);
  const s = jira.open({ url: f.url, project: 'p=B58', user: f.user, token: f.token, key: 'k', cacheMs: 0, now: () => Date.parse('2026-12-28T10:00:30Z'), sleep: async () => {} });
  return { f, s };
}
const comment = (f, key, by, body) => { const i = f.issues.get(key); i.comments.push({ id: String(100 + i.comments.length), author: { accountId: by, displayName: 'Name of ' + by }, body, created: new Date(Date.parse(i.updated) + 500).toISOString() }); f.edit(key, {}); };

test('a mention by a person is a note, once, and changes no status or priority; the room account and a comment with no mention give nothing', async () => {
  const { f, s } = await room();
  const t = await s.create('p', { title: 'T', body: 'Do it.', status: 'ready', priority: 'high', repo: '/r', base: 'main', createdBy: 'you', blockedBy: [] });
  const changes = await s.changes('p', BEFORE, 'acct-room');
  const me = await s.account('p');
  const go = () => run({ store: s, project: 'p', changes, room: 'acct-room', me });
  await changes.look();
  comment(f, t.id, 'acct-boss', mention('Please use the new API.'));
  comment(f, t.id, me, mention('From the room itself.'));
  comment(f, t.id, 'acct-room', mention('From the room user.'));
  comment(f, t.id, 'acct-boss', plain('No mention here.'));
  await go();
  const got = await s.get('p', t.id);
  assert.deepStrictEqual([got.status, got.priority, got.notes.length], ['ready', 'high', 1]);
  assert.match(got.notes[0].text, /^Jira comment 100 by Name of acct-boss on .* mentioned the room\..*\n@Room Please use the new API\.$/s);
  f.edit(t.id, {});
  await go();
  assert.strictEqual((await s.get('p', t.id)).notes.length, 1);
});

test('the note text is cleaned and cut: control characters go, line breaks stay, a long run is cut', async () => {
  const { f, s } = await room();
  const t = await s.create('p', { title: 'T', body: 'Do it.', status: 'ready', priority: 'normal', repo: '/r', base: 'main', createdBy: 'you', blockedBy: [] });
  const changes = await s.changes('p', BEFORE, 'acct-room');
  const me = await s.account('p');
  await changes.look();
  comment(f, t.id, 'acct-boss', { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'mention', attrs: { id: 'acct-room', text: '@Room' } }, { type: 'text', text: ' one\u0007' }] }, { type: 'paragraph', content: [{ type: 'text', text: 'two ' + 'x'.repeat(5000) }] }] });
  await run({ store: s, project: 'p', changes, room: 'acct-room', me });
  const text = (await s.get('p', t.id)).notes[0].text;
  assert.ok(!text.includes('\u0007'));
  assert.match(text, /@Room one\ntwo x+$/);
  assert.ok(text.length <= 1800 && text.length > 1500);
});

test('a mention on a done ticket gives no note', async () => {
  const { f, s } = await room();
  const t = await s.create('p', { title: 'T', body: 'Do it.', status: 'done', priority: 'normal', repo: '/r', base: 'main', createdBy: 'you', blockedBy: [] });
  const changes = await s.changes('p', BEFORE, 'acct-room');
  await changes.look();
  comment(f, t.id, 'acct-boss', mention('late'));
  await run({ store: s, project: 'p', changes, room: 'acct-room', me: await s.account('p') });
  assert.strictEqual((await s.get('p', t.id)).notes.length, 0);
});
