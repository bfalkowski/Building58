// The Postgres store's backup (relay/backup.ts): the command a dump runs holds no password and the file name holds none, a failed dump leaves no
// half file and keeps the old dumps, dumps older than 14 days are pruned after a good one, a dump is due after 24 hours, and a restore into a
// database that holds tables is refused. The program is a stand-in; the real pg_dump and pg_restore run against a real server in
// relay/test/backup-real.test.ts.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import * as backup from '../backup.ts';
import type { Runner } from '../backup.ts';
import { removeDir } from './helpers.ts';

const PASSWORD = 'p4ss/w0rd:with@odd chars';
const URL_TEXT = 'postgres://building58:' + encodeURIComponent(PASSWORD) + '@postgres:5432/building58';
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'backup-'));
const NOW = new Date('2026-12-27T03:04:05Z');

function recorder(code = 0, text = '') {
  const calls: { program: string; args: string[]; env: Record<string, string> }[] = [];
  const runner: Runner = async (program, args, env) => {
    calls.push({ program, args, env });
    const at = args.indexOf('--file');
    if (at >= 0) fs.writeFileSync(args[at + 1], 'PGDMP');
    return { code, text };
  };
  return { calls, runner };
}

test('a dump passes the password in the environment only, and names the file by its time', async () => {
  const dir = tmp();
  const { calls, runner } = recorder();
  const logged: string[] = [];
  const log = console.error; console.error = (m) => logged.push(String(m));
  try {
    const r = await backup.dump({ url: URL_TEXT, dir, now: NOW, runner });
    assert.strictEqual(r.ok, true);
    assert.strictEqual(r.file, 'building58-20261227-030405.dump');
    assert.strictEqual(calls[0].program, 'pg_dump');
    assert.ok(calls[0].args.includes('--format=custom'));
    assert.strictEqual(calls[0].env.PGPASSWORD, PASSWORD);
    const everything = calls[0].args.join(' ') + fs.readdirSync(dir).join(' ') + fs.readFileSync(path.join(dir, 'last-backup.json'), 'utf8') + logged.join(' ');
    for (const secret of [PASSWORD, encodeURIComponent(PASSWORD), 'p4ss']) assert.ok(!everything.includes(secret), 'the password is nowhere but the environment');
    assert.deepStrictEqual(fs.readdirSync(dir).sort(), ['building58-20261227-030405.dump', 'last-backup.json']);
    assert.strictEqual(fs.statSync(path.join(dir, r.file)).mode & 0o777, 0o600);
    assert.strictEqual(backup.last(dir)!.file, r.file);
  } finally { console.error = log; removeDir(dir); }
});

test('a failed dump leaves no half file, keeps the old dumps, never shows the password, and is recorded', async () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'building58-20261226-030000.dump'), 'old');
  const { runner } = recorder(1, 'pg_dump: error: connection to server failed: password ' + PASSWORD + ' refused for ' + URL_TEXT);
  const logged: string[] = [];
  const log = console.error; console.error = (m) => logged.push(String(m));
  try {
    const r = await backup.dump({ url: URL_TEXT, dir, now: NOW, runner });
    assert.strictEqual(r.ok, false);
    assert.match(String(r.error), /code 1/);
    assert.deepStrictEqual(fs.readdirSync(dir).sort(), ['building58-20261226-030000.dump', 'last-backup.json']);
    assert.strictEqual(backup.last(dir)!.ok, false);
    assert.ok(!(logged.join(' ') + r.error).includes(PASSWORD));
    assert.match(logged.join(' '), /backup failed/);
  } finally { console.error = log; removeDir(dir); }
});

test('after a good dump, dumps older than 14 days are removed and newer ones and other files stay', async () => {
  const dir = tmp();
  for (const n of ['building58-20261212-030000.dump', 'building58-20261213-030405.dump', 'building58-20261214-030000.dump', 'building58-20261201-030000.dump.partial', 'building58-20261227-020000.dump.partial', 'notes.txt']) fs.writeFileSync(path.join(dir, n), 'x');
  try {
    await backup.dump({ url: URL_TEXT, dir, now: NOW, runner: recorder().runner });
    assert.deepStrictEqual(fs.readdirSync(dir).sort(), ['building58-20261213-030405.dump', 'building58-20261214-030000.dump', 'building58-20261227-020000.dump.partial', 'building58-20261227-030405.dump', 'last-backup.json', 'notes.txt']);
  } finally { removeDir(dir); }
});

