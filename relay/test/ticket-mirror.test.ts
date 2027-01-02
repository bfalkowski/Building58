// 2150 part 1: the ticket mirror (relay/ticket-mirror.ts). Two in-memory stores stand for GitHub and Jira; the mirror's file is its own.
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import * as memory from './memory-store.ts';
import * as mirrors from '../ticket-mirror.ts';
import { fakeClock } from './fake-clock.ts';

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

const spin = async (clock: any, mirror: any, until: () => boolean, max = 60) => { for (let i = 0; i < max && !until(); i++) { await mirror.idle(); clock.advance(1000); } await mirror.idle(); };
const refusal = (status: number) => Object.assign(new Error('Jira said ' + status + ' to PUT /issue/B58-1'), { status });
function failing(jira: any, fails: any) {
  const real = jira.update.bind(jira), seen = new Map<string, number>(), sent: string[] = [];
  jira.update = async (channel: string, id: string, ...rest: any[]) => {
    const n = (seen.get(id) || 0) + 1;
    seen.set(id, n);
    const e = fails({ id, n });
    if (e) throw e;
    sent.push(id);
    return real(channel, id, ...rest);
  };
  return { sent, seen };
}
const made = async (room: any, mirror: any) => {
  const a = await room.create('p', fields({ title: 'a' })), b = await room.create('p', fields({ title: 'b' }));
  await mirror.idle();
  return { a, b, ma: mirror.mirrorId('p', a.id), mb: mirror.mirrorId('p', b.id) };
};

test('a write Jira refuses with a 400 five times is set aside, and the next ticket\'s write is sent; a write that fails with a 503 stays at the head and is tried again', async () => {
  const clock = fakeClock(), { room, jira, mirror } = rig({ clock, retryMs: 1000, maxRetryMs: 1000 });
  const { a, b, ma, mb } = await made(room, mirror);
  const probe = failing(jira, ({ id, n }) => (id === ma ? refusal(400) : id === mb && n <= 3 ? refusal(503) : null));
  await room.update('p', a.id, { title: 'a2' });
  await room.update('p', b.id, { title: 'b2' });
  await room.update('p', a.id, { title: 'a3' });
  await spin(clock, mirror, () => mirror.length() === 2);
  assert.strictEqual(probe.seen.get(ma), 5, 'five tries, then set aside');
  assert.strictEqual(probe.seen.get(mb), 4, 'the 503 was tried again until it went through');
  assert.strictEqual((await jira.get('p', mb)).title, 'b2');
  assert.strictEqual((await jira.get('p', ma)).title, 'a', 'the later write of the same ticket waits behind the failed one');
  assert.deepStrictEqual(mirror.failed().map((w) => [w.id, w.tries, /400/.test(w.error)]), [[a.id, 5, true]]);
  assert.strictEqual(mirror.length(), 2, 'one failed write and one waiting behind it still count, so the cutover refuses');
  assert.strictEqual(mirror.queued('p').has(a.id), true);
});

test('a 503 alone never moves a write out of the queue, however many tries it has', async () => {
  const clock = fakeClock(), { room, jira, mirror } = rig({ clock, retryMs: 1000, maxRetryMs: 1000 });
  const { a, ma } = await made(room, mirror);
  const probe = failing(jira, ({ id }) => (id === ma ? refusal(503) : null));
  await room.update('p', a.id, { title: 'a2' });
  await spin(clock, mirror, () => false, 12);
  assert.ok((probe.seen.get(ma) as number) > 5);
  assert.deepStrictEqual([mirror.failed().length, mirror.length()], [0, 1]);
});

test('a signature refusal and a 429 are told apart: the refusal is set aside, the 429 is tried again', async () => {
  const clock = fakeClock(), { room, jira, mirror } = rig({ clock, retryMs: 1000, maxRetryMs: 1000 });
  const { a, b, ma, mb } = await made(room, mirror);
  failing(jira, ({ id, n }) => (id === ma ? Object.assign(new Error('Issue B58-5 has a property this relay\'s key did not sign'), { refused: true }) : id === mb && n <= 6 ? refusal(429) : null));
  await room.update('p', a.id, { title: 'a2' });
  await room.update('p', b.id, { title: 'b2' });
  await spin(clock, mirror, () => mirror.length() === 1);
  assert.deepStrictEqual(mirror.failed().map((w) => w.id), [a.id]);
  assert.strictEqual((await jira.get('p', mb)).title, 'b2');
});

test('the log has one line for the first failure of a write and one each hour after, with the token taken out', async () => {
  const clock = fakeClock();
  const { room, jira, mirror } = rig({ clock, retryMs: 60000, maxRetryMs: 60000 });
  const { a, ma } = await made(room, mirror);
  failing(jira, ({ id }) => (id === ma ? Object.assign(new Error('Jira said 503 for token secret-token-9'), { status: 503 }) : null));
  const said: string[] = [], err = console.error, env = process.env.RELAY_JIRA_TOKEN;
  console.error = (m: string) => said.push(String(m));
  process.env.RELAY_JIRA_TOKEN = 'secret-token-9';
  try {
    await room.update('p', a.id, { title: 'a2' });
    await mirror.idle();
    for (let i = 0; i < 70; i++) { clock.advance(60000); await mirror.idle(); }
  } finally { console.error = err; if (env === undefined) delete process.env.RELAY_JIRA_TOKEN; else process.env.RELAY_JIRA_TOKEN = env; }
  const lines = said.filter((m) => /ticket mirror could not send/.test(m));
  assert.strictEqual(lines.length, 2, 'the first failure, and one more an hour later: ' + JSON.stringify(said));
  assert.ok(!said.join('\n').includes('secret-token-9'));
});

