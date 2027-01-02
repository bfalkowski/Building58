// A new Jira issue is put on the board when the project's board has Backlog or Sprints on (ticket 2505, part 9): the start check reads the features, the store places the issue.
// The fake Jira (relay/test/fake-jira.ts) has the board. Tests the start check (relay/jira-start.ts) and create (relay/ticket-stores/jira.ts).
import { createRequire } from 'node:module';
import test from 'node:test';
import assert from 'node:assert';
import { check } from '../jira-start.ts';
import { start } from './fake-jira.ts';
const require = createRequire(import.meta.url);
const jira = require('../ticket-stores/jira.ts');

const fakes: any[] = [];
test.after(() => Promise.all(fakes.map((f) => f.close())));
async function fake(options?) { const f = await start(options); fakes.push(f); return f; }
const via = (f) => ((url, init) => fetch(String(url).replace('https://acme.atlassian.net', f.url), init)) as typeof fetch;
const env = (f) => ({ RELAY_JIRA_URL: 'https://acme.atlassian.net', RELAY_JIRA_PROJECT: 'ABC', RELAY_JIRA_USER: f.user, RELAY_JIRA_TOKEN: f.token });
const on = (f, board?) => jira.open({ url: f.url, project: 'p=ABC', user: f.user, token: f.token, key: 'k', cacheMs: 0, board: board || null });
const fields = () => ({ title: 'A', body: 'B', status: 'ready', priority: 'normal', repo: '/r', base: 'main', createdBy: 'you', blockedBy: [] });
const agile = (f) => f.calls.filter((c) => c.path.startsWith('/rest/agile/'));

test('the start check says Backlog or Sprints is on and hands the board on; with both off it says nothing', async () => {
  const on2 = await fake({ project: 'ABC', board: { backlog: true, sprints: true } });
  const both: any = await check(env(on2), via(on2));
  assert.match(both.note, /The board of ABC has Backlog and Sprints on, so the room puts each new issue on the board/);
  assert.deepStrictEqual(both.board, { id: 7, sprints: true });
  const off = await fake({ project: 'ABC', board: {} });
  const none: any = await check(env(off), via(off));
  assert.ok(!/board/i.test(none.note || ''));
  assert.strictEqual(none.board, undefined);
  const noBoard = await fake({ project: 'ABC' });
  assert.strictEqual(((await check(env(noBoard), via(noBoard))) as any).board, undefined);
});

test('with Backlog on a new issue is moved to the board; with Sprints and an active sprint it goes into the sprint; with no active sprint to the first column', async () => {
  const back = await fake({ project: 'ABC', board: { backlog: true } });
  const t = await on(back, { id: 7, sprints: false }).create('p', fields());
  assert.strictEqual(back.issues.get(t.id).onBoard, true);
  assert.strictEqual(back.issues.get(t.id).sprint, null);
  const sprint = await fake({ project: 'ABC', board: { sprints: true } });
  const s = await on(sprint, { id: 7, sprints: true }).create('p', fields());
  assert.strictEqual(sprint.issues.get(s.id).sprint, 3);
  const none = await fake({ project: 'ABC', board: { sprints: true, backlog: true, activeSprint: false } });
  const n = await on(none, { id: 7, sprints: true }).create('p', fields());
  assert.deepStrictEqual([none.issues.get(n.id).onBoard, none.issues.get(n.id).sprint], [true, null]);
});

test('with the feature off the store sends no request to the agile API', async () => {
  const f = await fake({ project: 'ABC', board: { backlog: true } });
  const t = await on(f).create('p', fields());
  assert.deepStrictEqual(agile(f), []);
  assert.strictEqual(f.issues.get(t.id).onBoard, false, 'the fake hides it, as Jira does, so the request really is what puts it on the board');
});

test('a refused board write is logged and the ticket is still created', async () => {
  const f = await fake({ project: 'ABC', board: { backlog: true, refuseBoard: true } });
  const lines: string[] = [];
  const was = console.error;
  console.error = (m) => { lines.push(String(m)); };
  let t;
  try { t = await on(f, { id: 7, sprints: false }).create('p', fields()); } finally { console.error = was; }
  assert.ok(f.issues.has(t.id), 'the issue stays');
  assert.strictEqual(t.status, 'ready');
  assert.ok(lines.some((l) => /Jira did not put ABC-1 on the board: .*403/.test(l)), lines.join('|'));
});

test('a Jira that fails the board write (503) does not roll the ticket back either', async () => {
  const f = await fake({ project: 'ABC', board: { backlog: true, refuseBoard: 503 } });
  const lines: string[] = [];
  const was = console.error;
  console.error = (m) => { lines.push(String(m)); };
  let t;
  try { t = await on(f, { id: 7, sprints: false }).create('p', fields()); } finally { console.error = was; }
  assert.ok(f.issues.has(t.id));
  assert.ok(lines.some((l) => /did not put ABC-1 on the board: .*503/.test(l)), lines.join('|'));
});
