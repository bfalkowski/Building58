// The Jira store while Jira does not answer (relay/jira-outbox.ts) on a fake clock, with the real Jira store against the fake Jira
// (relay/test/fake-jira.ts) and a fetch that fails for a number of calls. No test sleeps.
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import { wrap } from '../jira-outbox.ts';
import { planOf, TICKET_MS } from '../store-health-plan.ts';
import { fakeClock } from './fake-clock.ts';
import { start } from './fake-jira.ts';
import * as jira from '../ticket-stores/jira.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-jira-outbox-'));
const fakes: any[] = [];
test.after(() => { fs.rmSync(dir, { recursive: true, force: true }); return Promise.all(fakes.map((f) => f.close())); });
let n = 0;
const MIN = 60000;

async function room(over?) {
  const f = await start({ project: 'B58' });
  fakes.push(f);
  const state = { failing: 0, tries: 0 };
  const flaky = (async (url, init) => {
    state.tries++;
    if (state.failing > 0) { state.failing--; throw new Error('connect ECONNREFUSED ' + f.token); }
    return fetch(url, init);
  }) as typeof fetch;
  const inner = jira.open({ url: f.url, project: 'p=B58', user: f.user, token: f.token, key: 'k', cacheMs: 0, fetch: flaky });
  const clock = fakeClock();
  const out = wrap(inner, { clock, file: path.join(dir, 'outbox-' + (n++) + '.json'), env: { RELAY_JIRA_TOKEN: f.token, RELAY_JIRA_USER: f.user }, ...over });
  return { f, state, out, clock };
}
const fields = (title) => ({ title, body: 'b', status: 'ready', priority: 'normal', repo: '/r', base: 'main', createdBy: 'you', blockedBy: [] });

