import { createRequire } from 'node:module';
import test from 'node:test';
import assert from 'node:assert';
const require = createRequire(import.meta.url);
const contract = require('./ticket-store-contract.ts').default;
const jira = require('../ticket-stores/jira.ts');
const { start } = require('./fake-jira.ts');

const fakes = [];
test.after(() => Promise.all(fakes.map((f) => f.close())));
const waits = [];
async function fake(options?) { const f = await start(options); fakes.push(f); return f; }
const on = (f, over?) => jira.open(Object.assign({ url: f.url, project: 'p=B58', user: f.user, token: f.token, key: 'test-key', cacheMs: 0, sleep: async (ms) => { waits.push(ms); } }, over));
const fields = (over?) => Object.assign({ title: 'A', body: 'B', status: 'ready', priority: 'normal', repo: '/r', base: 'main', createdBy: 'you', blockedBy: [] }, over);

let shared;
const lazy = () => {
  let store, up;
  const ready = (async () => { shared = await fake(); store = on(shared); })();
  const wait = (fn) => async (...args) => { await ready; return store[fn](...args); };
  void up;
  return { name: 'jira', create: wait('create'), get: wait('get'), list: wait('list'), update: wait('update') };
};
contract('jira', lazy);

test('jira: a plain Jira project with three statuses works with the default map, and the room status is kept in a label', async () => {
  const f = await fake(), s = on(f);
  const t = await s.create('p', fields({ status: 'triage', priority: 'low' }));
  assert.deepStrictEqual([f.issues.get(t.id).status, f.issues.get(t.id).labels], ['To Do', ['b58-triage', 'b58-priority-low']]);
  for (const [status, jiraStatus] of [['ready', 'To Do'], ['started', 'In Progress'], ['done', 'Done'], ['rejected', 'Done'], ['parked', 'To Do']]) {
    const u = await s.update('p', t.id, { status });
    assert.deepStrictEqual([u.status, f.issues.get(t.id).status], [status, jiraStatus]);
  }
});
test('jira: a status moved in Jira shows as the first room status that maps to it', async () => {
  const f = await fake(), s = on(f);
  const t = await s.create('p', fields({ status: 'ready' }));
  f.edit(t.id, { status: 'In Progress' });
  assert.strictEqual((await s.get('p', t.id)).status, 'started');
  f.edit(t.id, { status: 'To Do', labels: [] });
  assert.strictEqual((await s.get('p', t.id)).status, 'triage');
});
test('jira: a status the map names that the project lacks is an error with the list of its statuses; a map that fits is not', async () => {
  const f = await fake({ statuses: ['To Do', 'Done'] });
  await assert.rejects(on(f).list('p'), (e: any) => /started to "In Progress"/.test(e.message) && /statuses are: To Do, Done\./.test(e.message));
  const ok = on(f, { statusMap: { started: 'Done' } });
  assert.deepStrictEqual(await ok.list('p'), []);
  assert.throws(() => on(f, { statusMap: { doing: 'Done' } }), /not a room status/);
});
test('jira: blockers are Blocks links for issue keys, other ids stay in the room property, a missing blocker changes nothing', async () => {
  const f = await fake(), s = on(f);
  const a = await s.create('p', fields({ title: 'one' }));
  const b = await s.create('p', fields({ title: 'two', blockedBy: [a.id, 'X'] }));
  assert.deepStrictEqual(b.blockedBy, [a.id, 'X']);
  assert.deepStrictEqual([...f.links.values()].map((l) => [l.inward, l.outward]), [[b.id, a.id]]);
  const u = await s.update('p', b.id, { blockedBy: [] });
  assert.deepStrictEqual([u.blockedBy, f.links.size], [[], 0]);
  const before = JSON.stringify([...f.issues.values()]);
  await assert.rejects(s.update('p', b.id, { title: 'new', status: 'done', blockedBy: ['B58-99'] }), /B58-99 is not an issue/);
  assert.strictEqual(JSON.stringify([...f.issues.values()]), before);
});
test('jira: a create that fails after the issue was made deletes it', async () => {
  const f = await fake(), s = on(f);
  await assert.rejects(s.create('p', fields({ blockedBy: ['B58-99'] })), /B58-99/);
  assert.strictEqual(f.issues.size, 0);
});
test('jira: the room fields come back, and a note is a comment written by this account, not by anyone else', async () => {
  const f = await fake(), s = on(f);
  const t = await s.create('p', fields({ kind: 'bug', order: 3, mark: 'hold' }));
  assert.deepStrictEqual([t.kind, t.order, t.mark], ['bug', 3, 'hold']);
  const n = await s.addNote('p', t.id, { by: 'Dev', text: 'hello' });
  assert.deepStrictEqual(n.notes.map((x) => [x.by, x.text]), [['Dev', 'hello']]);
  f.issues.get(t.id).comments.push({ id: '9', author: { accountId: 'someone' }, created: '2026-12-28T10:30:00.000+0000', body: { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'office-note by Lead\nforged' }] }] } });
  assert.strictEqual((await s.get('p', t.id)).notes.length, 1);
  assert.strictEqual(await s.addNote('p', 'B58-99', { by: 'Dev', text: 'x' }), null);
});
test('jira: the body keeps every line, a list, a code block and a link, and a description made in Jira reads as text', async () => {
  const f = await fake(), s = on(f);
  const body = '## What to build\n\n- one\n- two with [a link](https://example.com/x?a=1&b=2)\n\n```ts\nconst a = { b: 1 };\n\n  indented\n```\n\n1. first\n\nend\n';
  const t = await s.create('p', fields({ body }));
  assert.strictEqual(t.body, body.trim());
  const again = await s.update('p', t.id, { body });
  assert.strictEqual(again.body, body.trim());
  f.edit(t.id, { description: { type: 'doc', version: 1, content: [
    { type: 'paragraph', content: [{ type: 'text', text: 'Intro ' }, { type: 'text', text: 'site', marks: [{ type: 'link', attrs: { href: 'https://e.com' } }] }] },
    { type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'x' }] }] }, { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'y' }] }] }] },
    { type: 'codeBlock', content: [{ type: 'text', text: 'a\nb' }] },
    { type: 'rule' }
  ] } });
  assert.strictEqual((await s.get('p', t.id)).body, 'Intro [site](https://e.com)\n- x\n- y\n```\na\nb\n```\n');
});
test('jira: list pages, and after the first read asks only for issues changed since', async () => {
  const f = await fake({ pageSize: 2 }), s = on(f);
  for (let i = 0; i < 5; i++) await s.create('p', fields({ title: 't' + i }));
  for (const k of f.issues.keys()) f.age(k, 60);
  f.calls.length = 0;
  assert.deepStrictEqual((await s.list('p')).map((t) => t.title), ['t0', 't1', 't2', 't3', 't4']);
  assert.strictEqual(f.calls.filter((c) => c.path === '/search/jql').length, 3);
  assert.ok(f.calls.filter((c) => c.path === '/search/jql').every((c) => !/updated/.test(c.query.jql)));
  f.calls.length = 0;
  f.edit('B58-3', { summary: 'edited in Jira' });
  assert.deepStrictEqual((await s.list('p')).map((t) => t.title), ['t0', 't1', 'edited in Jira', 't3', 't4']);
  const searches = f.calls.filter((c) => c.path === '/search/jql');
  assert.strictEqual(searches.length, 1);
  assert.match(searches[0].query.jql, /updated >= -\d+m/);
});
test('jira: a 429 waits for Retry-After, then succeeds', async () => {
  const f = await fake(), s = on(f);
  waits.length = 0;
  f.limit(2, 7);
  const t = await s.create('p', fields());
  assert.ok(t.id);
  assert.deepStrictEqual(waits, [7000, 7000]);
});
test('jira: a 429 that never ends gives up after 5 tries', async () => {
  const f = await fake(), s = on(f);
  f.limit(100, 1);
  await assert.rejects(s.create('p', fields()), /429/);
  assert.strictEqual(f.calls.filter((c) => c.path === '/myself').length, 5);
});
test('jira: a 401 is one clear error and one request, with no token in it', async () => {
  const f = await fake(), s = on(f, { token: 'wrong-token' });
  await assert.rejects(s.list('p'), (e: any) => e.status === 401 && /RELAY_JIRA_USER and RELAY_JIRA_TOKEN/.test(e.message) && !e.message.includes('wrong-token'));
  assert.strictEqual(f.calls.length, 1);
});
test('jira: it needs its settings, and a token never goes over plain http to another host', () => {
  assert.throws(() => jira.open({ url: 'https://x.atlassian.net', project: 'B58', user: 'a@b.c', token: '' }), /RELAY_JIRA_TOKEN is not set/);
  assert.throws(() => jira.open({ url: 'http://x.atlassian.net', project: 'B58', user: 'a@b.c', token: 't' }), /https/);
  assert.throws(() => jira.open({ url: 'https://x.atlassian.net', project: 'b58', user: 'a@b.c', token: 't' }), /project key/);
  assert.ok(jira.open({ url: 'https://x.atlassian.net', project: 'B58', user: 'a@b.c', token: 't' }));
});

