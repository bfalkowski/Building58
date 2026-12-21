// relay/store.ts is the one place a state file is read and written (CLAUDE.md).
import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { relay, removeDir } from './helpers.ts';
import * as store from '../store.ts';

const dirOf = () => fs.mkdtempSync(path.join(os.tmpdir(), 'store-test-'));
const mode = (p) => fs.statSync(p).mode & 0o777;

test('save writes the file private and a new folder private', () => {
  const root = dirOf();
  const file = path.join(root, 'a', 'b.json');
  store.save(file, { x: 1 });
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { x: 1 });
  assert.strictEqual(mode(file), 0o600);
  assert.strictEqual(mode(path.dirname(file)), 0o700);
  assert.deepStrictEqual(fs.readdirSync(path.dirname(file)), ['b.json'], 'no temporary file is left');
  removeDir(root);
});

test('save makes the file durable before the rename, and the folder after it', () => {
  const root = dirOf();
  const file = path.join(root, 'b.json');
  const calls = [];
  const real = { fsync: fs.fsyncSync, rename: fs.renameSync };
  fs.fsyncSync = (fd) => { calls.push('fsync'); return real.fsync(fd); };
  fs.renameSync = (a, b) => { calls.push('rename'); return real.rename(a, b); };
  try { store.save(file, { y: 2 }); } finally { fs.fsyncSync = real.fsync; fs.renameSync = real.rename; }
  assert.deepStrictEqual(calls, ['fsync', 'rename', 'fsync']);
  removeDir(root);
});

test('save keeps the old file when the write fails', () => {
  const root = dirOf();
  const file = path.join(root, 'c.json');
  store.save(file, { keep: true });
  const circular: Record<string, any> = {}; circular.me = circular;
  assert.throws(() => store.save(file, circular));
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { keep: true });
  assert.deepStrictEqual(fs.readdirSync(root), ['c.json']);
  removeDir(root);
});

test('load gives the empty value for a missing file, and makes a loose file private', () => {
  const root = dirOf();
  const file = path.join(root, 'd.json');
  assert.deepStrictEqual(store.load(file, { none: 1 }), { none: 1 });
  fs.writeFileSync(file, '{"a":1}', { mode: 0o644 });
  fs.chmodSync(file, 0o644);
  assert.deepStrictEqual(store.load(file, {}), { a: 1 });
  assert.strictEqual(mode(file), 0o600);
  removeDir(root);
});

test('load sets an unreadable file aside and starts empty', () => {
  const root = dirOf();
  const file = path.join(root, 'e.json');
  fs.writeFileSync(file, '{"a":');
  const saw = [];
  const log = console.error; console.error = (m) => saw.push(m);
  try { assert.deepStrictEqual(store.load(file, {}), {}); } finally { console.error = log; }
  assert.ok(!fs.existsSync(file));
  const aside = fs.readdirSync(root).filter((f) => f.startsWith('e.json.unreadable-'));
  assert.strictEqual(aside.length, 1);
  assert.strictEqual(fs.readFileSync(path.join(root, aside[0]), 'utf8'), '{"a":');
  assert.ok(saw.some((m) => m.includes('Kept it as')));
  removeDir(root);
});

test('load sets a wrong-shaped file aside and starts empty', () => {
  for (const text of ['0', '"x"', '[]', '[1]']) {
    const root = dirOf();
    const file = path.join(root, 's.json');
    fs.writeFileSync(file, text);
    const log = console.error; console.error = () => {};
    try { assert.deepStrictEqual(store.load(file, {}, store.isRecord), {}); } finally { console.error = log; }
    assert.ok(!fs.existsSync(file));
    const aside = fs.readdirSync(root).filter((f) => f.startsWith('s.json.unreadable-'));
    assert.strictEqual(aside.length, 1);
    assert.strictEqual(fs.readFileSync(path.join(root, aside[0]), 'utf8'), text);
    removeDir(root);
  }
});

