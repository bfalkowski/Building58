// Priority, resolution, components and the room's own fields reach Jira (relay/jira-facts.ts, ticket 2258 part 5), in both modes, with the real Jira store against the fake Jira.
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import * as memory from './memory-store.ts';
import * as mirrors from '../ticket-mirror.ts';
import * as jira from '../ticket-stores/jira.ts';
import { resolutionFor, componentsOf, namesOf, factValue, priorityOf } from '../jira-facts.ts';
import { check } from '../jira-start.ts';
import { start } from './fake-jira.ts';
import { fakeClock } from './fake-clock.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jira-facts-'));
const fakes: any[] = [];
test.after(() => { fs.rmSync(dir, { recursive: true, force: true }); return Promise.all(fakes.map((f) => f.close())); });
let n = 0;
const fields = (over?) => ({ title: 'A', body: 'B', status: 'ready', priority: 'normal', repo: '/r', base: 'main', createdBy: 'you', blockedBy: [], ...over });
const PR = 'https://github.com/o/r/pull/7';
const FIELDS = [
  { id: 'customfield_1', name: 'Reviewer', custom: true, schema: { type: 'string' } },
  { id: 'customfield_2', name: 'Review rounds', custom: true, schema: { type: 'number' } },
  { id: 'customfield_3', name: 'Tokens used', custom: true, schema: { type: 'number' } },
  { id: 'customfield_4', name: 'PR link', custom: true, schema: { type: 'string' } },
  { id: 'customfield_5', name: 'Merge commit', custom: true, schema: { type: 'string' } },
  { id: 'customfield_6', name: 'Findings fixed', custom: true, schema: { type: 'number' } }
];
const NAMES = { reviewer: 'Reviewer', reviewRounds: 'Review rounds', tokens: 'Tokens used', prLink: 'PR link', mergeCommit: 'Merge commit' };

async function rig(mode, o?, names?) {
  const f = await start({ project: 'B58', issueTypes: ['Task'], fields: FIELDS, components: ['relay', 'docs', 'Other'], versions: ['0.9.0'], ...o });
  fakes.push(f);
  const inner = jira.open({ url: f.url, project: 'p=B58', user: f.user, token: f.token, key: 'k', cacheMs: 0, fieldNames: names === undefined ? NAMES : names });
  if (mode === 'store') return { f, store: inner, link: (id, l) => inner.putLink('p', id, l), settle: async () => {}, key: (id) => id };
  const room: any = memory.open();
  const mirror = mirrors.attach(room, inner, { file: path.join(dir, 'm-' + n++ + '.json'), clock: fakeClock(), retryMs: 5, maxRetryMs: 10 });
  return { f, store: room, link: async (id, l) => { mirror.link('p', id, l); }, settle: () => mirror.idle(), key: (id) => mirror.mirrorId('p', id) };
}

test('the resolution, the components, the names and the values follow their rules, and refuse what does not fit', () => {
  assert.strictEqual(resolutionFor({ status: 'done' }), 'Done');
  assert.strictEqual(resolutionFor({ status: 'rejected', closedAs: 'replaced' }), 'Duplicate');
  assert.strictEqual(resolutionFor({ status: 'rejected', closedAs: 'closed' }), "Won't Do");
  assert.strictEqual(resolutionFor({ status: 'rejected' }), "Won't Do");
  assert.strictEqual(resolutionFor({ status: 'started' }), null);
  assert.deepStrictEqual(componentsOf(['docs/a.md', 'relay/x.ts', 'relay/y.ts', 'deploy/z']), ['relay', 'docs', 'deploy']);
  assert.deepStrictEqual(componentsOf(['README.md', 'docs', 'test/relay/x.ts', 'node_modules/office/a']), []);
  assert.deepStrictEqual(componentsOf('relay/x'), []);
  assert.strictEqual(priorityOf('high'), 'High');
  assert.strictEqual(priorityOf('normal'), 'Medium');
  assert.strictEqual(priorityOf('nonsense'), 'Medium');
  assert.deepStrictEqual(namesOf({ RELAY_JIRA_FIELD_PR_LINK: 'PR link', RELAY_JIRA_FIELD_REVIEW_ROUNDS: '  ', RELAY_JIRA_AGENT_FIELD: 'Agent' }), { prLink: 'PR link', agent: 'Agent' });
  assert.strictEqual(factValue('tokens', 1200, { type: 'number' }), 1200);
  assert.strictEqual(factValue('tokens', -1, { type: 'number' }), undefined);
  assert.strictEqual(factValue('tokens', 'many', { type: 'number' }), undefined);
  assert.strictEqual(factValue('reviewer', 'Rae', { type: 'number' }), undefined);
  assert.strictEqual(factValue('reviewer', '', { type: 'string' }), undefined);
  const leak = 'gh' + 'p_' + 'abcdefghijklmnopqrstuvwxyz0123456789';
  assert.strictEqual(factValue('reviewer', 'Rae\nBo ' + leak, { type: 'string' })!.toString().includes(leak.slice(0, 16)), false);
});

