import { createRequire } from 'node:module';
import test from 'node:test';
import assert from 'node:assert';
const require = createRequire(import.meta.url);
const jira = require('../ticket-stores/jira.ts');
const { rehearse, reader } = require('../jira-rehearsal.ts');
const { start } = require('./fake-jira.ts');

const fakes = [];
test.after(() => Promise.all(fakes.map((f) => f.close())));

async function setup(stall?: string, stranger?: boolean) {
  const f = await start();
  fakes.push(f);
  const store = jira.open({ url: f.url, project: 'p=B58', user: f.user, token: f.token, cacheMs: 0, sleep: async () => {} });
  const map: Record<string, string> = {};
  let id = 0;
  const room: any = {
    file: async (title) => { const t = await store.create('p', { title, body: 'b', status: 'triage', priority: 'normal', repo: '/r', base: 'main', createdBy: 'you', blockedBy: [] }); map['T-' + ++id] = t.id; return { id: 'T-' + id }; },
    approve: async (tid) => { await store.update('p', map[tid], { status: 'ready', approvedBy: 'you' }); },
    get: async (tid) => store.get('p', map[tid])
  };
  const steps = { 'Autopilot to start the ticket': 'started', 'the ticket to be done': 'done' };
  const wait = async (fn, label) => {
    const to = steps[label];
    if (to && label !== stall) {
      const key = map['T-1'];
      await store.update('p', key, { status: to });
      if (to === 'done') { await store.addNote('p', key, { by: 'Dev', text: 'Built.' }); if (stranger) await fetch(f.url + '/rest/api/3/issue/' + key + '/comment', { method: 'POST', headers: { 'content-type': 'application/json', Authorization: 'Basic ' + Buffer.from(f.user + ':' + f.token).toString('base64') }, body: JSON.stringify({ body: 'hello from a person' }) }); }
    }
    return !!(await fn());
  };
  const say = [];
  return { f, store, map, run: () => rehearse({ room, jira: reader({ url: f.url, user: f.user, token: f.token, project: 'B58' }), channel: 'p', mirrorId: (t) => map[t], wait, say: (l) => say.push(l) }), say };
}

test('rehearsal: a room that follows every step passes all five, and a room that stalls or has a stranger comment fails the step it breaks', async () => {
  const good = await setup();
  const r = await good.run();
  assert.deepStrictEqual([r.ok, r.results.map((x) => x.name + ':' + x.ok)], [true, ['1 file:true', '2 approve:true', '3 build:true', '4 merge:true', '5 notes:true']]);
  const stalled = await setup('Autopilot to start the ticket');
  const s = await stalled.run();
  assert.deepStrictEqual([s.ok, s.results.map((x) => x.name + ':' + x.ok)], [false, ['1 file:true', '2 approve:true', '3 build:false']]);
  assert.match(stalled.say.join('\n'), /FAIL 3 build: Autopilot did not start it in time/);
  const person = await setup(undefined, true);
  const p = await person.run();
  assert.deepStrictEqual([p.ok, p.results[4].ok], [false, false]);
  assert.match(p.results[4].why, /not room notes/);
});

test('rehearsal: its issues carry the title prefix and the label, and a failed run still moves them to Done', async () => {
  const good = await setup();
  const r = await good.run();
  const issue = good.f.issues.get('B58-1');
  assert.deepStrictEqual([issue.summary.startsWith('[B58-TEST] '), issue.labels.includes('b58-test'), issue.status], [true, true, 'Done']);
  assert.ok(r.ok);
  const stalled = await setup('Autopilot to start the ticket');
  const s = await stalled.run();
  assert.deepStrictEqual([s.ok, s.cleaned, stalled.f.issues.get('B58-1').status], [false, 1, 'Done']);
});

test('rehearsal: it refuses to write to an issue without the label, and leaves it as it was', async () => {
  const f = await start();
  fakes.push(f);
  const store = jira.open({ url: f.url, project: 'p=B58', user: f.user, token: f.token, cacheMs: 0, sleep: async () => {} });
  const base = { body: 'b', status: 'ready', priority: 'normal', repo: '/r', base: 'main', createdBy: 'you', blockedBy: [] };
  const other = await store.create('p', Object.assign({ title: 'A real ticket' }, base));
  const mine = await store.create('p', Object.assign({ title: '[B58-TEST] mine' }, base));
  const r = reader({ url: f.url, user: f.user, token: f.token, project: 'B58' });
  await assert.rejects(() => r.done(other.id), /no label b58-test/);
  await assert.rejects(() => r.tag(other.id), /no \[B58-TEST\] title/);
  assert.deepStrictEqual([f.issues.get(other.id).status, f.issues.get(other.id).labels.includes('b58-test')], ['To Do', false]);
  await r.tag(mine.id);
  assert.deepStrictEqual((await r.found()).map((i) => i.key), [mine.id]);
  await r.done(mine.id);
  assert.deepStrictEqual([f.issues.get(mine.id).status, (await r.found()).length, f.issues.get(other.id).status], ['Done', 0, 'To Do']);
});
