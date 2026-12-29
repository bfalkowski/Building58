// The room's comments on a Jira ticket (relay/jira-comments.ts), with the real Jira store and its write queue against the fake Jira (relay/test/fake-jira.ts).
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import { create } from '../jira-comments.ts';
import { wrap } from '../jira-outbox.ts';
import { fakeClock } from './fake-clock.ts';
import { start } from './fake-jira.ts';
import * as jira from '../ticket-stores/jira.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-jira-comments-'));
const fakes: any[] = [];
test.after(() => { fs.rmSync(dir, { recursive: true, force: true }); return Promise.all(fakes.map((f) => f.close())); });
let n = 0;
const PR = 'https://github.com/o/r/pull/7';

async function room() {
  const f = await start({ project: 'B58' });
  fakes.push(f);
  const state = { down: false };
  const flaky = (async (url, init) => { if (state.down) throw new Error('connect ECONNREFUSED'); return fetch(url, init); }) as typeof fetch;
  const inner = jira.open({ url: f.url, project: 'p=B58', user: f.user, token: f.token, key: 'k', cacheMs: 0, fetch: flaky });
  const clock = fakeClock();
  const store = wrap(inner, { clock, file: path.join(dir, 'outbox-' + n + '.json'), env: {} });
  const made = await store.create('p', { title: 'A', body: 'b', status: 'started', priority: 'normal', repo: '/r', base: 'main', createdBy: 'you', blockedBy: [] });
  await store.list('p');
  const comments = create({ store, file: path.join(dir, 'comments-' + n++ + '.json'), log: () => {} });
  const task: any = { id: 't1', ticket: made.id, ticketAt: 'x', state: 'building', pr: null };
  const texts = () => (f.issues.get(made.id).comments as any[]).map((c) => JSON.stringify(c.body));
  return { f, state, store, comments, task, texts, clock };
}

test('a start, a PR and a merge give three comments, and a repeat of each gives no second one', async () => {
  const { comments, task, texts } = await room();
  await comments.observe('p', task, 'created');
  task.pr = PR;
  await comments.observe('p', task, 'pr');
  await comments.observe('p', task, 'pr');
  assert.strictEqual(texts().length, 2, 'a repeated PR link is not commented twice');
  task.state = 'done';
  await comments.observe('p', task, 'state', true);
  assert.strictEqual(texts().length, 3);
  assert.match(texts()[0], /Started/);
  assert.match(texts()[1], /PR opened\. PR: https:\/\/github\.com\/o\/r\/pull\/7/);
  assert.match(texts()[2], /Merged/);
  await comments.observe('p', task, 'state', true);
  await comments.observe('p', task, 'state', true);
  assert.strictEqual(texts().length, 3, 'a repeated state is not commented twice');
});

test('a state that comes back is commented again, and building, queued and a task with no ticket give none', async () => {
  const { comments, task, texts } = await room();
  task.state = 'in_review';
  await comments.observe('p', task, 'state');
  task.state = 'changes_requested';
  await comments.observe('p', task, 'state');
  task.state = 'in_review';
  await comments.observe('p', task, 'state');
  task.state = 'waiting_on_you';
  await comments.observe('p', task, 'state');
  assert.strictEqual(texts().length, 4);
  for (const s of ['building', 'queued']) { task.state = s; await comments.observe('p', task, 'state'); }
  await comments.observe('p', { state: 'done' }, 'state');
  assert.strictEqual(texts().length, 4);
});

test('Jira down: the comment is queued and the call returns; it is sent when Jira is back, once', async () => {
  const { store, state, comments, task, texts, clock } = await room();
  state.down = true;
  await comments.observe('p', task, 'created');
  await store.idle();
  assert.strictEqual(store.length(), 1, 'the comment waits in the write queue');
  assert.strictEqual(texts().length, 0);
  await comments.observe('p', task, 'created');
  assert.strictEqual(store.length(), 1, 'the repeat is not queued');
  state.down = false;
  clock.advance(60000);
  await store.drained();
  assert.strictEqual(texts().length, 1);
  assert.match(texts()[0], /Started/);
});

test('a comment the store refuses is logged, does not throw, and the state is tried again at the next event', async () => {
  const logs: string[] = [];
  let fail = true;
  const store = { addNote: async () => { if (fail) throw new Error('Jira said no'); return {}; } };
  const comments = create({ store, file: path.join(dir, 'refused.json'), log: (t) => logs.push(t) });
  const task = { ticket: 'B58-1', state: 'building' };
  await comments.observe('p', task, 'created');
  assert.strictEqual(logs.length, 1);
  fail = false;
  await comments.observe('p', task, 'created');
  assert.strictEqual(logs.length, 1);
});