for (const mode of ['store', 'mirror']) {
  test(mode + ': priority is set in Jira, and set again when it changes, and a project with no such priority gets none', async () => {
    const r = await rig(mode);
    const t = await r.store.create('p', fields({ priority: 'high' }));
    await r.settle();
    const issue = r.f.issues.get(r.key(t.id));
    assert.strictEqual(issue.priority, 'High');
    await r.store.update('p', t.id, { priority: 'low' });
    await r.settle();
    assert.strictEqual(issue.priority, 'Low');
    const bare = await rig(mode, { priorities: ['Urgent'] });
    const u = await bare.store.create('p', fields({ priority: 'high' }));
    await bare.settle();
    assert.strictEqual(bare.f.issues.get(bare.key(u.id)).priority, null);
    assert.ok(bare.f.issues.get(bare.key(u.id)).labels.includes('b58-priority-high'), 'the label stays');
  });

  test(mode + ': the resolution is Done, Duplicate or Won\'t Do at the end, and none where the project lacks it', async () => {
    const r = await rig(mode, { statuses: ['To Do', 'In Progress', 'Done'], resolutions: ['Done', 'Duplicate', "Won't Do"] });
    const a = await r.store.create('p', fields());
    const b = await r.store.create('p', fields({ title: 'B' }));
    const c = await r.store.create('p', fields({ title: 'C' }));
    await r.store.update('p', a.id, { status: 'done' });
    await r.store.update('p', b.id, { status: 'rejected', closedAs: 'closed' });
    await r.store.update('p', c.id, { status: 'rejected', closedAs: 'replaced', closedFor: [a.id] });
    await r.settle();
    assert.strictEqual(r.f.issues.get(r.key(a.id)).resolution, 'Done');
    assert.strictEqual(r.f.issues.get(r.key(b.id)).resolution, "Won't Do");
    assert.strictEqual(r.f.issues.get(r.key(c.id)).resolution, 'Duplicate');
    const old = await rig(mode);
    const d = await old.store.create('p', fields());
    await old.store.update('p', d.id, { status: 'rejected', closedAs: 'closed' });
    await old.settle();
    assert.strictEqual(old.f.issues.get(old.key(d.id)).resolution, null);
    assert.strictEqual(old.f.issues.get(old.key(d.id)).status, 'Done', 'it still moves');
  });

  test(mode + ': a PR link fills the fields that have a setting, skips an empty one and an unnamed one, and the components follow the changed folders', async () => {
    const r = await rig(mode);
    const t = await r.store.create('p', fields());
    await r.settle();
    await r.link(t.id, { url: PR, title: 'PR', status: 'merged', mergeCommit: 'abc1234', files: ['relay/a.ts', 'docs/b.md', 'office/c.js', 'README.md'], facts: { reviewer: 'Rae', reviewRounds: 2, tokens: 5000, findingsFixed: 3, fixVersion: '0.9.0' } });
    await r.settle();
    const issue = r.f.issues.get(r.key(t.id));
    assert.deepStrictEqual(issue.custom, { customfield_1: 'Rae', customfield_2: 2, customfield_3: 5000, customfield_4: PR, customfield_5: 'abc1234' });
    assert.strictEqual('customfield_6' in issue.custom, false, 'findings fixed has no setting');
    assert.deepStrictEqual(issue.components, ['relay', 'docs'], 'office is not a component of this project');
    assert.deepStrictEqual(issue.fixVersions, ['0.9.0']);
    const empty = await rig(mode);
    const e = await empty.store.create('p', fields());
    await empty.settle();
    await empty.link(e.id, { url: PR, status: 'open', facts: { reviewer: '', reviewRounds: 0 } });
    await empty.settle();
    assert.deepStrictEqual(empty.f.issues.get(empty.key(e.id)).custom, { customfield_2: 0, customfield_4: PR });
    assert.deepStrictEqual(empty.f.issues.get(empty.key(e.id)).components, []);
    const none = await rig(mode, {}, {});
    const g = await none.store.create('p', fields());
    await none.settle();
    await none.link(g.id, { url: PR, status: 'open', facts: { reviewer: 'Rae' } });
    await none.settle();
    assert.deepStrictEqual(none.f.issues.get(none.key(g.id)).custom, {}, 'no setting, no field');
  });

  test(mode + ': a field Jira refuses does not stop the others or the link', async () => {
    const r = await rig(mode, { refuseFields: ['customfield_1'] });
    const t = await r.store.create('p', fields());
    await r.settle();
    await r.link(t.id, { url: PR, status: 'open', files: ['relay/a.ts'], facts: { reviewer: 'Rae', tokens: 9 } });
    await r.settle();
    const issue = r.f.issues.get(r.key(t.id));
    assert.deepStrictEqual(issue.custom, { customfield_3: 9, customfield_4: PR });
    assert.deepStrictEqual(issue.components, ['relay']);
    assert.strictEqual(issue.links.length, 1);
  });
}

