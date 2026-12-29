// The Jira board shows who works on a ticket and where it is in the room's flow (ticket 2256), with the fake Jira (relay/test/fake-jira.ts).
import { createRequire } from 'node:module';
import test from 'node:test';
import assert from 'node:assert';
import { resolve, lackingLine, slug, workerLabel, missing } from '../jira-columns.ts';
import { stageOf, workerOf, changeOf } from '../jira-board.ts';
import { create as comments } from '../jira-comments.ts';
const require = createRequire(import.meta.url);
const jira = require('../ticket-stores/jira.ts');
const { start } = require('./fake-jira.ts');

const fakes: any[] = [];
test.after(() => Promise.all(fakes.map((f) => f.close())));
async function fake(options?) { const f = await start(options); fakes.push(f); return f; }
const on = (f, over?) => jira.open(Object.assign({ url: f.url, project: 'p=B58', user: f.user, token: f.token, key: 'test-key', cacheMs: 0, sleep: async () => {} }, over));
const fields = (over?) => Object.assign({ title: 'A', body: 'B', status: 'ready', priority: 'normal', repo: '/r', base: 'main', createdBy: 'you', blockedBy: [] }, over);
const devLabels = (f, id) => f.issues.get(id).labels.filter((l) => l.startsWith('b58-dev-'));

test('a started ticket gets the label of its Dev, another Dev replaces it, done removes it, and a Ready ticket has none', async () => {
  const f = await fake(), s = on(f);
  const ready = await s.create('p', fields());
  const t = await s.create('p', fields({ title: 'B' }));
  await s.update('p', t.id, { status: 'started', stage: 'building', worker: 'Ada Lovelace' });
  assert.deepStrictEqual(devLabels(f, t.id), ['b58-dev-ada-lovelace']);
  assert.deepStrictEqual(devLabels(f, ready.id), []);
  await s.update('p', t.id, { stage: 'building', worker: 'Grace' });
  assert.deepStrictEqual(devLabels(f, t.id), ['b58-dev-grace'], 'the label is replaced, not added');
  assert.ok(f.issues.get(t.id).labels.includes('b58-started'));
  await s.update('p', t.id, { status: 'done', stage: null, worker: null });
  assert.deepStrictEqual(devLabels(f, t.id), []);
  assert.ok(f.issues.get(t.id).labels.includes('b58-done'));
  assert.deepStrictEqual(devLabels(f, ready.id), []);
});

test('a worker on a ticket that is not started shows no label', async () => {
  const f = await fake(), s = on(f);
  const t = await s.create('p', fields());
  await s.update('p', t.id, { worker: 'Ada' });
  assert.deepStrictEqual(devLabels(f, t.id), []);
});

test('a project with a status In review gets it for a ticket in review; one without gets In Progress and the label', async () => {
  const withIt = await fake({ statuses: ['To Do', 'In Progress', 'In review', 'Needs you', 'Done'] });
  const without = await fake();
  for (const [f, want] of [[withIt, 'In review'], [without, 'In Progress']] as const) {
    const s = on(f);
    const t = await s.create('p', fields());
    await s.update('p', t.id, { status: 'started', stage: 'building', worker: 'Ada' });
    assert.strictEqual(f.issues.get(t.id).status, 'In Progress');
    await s.update('p', t.id, { stage: 'in_review', worker: 'Rex' });
    assert.strictEqual(f.issues.get(t.id).status, want);
    assert.ok(f.issues.get(t.id).labels.includes('b58-started'));
    assert.deepStrictEqual(devLabels(f, t.id), ['b58-dev-rex']);
    const back = await s.get('p', t.id);
    assert.deepStrictEqual([back.status, back.stage, back.worker], ['started', 'in_review', 'Rex']);
  }
  const s = on(withIt);
  const t = await s.create('p', fields());
  await s.update('p', t.id, { status: 'started', stage: 'needs_you' });
  assert.strictEqual(withIt.issues.get(t.id).status, 'Needs you');
  await s.update('p', t.id, { status: 'done', stage: null, worker: null });
  assert.strictEqual(withIt.issues.get(t.id).status, 'Done');
});

test('a Jira status the room does not own for its state still reads as started', async () => {
  const f = await fake({ statuses: ['To Do', 'In Progress', 'Building', 'Done'] }), s = on(f);
  const t = await s.create('p', fields());
  await s.update('p', t.id, { status: 'started', stage: 'building' });
  assert.strictEqual(f.issues.get(t.id).status, 'Building');
  f.edit(t.id, { labels: [] });
  assert.strictEqual((await s.get('p', t.id)).status, 'started');
});