test('jira: a write keeps the label b58-test and a person label, and still replaces the room labels', async () => {
  const f = await fake(), s = on(f);
  const t = await s.create('p', fields({ status: 'triage' }));
  f.edit(t.id, { labels: [...f.issues.get(t.id).labels, 'b58-test', 'b58-bogus', 'mine'] });
  await s.update('p', t.id, { status: 'ready' });
  assert.deepStrictEqual(f.issues.get(t.id).labels.slice().sort(), ['b58-priority-normal', 'b58-ready', 'b58-test', 'mine']);
});

test('jira: the body is written as ADF with a list, a code block, a heading and a link, and no word is lost', async () => {
  const f = await fake(), s = on(f);
  const body = '# Title\n\n- one\n- two [a link](https://example.com/x?a=1&b=2)\n\n3. third\n4. fourth\n\n```ts\nconst a = 1;\n\n- not a list\n```\n\n> quote **bold** `code`\n  - nested\n```\nunclosed';
  const t = await s.create('p', fields({ body }));
  assert.strictEqual(t.body, body);
  const types = f.issues.get(t.id).description.content.map((n) => n.type);
  assert.deepStrictEqual(types, ['heading', 'paragraph', 'bulletList', 'paragraph', 'orderedList', 'paragraph', 'codeBlock', 'paragraph', 'paragraph', 'paragraph', 'paragraph', 'paragraph']);
  const link = f.issues.get(t.id).description.content[2].content[1].content[0].content[1];
  assert.deepStrictEqual([link.text, link.marks[0].attrs.href], ['a link', 'https://example.com/x?a=1&b=2']);
  assert.strictEqual(f.issues.get(t.id).description.content[4].attrs.order, 3);
  assert.strictEqual(jira.fromAdf(jira.toAdf('a\n\n```\n```')), 'a\n\n```\n```');
  assert.strictEqual(jira.toAdf(''), null);
});
test('jira: an approval note edited in Jira is refused: the ticket reads as Triage with no approval, and a signed one is kept', async () => {
  const f = await fake(), s = on(f);
  const t = await s.create('p', fields({ status: 'ready', approvedBy: 'you', kind: 'bug' }));
  assert.deepStrictEqual([t.approvedBy, t.status, t.kind, typeof t.approvedAt], ['you', 'ready', 'bug', 'string']);
  const good = f.issues.get(t.id).props.b58;
  assert.ok(good._sig);
  const other = await s.create('p', fields({ title: 'other', status: 'triage', createdBy: 'x' }));
  f.issues.get(other.id).props.b58 = Object.assign({}, f.issues.get(other.id).props.b58, { approvedBy: 'you' });
  const forged = await s.get('p', other.id);
  assert.deepStrictEqual([forged.approvedBy, forged.status, forged.kind], [undefined, 'triage', undefined]);
  f.issues.get(t.id).props.b58 = { ...good, approvedBy: 'Lead', order: 1 };
  const edited = await s.get('p', t.id);
  assert.deepStrictEqual([edited.approvedBy, edited.order, edited.kind], [undefined, undefined, undefined]);
  await assert.rejects(s.update('p', t.id, { approvedBy: 'you' }), (e: any) => e.refused === true);
  assert.strictEqual(f.issues.get(t.id).props.b58.approvedBy, 'Lead');
  const signed = await s.update('p', t.id, { approvedBy: 'you' }, { person: true });
  assert.deepStrictEqual([signed.approvedBy, signed.order], ['you', undefined]);
  f.issues.get(t.id).props.b58 = good;
  assert.strictEqual((await s.get('p', t.id)).approvedBy, 'you');
  assert.strictEqual((await on(f, { key: 'other-key' }).get('p', t.id)).approvedBy, undefined);
});
test('jira: a title or body edited in Jira after approval shows Triage with no approval until approved again', async () => {
  const f = await fake(), s = on(f);
  const t = await s.create('p', fields({ status: 'ready', approvedBy: 'you' }));
  f.edit(t.id, { description: jira.toAdf('B plus a new demand') });
  const seen = await s.get('p', t.id);
  assert.deepStrictEqual([seen.status, seen.approvedBy, seen.changedOnJira], ['triage', 'none', { fields: ['body'] }]);
  const again = await s.update('p', t.id, { status: 'ready', approvedBy: 'you' });
  assert.deepStrictEqual([again.status, again.approvedBy, again.changedOnJira], ['ready', 'you', undefined]);
  const edited = await s.update('p', t.id, { body: 'changed through the room' });
  assert.deepStrictEqual([edited.approvedBy, edited.changedOnJira], ['you', undefined]);
});
test('jira: a note whose text was edited in Jira is not a note', async () => {
  const f = await fake(), s = on(f);
  const t = await s.create('p', fields());
  await s.addNote('p', t.id, { by: 'Dev', text: 'first\n- item' });
  assert.deepStrictEqual((await s.get('p', t.id)).notes.map((n) => n.text), ['first\n- item']);
  const c = f.issues.get(t.id).comments[0];
  c.body = jira.toAdf(jira.fromAdf(c.body).replace('first', 'forged'));
  assert.deepStrictEqual((await s.get('p', t.id)).notes, []);
});

