// The record audit (relay/jira-audit.ts) on the fake Jira: a complete record passes, and a record that misses a part is named.
import test from 'node:test';
import assert from 'node:assert';
import { audit, run, health, missingParts, doubles, doublesOf } from '../jira-audit.ts';
import { toAdf } from '../ticket-stores/jira.ts';
import { evidenceLine, reviewLine, ciLine } from '../jira-comments.ts';
import { start } from './fake-jira.ts';

const fakes: any[] = [];
test.after(() => Promise.all(fakes.map((f) => f.close())));
const NOW = Date.parse('2026-12-28T12:00:00Z');
const FIELDS = [{ id: 'customfield_10', name: 'Start date', custom: true, schema: { type: 'date' } }, { id: 'customfield_11', name: 'Agent', custom: true, schema: { type: 'string' } }];
async function fake(options?) { const f = await start({ project: 'ABC', fields: FIELDS, timeTracking: true, ...options }); fakes.push(f); return f; }
const via = (f) => ((url, init) => fetch(String(url).replace('https://acme.atlassian.net', f.url), init)) as typeof fetch;
const env = (f, over?) => ({ RELAY_JIRA_URL: 'https://acme.atlassian.net', RELAY_JIRA_PROJECT: 'ABC', RELAY_JIRA_USER: f.user, RELAY_JIRA_TOKEN: f.token, RELAY_JIRA_AGENT_FIELD: 'Agent', ...over });
const auth = (f) => 'Basic ' + Buffer.from(f.user + ':' + f.token).toString('base64');
async function send(f, method, path, body) {
  const r = await fetch(f.url + '/rest/api/3' + path, { method, headers: { authorization: auth(f), 'content-type': 'application/json' }, body: JSON.stringify(body) });
  assert.ok(r.ok, method + ' ' + path + ' ' + r.status);
  const text = await r.text();
  return text ? JSON.parse(text) : {};
}
const note = (f, key, text) => send(f, 'POST', '/issue/' + key + '/comment', { body: toAdf('office-note by the relay\nsig ' + 'a'.repeat(32) + '\n' + text) });
const PR = 'https://github.com/o/r/pull/7';
const BODY = '## Evidence\nbun run test: 12 passed\n';

async function finished(f, title, skip: string[] = []) {
  const { key } = await send(f, 'POST', '/issue', { fields: { project: { key: 'ABC' }, issuetype: { name: 'Task' }, summary: title, labels: ['b58-done'] } });
  if (!skip.includes('PR link')) await send(f, 'POST', '/issue/' + key + '/remotelink', { globalId: 'g' + PR, object: { url: PR, title: 'PR' } });
  if (!skip.includes('evidence')) await note(f, key, evidenceLine(BODY, PR));
  if (!skip.includes('review verdict')) await note(f, key, reviewLine({ kind: 'merge', body: 'Verdict: merge', url: PR + '#r1' }));
  if (!skip.includes('CI line')) await note(f, key, ciLine([{ name: 'pipeline', conclusion: 'SUCCESS' }], null));
  if (!skip.includes('agent')) await send(f, 'PUT', '/issue/' + key, { fields: { customfield_11: 'Theo' } });
  if (!skip.includes('times')) await send(f, 'PUT', '/issue/' + key, { fields: { customfield_10: '2026-12-28' } });
  return key;
}

test('a complete record passes and one missing its PR link is named', async () => {
  const f = await fake();
  const good = await finished(f, 'Complete one');
  const bad = await finished(f, 'No link', ['PR link']);
  const r = await audit(10, { env: env(f), doFetch: via(f), now: () => NOW });
  const by = Object.fromEntries(r.results.map((x) => [x.key, x.missing]));
  assert.deepStrictEqual(by[good], []);
  assert.deepStrictEqual(by[bad], ['PR link']);
  assert.strictEqual(r.complete, 1);
});

test('each other part is named alone; a note that says no evidence was given is missing evidence', async () => {
  const f = await fake();
  const seen: Record<string, string> = {};
  for (const part of ['review verdict', 'CI line', 'agent', 'times']) seen[part] = await finished(f, 'No ' + part, [part]);
  const none = await finished(f, 'No evidence', ['evidence']);
  await note(f, none, evidenceLine('no section here', PR));
  const r = await audit(10, { env: env(f), doFetch: via(f), now: () => NOW });
  const by = Object.fromEntries(r.results.map((x) => [x.key, x.missing]));
  for (const [part, key] of Object.entries(seen)) assert.deepStrictEqual(by[key], [part]);
  assert.deepStrictEqual(by[none], ['evidence']);
});

test('a comment a person typed does not count, and an issue not finished is not read', async () => {
  const f = await fake();
  const key = await finished(f, 'Faked', ['CI line']);
  await send(f, 'POST', '/issue/' + key + '/comment', { body: toAdf('CI at the merge: all green.') });
  await send(f, 'POST', '/issue', { fields: { project: { key: 'ABC' }, issuetype: { name: 'Task' }, summary: 'Open one', labels: ['b58-started'] } });
  const r = await audit(10, { env: env(f), doFetch: via(f), now: () => NOW });
  assert.strictEqual(r.results.length, 1);
  assert.deepStrictEqual(r.results[0].missing, ['CI line']);
});