test('the Agent field is filled for a started ticket and cleared when it is done; with no setting nothing is written to it', async () => {
  const field = { id: 'customfield_10042', name: 'Agent', custom: true, schema: { type: 'string' } };
  const f = await fake({ fields: [field] }), s = on(f, { agentField: 'Agent' });
  const t = await s.create('p', fields());
  await s.update('p', t.id, { status: 'started', stage: 'building', worker: 'Ada' });
  assert.strictEqual(f.issues.get(t.id).custom.customfield_10042, 'Ada');
  await s.update('p', t.id, { worker: 'Grace' });
  assert.strictEqual(f.issues.get(t.id).custom.customfield_10042, 'Grace');
  await s.update('p', t.id, { status: 'done', stage: null, worker: null });
  assert.ok(!('customfield_10042' in f.issues.get(t.id).custom));
  const g = await fake({ fields: [field] }), plain = on(g);
  const u = await plain.create('p', fields());
  await plain.update('p', u.id, { status: 'started', worker: 'Ada' });
  assert.deepStrictEqual(g.issues.get(u.id).custom, {});
  const h = await fake({ fields: [] }), none = on(h, { agentField: 'Agent' });
  const v = await none.create('p', fields());
  await none.update('p', v.id, { status: 'started', worker: 'Ada' });
  assert.deepStrictEqual(devLabels(h, v.id), ['b58-dev-ada'], 'a project with no such field still works');
});

test('the columns: a project status named like a room state is used, the rest fall back, and an explicit map wins', () => {
  const lean = resolve({}, ['To Do', 'In Progress', 'Done']);
  assert.deepStrictEqual([lean.base.triage, lean.base.done, lean.stage.in_review, lean.stage.needs_you], ['To Do', 'Done', 'In Progress', 'In Progress']);
  assert.deepStrictEqual(lean.lacking, ['triage', 'ready', 'building', 'in_review', 'needs_you', 'rejected', 'parked']);
  const rich = resolve({}, ['To Do', 'In Progress', 'in review', 'Triage', 'Rejected', 'Done']);
  assert.deepStrictEqual([rich.base.triage, rich.base.rejected, rich.stage.in_review], ['Triage', 'Rejected', 'in review']);
  assert.ok(!rich.lacking.includes('in_review') && rich.lacking.includes('ready'));
  assert.strictEqual(resolve({ in_review: 'Reading' }, ['Reading']).stage.in_review, 'Reading');
  assert.deepStrictEqual(missing({ in_review: 'Reading' }, ['To Do', 'In Progress', 'Done']), ['in_review to "Reading"']);
  assert.deepStrictEqual(missing({}, ['To Do', 'In Progress', 'Done']), []);
});

test('the start check line names what the project lacks, and is none when it lacks nothing', () => {
  const line = lackingLine(resolve({}, ['To Do', 'In Progress', 'Done']).lacking) as string;
  assert.match(line, /no status for Triage, Ready, Building, In review, Needs you, Rejected, Parked\./);
  assert.ok(!/\n/.test(line));
  assert.strictEqual(lackingLine([]), null);
});

test('a label holds the name only as letters, digits, - and _', () => {
  assert.strictEqual(workerLabel('Ada Lovelace'), 'b58-dev-ada-lovelace');
  assert.strictEqual(workerLabel('  ***  '), null);
  assert.strictEqual(workerLabel(''), null);
  assert.strictEqual(slug('x'.repeat(80)).length, 40);
  assert.strictEqual(slug('Ünï; drop table'), 'n-drop-table');
});

test('the stage and the worker come from the task and the sessions: the reviewer while a review runs, the Dev otherwise, none when done', () => {
  const terms = [{ id: 't1', who: 'Ada' }, { id: 't2', who: 'Rex', role: 'reviewer', reviewOf: 'https://github.com/a/b/pull/1' }, { id: 't3', who: 'Old', exited: true }];
  const task = { state: 'building', pr: 'https://github.com/a/b/pull/1', owner: { terminal: 't1' } };
  assert.deepStrictEqual(changeOf(task, terms), { stage: 'building', worker: 'Ada' });
  assert.deepStrictEqual(changeOf({ ...task, state: 'in_review' }, terms), { stage: 'in_review', worker: 'Rex' });
  assert.deepStrictEqual(changeOf({ ...task, state: 'in_review', pr: 'https://github.com/a/b/pull/2' }, terms), { stage: 'in_review', worker: 'Ada' });
  assert.strictEqual(stageOf({ state: 'waiting_on_you' }), 'needs_you');
  assert.deepStrictEqual(changeOf({ ...task, state: 'done' }, terms), { stage: null, worker: null });
  assert.strictEqual(workerOf({ ...task, owner: { terminal: 't3' } }, terms), null, 'a session that ended has no name on the board');
});

test('the progress comment carries the name of the session, and no comment says more than the name and the state', async () => {
  const notes: any[] = [];
  const store = { addNote: async (_c, _t, n) => { notes.push(n.text); } };
  const c = comments({ store, file: require('node:path').join(require('node:os').tmpdir(), 'jb-' + process.pid + '.json'), who: () => 'Ada' });
  await c.observe('p', { ticket: 'B58-1', ticketAt: 'x', state: 'in_review' }, 'state');
  await c.observe('p', { ticket: 'B58-1', ticketAt: 'x', state: 'done', pr: null }, 'state');
  assert.deepStrictEqual(notes, ['In review. By: Ada.', 'Done.']);
});