test('trouble() names the oldest unsent write with its ticket, its error and the queue, and is null when nothing waits', async () => {
  const clock = fakeClock();
  const { room, jira, mirror } = rig({ clock, retryMs: 60000, maxRetryMs: 60000 });
  const { a, ma } = await made(room, mirror);
  assert.strictEqual(mirror.trouble(), null);
  failing(jira, ({ id }) => (id === ma ? refusal(503) : null));
  const at = clock.now();
  await room.update('p', a.id, { title: 'a2' });
  await mirror.idle();
  clock.advance(16 * 60000);
  assert.deepStrictEqual(mirror.trouble(), { since: at, queue: 1, ticket: a.id, error: 'Jira said 503 to PUT /issue/B58-1' });
});

test('retryFailed puts the set-aside writes back at the head of the queue', async () => {
  const clock = fakeClock(), { room, jira, mirror } = rig({ clock, retryMs: 1000, maxRetryMs: 1000 });
  const { a, ma } = await made(room, mirror);
  let broken = true;
  failing(jira, ({ id }) => (id === ma && broken ? refusal(400) : null));
  await room.update('p', a.id, { title: 'a2' });
  await spin(clock, mirror, () => mirror.failed().length === 1);
  assert.strictEqual(mirror.failed().length, 1);
  broken = false;
  assert.strictEqual(mirror.retryFailed(), 1);
  await mirror.drained();
  assert.deepStrictEqual([mirror.failed().length, (await jira.get('p', ma)).title], [0, 'a2']);
});

test('a restart tries the set-aside writes again, and drained() does not hang on writes held behind a failed one', async () => {
  const clock = fakeClock(), { room, jira, mirror, file } = rig({ clock, retryMs: 1000, maxRetryMs: 1000 });
  const { a, ma } = await made(room, mirror);
  let fixed = false;
  failing(jira, ({ id }) => (id === ma && !fixed ? refusal(400) : null));
  await room.update('p', a.id, { title: 'a2' });
  await room.update('p', a.id, { title: 'a3' });
  await spin(clock, mirror, () => mirror.failed().length === 1);
  await mirror.drained();
  assert.deepStrictEqual([mirror.failed().length, mirror.length()], [1, 2]);
  fixed = true;
  const again = mirrors.attach(room, jira, { file, clock, retryMs: 1000, maxRetryMs: 1000 });
  assert.deepStrictEqual([again.failed().length, again.length()], [0, 2], 'back in the queue after a start');
  again.kick();
  await spin(clock, again, () => again.length() === 0, 30);
  assert.strictEqual((await jira.get('p', ma)).title, 'a3');
});

test('2473: a write to an old done or rejected ticket the mirror never held creates no Jira ticket, and the batch is one log line', async () => {
  const room: any = memory.open(), jira: any = memory.open();
  const old = [await room.create('p', fields({ title: 'Ladder 5', status: 'done' })), await room.create('p', fields({ title: 'Jira 1', status: 'rejected' }))];
  const open = await room.create('p', fields({ title: 'Open one', status: 'ready' }));
  const lines: string[] = [], was = console.log;
  console.log = (m) => lines.push(String(m));
  try {
    const mirror = mirrors.attach(room, jira, { file: path.join(dir, 'mirror-' + n++ + '.json') });
    for (const t of old) {
      await room.update('p', t.id, { codeOnMain: true });
      await room.update('p', t.id, { notes: [{ by: 'you', text: 'late note' }] });
      mirror.comment('p', t.id, { by: 'room', text: 'state moved' });
    }
    await room.update('p', open.id, { priority: 'high' });
    await mirror.idle();
    assert.deepStrictEqual((await jira.list('p')).map((t) => t.title), ['Open one'], 'only the open ticket is made; the old ones are not');
    assert.strictEqual(mirror.length(), 0);
    const batch = lines.filter((l) => l.startsWith('The ticket mirror sent'));
    assert.strictEqual(batch.length, 1, 'one line for the batch');
    assert.match(batch[0], /sent 1 write/);
    assert.match(batch[0], /1 ticket made because it had no copy yet/);
    assert.match(batch[0], /skipped 6 writes to 2 done or rejected tickets the mirror does not hold/);
  } finally { console.log = was; }
});

test('2473: a new ticket is one batch line that says it is new', async () => {
  const lines: string[] = [], was = console.log;
  console.log = (m) => lines.push(String(m));
  try {
    const { room, mirror } = rig();
    await room.create('p', fields({ title: 'Fresh' }));
    await room.create('p', fields({ title: 'Closed at birth', status: 'done' }));
    await mirror.idle();
    assert.strictEqual(lines.filter((l) => /sent 2 writes \(2 tickets made as new\)/.test(l)).length, 1, 'a create is explicit, so a done ticket made new is copied');
  } finally { console.log = was; }
});

test('2473: reading old done tickets, as a page open does, queues nothing and makes no Jira ticket', async () => {
  const room: any = memory.open(), jira: any = memory.open();
  for (let i = 0; i < 5; i++) await room.create('p', fields({ title: 'Old ' + i, status: 'done' }));
  const mirror = mirrors.attach(room, jira, { file: path.join(dir, 'mirror-' + n++ + '.json') });
  await room.list('p');
  for (const t of await room.list('p')) await room.get('p', t.id);
  await room.create('p', fields({ title: 'Open' }));
  await mirror.idle();
  assert.deepStrictEqual([mirror.length(), (await jira.list('p')).map((t) => t.title)], [0, ['Open']], 'the read made none; the new open ticket is made');
});