test('the command prints one line for each ticket and exits 0 when all are complete, 1 when not, 2 on bad use', async () => {
  const f = await fake();
  await finished(f, 'Complete one');
  const lines: string[] = [];
  assert.strictEqual(await run(['5'], { env: env(f), doFetch: via(f), now: () => NOW }, (l) => lines.push(l)), 0);
  assert.match(lines[0], /^ABC-1 {2}complete {2}Complete one$/);
  assert.match(lines[1], /^Checked 1 finished ticket: 1 complete \(100%\)\.$/);
  await finished(f, 'No link', ['PR link']);
  lines.length = 0;
  assert.strictEqual(await run([], { env: env(f), doFetch: via(f), now: () => NOW }, (l) => lines.push(l)), 1);
  assert.ok(lines.some((l) => /^ABC-2 {2}missing: PR link/.test(l)));
  assert.match(lines[lines.length - 1], /1 complete \(50%\)/);
  for (const bad of [['0'], ['101'], ['x'], ['1', '2']]) assert.strictEqual(await run(bad, { env: env(f), doFetch: via(f) }, () => {}), 2);
});

test('a project with no Start date field and no time tracking does not audit times, and says so', async () => {
  const f = await fake({ fields: [], timeTracking: false });
  const { key } = await send(f, 'POST', '/issue', { fields: { project: { key: 'ABC' }, issuetype: { name: 'Task' }, summary: 'Bare', labels: ['b58-done'] } });
  const r = await audit(5, { env: env(f), doFetch: via(f), now: () => NOW });
  assert.ok(!r.results[0].missing.includes('times'), key);
  assert.match(r.unaudited || '', /no Start date field and no time tracking/);
});

test('Jira that refuses the login is one line with no token, exit 2', async () => {
  const f = await fake();
  const errors: string[] = [];
  const was = console.error;
  console.error = (m) => errors.push(String(m));
  try { assert.strictEqual(await run([], { env: env(f, { RELAY_JIRA_TOKEN: 'wrong-token-value' }), doFetch: via(f) }, () => {}), 2); } finally { console.error = was; }
  assert.match(errors[0], /^jira-audit: Jira at acme\.atlassian\.net answered 401/);
  assert.ok(!errors[0].includes('wrong-token-value') && !errors[0].includes(f.user));
});

test('missingParts reads a worklog as times when the project has no Start date field', () => {
  const issue = { key: 'ABC-1', fields: { labels: ['b58-dev-Theo'], comment: { comments: [] } } };
  assert.ok(missingParts(issue, [], [], { startId: null, agentId: null, prLinkId: null, timeOn: true }).includes('times'));
  assert.ok(!missingParts(issue, [], [{ id: '1' }], { startId: null, agentId: null, prLinkId: null, timeOn: true }).includes('times'));
  assert.ok(!missingParts(issue, [], [], { startId: null, agentId: null, prLinkId: null, timeOn: true }).includes('agent'));
});

test('Health: the share of complete records over the last 7 days; null while Jira is not in use', async () => {
  const f = await fake();
  await finished(f, 'Complete one');
  await finished(f, 'No link', ['PR link']);
  const quiet = health({ env: env(f), doFetch: via(f), now: () => NOW });
  assert.strictEqual(quiet.view(), null);
  const h = health({ env: env(f, { RELAY_TICKET_STORE: 'jira' }), doFetch: via(f), now: () => NOW });
  assert.strictEqual(h.view(), null, 'the first look starts the pass and has no answer yet');
  await h.refresh();
  const v = h.view();
  assert.deepStrictEqual({ checked: v.checked, complete: v.complete, share: v.share, days: v.days, error: v.error }, { checked: 2, complete: 1, share: 50, days: 7, error: null });
  f.age('ABC-1', 60 * 24 * 8);
  f.age('ABC-2', 60 * 24 * 8);
  await h.refresh();
  assert.strictEqual(h.view().checked, 0, 'a ticket older than 7 days is not counted');
  const down = health({ env: env(f, { RELAY_TICKET_MIRROR: 'jira', RELAY_JIRA_TOKEN: 'wrong' }), doFetch: via(f), now: () => NOW });
  down.view();
  await down.refresh();
  assert.match(down.view().error, /answered 401/);
});

async function open(f, summary, text) {
  const { key } = await send(f, 'POST', '/issue', { fields: { project: { key: 'ABC' }, issuetype: { name: 'Task' }, summary, description: text === null ? undefined : toAdf(text) } });
  return key;
}

test('two issues that hold one room ticket are both named, and one issue for each ticket names none', async () => {
  const f = await fake();
  const a = await open(f, 'Same ticket', 'Do the thing.\n');
  await open(f, 'Other title', 'Do the thing.');
  await open(f, 'Same ticket', 'A different body.');
  const b = await open(f, 'Same ticket', 'Do  the thing.');
  assert.deepStrictEqual(await doubles({ env: env(f), doFetch: via(f) }), [[a, b]]);
  const lines: string[] = [];
  assert.strictEqual(await run(['doubles'], { env: env(f), doFetch: via(f) }, (l) => lines.push(l)), 1);
  assert.strictEqual(lines[0], 'double  ' + a + ', ' + b);
  const g = await fake();
  await open(g, 'One', 'Body');
  await open(g, 'Two', 'Body');
  assert.deepStrictEqual(await doubles({ env: env(g), doFetch: via(g) }), []);
  assert.strictEqual(await run(['doubles'], { env: env(g), doFetch: via(g) }, () => {}), 0);
});

test('doublesOf: issues with no body double only each other', () => {
  assert.deepStrictEqual(doublesOf([{ key: 'A-2', fields: { summary: 'T' } }, { key: 'A-10', fields: { summary: 'T' } }, { key: 'A-3', fields: { summary: 'T', description: toAdf('x') } }]), [['A-2', 'A-10']]);
});
