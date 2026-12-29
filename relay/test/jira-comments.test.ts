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

const REVIEW = [
  'Review of abc1234', 'Verdict: merge', '',
  '- Fix now: tidy the name.', '',
  'Criteria:', '1. Met: a PR with evidence gives one comment', '2. Not met: the CI line is missing', ''
].join('\n');

test('a PR with an Evidence section gives one evidence comment, and one with none says no evidence was given', async () => {
  const { comments, task, texts } = await room();
  task.pr = PR;
  const body = '## Summary\nx\n\n## Evidence\nRan bun run test: 12 pass.\nBlast radius: the comments file.\n\n## Notes\nnot this';
  await comments.evidence('p', task, { body, head: 'aaa' });
  await comments.evidence('p', task, { body, head: 'aaa' });
  assert.strictEqual(texts().length, 1, 'the same head gives no second comment');
  assert.match(texts()[0], /Ran bun run test: 12 pass/);
  assert.doesNotMatch(texts()[0], /not this|Summary/);
  await comments.evidence('p', task, { body: '## Summary\nonly this', head: 'bbb' });
  assert.strictEqual(texts().length, 2, 'a new head gives a new comment');
  assert.match(texts()[1], /none was given/);
  assert.match(texts()[1], new RegExp(PR));
});

test('long evidence is cut with the PR link for the rest, and a key in it is scrubbed', async () => {
  const { comments, task, texts } = await room();
  task.pr = PR;
  await comments.evidence('p', task, { body: '## Evidence\ntoken=abcd1234efgh5678\n' + 'word '.repeat(1000), head: 'ccc' });
  assert.doesNotMatch(texts()[0], /abcd1234efgh5678/);
  assert.match(texts()[0], /The rest is in the PR/);
  assert.ok(texts()[0].length < 2200);
});

test('a merge verdict gives one comment with each criterion and its answer, and the same review gives no second one', async () => {
  const { comments, task, texts } = await room();
  const url = PR + '#issuecomment-5';
  await comments.review('p', task, { url, kind: 'merge', body: REVIEW });
  await comments.review('p', task, { url, kind: 'merge', body: REVIEW });
  assert.strictEqual(texts().length, 1);
  assert.match(texts()[0], /verdict: merge/);
  assert.match(texts()[0], /Blocking findings: 0\. Fix-now findings: 1/);
  assert.match(texts()[0], /met: a PR with evidence gives one comment/);
  assert.match(texts()[0], /not met: the CI line is missing/);
  assert.match(texts()[0], /issuecomment-5/);
});

test('the CI line names the checks, says all were green, and gives the run link, once for a PR', async () => {
  const { comments, task, texts } = await room();
  task.pr = PR;
  const checks = [{ name: 'pipeline', conclusion: 'SUCCESS' }, { name: 'test controls', conclusion: 'SKIPPED' }];
  await comments.ci('p', task, { checks, url: 'https://github.com/o/r/actions/runs/9' });
  await comments.ci('p', task, { checks, url: 'https://github.com/o/r/actions/runs/9' });
  assert.strictEqual(texts().length, 1);
  assert.match(texts()[0], /2 checks ran \(pipeline, test controls\), all green/);
  assert.match(texts()[0], /runs\/9/);
  const red = await room();
  red.task.pr = PR;
  await red.comments.ci('p', red.task, { checks: [{ name: 'pipeline', conclusion: 'FAILURE' }], url: null });
  assert.match(red.texts()[0], /not all green: pipeline/);
});

test('a store that refuses an evidence comment is logged, and the next comment still goes', async () => {
  const logged: string[] = [];
  let refuse = true;
  const sent: string[] = [];
  const store = { addNote: async (_c, _id, note) => { if (refuse) throw new Error('refused'); sent.push(note.text); } };
  const comments = create({ store, file: path.join(dir, 'refuse.json'), log: (t) => logged.push(t) });
  const task: any = { ticket: 'B58-1', ticketAt: 'x', pr: PR, state: 'building' };
  await comments.evidence('p', task, { body: '## Evidence\nok', head: 'a' });
  assert.match(logged[0], /Could not comment on B58-1/);
  refuse = false;
  await comments.review('p', task, { url: PR + '#issuecomment-1', kind: 'fix', body: REVIEW });
  await comments.evidence('p', task, { body: '## Evidence\nok', head: 'a' });
  assert.strictEqual(sent.length, 2, 'the refused comment is tried again, and the review went');
});
