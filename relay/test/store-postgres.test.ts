// The Postgres store (relay/store-postgres.ts) against the files store: the same values after a restart, an import of a whole state folder that
// answers as the files did and runs once, a failed commit that is logged and tried again, and the choice of store at start (relay/store-start.ts).
// The server is a stand-in (relay/test/fake-sql.ts), as no Postgres runs in CI yet (ticket 1527).
import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { removeDir } from './helpers.ts';
import * as fake from './fake-sql.ts';
import * as pg from '../store-postgres.ts';
import * as startup from '../store-start.ts';
import { files, isRecord } from '../store.ts';

const FAKE_URL = ['postgres://me', 'hunter2@db/x'].join(':');
const dirOf = () => fs.mkdtempSync(path.join(os.tmpdir(), 'store-pg-'));
const quiet = async (fn) => { const saw: string[] = []; const log = console.error; console.error = (m) => saw.push(String(m)); try { await fn(); } finally { console.error = log; } return saw; };
const server = () => fake.open();
const restart = async (s, dir) => pg.open({ db: fake.open(s.data).db, dir });

const SAMPLE = { zebra: 1, apple: { b: [1, 2, { c: null }], a: 'text' }, '10': 'ten', '2': 'two', nested: { 'long key': true, k: false } };

const stores = {
  files: async () => ({ store: files(), again: async () => files(), flush: async () => {} }),
  postgres: async (dir) => { const s = server(); const store = await pg.open({ db: s.db, dir }); return { store, again: () => restart(s, dir), flush: () => store.flush() }; }
};

for (const name of Object.keys(stores)) {
  test(name + ': a value saved is the same after a restart, key order too', async () => {
    const dir = dirOf();
    const { store, again, flush } = await stores[name](dir);
    const file = path.join(dir, 'a.json');
    store.save(file, SAMPLE);
    store.save(path.join(dir, 'sub', 'b.json'), [1, 'two']);
    await flush();
    const later = await again();
    assert.deepStrictEqual(later.load(file, {}), SAMPLE);
    assert.deepStrictEqual(Object.keys(later.load(file, {})), Object.keys(JSON.parse(JSON.stringify(SAMPLE))));
    assert.deepStrictEqual(later.load(path.join(dir, 'sub', 'b.json'), []), [1, 'two']);
    assert.deepStrictEqual(later.load(path.join(dir, 'none.json'), { none: 1 }), { none: 1 });
    removeDir(dir);
  });

  test(name + ': a log written and appended to is the same after a restart', async () => {
    const dir = dirOf();
    const { store, again, flush } = await stores[name](dir);
    const file = path.join(dir, 'x.jsonl');
    assert.strictEqual(store.read(file), null);
    store.write(file, '{"a":1}\n{"a":2}\n');
    store.append(file, '{"a":3}');
    await flush();
    assert.strictEqual((await again()).read(file), '{"a":1}\n{"a":2}\n{"a":3}\n');
    store.write(file, '{"a":9}\n');
    await flush();
    assert.strictEqual((await again()).read(file), '{"a":9}\n');
    removeDir(dir);
  });

  test(name + ': a value that fails the shape check is kept aside and the caller starts empty', async () => {
    const dir = dirOf();
    const { store, flush } = await stores[name](dir);
    const file = path.join(dir, 's.json');
    store.save(file, [1, 2]);
    await flush();
    const saw = await quiet(async () => { assert.deepStrictEqual(store.load(file, {}, isRecord), {}); });
    assert.match(saw.join('\n'), /s\.json/);
    removeDir(dir);
  });
}

function folder() {
  const dir = dirOf();
  const put = (name, text) => { fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true }); fs.writeFileSync(path.join(dir, name), text); };
  put('tickets.json', JSON.stringify(SAMPLE, null, 2));
  put('settings.json', '{"mode":"on"}\n');
  put('acceptance/runs/7/a/status.json', '{"ok":true}');
  put('lessons.jsonl', '{"id":"L-1"}\n\n{"id":"L-2"}\n');
  put('hook-queue.jsonl', '{"hook":1}\n');
  put('worktrees/Repo/task/state.json', '{"no":1}');
  put('seats/lead/x.json', '{"no":2}');
  put('broken.json', '{"a":');
  put('stuck.json.unreadable-5', 'x');
  put('null.json', 'null');
  put('plain.txt', 'hello');
  return { dir, put };
}

