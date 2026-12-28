// 2150 part 1: the ticket mirror (relay/ticket-mirror.ts). Two in-memory stores stand for GitHub and Jira; the mirror's file is its own.
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import * as memory from './memory-store.ts';
import * as mirrors from '../ticket-mirror.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ticket-mirror-'));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
let n = 0;
const fields = (over?) => ({ title: 'A', body: 'B', status: 'ready', priority: 'normal', repo: '/r', base: 'main', createdBy: 'you', blockedBy: [], ...over });
function rig(over?) {
  const room: any = memory.open(), jira: any = memory.open();
  const calls: string[] = [];
  const down = { on: false };
  for (const m of ['create', 'update']) {
    const real = jira[m].bind(jira);
    jira[m] = async (...a) => { if (down.on) throw new Error('Jira is down'); calls.push(m); return real(...a); };
  }
  const file = path.join(dir, 'mirror-' + n++ + '.json');
  const mirror = mirrors.attach(room, jira, { file, retryMs: 5, maxRetryMs: 10, ...over });
  return { room, jira, mirror, down, calls, file };
}

test('20 writes of each kind reach the mirror in order, and the room reads only its own store', async () => {
  const { room, jira, mirror } = rig();
  const made = [];
  for (let i = 0; i < 20; i++) made.push(await room.create('p', fields({ title: 'T' + i })));
  const edits = [{ title: 'new' }, { status: 'started' }, { priority: 'high' }, { notes: [{ by: 'you', text: 'hi' }] }, { rank: 3 }, { mark: 'hold' }, { approvedBy: 'you' }, { blockedBy: [made[0].id] }];
  for (let i = 0; i < 20; i++) for (const e of edits) await room.update('p', made[i].id, e);
  await mirror.idle();
  assert.strictEqual(mirror.length(), 0);
  const mine = await jira.list('p');
  assert.deepStrictEqual(mine.map((t) => t.title), made.map(() => 'new'));
  for (let i = 0; i < 20; i++) {
    const t = mine[i], r = await room.get('p', made[i].id);
    assert.deepStrictEqual([t.status, t.priority, t.notes, t.rank, t.mark, t.approvedBy], [r.status, r.priority, r.notes, r.rank, r.mark, r.approvedBy]);
    assert.strictEqual(mirror.mirrorId('p', made[i].id), t.id);
  }
  assert.deepStrictEqual(mine[5].blockedBy, [mine[0].id], 'a blocker is written as its mirror id');
});

test('writes arrive in the order they were made', async () => {
  const { room, jira, mirror, calls } = rig();
  const t = await room.create('p', fields());
  for (let i = 0; i < 10; i++) await room.update('p', t.id, { rank: i });
  await mirror.idle();
  assert.strictEqual((await jira.list('p'))[0].rank, 9);
  assert.strictEqual(calls.length, 11);
});

test('Jira down for 5 writes: the room writes succeed at once, the queue holds them, and the mirror catches up', async () => {
  const { room, jira, mirror, down } = rig({ retryMs: 60000, maxRetryMs: 60000 });
  down.on = true;
  const t = await room.create('p', fields());
  for (let i = 0; i < 4; i++) await room.update('p', t.id, { rank: i });
  assert.strictEqual((await room.get('p', t.id)).rank, 3, 'the room has its own writes');
  await mirror.idle();
  assert.strictEqual(mirror.length(), 5);
  assert.ok(mirror.oldest());
  assert.deepStrictEqual(await jira.list('p'), []);
  down.on = false;
  mirror.retry();
  await mirror.idle();
  assert.strictEqual(mirror.length(), 0);
  assert.deepStrictEqual((await jira.list('p')).map((x) => x.rank), [3]);
  assert.strictEqual((await jira.list('p')).length, 1, 'made once');
});

test('the retry timer sends what failed once Jira is back, with no call to retry', async () => {
  const { room, jira, mirror, down } = rig();
  down.on = true;
  await room.create('p', fields());
  await mirror.idle();
  assert.strictEqual(mirror.length(), 1);
  down.on = false;
  await mirror.drained();
  assert.strictEqual((await jira.list('p')).length, 1);
});

test('an edit made in the mirror does not change the room, and a later room write does not make the ticket twice', async () => {
  const { room, jira, mirror } = rig();
  const t = await room.create('p', fields());
  await mirror.idle();
  await jira.update('p', mirror.mirrorId('p', t.id), { title: 'Edited in Jira' });
  assert.strictEqual((await room.get('p', t.id)).title, 'A');
  await room.update('p', t.id, { priority: 'high' });
  await mirror.idle();
  assert.strictEqual((await jira.list('p')).length, 1);
  assert.strictEqual((await room.get('p', t.id)).title, 'A');
});

