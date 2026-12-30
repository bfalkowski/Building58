// The room's own producers of the Jira facts (relay/jira-links.ts reviewsKept, ticket 2258 part 5b) feed the real Jira store against the fake Jira.
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import * as jira from '../ticket-stores/jira.ts';
import { create, reviewsKept, releasesOf, releaseTick } from '../jira-links.ts';
import { execFileSync } from 'child_process';
import * as plan from '../metrics-plan.ts';
import { start } from './fake-jira.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jira-produced-'));
const fakes: any[] = [];
test.after(() => { fs.rmSync(dir, { recursive: true, force: true }); return Promise.all(fakes.map((f) => f.close())); });
const PR = 'https://github.com/o/r/pull/7';
const FIELDS = [
  { id: 'customfield_1', name: 'Reviewer', custom: true, schema: { type: 'string' } },
  { id: 'customfield_2', name: 'Review rounds', custom: true, schema: { type: 'number' } },
  { id: 'customfield_3', name: 'Tokens used', custom: true, schema: { type: 'number' } },
  { id: 'customfield_6', name: 'Findings fixed', custom: true, schema: { type: 'number' } }
];
const NAMES = { reviewer: 'Reviewer', reviewRounds: 'Review rounds', tokens: 'Tokens used', findingsFixed: 'Findings fixed' };
const review = (n) => '## Findings\n' + Array.from({ length: n }, (_, i) => (i + 1) + '. blocking: finding ' + (i + 1)).join('\n');

test('the reviewer, rounds, findings fixed and tokens of a ticket reach its Jira fields, and a fact not known is not written', async () => {
  const f = await start({ project: 'B58', issueTypes: ['Task'], fields: FIELDS });
  fakes.push(f);
  const store = jira.open({ url: f.url, project: 'p=B58', user: f.user, token: f.token, key: 'k', cacheMs: 0, fieldNames: NAMES });
  const t = await store.create('p', { title: 'A', body: 'B', status: 'started', priority: 'normal', repo: '/r', base: 'main', createdBy: 'you', blockedBy: [] });
  const links = create({ sink: store, file: path.join(dir, 'links.json'), log: () => {} });
  const kept = reviewsKept();
  const spend = plan.blank();
  plan.noteSpend(spend, 'dev-session', 'dev', t.id, 1000, { input: 10, cacheWrite: 20, cacheRead: 30, output: 40 }, 1);
  const task: any = { id: 'x', ticket: t.id, ticketAt: 'a', state: 'in_review', pr: PR, history: [{ type: 'moved', to: 'changes_requested' }, { type: 'moved', to: 'in_review' }, { type: 'moved', to: 'changes_requested' }] };

  await links.observe('p', task, { state: 'OPEN', facts: kept.factsOf(task, plan.tokensOf(spend, t.id)) });
  assert.deepStrictEqual(f.issues.get(t.id).custom, { customfield_2: 2, customfield_3: 100 }, 'no review yet: no reviewer, no findings');

  kept.note(PR, { kind: 'fix', commit: 'c1', body: review(2) }, 'Rae');
  kept.note(PR, { kind: 'fix', commit: 'c1', body: review(2) }, 'Rae');
  kept.note(PR, { kind: 'fix', commit: 'c2', body: review(1) }, 'Rae');
  kept.note(PR, { kind: 'merge', commit: 'c3', body: review(3) }, 'Sol');
  await links.observe('p', task, { state: 'OPEN', facts: kept.factsOf(task, plan.tokensOf(spend, t.id)) });
  assert.deepStrictEqual(f.issues.get(t.id).custom, { customfield_1: 'Sol', customfield_2: 2, customfield_3: 100, customfield_6: 3 });
  assert.strictEqual(f.issues.get(t.id).links.length, 1);
  assert.deepStrictEqual(kept.factsOf({ pr: PR.replace('7', '8'), history: [] }, 0), {}, 'a PR the room never saw gives no fact');
});

