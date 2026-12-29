import { createRequire } from 'node:module';
import test from 'node:test';
import assert from 'node:assert';
import { typeFor, lackingTypes, typesLine } from '../jira-types.ts';
const require = createRequire(import.meta.url);
const jira = require('../ticket-stores/jira.ts');
const { start } = require('./fake-jira.ts');
const { check } = require('../jira-start.ts');

const fakes: any[] = [];
test.after(() => Promise.all(fakes.map((f) => f.close())));
const fake = async (o?) => { const f = await start(o); fakes.push(f); return f; };
const on = (f, over?) => jira.open(Object.assign({ url: f.url, project: 'p=B58', user: f.user, token: f.token, key: 'k', cacheMs: 0, sleep: async () => {} }, over));
const fields = (over?) => Object.assign({ title: 'A', body: 'B', status: 'ready', priority: 'normal', repo: '/r', base: 'main', createdBy: 'you', blockedBy: [] }, over);
const ALL = ['Task', 'Bug', 'Story', 'Epic', 'Incident'];

test('typeFor maps each kind to its type when the project has it, and to the default when it does not', () => {
  const s = { fallback: 'Task' };
  const cases: [any, string][] = [[{ kind: 'bug' }, 'Bug'], [{ kind: 'feature' }, 'Story'], [{ kind: 'docs' }, 'Task'], [{ kind: 'tests' }, 'Task'], [{ kind: 'other' }, 'Task'], [{ mark: 'container', kind: 'feature' }, 'Epic']];
  for (const [t, want] of cases) assert.strictEqual(typeFor(t, ALL, s).type, want);
  for (const [t] of cases) assert.strictEqual(typeFor(t, ['Task'], s).type, 'Task', 'a project with only Task gets the default');
  assert.strictEqual(typeFor({ kind: 'bug' }, ['bug'], s).type, 'bug', 'the project\'s own spelling');
  assert.strictEqual(typeFor({ kind: 'bug' }, [], { fallback: 'Chore' }).type, 'Chore', 'types not read: the default');
});

test('a jam gets the type its setting names when the project has it, else a label, else the default', () => {
  assert.deepStrictEqual(typeFor({ kind: 'jam' }, ALL, { fallback: 'Task', jam: 'Incident' }), { type: 'Incident' });
  assert.deepStrictEqual(typeFor({ kind: 'jam' }, ['Task'], { fallback: 'Task', jam: 'room jam' }), { type: 'Task', label: 'room-jam' });
  assert.deepStrictEqual(typeFor({ kind: 'jam' }, ALL, { fallback: 'Task' }), { type: 'Task' });
  assert.deepStrictEqual(typeFor({ kind: 'bug' }, ['Task'], { fallback: 'Task', jam: 'room-jam' }), { type: 'Task' }, 'a bug never gets the jam label');
});

test('the store files each kind with its type; a project without the type gets the default; the jam label stays', async () => {
  const full = await fake({ project: 'B58', issueTypes: ALL }), lean = await fake({ project: 'B58' });
  const a = on(full, { jamType: 'Incident' }), b = on(lean, { jamType: 'room-jam' });
  for (const [kind, extra, want, wantLean] of [['bug', {}, 'Bug', 'Task'], ['feature', {}, 'Story', 'Task'], ['docs', {}, 'Task', 'Task'], ['tests', {}, 'Task', 'Task'], ['jam', {}, 'Incident', 'Task'], ['feature', { mark: 'container' }, 'Epic', 'Task']] as any[]) {
    const x = await a.create('p', fields({ kind, ...extra })), y = await b.create('p', fields({ kind, ...extra }));
    assert.strictEqual(full.issues.get(x.id).type, want, kind + ' with the type');
    assert.strictEqual(lean.issues.get(y.id).type, wantLean, kind + ' without it');
    assert.strictEqual(lean.issues.get(y.id).labels.includes('room-jam'), kind === 'jam', kind + ' label');
  }
  const jam = (await b.list('p')).find((t) => t.kind === 'jam');
  await b.update('p', jam.id, { priority: 'high' });
  assert.ok(lean.issues.get(jam.id).labels.includes('room-jam'), 'a later write keeps the label');
});

test('the start check names the types the project lacks and still passes', async () => {
  const env = (f) => ({ RELAY_JIRA_URL: 'https://x.atlassian.net', RELAY_JIRA_PROJECT: 'ABC', RELAY_JIRA_USER: f.user, RELAY_JIRA_TOKEN: f.token });
  const via = (f) => (u, init) => fetch(String(u).replace('https://x.atlassian.net', f.url), init);
  const lean = await fake({ project: 'ABC', issueTypes: ['Task', 'Bug'] }), full = await fake({ project: 'ABC', issueTypes: ALL });
  const note = ((await check(env(lean), via(lean))) as any).note;
  assert.match(note, /no issue type Story, Epic\./);
  assert.ok(!/issue type/.test(((await check(env(full), via(full))) as any).note || ''));
  assert.strictEqual(typesLine([], 'Task'), null);
  assert.deepStrictEqual(lackingTypes(['Bug']), ['Story', 'Epic']);
});

test('a create that Jira refuses for its type is filed again with the default type, and leaves one issue', async () => {
  const f = await fake({ project: 'B58', issueTypes: ALL, refuseTypes: ['Epic'] });
  const s = on(f);
  const t = await s.create('p', fields({ mark: 'container' }));
  assert.strictEqual(f.issues.get(t.id).type, 'Task');
  const bug = await s.create('p', fields({ kind: 'bug' }));
  assert.strictEqual(f.issues.get(bug.id).type, 'Bug', 'a type Jira takes is not changed');
  assert.strictEqual(f.issues.size, 2);
});