test('a failed room write is not queued, and the mirror never fails the room write', async () => {
  const { room, mirror } = rig();
  assert.strictEqual(await room.update('p', 'NOPE', { status: 'done' }), null);
  await mirror.idle();
  assert.strictEqual(mirror.length(), 0);
  const broken = rig();
  broken.mirror.kick = () => { throw new Error('x'); };
  const t = await broken.room.create('p', fields());
  assert.ok(t.id);
});

test('the map and the queue survive a restart, and a ticket is not made twice', async () => {
  const a = rig();
  const t = await a.room.create('p', fields());
  await a.mirror.idle();
  a.down.on = true;
  await a.room.update('p', t.id, { rank: 7 });
  await a.mirror.idle();
  assert.strictEqual(a.mirror.length(), 1);
  const again = mirrors.attach(a.room, a.jira, { file: a.file, retryMs: 5 });
  assert.strictEqual(again.length(), 1);
  assert.strictEqual(again.mirrorId('p', t.id), a.mirror.mirrorId('p', t.id));
  a.down.on = false;
  again.retry();
  await again.idle();
  assert.strictEqual(again.length(), 0);
  const all = await a.jira.list('p');
  assert.deepStrictEqual([all.length, all[0].rank], [1, 7]);
});

test('the first fill queues each open ticket once; done ones only with the option', async () => {
  const room: any = memory.open(), jira: any = memory.open();
  await room.create('p', fields({ title: 'open' }));
  await room.create('p', fields({ title: 'finished', status: 'done' }));
  const mirror = mirrors.attach(room, jira, { file: path.join(dir, 'fill.json') });
  assert.strictEqual(await mirror.fill('p'), 2 - 1);
  await mirror.idle();
  assert.strictEqual(await mirror.fill('p'), 0, 'a second fill adds nothing');
  assert.deepStrictEqual((await jira.list('p')).map((t) => t.title), ['open']);
  assert.strictEqual(await mirror.fill('p', { done: true }), 1);
  await mirror.idle();
  assert.deepStrictEqual((await jira.list('p')).map((t) => t.title), ['open', 'finished']);
});

test('an update of a ticket made before the mirror was on makes it once from the room copy', async () => {
  const room: any = memory.open(), jira: any = memory.open();
  const old = await room.create('p', fields({ title: 'old' }));
  const mirror = mirrors.attach(room, jira, { file: path.join(dir, 'late.json') });
  await room.update('p', old.id, { priority: 'high' });
  await room.update('p', old.id, { rank: 1 });
  await mirror.idle();
  const all = await jira.list('p');
  assert.deepStrictEqual([all.length, all[0].title, all[0].priority, all[0].rank], [1, 'old', 'high', 1]);
});

test('open: no setting is no mirror, and a store that cannot load is logged and left off', () => {
  assert.strictEqual(mirrors.open(undefined, { load: () => { throw new Error('no'); }, resolve: (f) => f }), null);
  const logged = [], was = console.error;
  console.error = (m) => logged.push(m);
  try { assert.strictEqual(mirrors.open('jira', { load: () => { throw new Error('no jira store yet'); }, resolve: (f) => f }), null); } finally { console.error = was; }
  assert.match(logged[0], /RELAY_TICKET_MIRROR=jira is off: no jira store yet/);
  assert.ok(mirrors.open('/x', { load: () => memory, resolve: (f) => f }));
});

test('a note added through addNote, as the GitHub store takes notes, reaches the mirror', async () => {
  const room: any = memory.open(), jira: any = memory.open();
  const raw = room.update.bind(room);
  room.addNote = async (p, id, note) => raw(p, id, { notes: ((await room.get(p, id)).notes || []).concat(note) });
  const mirror = mirrors.attach(room, jira, { file: path.join(dir, 'notes.json') });
  const t = await room.create('p', fields());
  await room.addNote('p', t.id, { by: 'PM', text: 'one' });
  await room.addNote('p', t.id, { by: 'you', text: 'two' });
  await mirror.idle();
  assert.deepStrictEqual((await jira.list('p'))[0].notes.map((x) => x.text), ['one', 'two']);
  assert.strictEqual(await room.addNote('p', 'NOPE', { text: 'x' }).catch(() => 'threw'), 'threw');
  await mirror.idle();
  assert.strictEqual(mirror.length(), 0);
});
