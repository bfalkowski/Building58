// How a ticket reaches Jira (ticket 2428): the description is real structure, once, with who filed it, and the priority field is set.
// The description writer is pure; the rest runs the real Jira store against the fake Jira (relay/test/fake-jira.ts).
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import * as memory from './memory-store.ts';
import * as mirrors from '../ticket-mirror.ts';
import * as jira from '../ticket-stores/jira.ts';
import { wrap } from '../jira-outbox.ts';
import { start } from './fake-jira.ts';
import { fakeClock } from './fake-clock.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jira-description-'));
const fakes: any[] = [];
test.after(() => { fs.rmSync(dir, { recursive: true, force: true }); return Promise.all(fakes.map((f) => f.close())); });
let n = 0;
const fields = (over?) => ({ title: 'A', body: 'B', status: 'ready', priority: 'normal', repo: '/r', base: 'main', createdBy: 'you', blockedBy: [], ...over });
async function rig(options?, fetcher?) {
  const f = await start({ project: 'B58', ...options });
  fakes.push(f);
  const store = jira.open({ url: f.url, project: 'p=B58', user: f.user, token: f.token, key: 'k', cacheMs: 0, ...(fetcher ? { fetch: fetcher } : {}) });
  return { f, store };
}
const types = (doc) => doc.content.map((c) => c.type);
const FOUR = 'What to build: one thing\n\nAcceptance criteria:\n1. a test\n2. another test\n\nBlocked by: none\n\nOut of scope: the words';

test('the four parts of a body are four headings, and no paragraph is empty', () => {
  const doc = jira.describeBody(FOUR);
  assert.strictEqual(doc.content.filter((c) => c.type === 'heading').length, 4);
  assert.deepStrictEqual(doc.content.filter((c) => c.type === 'heading').map((c) => c.content[0].text), ['What to build', 'Acceptance criteria', 'Blocked by', 'Out of scope']);
  assert.deepStrictEqual(types(doc), ['heading', 'paragraph', 'heading', 'orderedList', 'heading', 'paragraph', 'heading', 'paragraph']);
  for (const c of doc.content.filter((x) => x.type === 'paragraph')) assert.ok(c.content.some((r) => r.text && r.text.trim()), 'no paragraph is empty');
});

test('a body with one paragraph is one paragraph, and a line that only starts like a part is not a heading', () => {
  assert.deepStrictEqual(types(jira.describeBody('Just one thought.')), ['paragraph']);
  assert.deepStrictEqual(types(jira.describeBody('Blocked by the tests failing, so wait.')), ['paragraph']);
  assert.deepStrictEqual(types(jira.describeBody('one\ntwo')), ['paragraph']);
  assert.strictEqual(jira.describe(''), null);
});

test('a list stays a list, a code name is code, and a ticket or PR address is a link', () => {
  const doc = jira.describeBody('- fix `relay/jira.ts`\n- see https://github.com/o/r/pull/7.\n\n```ts\nconst a = 1;\n\nconst b = 2;\n```');
  assert.deepStrictEqual(types(doc), ['bulletList', 'codeBlock']);
  const [one, two] = doc.content[0].content.map((i) => i.content[0].content);
  assert.deepStrictEqual(one.find((r) => r.marks).marks, [{ type: 'code' }]);
  assert.deepStrictEqual(two.find((r) => r.marks).marks, [{ type: 'link', attrs: { href: 'https://github.com/o/r/pull/7' } }]);
  assert.strictEqual(doc.content[1].content[0].text, 'const a = 1;\n\nconst b = 2;');
});

test('the description starts with one line that says who filed the ticket', () => {
  const first = (who) => jira.describe('B', who).content[0].content[0].text;
  assert.deepStrictEqual(['you', 'PM', 'The relay', 'Worker on 12'].map(first), ['Filed by the person.', 'Filed by the PM.', 'Filed by the relay.', 'Filed by Worker on 12.']);
  assert.deepStrictEqual(types(jira.describe('B', 'you')), ['paragraph', 'paragraph']);
  assert.strictEqual(first(null), 'Filed by the room.');
});

