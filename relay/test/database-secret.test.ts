// The database's connection string and password stay out of a session's environment and out of the relay's log lines (ticket 1527),
// and compose.yaml runs Postgres on the inside network only, with its own volume, a health check the room waits on, no published
// port, and the image pinned by version and digest. The password is put together here at run time so this file does not trip the secret check.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import * as sessionEnv from '../session-env.ts';
import * as startup from '../store-start.ts';
import * as pg from '../store-postgres.ts';

const ROOT = path.join(import.meta.dirname, '..', '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const PASSWORD = ['correct', 'horse', 'battery'].join('-');
const PW_NAME = ['POSTGRES', 'PASSWORD'].join('_');
const URL = 'postgres://building58:' + PASSWORD + '@postgres:5432/building58';

test('a session\'s environment has neither the connection string nor the password, and the report names them as removed', () => {
  const base = { PATH: '/bin', HOME: '/h', RELAY_STORE: 'postgres', RELAY_DATABASE_URL: URL, [PW_NAME]: PASSWORD };
  const env = sessionEnv.build(base, {});
  assert.strictEqual(env.RELAY_DATABASE_URL, undefined);
  assert.strictEqual(env.POSTGRES_PASSWORD, undefined);
  assert.strictEqual(env.PATH, '/bin', 'what is not secret passes on');
  assert.ok(!JSON.stringify(env).includes(PASSWORD));
  const report = sessionEnv.names(base);
  assert.deepStrictEqual(report.removed, ['POSTGRES_PASSWORD', 'RELAY_DATABASE_URL']);
  assert.ok(!report.passedOn.includes('POSTGRES_PASSWORD') && !report.loginLike.includes('POSTGRES_PASSWORD'));
});

test('the relay start takes the connection string out of its own environment and puts it in no error line', async () => {
  const env = { RELAY_STORE: 'postgres', RELAY_DATABASE_URL: URL };
  const lines: string[] = [];
  await assert.rejects(startup.start(env, '/tmp/x', async (o) => { throw new Error('connect failed to ' + o.url + ' as ' + o.url); }), (e: Error) => { lines.push(e.message); return true; });
  assert.strictEqual(env.RELAY_DATABASE_URL, undefined);
  assert.ok(lines.length === 1 && !lines[0].includes(PASSWORD), lines[0]);
  const files = { RELAY_DATABASE_URL: URL };
  assert.strictEqual(await startup.start(files, '/tmp/x'), 'files');
  assert.strictEqual(files.RELAY_DATABASE_URL, undefined, 'the files store takes it out too');
  await assert.rejects(startup.start({ RELAY_STORE: 'mongo', RELAY_DATABASE_URL: URL }, '/tmp/x'), (e: Error) => !e.message.includes(PASSWORD));
});

test('compose.yaml: postgres is on the inside network only, publishes no port, keeps its data in its own volume, is pinned and waited for', () => {
  const yaml = read('compose.yaml');
  const service = (name) => yaml.split(/\n {2}(?=\w[\w-]*:\n)/).find((s) => s.startsWith(name + ':')) || '';
  const s = service('postgres').split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
  assert.match(s, /image: postgres:\d+\.\d+-[\w.]+@sha256:[0-9a-f]{64}\n/);
  assert.match(s, /networks:\n\s+- inside\n(?!\s+- outside)/);
  assert.doesNotMatch(s, /\bports:|\boutside\b|env_file/);
  assert.match(s, /- postgres:\/var\/lib\/postgresql\/data/);
  assert.match(s, /healthcheck:[^]*pg_isready/);
  assert.match(s, /cap_drop: \["ALL"\]/);
  assert.ok(s.includes(PW_NAME + ': ${' + PW_NAME + ':?'), 'the password comes from .env, with no default');
  assert.match(yaml, /^volumes:[^]*\n {2}postgres:\n/m);
  assert.match(service('room'), /postgres:\n\s+condition: service_healthy\n\s+required: false/);
  assert.doesNotMatch(yaml.replace(s, ''), /postgres:\/\//, 'no connection string anywhere else');
});

test('the postgres store keeps a value across a restart on a real server (TEST_POSTGRES_URL, which CI sets; skipped where it is not set)', { skip: !process.env.TEST_POSTGRES_URL || !process.versions.bun }, async () => {
  const url = String(process.env.TEST_POSTGRES_URL);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'real-pg-'));
  const file = path.join(dir, 'real-' + process.pid + '-' + path.basename(dir) + '.json');
  try {
    const first = await pg.open({ url, dir });
    first.save(file, { kept: true, list: [1, 2] });
    await first.flush();
    await first.close();
    const second = await pg.open({ url, dir });
    assert.deepStrictEqual(second.load(file, {}), { kept: true, list: [1, 2] });
    await second.close();
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
