// The number of desks is the setting ROOM_DESKS (relay/desks.ts): 9 when it is unset, the value when it is a whole
// number from 4 to 20, and 9 with a line in the log when it is not. A real relay serves it on GET /terminals and
// GET /floor, refuses a session past it, and the page's Today line reads it from the Floor.
import fs from 'fs';
import path from 'path';
import vm from 'node:vm';
import test from 'node:test';
import assert from 'node:assert';
import { desksFrom } from '../desks.ts';
import { relay, makeRepo } from './helpers.ts';

test('the default is 9 and a set value is used, while a refused one logs and uses 9', () => {
  const lines = [];
  const log = (l) => lines.push(l);
  assert.strictEqual(desksFrom(undefined, log), 9);
  assert.strictEqual(desksFrom('', log), 9);
  assert.strictEqual(desksFrom('10', log), 10);
  assert.strictEqual(desksFrom(' 11 ', log), 11);
  assert.strictEqual(desksFrom('4', log), 4);
  assert.strictEqual(desksFrom('20', log), 20);
  assert.deepStrictEqual(lines, [], 'a good value logs nothing');
  for (const bad of ['3', '21', '0', '-5', '9.5', 'ten', '1e1']) assert.strictEqual(desksFrom(bad, log), 9, bad);
  assert.strictEqual(lines.length, 7, 'each refused value says so');
  assert.match(lines[0], /ROOM_DESKS=3 is refused.*4 to 20.*Using 9 desks/);
});

test('a relay with ROOM_DESKS=10 has 10 desks and 7 worker desks, and refuses an 8th worker', async (t) => {
  const R = await relay({ ROOM_DESKS: '10' });
  t.after(() => R.stop());
  const repo = makeRepo(R.home);
  const list = (await R.call('GET', '/terminals')).body;
  assert.deepStrictEqual([list.desks, list.workerDesks], [10, 7]);
  const floor = (await R.call('GET', '/floor')).body;
  assert.deepStrictEqual([floor.desks, floor.workerDesks], [10, 7]);
  for (let i = 0; i < 7; i++) assert.strictEqual((await R.call('POST', '/terminals', { cwd: repo })).status, 201, 'session ' + (i + 1));
  const full = await R.call('POST', '/terminals', { cwd: repo });
  assert.strictEqual(full.status, 409);
  assert.match(full.body.message, /All 7 worker desks are taken/);
});

test('a relay with no ROOM_DESKS, or a refused one, has 9 desks and 6 worker desks', async (t) => {
  const a = await relay({});
  t.after(() => a.stop());
  const b = await relay({ ROOM_DESKS: '3' });
  t.after(() => b.stop());
  for (const R of [a, b]) {
    const list = (await R.call('GET', '/terminals')).body;
    assert.deepStrictEqual([list.desks, list.workerDesks], [9, 6]);
  }
});

test('the Today line counts free desks against the number the Floor gives, and 6 before it answers', () => {
  const sandbox: any = { window: {} };
  vm.runInNewContext(fs.readFileSync(path.join(import.meta.dirname, '..', '..', 'office', 'front.js'), 'utf8'), sandbox);
  const F = sandbox.window.OfficeFront;
  const rows = [{ seat: null }, { seat: null }];
  const today = (n?) => JSON.parse(JSON.stringify(F.todayOf(null, 0, rows, n)));
  assert.deepStrictEqual([today(7).free, today(7).desks], [5, 7]);
  assert.deepStrictEqual([today().free, today().desks], [4, 6]);
});
