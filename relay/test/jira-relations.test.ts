// Parts, blockers, duplicates and follow-ups reach Jira as a parent and links (relay/jira-relations.ts, ticket 2258 part 4), in both modes, with the real Jira store against the fake Jira.
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import * as memory from './memory-store.ts';
import * as mirrors from '../ticket-mirror.ts';
import * as jira from '../ticket-stores/jira.ts';
import { partOfTitle, linkTypesOf, lackingRelations, relationsLine } from '../jira-relations.ts';
import { check } from '../jira-start.ts';
import { start } from './fake-jira.ts';
import { fakeClock } from './fake-clock.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jira-relations-'));
const fakes: any[] = [];
test.after(() => { fs.rmSync(dir, { recursive: true, force: true }); return Promise.all(fakes.map((f) => f.close())); });
let n = 0;
const fields = (over?) => ({ title: 'A', body: 'B', status: 'ready', priority: 'normal', repo: '/r', base: 'main', createdBy: 'you', blockedBy: [], ...over });
const PR = 'https://github.com/o/r/pull/7';
const TYPES = ['Task', 'Epic'];

async function storeMode(o?) {
  const f = await start({ project: 'B58', issueTypes: TYPES, ...o });
  fakes.push(f);
  const store: any = jira.open({ url: f.url, project: 'p=B58', user: f.user, token: f.token, key: 'k', cacheMs: 0 });
  return { f, store, settle: async () => {}, key: (id) => id, mirror: null as any };
}
async function mirrorMode(o?) {
  const f = await start({ project: 'B58', issueTypes: TYPES, ...o });
  fakes.push(f);
  const inner = jira.open({ url: f.url, project: 'p=B58', user: f.user, token: f.token, key: 'k', cacheMs: 0 });
  const room: any = memory.open();
  const mirror = mirrors.attach(room, inner, { file: path.join(dir, 'm-' + n++ + '.json'), clock: fakeClock(), retryMs: 5, maxRetryMs: 10 });
  return { f, store: room, settle: () => mirror.idle(), key: (id) => mirror.mirrorId('p', id), mirror };
}

test('partOfTitle reads the number and the part and gives the rest', () => {
  assert.deepStrictEqual(partOfTitle('2258 part 4: parts become parents'), { of: '2258', n: 4, rest: 'parts become parents', prefix: '2258 part 4: ' });
  assert.strictEqual(partOfTitle('B58-12 part 2: x')!.of, 'B58-12');
  assert.strictEqual(partOfTitle('Fix part 4 of the thing'), null);
  assert.strictEqual(partOfTitle('2258 part 4:'), null);
});

test('linkTypesOf finds each type by name or by its outward text, and says none for a list that was not read', () => {
  const all = [{ name: 'Blocks', outward: 'blocks' }, { name: 'Dupe', outward: 'Duplicates' }, { name: 'Related', outward: 'relates to' }];
  assert.deepStrictEqual(linkTypesOf(all), { blocks: 'Blocks', duplicate: 'Dupe', relates: 'Related' });
  assert.deepStrictEqual(linkTypesOf([]), { blocks: null, duplicate: null, relates: null });
  assert.deepStrictEqual(linkTypesOf(null), { blocks: 'Blocks', duplicate: null, relates: null });
  assert.strictEqual(relationsLine(lackingRelations(linkTypesOf(all), ['Task', 'Epic'])), null);
  assert.match(relationsLine(lackingRelations(linkTypesOf([]), ['Task']))!, /"is blocked by", "duplicates", "relates to", a parent for a part/);
});

