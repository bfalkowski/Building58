// 1970: the due-rows loop (relay/ladder.ts). A row is handled once for each look again time, a row that is not due is left alone, and a look that
// did not happen is not counted. In process, with the fake clock and its own state folder, so nothing sleeps.
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import { fakeClock } from './fake-clock.ts';

const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ladder-')));
Object.assign(process.env, { RELAY_STATE_DIR: dir });
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
const waits = await import('../waits.ts');
const ladder = await import('../ladder.ts');
const clock = fakeClock(), { advance } = clock;
waits.setClock(clock);
const CH = 'room', MIN = 60000;
const seen: string[] = [];
ladder.setAct(async (row) => { seen.push(row.item.id); return row.item.id !== 'cannot'; });
const at = (id) => waits.getItem(CH, 'task', id);

test('a due row is handled once for each look again time, and a row that is not due is left alone', async () => {
  waits.hold(CH, { kind: 'task', id: 'relay' }, 'in_review', 'review', 'In review.');
  waits.hold(CH, { kind: 'task', id: 'person' }, 'waiting_on_you', 'moved', 'Moved.');
  assert.strictEqual(await ladder.tick(), 0, 'nothing is due the moment the rows are made');
  assert.deepStrictEqual(seen, []);
  advance(waits.RELAY_LOOK_MS);
  assert.strictEqual(await ladder.tick(), 1, 'the relay row is due, the person row is not');
  assert.deepStrictEqual(seen, ['relay']);
  assert.strictEqual(at('relay').tries, 1);
  assert.strictEqual(Date.parse(at('relay').lookAt), clock.now() + waits.RELAY_LOOK_MS, 'the next look is set');
  assert.strictEqual(await ladder.tick(), 0, 'a second pass at the same time handles nothing');
  assert.deepStrictEqual(seen, ['relay']);
  assert.strictEqual(at('person').tries, 0, 'the row that is not due is untouched');
  advance(waits.RELAY_LOOK_MS);
  assert.strictEqual(await ladder.tick(), 1);
  assert.deepStrictEqual(seen, ['relay', 'relay'], 'the next look time handles it again');
  advance(waits.PERSON_LOOK_MS);
  assert.strictEqual(await ladder.tick(), 2, 'by the hour both are due');
  assert.strictEqual(at('person').tries, 1);
});

test('a look that did not happen is not counted, and a row put again during the look keeps its new time', async () => {
  seen.length = 0;
  waits.hold(CH, { kind: 'task', id: 'cannot' }, 'in_review', 'review', 'In review.');
  advance(waits.RELAY_LOOK_MS);
  const before = at('cannot');
  await ladder.tick();
  assert.deepStrictEqual([at('cannot').tries, at('cannot').lookAt], [0, before.lookAt], 'so the row is still due');
  await ladder.tick();
  assert.ok(seen.filter((id) => id === 'cannot').length >= 2, 'and is tried again on the next pass');

  ladder.setAct(async (row) => { waits.hold(CH, { kind: 'task', id: row.item.id }, 'in_review', 'review', 'Put again.', { lookAt: clock.now() + 30 * MIN }); return true; });
  waits.hold(CH, { kind: 'task', id: 'again' }, 'in_review', 'review', 'In review.');
  advance(waits.RELAY_LOOK_MS);
  await ladder.tick();
  assert.strictEqual(Date.parse(at('again').lookAt), clock.now() + 30 * MIN, 'the new look again time stands');
  assert.strictEqual(at('again').tries, 0);
});

test('a row of another kind is only looked at again, and a look that throws leaves the row due', async () => {
  waits.hold('*', { kind: 'update', id: 'update' }, 'waiting', 'update-wait', 'Waits.');
  advance(waits.RELAY_LOOK_MS);
  ladder.setAct(async () => { throw new Error('boom'); });
  const throwing = waits.getItem(CH, 'task', 'cannot');
  await ladder.tick();
  assert.strictEqual(waits.getItem('*', 'update', 'update').tries, 1, 'the update row is counted without a session look');
  assert.strictEqual(waits.getItem(CH, 'task', 'cannot').lookAt, throwing.lookAt, 'a task look that throws is not counted');
});
