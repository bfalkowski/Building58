// The PR of a ticket as a remote link on its Jira issue (relay/jira-links.ts, ticket 2258 part 1), in both modes, with the real Jira store against the fake Jira.
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import * as memory from './memory-store.ts';
import * as mirrors from '../ticket-mirror.ts';
import * as jira from '../ticket-stores/jira.ts';
import { create, linkOf } from '../jira-links.ts';
import { wrap } from '../jira-outbox.ts';
import { start } from './fake-jira.ts';
import { fakeClock } from './fake-clock.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jira-links-'));
const fakes: any[] = [];
test.after(() => { fs.rmSync(dir, { recursive: true, force: true }); return Promise.all(fakes.map((f) => f.close())); });
let n = 0;
const PR = 'https://github.com/o/r/pull/7';
const fields = () => ({ title: 'A', body: 'B', status: 'started', priority: 'normal', repo: '/r', base: 'main', createdBy: 'you', blockedBy: [] });
const SHA = 'a'.repeat(40);

async function storeMode() {
  const f = await start({ project: 'B58' });
  fakes.push(f);
  const inner = jira.open({ url: f.url, project: 'p=B58', user: f.user, token: f.token, key: 'k', cacheMs: 0 });
  const store = wrap(inner, { clock: fakeClock(), file: path.join(dir, 'outbox-' + n++ + '.json'), env: {} });
  const made = await store.create('p', fields());
  await store.list('p');
  const links = create({ sink: store, file: path.join(dir, 'links-' + n++ + '.json'), log: () => {} });
  return { f, links, key: made.id, settle: () => store.idle(), made };
}
async function mirrorMode() {
  const f = await start({ project: 'B58' });
  fakes.push(f);
  const mirrorStore = jira.open({ url: f.url, project: 'p=B58', user: f.user, token: f.token, key: 'k', cacheMs: 0 });
  const room: any = memory.open();
  const mirror = mirrors.attach(room, mirrorStore, { file: path.join(dir, 'm-' + n++ + '.json'), clock: fakeClock(), retryMs: 5, maxRetryMs: 10 });
  const made = await room.create('p', fields());
  await mirror.idle();
  const links = create({ sink: { putLink: async (c, id, l) => { mirror.link(c, id, l); } }, file: path.join(dir, 'links-' + n++ + '.json'), log: () => {} });
  return { f, links, key: made.id, settle: () => mirror.idle(), made, jiraKey: mirror.mirrorId('p', made.id) };
}

for (const [mode, rig] of [['store', storeMode], ['mirror', mirrorMode]] as const) {
  test(mode + ': a PR opened gives one remote link, a merge updates its status, and a second update makes no second link', async () => {
    const r: any = await rig();
    const jiraKey = r.jiraKey || r.key;
    const task: any = { id: 't', ticket: r.key, ticketAt: 'x', state: 'building', pr: PR };
    const all = () => r.f.issues.get(jiraKey).links as any[];
    await r.links.observe('p', task, { title: 'Fix the thing', state: 'OPEN', branch: 'task/fix' });
    await r.links.observe('p', task, { title: 'Fix the thing', state: 'OPEN', branch: 'task/fix' });
    await r.settle();
    assert.strictEqual(all().length, 1);
    assert.strictEqual(all()[0].object.url, PR);
    assert.strictEqual(all()[0].object.title, 'Fix the thing');
    assert.strictEqual(all()[0].object.icon.title, 'GitHub');
    assert.strictEqual(all()[0].object.status.icon.title, 'open');
    assert.strictEqual(all()[0].object.status.resolved, false);
    assert.match(all()[0].object.summary, /branch task\/fix/);
    task.state = 'done';
    await r.links.observe('p', task, { title: 'Fix the thing', state: 'MERGED', branch: 'task/fix', mergeCommit: { oid: SHA } });
    await r.links.observe('p', task, { title: 'Fix the thing', state: 'MERGED', branch: 'task/fix', mergeCommit: { oid: SHA } });
    await r.settle();
    assert.strictEqual(all().length, 1, 'still one link');
    assert.strictEqual(all()[0].object.status.icon.title, 'merged');
    assert.strictEqual(all()[0].object.status.resolved, true);
    assert.match(all()[0].object.summary, new RegExp('merge commit ' + SHA));
  });
}