test('isRecord accepts only a plain object', () => {
  assert.strictEqual(store.isRecord({}), true);
  assert.strictEqual(store.isRecord({ a: 1 }), true);
  for (const v of [null, [], [1], 0, 'x', true]) assert.strictEqual(store.isRecord(v), false);
});

test('load keeps a file that has the right shape', () => {
  const root = dirOf();
  const file = path.join(root, 's.json');
  fs.writeFileSync(file, '{"a":1}');
  assert.deepStrictEqual(store.load(file, {}, store.isRecord), { a: 1 });
  assert.ok(fs.existsSync(file));
  removeDir(root);
});

test('secure makes the state folder 0700 and the files in it 0600', () => {
  const root = dirOf();
  fs.chmodSync(root, 0o755);
  fs.writeFileSync(path.join(root, 'tasks.json'), '{}');
  fs.chmodSync(path.join(root, 'tasks.json'), 0o644);
  fs.writeFileSync(path.join(root, 'tool.sh'), '#!/bin/sh\n');
  fs.chmodSync(path.join(root, 'tool.sh'), 0o755);
  fs.mkdirSync(path.join(root, 'sub'), { mode: 0o755 });
  store.secure(root);
  assert.strictEqual(mode(root), 0o700);
  assert.strictEqual(mode(path.join(root, 'tasks.json')), 0o600);
  assert.strictEqual(mode(path.join(root, 'tool.sh')), 0o700, 'a script keeps its owner execute bit');
  assert.strictEqual(mode(path.join(root, 'sub')), 0o755, 'a folder inside is left as it is');
  store.secure(path.join(root, 'nowhere'));
  removeDir(root);
});

test('with a session user, secure makes the state folder 0711, so a session passes through it but cannot list it', () => {
  const root = dirOf();
  fs.writeFileSync(path.join(root, 'tasks.json'), '{}');
  fs.chmodSync(path.join(root, 'tasks.json'), 0o644);
  const was = process.env.ROOM_SESSION_USER;
  process.env.ROOM_SESSION_USER = 'session';
  try { store.secure(root); } finally { if (was === undefined) delete process.env.ROOM_SESSION_USER; else process.env.ROOM_SESSION_USER = was; }
  assert.strictEqual(mode(root), 0o711);
  assert.strictEqual(mode(path.join(root, 'tasks.json')), 0o600);
  removeDir(root);
});

test('a relay with no state folder makes it 0700', async () => {
  const home = fs.realpathSync(dirOf());
  const R = await relay({}, home);
  try { assert.strictEqual(mode(path.join(home, '.office-world')), 0o700); } finally { await R.stop(); removeDir(home); }
});

test('a relay makes its state folder 0700 and every state file it writes 0600', async () => {
  const home = fs.realpathSync(dirOf());
  const state = path.join(home, '.office-world');
  fs.mkdirSync(state, { mode: 0o755 });
  fs.chmodSync(state, 0o755);
  fs.writeFileSync(path.join(state, 'tasks.json'), '{}');
  fs.chmodSync(path.join(state, 'tasks.json'), 0o644);
  const R = await relay({}, home);
  try {
    assert.strictEqual(mode(state), 0o700);
    await R.call('POST', '/chat', { text: 'hello' }).catch(() => {});
    await R.call('POST', '/jams', {}).catch(() => {});
    const files = fs.readdirSync(state, { withFileTypes: true }).filter((d) => d.isFile());
    assert.ok(files.some((d) => d.name.endsWith('.json')));
    const loose = files.filter((d) => mode(path.join(state, d.name)) !== 0o600).map((d) => d.name);
    assert.deepStrictEqual(loose, []);
  } finally { await R.stop(); removeDir(home); }
});

test('no module but relay/store.ts writes a temporary file and renames it', () => {
  const root = path.join(import.meta.dirname, '..');
  const found = [];
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).forEach((d) => {
    const p = path.join(dir, d.name);
    if (d.isDirectory()) { if (d.name !== 'test' && d.name !== 'node_modules') walk(p); return; }
    if (!/\.(c|m)?[jt]s$/.test(d.name) || p === path.join(root, 'store.ts')) return;
    if (/renameSync\(\s*(tmp|[^,)]*\.tmp)\b/.test(fs.readFileSync(p, 'utf8'))) found.push(path.relative(root, p));
  });
  walk(root);
  assert.deepStrictEqual(found, [], 'these keep their own write-and-rename block: use store.save');
});