test('the start check says in one line what the project lacks of this', async () => {
  const f = await start({ project: 'B58', fields: FIELDS.slice(0, 1), priorities: ['High'], resolutions: ['Done'], components: ['relay'] });
  fakes.push(f);
  const env = { RELAY_JIRA_URL: 'https://x.atlassian.net', RELAY_JIRA_PROJECT: 'B58', RELAY_JIRA_USER: f.user, RELAY_JIRA_TOKEN: f.token, RELAY_JIRA_FIELD_REVIEWER: 'Reviewer', RELAY_JIRA_FIELD_TOKENS: 'Tokens used' };
  const doFetch = ((u, init) => fetch(String(u).replace('https://x.atlassian.net', f.url), init)) as typeof fetch;
  const got: any = await check(env, doFetch);
  assert.ok(got.ok);
  assert.match(got.note, /resolution Won't Do/);
  assert.match(got.note, /component office, shared, docs, deploy/);
  assert.match(got.note, /field Tokens used/);
  assert.match(got.note, /date field Start date, time tracking/);
  assert.doesNotMatch(got.note, /field Reviewer/);
  assert.doesNotMatch(got.note, /priority High/);
  const full = await start({ project: 'B58', timeTracking: true, fields: [...FIELDS.slice(0, 1), { id: 'customfield_9', name: 'Start date', custom: true, schema: { type: 'date' } }], resolutions: ['Done', "Won't Do"], components: ['relay', 'office', 'shared', 'docs', 'deploy'] });
  fakes.push(full);
  const ok: any = await check({ ...env, RELAY_JIRA_FIELD_TOKENS: '' }, ((u, init) => fetch(String(u).replace('https://x.atlassian.net', full.url), init)) as typeof fetch);
  assert.doesNotMatch(String(ok.note), /no priority|no .*component|no .*field/);
});

test('a person\'s components and priority in Jira are kept, and a field of the wrong type is skipped', async () => {
  const r = await rig('store', { fields: [{ id: 'customfield_9', name: 'Tokens used', custom: true, schema: { type: 'string' } }, FIELDS[0]] });
  const t = await r.store.create('p', fields({ priority: 'high' }));
  const issue = r.f.issues.get(t.id);
  issue.components = ['Other'];
  issue.priority = 'Highest';
  await r.store.update('p', t.id, { body: 'changed' });
  assert.strictEqual(issue.priority, 'Highest', 'the room does not undo a priority a person set in Jira');
  await r.store.update('p', t.id, { priority: 'low' });
  assert.strictEqual(issue.priority, 'Low', 'but a change in the room goes to Jira');
  await r.link(t.id, { url: PR, status: 'open', files: ['relay/a.ts'], facts: { reviewer: 'Rae', tokens: 5 } });
  assert.deepStrictEqual(issue.components, ['Other', 'relay']);
  assert.deepStrictEqual(issue.custom, { customfield_1: 'Rae' }, 'a text field for a number fact gets nothing');
});