test('the tag of a release reaches the fix version of the tickets merged since the tag before it, and a ticket merged after it gets none', async () => {
  const repo = fs.mkdtempSync(path.join(dir, 'repo-'));
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'tag.gpgsign=false', '-c', 'commit.gpgsign=false', ...args], { cwd: repo, encoding: 'utf8' });
  git('init', '-q');
  const commit = (subject: string) => git('commit', '-q', '--allow-empty', '-m', subject);
  commit('Merge pull request #5 from o/old'); git('tag', 'v0.1.0');
  commit('Merge pull request #7 from o/new'); commit('Fix a thing (#9)'); git('tag', 'v0.2.0');
  commit('Merge pull request #11 from o/later');
  const all = await releasesOf(async (args) => git(...args));
  assert.deepStrictEqual(all.map((r) => ({ version: r.version, prs: r.prs.sort() })), [{ version: '0.2.0', prs: [7, 9] }, { version: '0.1.0', prs: [5] }]);
  assert.deepStrictEqual(await releasesOf(async () => ''), [], 'no tag, no release');

  const f = await start({ project: 'B58', issueTypes: ['Task'], fields: FIELDS, versions: ['0.1.0', '0.2.0'] });
  fakes.push(f);
  const store = jira.open({ url: f.url, project: 'p=B58', user: f.user, token: f.token, key: 'k', cacheMs: 0, fieldNames: NAMES });
  const links = create({ sink: store, file: path.join(dir, 'links2.json'), log: () => {} });
  const kept = reviewsKept();
  const ticket = { title: 'A', body: 'B', status: 'started', priority: 'normal', repo: '/r', base: 'main', createdBy: 'you', blockedBy: [] };
  const inside = await store.create('p', ticket), after = await store.create('p', ticket), old = await store.create('p', ticket);
  for (const r of all) kept.release('/r', r.version, r.prs);
  for (const [t, n] of [[inside, 7], [after, 11], [old, 5]] as const) {
    const task: any = { id: 'x' + n, ticket: t.id, ticketAt: 'a', state: 'done', pr: 'https://github.com/o/r/pull/' + n, history: [], repo: '/r' };
    await links.observe('p', task, { state: 'MERGED', facts: kept.factsOf(task) });
  }
  assert.deepStrictEqual(kept.factsOf({ pr: 'https://github.com/o/r/pull/7', repo: '/other', history: [] }), {}, 'another repo with the same PR number');
  assert.deepStrictEqual(f.issues.get(inside.id).fixVersions, ['0.2.0']);
  assert.deepStrictEqual(f.issues.get(after.id).fixVersions, [], 'merged after the tag');
  assert.deepStrictEqual(f.issues.get(old.id).fixVersions, ['0.1.0'], 'an earlier release keeps its version');

  const g = await start({ project: 'B58', issueTypes: ['Task'], fields: FIELDS, versions: ['0.1.0', '0.2.0'] });
  fakes.push(g);
  const wired = jira.open({ url: g.url, project: 'p=B58', user: g.user, token: g.token, key: 'k', cacheMs: 0, fieldNames: NAMES });
  const sent = create({ sink: wired, file: path.join(dir, 'links3.json'), log: () => {} });
  const reviews = reviewsKept();
  const a = await wired.create('p', ticket), b = await wired.create('p', ticket), c = await wired.create('p', ticket);
  const rows: any[] = [
    { id: 'a', ticket: a.id, ticketAt: 'a', state: 'done', pr: 'https://github.com/o/r/pull/7', repo, history: [] },
    { id: 'b', ticket: b.id, ticketAt: 'a', state: 'done', pr: 'https://github.com/o/r/pull/11', repo, history: [] },
    { id: 'c', ticket: c.id, ticketAt: 'a', state: 'in_review', pr: 'https://github.com/o/r/pull/9', repo, history: [] }
  ];
  const tick = releaseTick({ channels: () => ['p'], tasksOf: () => rows, git: async (r, args) => (r === repo ? git(...args) : ''), merged: () => true, reviews, link: (channel, task) => sent.observe(channel, task, { state: 'MERGED', facts: reviews.factsOf(task) }) });
  await tick();
  assert.deepStrictEqual(g.issues.get(a.id).fixVersions, ['0.2.0']);
  assert.deepStrictEqual(g.issues.get(b.id).fixVersions, [], 'merged after the tag');
  assert.deepStrictEqual(g.issues.get(c.id).fixVersions, [], 'not done yet');
});