for (const [mode, rig] of [['store', storeMode], ['mirror', mirrorMode]] as const) {
  test(mode + ': a part gets the Epic as parent once, drops the prefix in Jira, and the room title stays', async () => {
    const r: any = await rig();
    const epic = await r.store.create('p', fields({ title: 'Jira tickets as complete records', container: true, kind: 'feature' }));
    await r.settle();
    const num = mode === 'store' ? epic.id.split('-')[1] : epic.id;
    const part = await r.store.create('p', fields({ title: num + ' part 4: parts become parents', body: 'x' }));
    await r.settle();
    const issue = r.f.issues.get(r.key(part.id));
    assert.strictEqual(issue.parent, r.key(epic.id));
    assert.strictEqual(issue.summary, 'parts become parents');
    assert.strictEqual(issue.type, 'Task');
    const puts = () => r.f.calls.filter((c) => c.method === 'PUT' && c.path === '/issue/' + issue.key && c.body.fields && c.body.fields.parent).length;
    assert.strictEqual(puts(), 1);
    await r.store.update('p', part.id, { priority: 'high' });
    await r.store.update('p', part.id, { body: 'y' });
    await r.settle();
    assert.strictEqual(puts(), 1, 'the parent is set once');
    assert.strictEqual(issue.summary, 'parts become parents');
    if (mode === 'store') {
      const again = await r.store.get('p', part.id);
      assert.strictEqual(again.title, num + ' part 4: parts become parents', 'the room reads its own title');
      assert.strictEqual(again.part, 4);
    }
  });

  test(mode + ': a part of a ticket that is not an Epic gets a Sub-task when the project has one, else no parent and its prefix stays', async () => {
    const withSub: any = await rig({ issueTypes: ['Task', 'Sub-task'] });
    const plain = await withSub.store.create('p', fields({ title: 'Cut ticket' }));
    await withSub.settle();
    const num = mode === 'store' ? plain.id.split('-')[1] : plain.id;
    const part = await withSub.store.create('p', fields({ title: num + ' part 2: second' }));
    await withSub.settle();
    const sub = withSub.f.issues.get(withSub.key(part.id));
    assert.strictEqual(sub.type, 'Sub-task');
    assert.strictEqual(sub.parent, withSub.key(plain.id));
    assert.strictEqual(sub.summary, 'second');

    const none: any = await rig({ issueTypes: ['Task'] });
    const top = await none.store.create('p', fields({ title: 'Cut ticket' }));
    await none.settle();
    const n2 = mode === 'store' ? top.id.split('-')[1] : top.id;
    const kid = await none.store.create('p', fields({ title: n2 + ' part 2: second' }));
    await none.settle();
    const old = none.f.issues.get(none.key(kid.id));
    assert.ok(!old.parent, 'no parent');
    assert.strictEqual(old.summary, n2 + ' part 2: second', 'today\'s summary');
  });

  test(mode + ': a blocker gets one "is blocked by" link', async () => {
    const r: any = await rig();
    const a = await r.store.create('p', fields({ title: 'first' }));
    const b = await r.store.create('p', fields({ title: 'second', blockedBy: [a.id] }));
    await r.settle();
    await r.store.update('p', b.id, { priority: 'high' });
    await r.settle();
    const links = [...r.f.links.values()];
    assert.strictEqual(links.length, 1);
    assert.strictEqual(links[0].type.name, 'Blocks');
    assert.strictEqual(links[0].inward, r.key(b.id));
    assert.strictEqual(links[0].outward, r.key(a.id));
  });

  test(mode + ': a ticket replaced by another gets the duplicates link and the resolution once; a closed one gets neither', async () => {
    const r: any = await rig();
    const keep = await r.store.create('p', fields({ title: 'the one that stays' }));
    const dupe = await r.store.create('p', fields({ title: 'the same again' }));
    const plain = await r.store.create('p', fields({ title: 'set aside' }));
    await r.settle();
    await r.store.update('p', dupe.id, { status: 'rejected', closedAs: 'replaced', closedFor: [keep.id] });
    await r.store.update('p', dupe.id, { priority: 'high' });
    await r.store.update('p', plain.id, { status: 'rejected', closedAs: 'closed', closedFor: [] });
    await r.settle();
    const dupes = [...r.f.links.values()].filter((l) => l.type.name === 'Duplicate');
    assert.strictEqual(dupes.length, 1);
    assert.strictEqual(dupes[0].outward, r.key(dupe.id), 'the duplicate duplicates the other');
    assert.strictEqual(dupes[0].inward, r.key(keep.id));
    assert.strictEqual(r.f.issues.get(r.key(dupe.id)).resolution, 'Duplicate');
    assert.strictEqual(r.f.issues.get(r.key(plain.id)).resolution, null);
    assert.strictEqual(r.f.issues.get(r.key(plain.id)).status, 'Done');
    assert.strictEqual(r.f.calls.filter((c) => c.method === 'POST' && c.path === '/issueLink').length, 1);
  });

  test(mode + ': a follow-up relates to the ticket and the PR it came from, once', async () => {
    const r: any = await rig();
    const from = await r.store.create('p', fields({ title: 'the work' }));
    const up = await r.store.create('p', fields({ title: 'a follow-up', fromPr: PR, fromTicket: from.id }));
    await r.settle();
    await r.store.update('p', up.id, { priority: 'high' });
    await r.settle();
    const rel = [...r.f.links.values()].filter((l) => l.type.name === 'Relates');
    assert.strictEqual(rel.length, 1);
    assert.deepStrictEqual([rel[0].inward, rel[0].outward].sort(), [r.key(from.id), r.key(up.id)].sort());
    const remote = r.f.issues.get(r.key(up.id)).links;
    assert.strictEqual(remote.length, 1);
    assert.strictEqual(remote[0].relationship, 'relates to');
    assert.strictEqual(remote[0].object.url, PR);
  });

  test(mode + ': a project with no such link types or resolution keeps today\'s behavior and a write goes through', async () => {
    const r: any = await rig({ linkTypes: [], resolutions: ['Done'] });
    const keep = await r.store.create('p', fields({ title: 'stays' }));
    const dupe = await r.store.create('p', fields({ title: 'same', blockedBy: [keep.id], fromTicket: keep.id }));
    await r.store.update('p', dupe.id, { status: 'rejected', closedAs: 'merged', closedFor: [keep.id] });
    await r.settle();
    assert.strictEqual(r.f.links.size, 0);
    assert.strictEqual(r.f.issues.get(r.key(dupe.id)).status, 'Done');
    assert.strictEqual(r.f.issues.get(r.key(dupe.id)).resolution, null);
    if (mode === 'store') assert.deepStrictEqual((await r.store.get('p', dupe.id)).blockedBy, [keep.id], 'the blocker stays in the room property');
  });
}

