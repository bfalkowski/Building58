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
async function room() {
  const f = await start(); fakes.push(f);
  const s = jira.open({ url: f.url, project: 'p=B58', user: f.user, token: f.token, key: 'k', cacheMs: 0, now: () => Date.parse('2026-12-28T10:00:30Z'), sleep: async () => {} });
  return { f, s };
}
const file = (s, title, body = 'Do it.') => s.create('p', { title, body, status: 'triage', priority: 'normal', repo: '/r', base: 'main', createdBy: 'you', blockedBy: [] });
const keys = (list) => list.map((i) => i.key);

test('the reader returns only the issues changed since the last look', async () => {
  const { f, s } = await room();
  const a = await file(s, 'A'), b = await file(s, 'B');
  const c = await s.changes('p', BEFORE);
  assert.deepStrictEqual(keys(await c.look()).sort(), [a.id, b.id]);
  assert.deepStrictEqual(await c.look(), []);
  f.assign(b.id, 'acct-room', 'acct-boss');
  const next = await c.look();
  assert.deepStrictEqual([keys(next), next[0].assignee, next[0].history.map((h) => [h.by, h.to])], [[b.id], 'acct-room', [['acct-boss', 'acct-room']]]);
  assert.deepStrictEqual(await c.look(), []);
});
test('the first look with no since returns nothing and sets the cursor', async () => {
  const { f, s } = await room();
  const a = await file(s, 'A');
  const c = await s.changes('p');
  assert.deepStrictEqual(await c.look(), []);
  f.age(a.id, -2);
  assert.deepStrictEqual(keys(await c.look()), [a.id]);
});

test('a ticket assigned to the room user by a person is Ready with a note; by the room account, or naming CLAUDE.md, it is not', async () => {
  const { f, s } = await room();
  const ok = await file(s, 'Fine'), self = await file(s, 'By itself'), named = await file(s, 'Edit CLAUDE.md', 'Change CLAUDE.md.'), other = await file(s, 'Not assigned');
  const changes = await s.changes('p', BEFORE);
  const me = await s.account('p');
  const go = () => run({ store: s, project: 'p', changes, room: 'acct-room', me });
  await changes.look();
  f.assign(ok.id, 'acct-room', 'acct-boss');
  f.assign(self.id, 'acct-room', me);
  f.assign(named.id, 'acct-room', 'acct-boss');
  f.assign(other.id, 'acct-boss', 'acct-boss');
  assert.deepStrictEqual(await go(), [ok.id]);
  const got = await Promise.all([ok, self, named, other].map((t) => s.get('p', t.id)));
  assert.deepStrictEqual(got.map((t) => t.status), ['ready', 'triage', 'triage', 'triage']);
  assert.deepStrictEqual([got[0].approvedBy, got[0].approvedVia], ['you', 'assignee']);
  assert.match(got[0].notes[0].text, /Name of acct-boss assigned it to the room user on \d{4}-\d\d-\d\dT/);
  assert.match(got[2].notes[0].text, /stays in Triage. The ticket names CLAUDE\.md/);
  assert.deepStrictEqual([got[1].notes.length, got[3].notes.length], [0, 0]);
  assert.deepStrictEqual(await go(), []);
  assert.deepStrictEqual(await go(), []);
  assert.strictEqual((await s.get('p', named.id)).notes.length, 1);
});
test('with no room user set nothing starts', async () => {
  const { f, s } = await room();
  const a = await file(s, 'A');
  const changes = await s.changes('p', BEFORE);
  f.assign(a.id, 'acct-room', 'acct-boss');
  assert.deepStrictEqual(await run({ store: s, project: 'p', changes, room: '', me: 'x' }), []);
  assert.strictEqual((await s.get('p', a.id)).status, 'triage');
});
test('a ticket sent back to Triage while still assigned is not approved again, and a failed ticket comes back on the next look', async () => {
  const { f, s } = await room();
  const a = await file(s, 'A');
  const changes = await s.changes('p', BEFORE);
  const go = () => run({ store: s, project: 'p', changes, room: 'acct-room', me: 'acct-me' });
  f.assign(a.id, 'acct-room', 'acct-boss');
  const get = s.get;
  s.get = async () => { throw new Error('429'); };
  await assert.rejects(go(), /429/);
  s.get = get;
  assert.deepStrictEqual(await go(), [a.id]);
  await s.update('p', a.id, { status: 'triage' });
  f.age(a.id, -2);
  assert.deepStrictEqual(await go(), []);
  assert.strictEqual((await s.get('p', a.id)).status, 'triage');
});
test('a feature ticket, or one that is busy, is not approved by assignment; a plain one is, and approved() runs once', async () => {
  const { f, s } = await room();
  const feat = await s.create('p', { title: 'F', body: 'x', status: 'triage', priority: 'normal', repo: '/r', base: 'main', createdBy: 'you', blockedBy: [], kind: 'feature' });
  const busy = await file(s, 'Busy'), plain = await file(s, 'Plain');
  const changes = await s.changes('p', BEFORE);
  for (const t of [feat, busy, plain]) f.assign(t.id, 'acct-room', 'acct-boss');
  const seen: string[] = [];
  const out = await run({ store: s, project: 'p', changes, room: 'acct-room', me: 'acct-me', busy: (t) => t.id === busy.id, approved: (t) => seen.push(t.id) });
  assert.deepStrictEqual([out, seen], [[plain.id], [plain.id]]);
  assert.deepStrictEqual((await Promise.all([feat, busy, plain].map((t) => s.get('p', t.id)))).map((t) => t.status), ['triage', 'triage', 'ready']);
});

test('an assignment cut off from the search changelog is found by paging the issue changelog; one in the search is not paged', async () => {
  const f = await start({ searchChangelog: 2, changelogPage: 2 }); fakes.push(f);
  const s = jira.open({ url: f.url, project: 'p=B58', user: f.user, token: f.token, key: 'k', cacheMs: 0, now: () => Date.parse('2026-12-28T10:00:30Z'), sleep: async () => {} });
  const long = await file(s, 'Long'), plain = await file(s, 'Plain'), other = await file(s, 'Other');
  const changes = await s.changes('p', BEFORE, 'acct-room');
  await changes.look();
  for (const who of ['a', 'b', 'c']) f.assign(long.id, 'acct-' + who, 'acct-' + who);
  f.assign(long.id, 'acct-room', 'acct-boss');
  f.assign(plain.id, 'acct-room', 'acct-boss');
  f.assign(other.id, 'acct-a', 'acct-boss');
  f.calls.length = 0;
  const seen = await changes.look();
  const of = (t) => seen.find((i) => i.key === t.id);
  assert.deepStrictEqual(of(long).history.map((h) => h.to), ['acct-a', 'acct-b', 'acct-c', 'acct-room']);
  assert.deepStrictEqual(of(plain).history.map((h) => h.to), ['acct-room']);
  const paged = f.calls.filter((c) => c.path.endsWith('/changelog'));
  assert.deepStrictEqual([...new Set(paged.map((c) => c.path))], ['/issue/' + long.id + '/changelog']);
  assert.strictEqual(paged.length, 2);
  const out = await run({ store: s, project: 'p', changes: { look: async () => seen, fail() {} }, room: 'acct-room', me: 'acct-me' });
  assert.deepStrictEqual(out.sort(), [long.id, plain.id].sort());
});
