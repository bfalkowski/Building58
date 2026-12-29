// 2159 (part 2 of 2150): the ticket mirror's compare tool (relay/ticket-compare.ts) on two in-memory stores and a fake clock.
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import * as memory from './memory-store.ts';
import * as mirrors from '../ticket-mirror.ts';
import * as compares from '../ticket-compare.ts';
import { fakeClock } from './fake-clock.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ticket-compare-'));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
let n = 0;
const fields = (over?) => ({ title: 'A', body: 'B', status: 'ready', priority: 'normal', repo: '/r', base: 'main', createdBy: 'you', blockedBy: [], notes: [], ...over });
async function rig() {
  const room: any = memory.open(), jira: any = memory.open(), clock = fakeClock();
  const mirror = mirrors.attach(room, jira, { file: path.join(dir, 'm' + n + '.json'), clock });
  const compare = compares.create(room, jira, mirror, { file: path.join(dir, 'c' + n++ + '.json'), clock });
  return { room, jira, mirror, compare, clock };
}

test('an edit made in the mirror shows in the compare and does not change the room; a clean pair shows nothing', async () => {
  const { room, jira, mirror, compare } = await rig();
  const a = await room.create('p', fields({ title: 'one' })), b = await room.create('p', fields({ title: 'two', blockedBy: [a.id] }));
  await room.addNote?.('p', a.id, { by: 'you', text: 'hi' });
  await room.update('p', a.id, { notes: [{ by: 'you', text: 'hi' }] });
  await mirror.drained();
  assert.deepStrictEqual((await compare.run()).differences, [], 'the stores agree');
  const before = JSON.stringify(await room.list('p'));
  await jira.update('p', mirror.mirrorId('p', a.id), { title: 'edited in Jira', body: 'x', status: 'started', priority: 'high', notes: [], blockedBy: [b.id] });
  const out = await compare.run();
  assert.deepStrictEqual(out.differences.map((d) => d.field).sort(), ['blockers', 'body', 'notes', 'priority', 'status', 'title']);
  const title = out.differences.find((d) => d.field === 'title');
  assert.deepStrictEqual([title.id, title.room, title.mirror], [a.id, 'one', 'edited in Jira']);
  assert.strictEqual(out.count, 6);
  assert.strictEqual(JSON.stringify(await room.list('p')), before, 'the room did not change');
  await mirror.idle();
  assert.strictEqual(mirror.length(), 0, 'nothing was queued back');
});

test('a ticket one store lacks is listed, and a queued write is not a difference', async () => {
  const { room, jira, mirror, compare } = await rig();
  const a = await room.create('p', fields());
  await mirror.drained();
  await jira.create('p', fields({ title: 'only here' }));
  const out = await compare.run();
  assert.deepStrictEqual(out.differences.map((d) => [d.field, d.room, d.mirror]), [['ticket', 'missing', 'present']]);
  jira.update = async () => { throw new Error('down'); };
  await room.update('p', a.id, { title: 'changed' });
  const again = await compare.run();
  assert.deepStrictEqual(again.differences.map((d) => d.field + ':' + d.id), ['ticket:' + again.differences[0].id], 'the ticket with a write waiting is skipped');
});

test('the daily run: first at once, then each 24 hours on the clock, and Health shows the last', async () => {
  const { room, mirror, compare, clock } = await rig();
  await room.create('p', fields());
  await mirror.drained();
  assert.strictEqual(compare.view().compare, null);
  compare.begin();
  await clock.advance(1);
  await new Promise((r) => setImmediate(r));
  const first = compare.view();
  assert.deepStrictEqual([first.tickets, first.queue, first.oldest, first.compare.count], [1, 0, null, 0]);
  const at = first.compare.at;
  await clock.advance(24 * 60 * 60 * 1000 - 10);
  await new Promise((r) => setImmediate(r));
  assert.strictEqual(compare.view().compare.at, at, 'not before a day');
  await clock.advance(20);
  await new Promise((r) => setImmediate(r));
  assert.notStrictEqual(compare.view().compare.at, at, 'a day later it ran again');
});
