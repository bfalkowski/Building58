// saveAsync (relay/store.ts): the same atomic, durable save as save, but the write, fsync and rename run off the event loop,
// so a slow disk does not stall the relay. Writes to one file are kept in order, and flush waits for them.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { removeDir } from './helpers.ts';
import * as store from '../store.ts';

const dirOf = () => fs.mkdtempSync(path.join(os.tmpdir(), 'store-async-'));

function watchSync(names) {
  const real = {};
  const calls = [];
  for (const n of names) { real[n] = fs[n]; fs[n] = (...a) => { calls.push(n); return real[n](...a); }; }
  return { calls, stop: () => { for (const n of names) fs[n] = real[n]; } };
}

test('saveAsync does its writes off the loop and leaves a private file and no temporary file', async () => {
  const root = dirOf();
  const file = path.join(root, 'a', 'b.json');
  const w = watchSync(['writeFileSync', 'fsyncSync', 'renameSync']);
  let pending;
  try { pending = store.saveAsync(file, { x: 1 }, { compact: true }); } finally { w.stop(); }
  assert.deepStrictEqual(w.calls, [], 'nothing blocked the loop');
  await pending;
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { x: 1 });
  assert.strictEqual(fs.statSync(file).mode & 0o777, 0o600);
  assert.deepStrictEqual(fs.readdirSync(path.dirname(file)), ['b.json']);
  removeDir(root);
});

test('saveAsync takes the value as it is when called, and the last of several saves wins', async () => {
  const root = dirOf();
  const file = path.join(root, 'c.json');
  const value = { n: 1 };
  const first = store.saveAsync(file, value);
  value.n = 2;
  const second = store.saveAsync(file, { n: 3 });
  await Promise.all([first, second]);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { n: 3 });
  assert.deepStrictEqual(fs.readdirSync(root), ['c.json']);
  removeDir(root);
});

test('saveAsync keeps the old file and rejects when the write fails, and flush has nothing left to wait for', async () => {
  const root = dirOf();
  const file = path.join(root, 'd.json');
  store.save(file, { keep: true });
  const circular: Record<string, any> = {}; circular.me = circular;
  await assert.rejects(async () => store.saveAsync(file, circular));
  const blocked = path.join(root, 'sub');
  fs.writeFileSync(blocked, 'a file, not a folder');
  await assert.rejects(store.saveAsync(path.join(blocked, 'e.json'), { y: 1 }));
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { keep: true });
  assert.deepStrictEqual(fs.readdirSync(root).sort(), ['d.json', 'sub']);
  assert.strictEqual(await store.flushWithin(store.inUse(), 1000), true);
  removeDir(root);
});

test('flush waits for the saves in flight', async () => {
  const root = dirOf();
  const file = path.join(root, 'f.json');
  store.saveAsync(file, { z: 1 });
  assert.strictEqual(await store.flushWithin(store.inUse(), 5000), true);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { z: 1 });
  removeDir(root);
});

test('a store without saveAsync gets save', async () => {
  const inner = store.inUse();
  const seen = [];
  store.use({ ...inner, saveAsync: undefined, save: (f) => { seen.push(f); } });
  try { await store.saveAsync('/nowhere/x.json', { a: 1 }); } finally { store.use(inner); }
  assert.deepStrictEqual(seen, ['/nowhere/x.json']);
});
