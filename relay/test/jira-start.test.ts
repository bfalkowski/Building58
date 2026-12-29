// The Jira start check (relay/jira-start.ts): one line for the first thing wrong, none for good settings. The fake Jira
// (relay/test/fake-jira.ts) listens on this computer; a fetch hands the https address of the settings to it.
import test from 'node:test';
import assert from 'node:assert';
import { check, isJira } from '../jira-start.ts';
import { start } from './fake-jira.ts';

const fakes: any[] = [];
test.after(() => Promise.all(fakes.map((f) => f.close())));
async function fake(options?) { const f = await start(options); fakes.push(f); return f; }
const via = (f) => ((url, init) => fetch(String(url).replace('https://acme.atlassian.net', f.url), init)) as typeof fetch;
const env = (f, over?) => ({ RELAY_JIRA_URL: 'https://acme.atlassian.net', RELAY_JIRA_PROJECT: 'ABC', RELAY_JIRA_USER: f.user, RELAY_JIRA_TOKEN: f.token, ...over });
const oneLine = (r) => { assert.ok('error' in r, JSON.stringify(r)); assert.ok(!/\n/.test(r.error)); return r.error; };

test('good settings pass; a wrong project key stops the start with one clear line', async () => {
  const f = await fake({ project: 'ABC' });
  const good: any = await check(env(f), via(f));
  assert.strictEqual(good.ok, true);
  const line = oneLine(await check(env(f, { RELAY_JIRA_PROJECT: 'NOPE' }), via(f)));
  assert.match(line, /^RELAY_JIRA_PROJECT NOPE is not a project of acme\.atlassian\.net/);
  assert.ok(!line.includes(f.token));
});

test('a wrong login, an address that does not answer and a bad setting each give one line without the token', async () => {
  const f = await fake({ project: 'ABC' });
  assert.match(oneLine(await check(env(f, { RELAY_JIRA_TOKEN: 'wrong-token' }), via(f))), /refused the login of me@example\.com \(401\)/);
  const down = (async () => { throw new Error('connect ECONNREFUSED ' + f.token); }) as typeof fetch;
  const line = oneLine(await check(env(f), down));
  assert.match(line, /^Jira at acme\.atlassian\.net did not answer/);
  assert.strictEqual((await check(env(f), down) as any).down, true, 'an outage is not a wrong setting');
  assert.strictEqual((await check(env(f, { RELAY_JIRA_PROJECT: 'NOPE' }), via(f)) as any).down, undefined);
  assert.ok(!line.includes(f.token));
  assert.match(oneLine(await check(env(f, { RELAY_JIRA_URL: 'http://acme.atlassian.net' }), via(f))), /^RELAY_JIRA_URL must be an https address/);
});

test('a status map that names a status the project lacks gives the line with the project statuses; a map that fits passes', async () => {
  const f = await fake({ project: 'ABC', statuses: ['To Do', 'Done'] });
  const line = oneLine(await check(env(f), via(f)));
  assert.match(line, /started to "In Progress"/);
  assert.match(line, /The project has: To Do, Done\./);
  assert.strictEqual(((await check(env(f, { RELAY_JIRA_STATUS_MAP: '{"started":"done"}' }), via(f))) as any).ok, true);
  assert.match(oneLine(await check(env(f, { RELAY_JIRA_STATUS_MAP: '{"doing":"Done"}' }), via(f))), /doing is not a room status/);
  assert.match(oneLine(await check(env(f, { RELAY_JIRA_STATUS_MAP: 'nope' }), via(f))), /is not JSON/);
});

test('a project that lacks the room\'s columns passes with one note that names them; one that has them all has no note', async () => {
  const lean = await fake({ project: 'ABC' });
  const note = ((await check(env(lean), via(lean))) as any).note;
  assert.match(note, /no status for Triage, Ready, Building, In review, Needs you, Rejected, Parked\./);
  assert.match(note, /no issue type Bug, Story, Epic\. /);
  assert.match(note, /date field Start date, time tracking, so the room leaves each out/);
  assert.ok(!/\n/.test(note));
  const full = await fake({ project: 'ABC', timeTracking: true, fields: [{ id: 'customfield_9', name: 'Start date', custom: true, schema: { type: 'date' } }], issueTypes: ['Task', 'Bug', 'Story', 'Epic'], resolutions: ['Done', 'Duplicate', "Won't Do"], components: ['relay', 'office', 'shared', 'docs', 'deploy'], statuses: ['To Do', 'In Progress', 'Triage', 'Ready', 'Building', 'In review', 'Needs you', 'Done', 'Rejected', 'Parked'] });
  const got: any = await check(env(full), via(full));
  assert.deepStrictEqual(got, { ok: true });
  const some = await fake({ project: 'ABC', statuses: ['To Do', 'In Progress', 'In review', 'Done'] });
  assert.ok(!/In review/.test(((await check(env(some), via(some))) as any).note), 'a status the project has is not listed as lacking');
});

test('the note names the missing permission to attach files, and only when Jira says it is missing', async () => {
  for (const [refuseAttachments, named] of [[true, true], [false, false]] as const) {
    const f = await fake({ project: 'ABC', refuseAttachments });
    const got: any = await check(env(f), via(f));
    assert.strictEqual(got.ok, true);
    assert.strictEqual(/permission to attach files/.test(got.note || ''), named);
  }
});

test('isJira knows the word and the path of the store, and no other', () => {
  for (const s of ['jira', 'relay/ticket-stores/jira.ts', '/x/relay/ticket-stores/jira.js']) assert.ok(isJira(s), s);
  for (const s of ['', 'local', 'relay/ticket-stores/github.ts', 'other/jira.ts', undefined]) assert.ok(!isJira(s), String(s));
});