test('an import of a full state folder gives the answers the files gave, leaves the files, and skips what is not state', async () => {
  const { dir } = folder();
  const before = fs.readdirSync(dir, { recursive: true }).sort();
  const s = server();
  const saw = await quiet(async () => {
    const store = await pg.open({ db: s.db, dir });
    const same = files();
    for (const name of ['tickets.json', 'settings.json', 'acceptance/runs/7/a/status.json']) assert.deepStrictEqual(store.load(path.join(dir, name), 'none'), same.load(path.join(dir, name), 'none'), name);
    assert.strictEqual(store.read(path.join(dir, 'lessons.jsonl')), '{"id":"L-1"}\n{"id":"L-2"}\n');
    assert.strictEqual(store.read(path.join(dir, 'hook-queue.jsonl')), null, 'a hook writes it while the relay is down, so it stays a file');
    for (const name of ['worktrees/Repo/task/state.json', 'seats/lead/x.json', 'broken.json', 'null.json', 'plain.txt']) assert.strictEqual(store.load(path.join(dir, name), 'none'), 'none', name);
  });
  assert.match(saw.join('\n'), /broken\.json is not JSON/);
  assert.match(saw.join('\n'), /Imported 3 state files and 1 logs/);
  assert.deepStrictEqual(fs.readdirSync(dir, { recursive: true }).sort(), before, 'no file added, moved or removed');
  assert.strictEqual(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8'), '{"mode":"on"}\n');
  removeDir(dir);
});

test('a second start does not import again, even when the files changed', async () => {
  const { dir, put } = folder();
  const s = server();
  await quiet(() => pg.open({ db: s.db, dir }));
  const store = await pg.open({ db: fake.open(s.data).db, dir });
  store.save(path.join(dir, 'settings.json'), { mode: 'saved in postgres' });
  await store.flush();
  put('settings.json', '{"mode":"edited file"}');
  put('new.json', '{"new":1}');
  const saw = await quiet(async () => {
    const third = fake.open(s.data);
    const again = await pg.open({ db: third.db, dir });
    assert.deepStrictEqual(again.load(path.join(dir, 'settings.json'), {}), { mode: 'saved in postgres' });
    assert.deepStrictEqual(again.load(path.join(dir, 'new.json'), 'none'), 'none');
    assert.ok(!third.state.statements.some((t) => t.startsWith('INSERT INTO state_files')), 'nothing was written at start');
  });
  assert.deepStrictEqual(saw, []);
  removeDir(dir);
});

test('a relay that starts after another has imported takes the mark and imports nothing', async () => {
  const { dir } = folder();
  const s = server();
  await quiet(() => pg.open({ db: s.db, dir }));
  const second = fake.open(s.data);
  const saw = await quiet(() => pg.open({ db: second.db, dir }));
  assert.deepStrictEqual(saw, []);
  assert.ok(second.state.statements.some((t) => t.startsWith('SELECT pg_advisory_xact_lock')), 'it held the lock before it looked at the mark');
  assert.ok(!second.state.statements.some((t) => t.startsWith('INSERT INTO')));
  removeDir(dir);
});

test('a start refuses a database in a newer format', async () => {
  const dir = dirOf();
  const s = server();
  const store = await pg.open({ db: s.db, dir });
  store.save(path.join(dir, 'a.json'), { a: 1 });
  await store.flush();
  const table = [...s.data.tables.values()].find((t) => t.kind === 'state');
  table.rows[0].format = pg.FORMAT + 1;
  await assert.rejects(() => pg.open({ db: fake.open(s.data).db, dir }), /format/);
  removeDir(dir);
});

test('a failed commit is logged, kept, and written at the next save, in order', async () => {
  const dir = dirOf();
  const s = server();
  const store = await pg.open({ db: s.db, dir, url: FAKE_URL });
  const a = path.join(dir, 'a.json'), b = path.join(dir, 'b.json');
  store.save(a, { v: 1 });
  await store.flush();
  s.failNext(1);
  const saw = await quiet(async () => {
    store.save(a, { v: 2 });
    store.save(b, { v: 'b' });
    await store.flush();
  });
  assert.match(saw.join('\n'), /Could not save a\.json to postgres.*tried again/);
  assert.ok(!saw.join('\n').includes('hunter2'));
  assert.deepStrictEqual((await restart(s, dir)).load(a, {}), { v: 1 }, 'the database still holds the last commit');
  assert.deepStrictEqual(store.load(a, {}), { v: 2 }, 'memory has the change');
  store.save(a, { v: 3 });
  await store.flush();
  const later = await restart(s, dir);
  assert.deepStrictEqual(later.load(a, {}), { v: 3 });
  assert.deepStrictEqual(later.load(b, {}), { v: 'b' }, 'the save behind the failed one was written too');
  removeDir(dir);
});

test('a save is one transaction, and nothing behind a failed save is written before it', async () => {
  const dir = dirOf();
  const s = server();
  const store = await pg.open({ db: s.db, dir });
  const written = [];
  const run = s.db.tx;
  s.db.tx = async (fn) => run(async (r) => fn(async (text, params) => { if (/^INSERT INTO s_/.test(text)) written.push(JSON.parse(params[1])); return r(text, params); }));
  s.failNext(1);
  await quiet(async () => {
    store.save(path.join(dir, 'a.json'), { n: 1 });
    store.save(path.join(dir, 'b.json'), { n: 2 });
    await store.flush();
  });
  assert.deepStrictEqual(written, [{ n: 1 }], 'the second save waits for the first');
  await store.flush();
  assert.deepStrictEqual(written, [{ n: 1 }, { n: 1 }, { n: 2 }]);
  removeDir(dir);
});

test('a crash between a change and its commit leaves the last commit, whole', async () => {
  const dir = dirOf();
  const s = server();
  const store = await pg.open({ db: s.db, dir });
  const file = path.join(dir, 'a.json');
  store.save(file, { v: 'committed' });
  await store.flush();
  s.failNext(1);
  await quiet(async () => { store.save(file, { v: 'lost', extra: [1, 2, 3] }); await store.flush(); });
  assert.deepStrictEqual((await restart(s, dir)).load(file, {}), { v: 'committed' });
});

test('saves of one file that wait behind a failure are replaced by the newest', async () => {
  const dir = dirOf();
  const s = server();
  const store = await pg.open({ db: s.db, dir });
  const file = path.join(dir, 'a.json');
  s.failNext(1);
  await quiet(async () => {
    store.save(file, { v: 1 });
    store.save(file, { v: 2 });
    store.save(file, { v: 3 });
    store.save(file, { v: 4 });
    await store.flush();
  });
  const before = s.state.transactions;
  await store.flush();
  assert.strictEqual(s.state.transactions - before, 2, 'the failed head, then the newest');
  assert.deepStrictEqual((await restart(s, dir)).load(file, {}), { v: 4 });
  removeDir(dir);
});

test('save throws for a value that cannot be saved, and keeps the old one', async () => {
  const dir = dirOf();
  const s = server();
  const store = await pg.open({ db: s.db, dir });
  const file = path.join(dir, 'a.json');
  store.save(file, { keep: true });
  const circular: Record<string, any> = {}; circular.me = circular;
  assert.throws(() => store.save(file, circular));
  assert.throws(() => store.save(file, undefined));
  assert.deepStrictEqual(store.load(file, {}), { keep: true });
  removeDir(dir);
});

test('write of something that is not a log is a file, and files outside the folder are keyed by their whole path', async () => {
  const dir = dirOf(), other = dirOf();
  const s = server();
  const store = await pg.open({ db: s.db, dir });
  store.write(path.join(dir, 'script.sh'), 'echo 1\n');
  assert.strictEqual(fs.readFileSync(path.join(dir, 'script.sh'), 'utf8'), 'echo 1\n');
  store.save(path.join(other, 'o.json'), { o: 1 });
  await store.flush();
  assert.ok(s.data.files.has(path.join(other, 'o.json')));
  assert.deepStrictEqual((await restart(s, dir)).load(path.join(other, 'o.json'), {}), { o: 1 });
  removeDir(dir); removeDir(other);
});

test('table names are safe and differ for different files', () => {
  const names = ['a.json', 'a_json', 'A.json', 'x/y.json', "q'; drop table x; --.json", 'a'.repeat(200) + '.json'].map((k) => pg.tableOf(k, 'state'));
  assert.strictEqual(new Set(names).size, names.length);
  for (const n of names) assert.match(n, /^s_[a-z0-9_]{1,40}_[0-9a-f]{8}$/);
  assert.ok(pg.tableOf('a.jsonl', 'log').startsWith('l_'));
});

test('the store is chosen from the environment at start: files by default, postgres on request, anything else stops', async () => {
  assert.deepStrictEqual(startup.choose({}), { name: 'files', url: '' });
  assert.deepStrictEqual(startup.choose({ RELAY_STORE: ' Postgres ', RELAY_DATABASE_URL: 'postgres://h/d' }), { name: 'postgres', url: 'postgres://h/d' });
  assert.throws(() => startup.choose({ RELAY_STORE: 'sqlite' }), /must be files or postgres/);
  assert.throws(() => startup.choose({ RELAY_STORE: 'postgres' }), /RELAY_DATABASE_URL is not set/);
});

test('start removes the connection string from the environment, uses the store opened, and never prints the string', async () => {
  const { use, inUse } = await import('../store.ts');
  const before = inUse();
  const env: Record<string, string> = { RELAY_STORE: 'postgres', RELAY_DATABASE_URL: FAKE_URL };
  try {
    const given = [];
    const mine = { ...files(), name: 'mine' };
    assert.strictEqual(await startup.start(env, '/state', async (o) => { given.push(o); return mine as any; }), 'postgres');
    assert.deepStrictEqual(given, [{ url: FAKE_URL, dir: '/state' }]);
    assert.strictEqual(env.RELAY_DATABASE_URL, undefined);
    assert.strictEqual(inUse(), mine);
    use(before);
    const failing = { RELAY_STORE: 'postgres', RELAY_DATABASE_URL: FAKE_URL };
    await assert.rejects(() => startup.start(failing, '/state', async (o) => { throw new Error('cannot reach ' + o.url); }), (e: Error) => /Could not open the postgres store: cannot reach \[database\]/.test(e.message) && !e.message.includes('hunter2'));
    assert.strictEqual(inUse(), before, 'no fall back to a half open store');
    const plain = { RELAY_STORE: 'files', RELAY_DATABASE_URL: FAKE_URL };
    assert.strictEqual(await startup.start(plain, '/state'), 'files');
    assert.strictEqual(plain.RELAY_DATABASE_URL, undefined);
  } finally { use(before); }
});

test('a value jsonb refuses is set aside and logged, and the saves behind it are written; a failure that may pass is still tried again', async () => {
  const dir = dirOf();
  const s = server();
  const store = await pg.open({ db: s.db, dir, url: FAKE_URL });
  const bad = path.join(dir, 'bad.json'), good = path.join(dir, 'good.json'), log = path.join(dir, 'x.jsonl');
  const saw = await quiet(async () => {
    store.save(bad, { text: 'a\u0000b' });
    store.save(good, { ok: 1 });
    store.append(log, '{"a":"x\u0000"}');
    store.append(log, '{"a":2}');
    await store.flush();
  });
  assert.match(saw.join('\n'), /bad\.json.*set aside/);
  assert.ok(!saw.join('\n').includes('hunter2'));
  const later = await restart(s, dir);
  assert.deepStrictEqual(later.load(good, {}), { ok: 1 }, 'the save behind the refused one was written');
  assert.strictEqual(later.load(bad, 'none'), 'none', 'the refused value is not in the database');
  assert.strictEqual(later.read(log), '{"a":2}\n', 'the refused line is not in the log, the next one is');
  assert.strictEqual(store.read(log), '{"a":2}\n', 'the refused line is not kept in memory either, so a later rewrite does not send it again');
  const kept = fs.readdirSync(path.join(dir, 'quarantine')).map((n) => fs.readFileSync(path.join(dir, 'quarantine', n), 'utf8'));
  assert.ok(kept.some((t) => t.includes('a\\u0000b')), 'the value is kept aside in a file');
  assert.ok(kept.some((t) => t.includes('{"a":"x\u0000"}')), 'the line is kept aside in a file');
  s.failNext(1);
  const again = await quiet(async () => { store.save(good, { ok: 2 }); await store.flush(); });
  assert.match(again.join('\n'), /tried again/);
  assert.strictEqual(fs.readdirSync(path.join(dir, 'quarantine')).length, kept.length, 'a lost connection is not set aside');
  await store.flush();
  assert.deepStrictEqual((await restart(s, dir)).load(good, {}), { ok: 2 });
  removeDir(dir);
});

test('an add whose commit worked but whose reply was lost is stored once, and a different add with the same text is stored too', async () => {
  const dir = dirOf();
  const s = server();
  const store = await pg.open({ db: s.db, dir });
  const log = path.join(dir, 'x.jsonl');
  store.append(log, '{"a":1}');
  await store.flush();
  s.lostReply(1);
  await quiet(async () => { store.append(log, '{"a":2}'); await store.flush(); });
  await store.flush();
  store.append(log, '{"a":2}');
  await store.flush();
  assert.strictEqual((await restart(s, dir)).read(log), '{"a":1}\n{"a":2}\n{"a":2}\n');
  removeDir(dir);
});

test('flushWithin gives up on a flush that hangs, and passes on one that ends or fails', async () => {
  const { flushWithin } = await import('../store.ts');
  const hung = { flush: () => new Promise<void>(() => {}) } as any;
  assert.strictEqual(await flushWithin(hung, 20), false);
  assert.strictEqual(await flushWithin({ flush: async () => {} } as any, 1000), true);
  assert.strictEqual(await flushWithin({} as any, 1000), true, 'a store with no flush has nothing to wait for');
  assert.strictEqual(await flushWithin({ flush: async () => { throw new Error('x'); } } as any, 1000), false);
});

test('a first add that fails does not leave the table without its unique index: the next add is stored', async () => {
  const dir = dirOf();
  const s = server();
  const store = await pg.open({ db: s.db, dir });
  const log = path.join(dir, 'fresh.jsonl');
  s.failNext(1);
  await quiet(async () => { store.append(log, '{"a":1}'); await store.flush(); });
  await store.flush();
  store.append(log, '{"a":2}');
  await store.flush();
  assert.strictEqual((await restart(s, dir)).read(log), '{"a":1}\n{"a":2}\n');
  const other = path.join(dir, 'other.jsonl');
  await quiet(async () => { store.append(other, '{"b":"x\u0000"}'); store.append(other, '{"b":2}'); await store.flush(); });
  assert.strictEqual((await restart(s, dir)).read(other), '{"b":2}\n', 'a refused first add does not block the next');
  removeDir(dir);
});

test('status gives the saves waiting and the time of the last write: a failed commit keeps them waiting, a good flush empties them', async () => {
  const dir = dirOf();
  const s = server();
  const store = await pg.open({ db: s.db, dir, url: FAKE_URL });
  assert.deepStrictEqual(store.status(), { queue: 0, lastSaveAt: null });
  const a = path.join(dir, 'a.json'), b = path.join(dir, 'b.json');
  await quiet(async () => {
    s.failNext(1);
    store.save(a, { v: 1 });
    store.save(b, { v: 2 });
    await store.flush();
  });
  assert.deepStrictEqual(store.status(), { queue: 2, lastSaveAt: null });
  await store.flush();
  const done = store.status();
  assert.strictEqual(done.queue, 0);
  assert.ok(Number.isFinite(done.lastSaveAt));
  removeDir(dir);
});

test('storeName says which store start chose', async () => {
  const { use, inUse } = await import('../store.ts');
  const before = inUse();
  try {
    await startup.start({ RELAY_STORE: 'postgres', RELAY_DATABASE_URL: FAKE_URL }, '/state', async () => ({ ...files() }) as any);
    assert.strictEqual(startup.storeName(), 'postgres');
    await startup.start({ RELAY_STORE: 'files' }, '/state');
    assert.strictEqual(startup.storeName(), 'files');
  } finally { use(before); }
});