test('a link is kept after a restart: a new observer with the same file sends nothing again', async () => {
  const r: any = await storeMode();
  const file = path.join(dir, 'restart.json');
  const task: any = { id: 't', ticket: r.key, ticketAt: 'x', state: 'building', pr: PR };
  const sent: any[] = [];
  const sink = { putLink: async (_c, _id, l) => { sent.push(l); } };
  await create({ sink, file, log: () => {} }).observe('p', task, { state: 'OPEN' });
  await create({ sink, file, log: () => {} }).observe('p', task, { state: 'OPEN' });
  assert.strictEqual(sent.length, 1);
});

test('the title and branch are cleaned and scrubbed, and a task with no PR, no ticket or a PR that is not on GitHub gives nothing', async () => {
  const sent: any[] = [];
  const l = create({ sink: { putLink: async (_c, _i, x) => { sent.push(x); } }, file: path.join(dir, 'clean.json'), log: () => {} });
  await l.observe('p', { ticket: 'B58-1', pr: PR, state: 'building' }, { title: 'Hi\nthere token=abcd1234efgh5678', branch: 'a\tb' });
  assert.doesNotMatch(sent[0].title, /abcd1234efgh5678|\n/);
  assert.doesNotMatch(sent[0].branch, /\t/);
  await l.observe('p', { ticket: 'B58-1', pr: null }, {});
  await l.observe('p', { pr: PR }, {});
  await l.observe('p', { ticket: 'B58-2', pr: 'https://evil.example/o/r/pull/1' }, {});
  assert.strictEqual(sent.length, 1);
  assert.strictEqual(linkOf({ pr: PR, state: 'done' }, { merged: true }).status, 'merged');
  assert.strictEqual(linkOf({ pr: PR, state: 'done' }, {}).status, 'closed');
  assert.strictEqual(linkOf({ pr: PR, state: 'building' }, {}).status, 'open');
  assert.strictEqual(linkOf({ pr: PR, state: 'building' }, { mergeCommit: 'zzz' }).mergeCommit, undefined);
  assert.strictEqual(linkOf({ pr: PR, state: 'building' }, {}).title, 'PR 7');
});

test('a link Jira refuses is logged and does not stop the queue: the next comment still goes', async () => {
  const r: any = await mirrorMode();
  const lines: string[] = [];
  const bad = create({ sink: { putLink: async () => { throw new Error('Jira said 400'); } }, file: path.join(dir, 'bad.json'), log: (x) => lines.push(x) });
  const task: any = { ticket: r.key, ticketAt: 'x', state: 'building', pr: PR };
  await bad.observe('p', task, { state: 'OPEN' });
  assert.strictEqual(lines.length, 1);
  await bad.observe('p', task, { state: 'OPEN' });
  assert.strictEqual(lines.length, 2, 'the failed link is tried again at the next event');
});

test('the store refuses a link that is not a GitHub PR and sends nothing', async () => {
  const r: any = await storeMode();
  await assert.rejects(() => r.settle().then(() => (r as any).made && jira.open({ url: r.f.url, project: 'p=B58', user: r.f.user, token: r.f.token, key: 'k', cacheMs: 0 }).putLink('p', r.key, { url: 'https://evil.example/x' })), /not a GitHub PR/);
  assert.strictEqual(r.f.issues.get(r.key).links.length, 0);
});

test('linkOf carries the changed files and the facts cleaned, and drops a fact that is not a count or a name', () => {
  const task = { pr: PR, ticket: 'B58-1' };
  const got: any = linkOf(task, { state: 'OPEN', files: ['relay/a.ts', '', 'docs/b.md'], facts: { reviewer: 'Rae\nBo', tokens: 12, reviewRounds: -1, findingsFixed: 'x' } });
  assert.deepStrictEqual(got.files, ['relay/a.ts', 'docs/b.md']);
  assert.deepStrictEqual(got.facts, { reviewer: 'Rae Bo', tokens: 12 });
  assert.strictEqual('files' in (linkOf(task, { state: 'OPEN' }) as any), false);
});