test('Jira down for 3 calls: the writes are queued, the room reads what it has, and they arrive in order when it is back', async () => {
  const { f, state, out, clock } = await room();
  const a = await out.create('p', fields('A')), b = await out.create('p', fields('B'));
  await out.list('p');
  state.failing = 3;
  const first = await out.update('p', a.id, { status: 'started' });
  assert.strictEqual(first.status, 'started', 'the answer is the ticket as it will be');
  await out.idle();
  const note = await out.addNote('p', a.id, { by: 'Lead', text: 'second' });
  assert.deepStrictEqual(note.notes.map((x) => x.text), ['second']);
  await out.update('p', b.id, { status: 'done' });
  assert.strictEqual(out.length(), 3);
  assert.strictEqual(f.issues.get(a.id).status, 'To Do', 'nothing reached Jira yet');
  assert.strictEqual((await out.get('p', a.id)).status, 'started', 'the room reads the queued write');
  const calls = f.calls.length;
  assert.ok(out.health().lastError && !out.health().lastError.includes(f.token));
  clock.advance(1000);
  await out.idle();
  clock.advance(2000);
  await out.drained();
  assert.strictEqual(out.length(), 0);
  assert.strictEqual(state.failing, 0);
  const writes = f.calls.slice(calls).filter((c) => c.method !== 'GET').map((c) => c.method + ' ' + c.path.replace(/^\/issue\//, ''));
  assert.strictEqual(f.issues.get(a.id).status, 'In Progress');
  assert.strictEqual(f.issues.get(b.id).status, 'Done');
  const at = (what) => writes.findIndex((w) => w.includes(what));
  assert.ok(at(a.id + '/transitions') >= 0 && at(a.id + '/transitions') < at(a.id + '/comment') && at(a.id + '/comment') < at(b.id + '/transitions'), 'in the order made: ' + writes.join(' | '));
  assert.strictEqual(out.health().since, null);
  assert.strictEqual(out.trouble(), null);
});

test('a list while Jira is down is the last good list; a create is refused and files nothing; an error Jira gave is not queued', async () => {
  const { f, state, out } = await room();
  const a = await out.create('p', fields('A'));
  await out.list('p');
  state.failing = 100;
  assert.deepStrictEqual((await out.list('p')).map((t) => t.id), [a.id]);
  await assert.rejects(out.create('p', fields('C')), (e: any) => e.down === true && !e.message.includes(f.token));
  assert.strictEqual(f.issues.size, 1);
  assert.strictEqual(out.length(), 0);
  state.failing = 0;
  await assert.rejects(out.update('p', a.id, { blockedBy: ['B58-999'] }), /not an issue/);
  assert.strictEqual(out.length(), 0);
});

test('a list while Jira is down is an error when the project was never listed, even after a create', async () => {
  const { state, out } = await room();
  await out.create('p', fields('A'));
  state.failing = 100;
  await assert.rejects(out.list('p'), (e: any) => e.down === true);
});

test('a write for a ticket never read while Jira is down is thrown, not queued', async () => {
  const { state, out } = await room();
  state.failing = 100;
  await assert.rejects(out.update('p', 'B58-1', { status: 'started' }), /did not answer/);
  assert.strictEqual(out.length(), 0);
});

test('one Needs you item appears after 15 minutes of no answer and not before; it goes when Jira answers', async () => {
  const { state, out, clock } = await room();
  const a = await out.create('p', fields('A'));
  await out.list('p');
  state.failing = 10000;
  const began = clock.now();
  await out.update('p', a.id, { status: 'started' });
  await out.idle();
  const plan = (now) => planOf({ now, store: 'files', queue: 0, lastSaveAt: null, lastBackupAt: null, since: began, canPush: false, track: null, ticketTrouble: out.trouble() }).items;
  assert.strictEqual(out.trouble()?.since, began);
  clock.advance(TICKET_MS - 1);
  assert.deepStrictEqual(plan(clock.now()), []);
  clock.advance(1);
  const items = plan(clock.now());
  assert.strictEqual(items.length, 1);
  assert.strictEqual(items[0].kind, 'ticket-store');
  assert.strictEqual(items[0].id, 'ticket-store|' + began);
  assert.match(items[0].line, /Jira has not answered for 15 minutes: 1 write waits/);
  clock.advance(MIN);
  assert.strictEqual(plan(clock.now()).length, 1, 'still one item, with the same id');
  assert.strictEqual(plan(clock.now())[0].id, items[0].id);
  state.failing = 0;
  clock.advance(5 * MIN);
  await out.drained();
  assert.deepStrictEqual(plan(clock.now()), []);
});

test('the queue is kept on disk: a new wrap of the same file sends what was left', async () => {
  const file = path.join(dir, 'kept.json');
  const { f, state, out, clock } = await room({ file });
  const a = await out.create('p', fields('A'));
  await out.list('p');
  state.failing = 100;
  await out.update('p', a.id, { status: 'started' });
  assert.strictEqual(JSON.parse(fs.readFileSync(file, 'utf8')).queue.length, 1);
  state.failing = 0;
  const again = wrap(jira.open({ url: f.url, project: 'p=B58', user: f.user, token: f.token, key: 'k', cacheMs: 0 }), { clock, file });
  assert.strictEqual(again.length(), 1);
  await again.kick();
  assert.strictEqual(f.issues.get(a.id).status, 'In Progress');
});

test('a write Jira refuses on purpose is dropped and the writes behind it go on; a refused login holds the queue', async () => {
  const { f, state, out, clock } = await room();
  const a = await out.create('p', fields('A')), b = await out.create('p', fields('B'));
  await out.list('p');
  state.failing = 1;
  await out.update('p', a.id, { blockedBy: ['B58-999'] });
  await out.update('p', b.id, { status: 'done' });
  clock.advance(5000);
  await out.drained();
  assert.strictEqual(out.length(), 0);
  assert.strictEqual(f.issues.get(b.id).status, 'Done');
  assert.ok(JSON.parse(fs.readFileSync(path.join(dir, 'outbox-' + (n - 1) + '.json'), 'utf8')).refused.length === 1);
  const again = await room();
  const c = await again.out.create('p', fields('C'));
  await again.out.list('p');
  again.state.failing = 1;
  await again.out.update('p', c.id, { status: 'started' });
  again.f.refuse();
  again.clock.advance(5000);
  await again.out.idle();
  assert.strictEqual(again.out.length(), 1, 'a 401 keeps the write');
  assert.ok(again.out.trouble());
});

test('writes made at the same moment are sent in the order they were made, even when the first one finds Jira down', async () => {
  const { f, state, out, clock } = await room();
  const a = await out.create('p', fields('A'));
  await out.list('p');
  state.failing = 2;
  const first = out.update('p', a.id, { status: 'started' }), second = out.update('p', a.id, { status: 'done' });
  await Promise.all([first, second]);
  await out.idle();
  clock.advance(10000);
  await out.drained();
  assert.strictEqual(f.issues.get(a.id).status, 'Done');
});

test('a good read does not end the trouble while writes still wait', async () => {
  const { state, out, clock } = await room();
  const a = await out.create('p', fields('A'));
  await out.list('p');
  const began = clock.now();
  state.failing = 3;
  await out.update('p', a.id, { status: 'started' });
  await out.idle();
  clock.advance(500);
  await out.list('p');
  assert.strictEqual(out.trouble()?.since, began);
});
