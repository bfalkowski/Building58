// The restore test (ticket 1944): a seeded database is dumped with the real pg_dump, restored with the real pg_restore into an empty database,
// the store is opened on it, and every state file and log is compared with the first. Runs where TEST_POSTGRES_URL is set (CI) and pg_dump and
// pg_restore are installed at version 17 or later (the server's); otherwise it is skipped. The test also shows a restore into a
// database that already holds the store is refused and changes nothing.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import { execFileSync } from 'child_process';
import * as pg from '../store-postgres.ts';
import * as backup from '../backup.ts';
import { removeDir } from './helpers.ts';

const URL_TEXT = process.env.TEST_POSTGRES_URL || '';
const major = (text: string) => Number((text.match(/(\d+)(?:\.\d+)*/) || [])[1] || 0);

function why(): string {
  if (!URL_TEXT) return 'TEST_POSTGRES_URL is not set';
  if (!process.versions.bun) return 'the Postgres store runs on Bun only';
  try {
    const client = major(execFileSync('pg_dump', ['--version'], { encoding: 'utf8' }));
    execFileSync('pg_restore', ['--version']);
    return client >= 17 ? '' : 'pg_dump is version ' + client + ', older than the server (17)';
  } catch { return 'pg_dump or pg_restore is not installed'; }
}
const reason = why();
const skip = reason || false;
if (reason) console.log("backup-real: skipped, " + reason);

const FILES: Record<string, string> = {
  'tickets.json': JSON.stringify({ zebra: 1, apple: { b: [1, 2, { c: null }], a: 'text é ✓' }, '10': 'ten', '2': 'two' }),
  'settings.json': '{"mode":"on"}',
  'acceptance/runs/7/a/status.json': '{"ok":true}',
  'lessons.jsonl': '{"id":"L-1"}\n{"id":"L-2","text":"two\\nlines"}\n',
  'autopilot-runs.jsonl': '{"n":1}\n{"n":2}\n{"n":3}\n'
};

async function admin(sql: string) {
  const u = new URL(URL_TEXT);
  u.pathname = '/postgres';
  const db = pg.bunDb(u.toString());
  try { await db.run(sql); } finally { await db.close(); }
}
const at = (name: string) => { const u = new URL(URL_TEXT); u.pathname = '/' + name; return u.toString(); };

test('a dump of a seeded database restores into an empty one, and the store on it holds every file and log', { skip }, async () => {
  const stamp = process.pid + '_' + crypto.randomBytes(4).toString('hex');
  const names = { from: 'bk_from_' + stamp, to: 'bk_to_' + stamp };
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'backup-real-'));
  const seed = path.join(work, 'seed');
  for (const [name, text] of Object.entries(FILES)) { fs.mkdirSync(path.dirname(path.join(seed, name)), { recursive: true }); fs.writeFileSync(path.join(seed, name), text); }
  await admin('CREATE DATABASE ' + names.from);
  await admin('CREATE DATABASE ' + names.to);
  try {
    const first = await pg.open({ url: at(names.from), dir: seed });
    first.save(path.join(seed, 'tickets.json'), { changed: 'after the import', list: [1, 2, 3] });
    first.append(path.join(seed, 'lessons.jsonl'), '{"id":"L-3"}');
    first.append(path.join(seed, 'new.jsonl'), '{"made":"later"}');
    await first.flush();
    await first.close();

    const dumped = await backup.dump({ url: at(names.from), dir: path.join(work, 'dumps') });
    assert.strictEqual(dumped.ok, true, String(dumped.error));
    const file = path.join(work, 'dumps', String(dumped.file));

    await backup.restore({ url: at(names.to), file });
    await assert.rejects(backup.restore({ url: at(names.to), file }), /unchanged/);

    const empty = path.join(work, 'nothing-here');
    const a = await pg.open({ url: at(names.from), dir: empty });
    const b = await pg.open({ url: at(names.to), dir: empty });
    try {
      for (const name of Object.keys(FILES).concat(['new.jsonl'])) {
        const f = path.join(empty, name);
        if (name.endsWith('.jsonl')) {
          assert.ok(a.read(f) !== null, name + ' is in the first database');
          assert.strictEqual(b.read(f), a.read(f), name + ' is the same after the restore');
        } else {
          assert.deepStrictEqual(b.load(f, 'missing'), a.load(f, 'missing'), name + ' is the same after the restore');
          assert.notStrictEqual(b.load(f, 'missing'), 'missing');
        }
      }
      assert.deepStrictEqual(b.load(path.join(empty, 'tickets.json'), null), { changed: 'after the import', list: [1, 2, 3] });
      assert.strictEqual(b.read(path.join(empty, 'lessons.jsonl')), '{"id":"L-1"}\n{"id":"L-2","text":"two\\nlines"}\n{"id":"L-3"}\n');
    } finally { await a.close(); await b.close(); }
  } finally {
    await admin('DROP DATABASE IF EXISTS ' + names.from + ' WITH (FORCE)');
    await admin('DROP DATABASE IF EXISTS ' + names.to + ' WITH (FORCE)');
    removeDir(work);
  }
});