test('a dump is due with none, not due within 24 hours of the newest, and due after', async () => {
  const dir = tmp();
  try {
    assert.strictEqual(backup.due(dir, NOW), true);
    fs.writeFileSync(path.join(dir, 'building58-20261227-030405.dump'), 'x');
    assert.strictEqual(backup.due(dir, new Date('2026-12-28T03:04:04Z')), false);
    assert.strictEqual(backup.due(dir, new Date('2026-12-28T03:04:05Z')), true);
  } finally { removeDir(dir); }
});

test('a restore passes the password in the environment only, and a refusal says the database is unchanged', async () => {
  const dir = tmp();
  const file = path.join(dir, 'x.dump');
  fs.writeFileSync(file, 'PGDMP');
  try {
    const ok = recorder();
    await backup.restore({ url: URL_TEXT, file, runner: ok.runner });
    assert.ok(ok.calls[0].args.includes('--single-transaction') && ok.calls[0].args.includes('--exit-on-error'));
    assert.ok(!ok.calls[0].args.join(' ').includes('p4ss'));
    assert.strictEqual(ok.calls[0].env.PGPASSWORD, PASSWORD);
    const bad = recorder(1, 'relation "s_a" already exists ' + PASSWORD);
    await assert.rejects(backup.restore({ url: URL_TEXT, file, runner: bad.runner }), (e: Error) => /unchanged/.test(e.message) && !e.message.includes(PASSWORD));
    await assert.rejects(backup.restore({ url: URL_TEXT, file: path.join(dir, 'none.dump'), runner: ok.runner }), /no dump/);
  } finally { removeDir(dir); }
});

test('a connection string that is not a postgres address is refused, one that is gives its parts', () => {
  assert.throws(() => backup.parts('http://x/y'), /not a postgres address/);
  assert.throws(() => backup.parts('not a url'), /not a valid/);
  assert.throws(() => backup.parts('postgres://u:p@h/'), /no database/);
  assert.deepStrictEqual(backup.parts(URL_TEXT), { host: 'postgres', port: '5432', user: 'building58', db: 'building58', password: PASSWORD, ssl: '', files: {} });
  const tls = backup.parts(URL_TEXT + '?sslmode=verify-full&sslrootcert=%2Fc%2Froot.crt&sslcert=%2Fc%2Fa.crt&sslkey=%2Fc%2Fa.key&sslcrl=%2Fc%2Fa.crl&other=1');
  assert.deepStrictEqual(tls.files, { PGSSLROOTCERT: '/c/root.crt', PGSSLCERT: '/c/a.crt', PGSSLKEY: '/c/a.key', PGSSLCRL: '/c/a.crl' });
  assert.strictEqual(tls.ssl, 'verify-full');
});

test('the tls files in the connection string reach pg_dump and pg_restore in the environment, and a plain string sends none', async () => {
  const dir = tmp();
  try {
    const tls = URL_TEXT + '?sslmode=verify-full&sslrootcert=%2Fc%2Froot.crt';
    const withTls = recorder();
    await backup.dump({ url: tls, dir, now: NOW, runner: withTls.runner });
    assert.strictEqual(withTls.calls[0].env.PGSSLMODE, 'verify-full');
    assert.strictEqual(withTls.calls[0].env.PGSSLROOTCERT, '/c/root.crt');
    const file = path.join(dir, 'building58-20261227-030405.dump');
    await backup.restore({ url: tls, file, runner: withTls.runner });
    assert.strictEqual(withTls.calls[1].env.PGSSLROOTCERT, '/c/root.crt');
    const plain = recorder();
    await backup.restore({ url: URL_TEXT, file, runner: plain.runner });
    assert.ok(!('PGSSLROOTCERT' in plain.calls[0].env) && !('PGSSLMODE' in plain.calls[0].env));
  } finally { removeDir(dir); }
});
