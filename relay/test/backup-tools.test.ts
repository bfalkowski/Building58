// The start check of the backup's program (relay/backup-tools.ts): pg_dump missing, older than the server, or fine.
import test from 'node:test';
import assert from 'node:assert';
import { majorOf, check } from '../backup-tools.ts';

const ran = (code: number, text: string) => async () => ({ code, text });

test('the major version is read from the line pg_dump prints, and from the server number', () => {
  assert.strictEqual(majorOf('pg_dump (PostgreSQL) 17.2 (Debian 17.2-1.pgdg120+1)'), 17);
  assert.strictEqual(majorOf('pg_dump (PostgreSQL) 9.6.24'), 9);
  assert.strictEqual(majorOf('nothing'), null);
});

test('pg_dump missing gives a refusal with the reason, and pg_dump of the server major gives none', async () => {
  const missing = await check({ run: ran(1, 'Executable not found in $PATH: pg_dump'), serverMajor: async () => 17 });
  assert.strictEqual(missing.ok, false);
  assert.match(missing.line, /pg_dump is missing/);
  const present = await check({ run: ran(0, 'pg_dump (PostgreSQL) 17.2'), serverMajor: async () => 17 });
  assert.deepStrictEqual(present, { ok: true, line: null });
});

test('a pg_dump older than the server is refused and a newer one is allowed', async () => {
  const old = await check({ run: ran(0, 'pg_dump (PostgreSQL) 15.4'), serverMajor: async () => 17 });
  assert.strictEqual(old.ok, false);
  assert.match(old.line, /version 15.*server.*17/);
  const newer = await check({ run: ran(0, 'pg_dump (PostgreSQL) 18.0'), serverMajor: async () => 17 });
  assert.strictEqual(newer.ok, true);
});

test('a server that cannot be asked does not stop a pg_dump that runs', async () => {
  const r = await check({ run: ran(0, 'pg_dump (PostgreSQL) 17.2'), serverMajor: async () => { throw new Error('down'); } });
  assert.strictEqual(r.ok, true);
});
