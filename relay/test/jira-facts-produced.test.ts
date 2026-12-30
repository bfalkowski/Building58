// The room's own producers of the Jira facts (relay/jira-links.ts reviewsKept, ticket 2258 part 5b) feed the real Jira store against the fake Jira.
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import * as jira from '../ticket-stores/jira.ts';
import { create, reviewsKept } from '../jira-links.ts';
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
