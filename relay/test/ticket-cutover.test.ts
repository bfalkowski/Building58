// 2160 (part 3 of 2150): the cutover to the ticket mirror and back (relay/ticket-cutover.ts), on two in-memory stores and a fake clock.
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import * as memory from './memory-store.ts';
import * as mirrors from '../ticket-mirror.ts';
import * as compares from '../ticket-compare.ts';
import * as cutovers from '../ticket-cutover.ts';
import { fakeClock } from './fake-clock.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ticket-cutover-'));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
let n = 0;
const fields = (over?) => ({ title: 'A', body: 'B', status: 'ready', priority: 'normal', repo: '/r', base: 'main', createdBy: 'you', blockedBy: [], notes: [], ...over });
function named(prefix: string) {
  const s: any = memory.open(), create = s.create.bind(s);
  let k = 1;
  s.create = async (p, f) => { const made = await create(p, f); return s.rename(p, made.id, prefix + k++); };
  s.unpatched = { create: s.create, update: s.update };
  return s;
}
const files = () => { const i = n++; return { mirror: path.join(dir, 'm' + i + '.json'), compare: path.join(dir, 'c' + i + '.json'), cutover: path.join(dir, 'k' + i + '.json') }; };
function start(first, second, f, clock) {
  for (const s of [first, second]) Object.assign(s, s.unpatched);
  const cut = cutovers.open({ file: f.cutover });
  const swapped = cut.settle(f.mirror);
  const room = swapped ? second : first, other = swapped ? first : second;
  const mirror = mirrors.attach(room, other, { file: f.mirror, clock });
  const compare = compares.create(room, other, mirror, { file: f.compare, clock });
  cut.alias(room);
  return { cut, room, other, mirror, compare, swapped };
}

test('cutover swaps the stores at the next start, ids turn from GitHub ids to Jira keys, and going back turns them again', async () => {
  const f = files(), clock = fakeClock(), gh = named('GH-'), jira = named('B58-');
  let r = start(gh, jira, f, clock);
  assert.strictEqual(r.swapped, false);
  const a = await r.room.create('p', fields({ title: 'one' }));
  assert.strictEqual(a.id, 'GH-1');
  await r.mirror.drained();
  const done = await r.cut.cutover(true, r.mirror, r.compare);
  assert.deepStrictEqual(done, { ok: true, swapped: true, applied: false });
  assert.strictEqual(r.swapped, false, 'not before the next start');

  r = start(gh, jira, f, clock);
  assert.strictEqual(r.swapped, true);
  assert.strictEqual((await r.room.list('p'))[0].id, 'B58-1', 'the room now has the Jira key');
  await r.room.update('p', 'B58-1', { title: 'two' });
  await r.mirror.drained();
  assert.strictEqual((await gh.get('p', 'GH-1')).title, 'two', 'the old store is the mirror');
  assert.deepStrictEqual((await r.compare.run()).differences, []);

  assert.strictEqual((await r.cut.cutover(false, r.mirror, r.compare)).ok, true);
  r = start(gh, jira, f, clock);
  assert.strictEqual(r.swapped, false);
  assert.strictEqual((await r.room.get('p', 'GH-1')).title, 'two', 'back on the GitHub ids');
  assert.strictEqual((await r.room.get('p', 'B58-1')).id, 'GH-1', 'a Jira key from the other time still finds its ticket');
});

test('an open task with a GitHub-id branch name still finds its ticket after the cutover', async () => {
  const f = files(), clock = fakeClock(), gh = named('GH-'), jira = named('B58-');
  let r = start(gh, jira, f, clock);
  const a = await r.room.create('p', fields({ title: 'open task' }));
  await r.mirror.drained();
  assert.strictEqual((await r.cut.cutover(true, r.mirror, r.compare)).ok, true);
  r = start(gh, jira, f, clock);
  const found = await r.room.get('p', a.id);
  assert.deepStrictEqual([found.id, found.title], ['B58-1', 'open task']);
  const changed = await r.room.update('p', a.id, { status: 'started' });
  assert.strictEqual(changed.status, 'started');
  assert.strictEqual(await r.room.get('p', 'GH-99'), null, 'an id nobody has stays unknown');
});

test('a cutover with a write in the queue is refused; once the queue is empty it is allowed', async () => {
  const f = files(), clock = fakeClock(), gh = named('GH-'), jira = named('B58-');
  const r = start(gh, jira, f, clock);
  jira.create = async () => { throw new Error('Jira is down'); };
  await r.room.create('p', fields());
  await r.mirror.idle();
  assert.strictEqual(r.mirror.length(), 1);
  const refused = await r.cut.cutover(true, r.mirror, r.compare);
  assert.deepStrictEqual([refused.ok, refused.error], [false, 'queue_not_empty']);
  assert.strictEqual(r.cut.swapped(), false, 'nothing was saved');
});

test('a cutover when the compare finds differences is refused; with none it is allowed', async () => {
  const f = files(), clock = fakeClock(), gh = named('GH-'), jira = named('B58-');
  const r = start(gh, jira, f, clock);
  const a = await r.room.create('p', fields({ title: 'one' }));
  await r.mirror.drained();
  await jira.update('p', r.mirror.mirrorId('p', a.id), { title: 'edited in Jira' });
  const refused: any = await r.cut.cutover(true, r.mirror, r.compare);
  assert.deepStrictEqual([refused.ok, refused.error, refused.count], [false, 'compare_differences', 1]);
  assert.strictEqual(r.cut.swapped(), false);
  await r.room.update('p', a.id, { title: 'edited in Jira' });
  await r.mirror.drained();
  assert.strictEqual((await r.cut.cutover(true, r.mirror, r.compare)).ok, true);
  assert.strictEqual((await r.cut.cutover(true, r.mirror, null)).error, 'no_compare');
});

test('a start with a write still queued waits: the stores stay as they are and the setting stays saved', async () => {
  const f = files(), clock = fakeClock(), gh = named('GH-'), jira = named('B58-');
  let r = start(gh, jira, f, clock);
  await r.room.create('p', fields());
  await r.mirror.drained();
  await r.cut.cutover(true, r.mirror, r.compare);
  const saved = JSON.parse(fs.readFileSync(f.mirror, 'utf8'));
  saved.queue.push({ seq: 99, channel: 'p', id: 'GH-1', kind: 'update', fields: { title: 'x' }, at: 'now', tries: 0, error: null });
  fs.writeFileSync(f.mirror, JSON.stringify(saved));
  const quiet = console.error; console.error = () => {};
  try { r = start(gh, jira, f, clock); } finally { console.error = quiet; }
  assert.strictEqual(r.swapped, false, 'the old store is still the room');
  assert.strictEqual(r.cut.swapped(), true, 'the setting waits');
});