test('isRecordOfRecords accepts an object of objects and refuses a null entry, a number, an array or a non-object', () => {
  assert.ok(store.isRecordOfRecords({}));
  assert.ok(store.isRecordOfRecords({ a: { cwd: '/x' } }));
  for (const bad of [{ a: null }, { a: 0 }, { a: [] }, { a: {}, b: 'x' }, 0, [], 'x']) assert.ok(!store.isRecordOfRecords(bad), JSON.stringify(bad));
});

test('isRecordOf(check) accepts an object whose entries all pass check, and isListOfRecords a list of objects', () => {
  const hasPrs = store.isRecordOf((e) => store.isRecord(e) && store.isRecord(e.prs));
  assert.ok(hasPrs({}) && hasPrs({ a: { prs: {} } }));
  for (const bad of [{ a: null }, { a: {} }, { a: { prs: [] } }, [], 0]) assert.ok(!hasPrs(bad), JSON.stringify(bad));
  assert.ok(store.isListOfRecords([]) && store.isListOfRecords([{}]));
  for (const bad of [[null], {}, [1], 'x']) assert.ok(!store.isListOfRecords(bad), JSON.stringify(bad));
});

test('isRecordOfLists accepts channels of session lists and refuses a null session, a non-list or a non-object', () => {
  assert.ok(store.isRecordOfLists({}));
  assert.ok(store.isRecordOfLists({ a: [], b: [{ sessionId: 'x' }] }));
  for (const bad of [{ a: [null] }, { a: {} }, { a: 0 }, { a: [1] }, [], 0]) assert.ok(!store.isRecordOfLists(bad), JSON.stringify(bad));
});

test('load sets aside a file with a null entry when asked for records of records, and starts empty', () => {
  const root = dirOf();
  const file = path.join(root, 'lead.json');
  fs.writeFileSync(file, '{"a":null}');
  assert.deepStrictEqual(store.load(file, {}, store.isRecordOfRecords), {});
  assert.ok(fs.readdirSync(root).some((f) => f.startsWith('lead.json.unreadable-')));
  removeDir(root);
});

test('every state file read in relay/ passes a shape check, except the files that check their own', () => {
  const own = ['metrics.ts', 'pause.ts', 'rollback.ts', 'update-steps.ts'];
  const dir = path.join(import.meta.dirname, '..');
  const files = [dir, path.join(dir, 'ticket-stores')].flatMap((d) => fs.readdirSync(d).filter((f) => /\.(c|m)?[jt]s$/.test(f)).map((f) => path.join(d, f)));
  const bare = new Set();
  for (const f of files) {
    for (const call of fs.readFileSync(f, 'utf8').match(/files\.load\((?:[^()]|\([^()]*\))*\)/g) || []) {
      if (!/files\.isRecord|Array\.isArray/.test(call)) bare.add(path.basename(f));
    }
  }
  assert.deepStrictEqual([...bare].sort(), own);
});

test('a store put in use takes the saves and loads of every caller, and use gives back the one it replaced', () => {
  const kept = new Map();
  const mine: store.Store = { load: (f, empty) => (kept.has(f) ? kept.get(f) : empty), save: (f, v) => { kept.set(f, v); }, write: () => {}, secure: () => {}, read: () => null, append: () => {} };
  const before = store.use(mine);
  try {
    store.save('/nowhere/x.json', { a: 1 });
    assert.deepStrictEqual(store.load('/nowhere/x.json', {}), { a: 1 });
    assert.ok(!fs.existsSync('/nowhere'), 'the files store was not reached');
    assert.strictEqual(store.inUse(), mine);
  } finally { assert.strictEqual(store.use(before), mine); }
  assert.deepStrictEqual(store.load('/nowhere/x.json', { none: 1 }), { none: 1 });
});