test('the store writes headings and no empty paragraph, reads the same words back, and does not write the description twice', async () => {
  const { f, store } = await rig();
  const t = await store.create('p', fields({ body: FOUR, createdBy: 'PM' }));
  assert.strictEqual(t.body, FOUR);
  const doc = f.issues.get(t.id).description;
  assert.strictEqual(doc.content[0].content[0].text, 'Filed by the PM.');
  assert.strictEqual(doc.content.filter((c) => c.type === 'heading').length, 4);
  assert.ok(!doc.content.some((c) => c.type === 'paragraph' && !c.content));
  f.calls.length = 0;
  const again = await store.update('p', t.id, { rank: 3 });
  assert.strictEqual(again.body, FOUR);
  assert.strictEqual(f.calls.filter((c) => c.method === 'PUT' && c.body && c.body.fields && 'description' in c.body.fields).length, 0);
  f.edit(t.id, { description: jira.toAdf('Rewritten in Jira') });
  assert.strictEqual((await store.get('p', t.id)).body, 'Rewritten in Jira');
});

test('a high ticket sets the Jira priority field, next to the label', async () => {
  const { f, store } = await rig();
  const t = await store.create('p', fields({ priority: 'high' }));
  assert.deepStrictEqual([f.issues.get(t.id).priority, f.issues.get(t.id).labels.includes('b58-priority-high')], ['High', true]);
});

test('a ticket with the label and no priority gets the priority, a priority a person set stays, and an unreadable priority list does not stop it', async () => {
  const { f, store } = await rig();
  const t = await store.create('p', fields({ priority: 'high' }));
  f.edit(t.id, { priority: null });
  await store.update('p', t.id, { rank: 1 });
  assert.strictEqual(f.issues.get(t.id).priority, 'High');
  f.edit(t.id, { priority: 'Lowest' });
  await store.update('p', t.id, { rank: 2 });
  assert.strictEqual(f.issues.get(t.id).priority, 'Lowest');
  const blind = await rig({ refusePriorityList: true });
  const u = await blind.store.create('p', fields({ priority: 'high' }));
  assert.strictEqual(blind.f.issues.get(u.id).priority, 'High');
});

test('the outbox refuses a second create for a ticket that has a key, and allows a first create', async () => {
  const { f, store } = await rig();
  const out = wrap(store, { clock: fakeClock(), file: path.join(dir, 'outbox-' + n++ + '.json'), env: {} });
  const made = await out.create('p', fields({ title: 'first' }));
  await assert.rejects(out.create('p', { ...fields({ title: 'first' }), id: made.id }), /already has a Jira key/);
  assert.strictEqual(f.issues.size, 1);
});

test('a create that fails after the issue was made and cannot be deleted does not make a second issue when the mirror tries again', async () => {
  let broken = true;
  const guard = (async (url, init) => {
    const method = init && init.method;
    if (broken && method === 'DELETE') return new Response('no', { status: 403 });
    if (broken && method === 'PUT') return new Response('down', { status: 500 });
    return fetch(url, init);
  }) as typeof fetch;
  const { f, store } = await rig(undefined, guard);
  const room: any = memory.open();
  const mirror = mirrors.attach(room, store, { file: path.join(dir, 'mirror-' + n++ + '.json'), retryMs: 1, maxRetryMs: 2 });
  await room.create('p', fields({ title: 'Ladder' }));
  await mirror.idle();
  assert.strictEqual(f.issues.size, 1, 'one issue so far');
  broken = false;
  mirror.retry();
  await mirror.drained();
  assert.strictEqual(f.issues.size, 1, 'still one issue after the retry');
  assert.strictEqual([...f.issues.values()][0].description.content[0].content[0].text, 'Filed by the person.');
});