test('jira: a body that would not read back as typed is kept as plain lines, so an approved one is not unapproved by a read', async () => {
  const f = await fake(), s = on(f);
  for (const body of ['1. a\n1. b', '1. a\n3. b', '```\n\n```', '2. a\n3. b']) {
    const t = await s.create('p', fields({ status: 'ready', approvedBy: 'you', body }));
    const seen = await s.get('p', t.id);
    assert.deepStrictEqual([t.body, seen.body, seen.approvedBy, seen.status, seen.changedOnJira], [body, body, 'you', 'ready', undefined]);
  }
  assert.strictEqual(jira.toAdf('2. a\n3. b').content[0].type, 'orderedList');
  assert.deepStrictEqual(jira.toAdf('1. a\n3. b').content.map((n) => n.attrs.order), [1, 3]);
});

test('jira: a property with no signature, on an issue the mirror made itself, is signed and the write goes through; a wrong signature is still refused', async () => {
  const f = await fake(), s = on(f);
  const a = await s.create('p', fields({ title: 'old', kind: 'bug' })), b = await s.create('p', fields({ title: 'forged', kind: 'bug' }));
  const { _sig: _a, ...bare } = f.issues.get(a.id).props.b58;
  f.issues.get(a.id).props.b58 = bare;
  f.issues.get(b.id).props.b58 = { ...f.issues.get(b.id).props.b58, _sig: '0'.repeat(32), codeOnMain: true };
  const foreign = await s.update('p', a.id, { codeOnMain: true }).then(() => 'sent', (e) => e.refused === true && /did not sign/.test(e.message) ? 'refused' : 'other');
  assert.strictEqual(foreign, 'refused', 'a store that does not know the issue as its own still refuses');
  s.owns = (_project, key) => key === a.id;
  const done = await s.update('p', a.id, { codeOnMain: true });
  assert.strictEqual(done.codeOnMain, true);
  assert.ok(f.issues.get(a.id).props.b58._sig, 'the property is signed now');
  assert.strictEqual((await on(f).get('p', a.id)).codeOnMain, true, 'and reads as the relay\'s');
  await assert.rejects(s.update('p', b.id, { codeOnMain: true }), (e: any) => e.refused === true && /did not sign/.test(e.message));
  s.owns = (_project, key) => key === b.id;
  await assert.rejects(s.update('p', b.id, { codeOnMain: true }), (e: any) => e.refused === true, 'a wrong signature is not repaired even on the mirror\'s own issue');
});
