// A relay that fails its check because it cannot reach the session host is started again once on a new host, and never
// rolled back (relay/supervisor.ts). A relay whose new code exits by itself is rolled back. The relay here is a stand-in:
// its first run exits with RESTART, its second run fails as MODE says, and its third answers the check.
import { createRequire } from 'node:module';
import fs from 'fs';
import net from 'net';
import os from 'os';
import path from 'path';
import { execFileSync, spawn } from 'child_process';
import test from 'node:test';
import assert from 'node:assert';
import { survivors } from './leaks.ts';

const require = createRequire(import.meta.url);
const { until } = require('./helpers.ts');
const STAND_IN = `
import fs from 'fs';
import http from 'http';
const dir = process.env.HANDOFF_DIR;
const n = Number(process.env.RELAY_STARTS);
fs.appendFileSync(dir + '/notes.jsonl', JSON.stringify({ n, socket: process.env.RELAY_HOST_SOCKET }) + '\\n');
if (n === 1) process.exit(75);
if (n === 2) {
  if (process.env.MODE === 'host') console.error('Could not reach the session host at ' + process.env.RELAY_HOST_SOCKET + ': connect ENOENT');
  else console.error('TypeError: the new code is broken');
  process.exit(1);
}
http.createServer((req, res) => { res.end(req.url === '/health' ? JSON.stringify({ restore: { done: true, failed: [], saved: 0 } }) : '<html></html>'); }).listen(Number(process.env.PORT), '127.0.0.1');
setInterval(() => { if (fs.existsSync(dir + '/go')) process.exit(0); }, 100);
`;
const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

async function run(t, mode) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-sup-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.copyFileSync(path.join(import.meta.dirname, '..', 'session-host.ts'), path.join(dir, 'session-host.ts'));
  fs.writeFileSync(path.join(dir, 'server.ts'), STAND_IN);
  const repo = path.join(dir, 'repo');
  sh(dir, 'init', '-q', '-b', 'main', repo);
  const commit = (text) => { fs.writeFileSync(path.join(repo, 'f'), text); sh(repo, 'add', '-A'); sh(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', text); return sh(repo, 'rev-parse', 'HEAD'); };
  const goodCommit = commit('good'); commit('bad');
  fs.writeFileSync(path.join(dir, 'good.json'), JSON.stringify({ dir: fs.realpathSync(repo), commit: goodCommit }));
  const port = await new Promise<number>((r) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = (s.address() as any).port; s.close(() => r(p)); }); });
  const env: any = { ...process.env };
  for (const k of Object.keys(env)) if (/^(RELAY_|ROOM_SESSION_|ROOM_SHARED_)/.test(k)) delete env[k];
  const mark = 'retry-' + process.pid + '-' + path.basename(dir);
  Object.assign(env, { TEST_RUN_ID: mark, HANDOFF_DIR: dir, MODE: mode, PORT: String(port), RELAY_TERMINAL: '1', RELAY_ROLLBACK: '1', RELAY_ROLLBACK_SECONDS: '5', RELAY_UPDATE_DIR: repo, RELAY_GOOD_FILE: path.join(dir, 'good.json') });
  const child = spawn(process.execPath, [path.join(import.meta.dirname, 'handoff-supervisor.ts')], { env, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
  let log = '';
  child.stdout.on('data', (d) => { log += d; }); child.stderr.on('data', (d) => { log += d; });
  const stop = () => { try { process.kill(-child.pid, 'SIGKILL'); } catch (e) { /* already gone */ } };
  t.after(stop);
  await until(() => /passed its check/.test(log.replace(/^[\s\S]*failed its check/, '')) && fs.readFileSync(path.join(dir, 'notes.jsonl'), 'utf8').includes('"n":3'), 'the third start to pass its check');
  const notes = fs.readFileSync(path.join(dir, 'notes.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const head = sh(repo, 'rev-parse', 'HEAD');
  const done = new Promise<number>((r) => child.once('exit', (code) => r(code)));
  fs.writeFileSync(path.join(dir, 'go'), '');
  await done;
  stop();
  await until(() => survivors(mark).length === 0, 'the supervisor\'s group to be gone');
  return { notes, log, head, goodCommit };
}

test('a start that cannot reach the session host is retried on a new host and does not roll back', async (t) => {
  const r = await run(t, 'host');
  assert.match(r.log, /could not reach the session host, which the new code did not cause, so there is no rollback/);
  assert.doesNotMatch(r.log, /Rolled back/);
  assert.notStrictEqual(r.head, r.goodCommit, 'the folder stays on the commit that was started');
  assert.notStrictEqual(r.notes[2].socket, r.notes[1].socket, 'a new session host');
});

test('a start where the new code exits by itself rolls back, on the same host', async (t) => {
  const r = await run(t, 'code');
  assert.match(r.log, /Rolled back to /);
  assert.strictEqual(r.head, r.goodCommit);
  assert.strictEqual(r.notes[2].socket, r.notes[1].socket);
});