test('a link Jira refuses does not fail the write', async () => {
  const r: any = await storeMode({ linkTypes: [{ name: 'Duplicate', inward: 'is duplicated by', outward: 'duplicates' }] });
  const keep = await r.store.create('p', fields({ title: 'stays' }));
  const dupe = await r.store.create('p', fields({ title: 'same' }));
  r.f.links.clear();
  r.f.calls.length = 0;
  const done = await r.store.update('p', dupe.id, { status: 'rejected', closedAs: 'replaced', closedFor: [keep.id], fromTicket: keep.id });
  assert.strictEqual(done.status, 'rejected');
  assert.strictEqual(r.f.links.size, 1, 'only the Duplicate link; Relates is not a type of this project');
});

test('the start check names what the project lacks in one line and still passes', async () => {
  const env = (f) => ({ RELAY_JIRA_URL: 'https://x.atlassian.net', RELAY_JIRA_PROJECT: 'ABC', RELAY_JIRA_USER: f.user, RELAY_JIRA_TOKEN: f.token });
  const via = (f) => (u, init) => fetch(String(u).replace('https://x.atlassian.net', f.url), init);
  const lean = await start({ project: 'ABC', linkTypes: [{ name: 'Blocks', inward: 'is blocked by', outward: 'blocks' }] }), full = await start({ project: 'ABC', issueTypes: TYPES });
  fakes.push(lean, full);
  const note = ((await check(env(lean), via(lean))) as any).note;
  assert.match(note, /no link type or parent for: "duplicates", "relates to", a parent for a part/);
  assert.ok(!/link type/.test(((await check(env(full), via(full))) as any).note || ''));
});
