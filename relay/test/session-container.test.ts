// A container for each session, the relay's side (relay/session-container.ts, relay/session-host.ts). The host runs with
// a fake start helper that starts the real pty holder on the socket the host will dial, so the frames are the real ones.
// The container itself is tested on the real server (relay/test/session-container-real.test.ts).
import fs from 'fs';
import net from 'net';
import os from 'os';
import path from 'path';
import { spawn, execFileSync } from 'child_process';
import test from 'node:test';
import assert from 'node:assert';
import { createRequire } from 'node:module';
import * as sc from '../session-container.ts';
import { launch } from '../session-host.ts';
const require = createRequire(import.meta.url);
const { until } = require('./helpers.ts');

const settings = (o) => (name) => ({ sessionContainer: false, sessionMemoryMb: 4096, sessionCpuWeight: 100, relayReservedCores: 2, ...o })[name];

test('only a Dev, and only with the setting on, gets a container, with the cores left after the relay\'s share', () => {
  assert.strictEqual(sc.limitsOf(settings({}), 'dev'), null, 'off by default');
  assert.strictEqual(sc.limitsOf(settings({ sessionContainer: true }), 'reviewer'), null);
  assert.strictEqual(sc.limitsOf(settings({ sessionContainer: true }), 'lead'), null);
  assert.strictEqual(sc.limitsOf(settings({ sessionContainer: true }), undefined), null);
  assert.deepStrictEqual(sc.limitsOf(settings({ sessionContainer: true }), 'dev', 8), { memoryMb: 4096, cpuWeight: 100, cpus: 6 });
  assert.strictEqual(sc.limitsOf(settings({ sessionContainer: true, relayReservedCores: 9 }), 'dev', 8).cpus, 1, 'at least one core');
});

test('the hook and ticket addresses point at the room, and other values stay', () => {
  const out = sc.inside({ OFFICE_HOOK_URL: 'http://127.0.0.1:8787/channels/c/commands', OFFICE_TICKET_URL: 'http://localhost:8787/channels/c/tickets', OFFICE_TICKET_TOKEN: 'http://127.0.0.1:1/x', PATH: '/bin' }, 8800);
  assert.strictEqual(out.OFFICE_HOOK_URL, 'http://room:8800/channels/c/commands');
  assert.strictEqual(out.OFFICE_TICKET_URL, 'http://room:8800/channels/c/tickets');
  assert.strictEqual(out.OFFICE_TICKET_TOKEN, 'http://127.0.0.1:1/x', 'only the URL variables');
  assert.strictEqual(out.PATH, '/bin');
});

test('a call says why the helper cannot be reached, and reads its one line', async () => {
  const bad = await sc.call(path.join(os.tmpdir(), 'no-such-helper.sock'), { op: 'stop', id: 'x' }, 2000);
  assert.strictEqual(bad.ok, false);
  assert.match(bad.why, /not reachable/);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-'));
  const sock = path.join(dir, 'h.sock');
  const server = net.createServer((c) => { c.once('data', (d) => c.end(JSON.stringify({ ok: true, echo: JSON.parse(String(d)).id }) + '\n')); });
  await new Promise<void>((r) => server.listen(sock, r));
  try { assert.deepStrictEqual(await sc.call(sock, { op: 'stop', id: 'x' }, 2000), { ok: true, echo: 'x' }); } finally { server.close(); }
});

function fakeHelper(dir, answer?) {
  const sock = path.join(dir, 'helper.sock'), got = [], holders = [];
  const server = net.createServer((c) => {
    c.once('data', (d) => {
      const m = JSON.parse(String(d));
      got.push(m);
      if (m.op === 'start' && !answer) {
        fs.mkdirSync(path.join(dir, 'holders', m.id), { recursive: true });
        holders.push(spawn('python3', [path.join(import.meta.dirname, '..', 'pty-holder.py'), sc.holderSock(path.join(dir, 'holders'), m.id), '65536', '/bin/sh', '-c', 'echo inside-$ROOM_ROLE; sleep 0.3'], { env: { ROOM_ROLE: m.env.ROOM_ROLE }, stdio: 'ignore' }));
        c.end(JSON.stringify({ ok: true }) + '\n');
      } else c.end(JSON.stringify(m.op === 'start' ? answer : { ok: true }) + '\n');
    });
  });
  return new Promise<any>((r) => server.listen(sock, () => r({ sock, got, close: () => { server.close(); for (const h of holders) h.kill('SIGKILL'); } })));
}
function connect(socket) {
  return new Promise<any>((resolve, reject) => {
    const c = net.createConnection(socket), got = [];
    let pending = '';
    c.on('data', (d) => { pending += d; const l = pending.split('\n'); pending = l.pop(); for (const x of l) got.push(JSON.parse(x)); });
    c.on('error', reject);
    c.on('connect', () => resolve({ got, send: (m) => c.write(JSON.stringify(m) + '\n'), close: () => c.end(),
      output: (id) => got.filter((m) => m.op === 'out' && m.id === id).map((m) => Buffer.from(m.data, 'base64').toString()).join('') }));
  });
}
async function withHost(t, env) {
  const saved = {};
  for (const [k, v] of Object.entries(env)) { saved[k] = process.env[k]; if (v === undefined) delete process.env[k]; else process.env[k] = v as string; }
  t.after(() => { for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v as string; } });
  const host = launch();
  t.after(() => new Promise<any>((r) => host.stop(r)));
  assert.strictEqual(await host.ready, true);
  const c = await connect(host.socket);
  t.after(() => c.close());
  return c;
}
const spawnMsg = (id, extra = {}) => ({ op: 'spawn', id, cwd: os.tmpdir(), env: { ROOM_ROLE: 'dev', MARK: process.env.MARK, OFFICE_HOOK_URL: 'http://127.0.0.1:8787/channels/c/commands' }, cmd: ['/bin/sh', '-c', 'echo should-not-run > "$MARK"'], cols: 80, rows: 24, meta: { channel: 'c' }, ...extra });

test('a session with a container asks the helper, dials its holder, shows its output, and has its container stopped at the end', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-'));
  const helper = await fakeHelper(dir);
  t.after(helper.close);
  const c = await withHost(t, { ROOM_SESSION_HELPER_SOCKET: helper.sock, ROOM_SESSION_HOLDERS: path.join(dir, 'holders') });
  c.send(spawnMsg('aaaa1111', { container: { memoryMb: 512, cpus: 2, cpuWeight: 50 } }));
  const exit = await until(() => c.got.find((m) => m.op === 'exit' && m.id === 'aaaa1111'), 'the exit');
  assert.match(c.output('aaaa1111'), /inside-dev/, 'the holder in the container ran the session');
  assert.strictEqual(exit.code, 0);
  const start = helper.got.find((m) => m.op === 'start');
  assert.strictEqual(start.id, 'aaaa1111');
  assert.deepStrictEqual([start.memoryMb, start.cpus, start.cpuWeight], [512, 2, 50]);
  assert.strictEqual(start.env.OFFICE_HOOK_URL, 'http://room:8800/channels/c/commands');
  await until(() => helper.got.find((m) => m.op === 'stop' && m.id === 'aaaa1111'), 'the stop of the container');
});

test('a session that asked for a container never runs outside one: no helper, or a refusal, ends it with exit 1 and its command does not run', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-'));
  const mark = path.join(dir, 'mark');
  process.env.MARK = mark;
  t.after(() => { delete process.env.MARK; });
  const c = await withHost(t, { ROOM_SESSION_HELPER_SOCKET: undefined, ROOM_SESSION_HOLDERS: undefined, MARK: mark });
  c.send(spawnMsg('bbbb2222', { container: { memoryMb: 512, cpus: 2, cpuWeight: 50 } }));
  const exit = await until(() => c.got.find((m) => m.op === 'exit' && m.id === 'bbbb2222'), 'the exit with no helper');
  assert.strictEqual(exit.code, 1);
  assert.match(c.output('bbbb2222'), /no start helper/);
  assert.ok(!fs.existsSync(mark));

  const helper = await fakeHelper(dir, { ok: false, why: 'the checkout is not under a folder a session may have' });
  t.after(helper.close);
  const d = await withHost(t, { ROOM_SESSION_HELPER_SOCKET: helper.sock, ROOM_SESSION_HOLDERS: path.join(dir, 'holders'), MARK: mark });
  d.send(spawnMsg('cccc3333', { container: { memoryMb: 512, cpus: 2, cpuWeight: 50 } }));
  const refused = await until(() => d.got.find((m) => m.op === 'exit' && m.id === 'cccc3333'), 'the exit after a refusal');
  assert.strictEqual(refused.code, 1);
  assert.match(d.output('cccc3333'), /Could not start the container: the checkout is not under/);
  assert.ok(!fs.existsSync(mark));
  await until(() => helper.got.find((m) => m.op === 'stop' && m.id === 'cccc3333'), 'the clean-up stop');

  const control = await withHost(t, { ROOM_SESSION_HELPER_SOCKET: undefined, ROOM_SESSION_HOLDERS: undefined, MARK: mark });
  control.send(spawnMsg('dddd4444'));
  await until(() => fs.existsSync(mark), 'a session with no container, as before, runs its command');
});

test('requestOf sends the claude arguments and no command, and commonOf names only the .git folder behind a worktree', () => {
  const m = { id: 'a1', cwd: '/w', env: { OFFICE_HOOK_URL: 'http://127.0.0.1:1/x' }, cmd: ['/bin/sh'], claudeArgs: ['--session-id', 'x'], cols: 80, rows: 24, container: { memoryMb: 1, cpus: 1, cpuWeight: 1 } };
  const r: any = sc.requestOf(m, {});
  assert.deepStrictEqual(r.args, ['--session-id', 'x']);
  assert.strictEqual(r.cmd, undefined, 'the relay names no program');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'common-'));
  const repo = path.join(dir, 'repo'), tree = path.join(dir, 'tree');
  const git = (...a) => execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { stdio: 'ignore' });
  fs.mkdirSync(repo);
  git('init', '-q'); git('commit', '-q', '--allow-empty', '-m', 'x'); git('worktree', 'add', '-q', tree);
  assert.strictEqual(fs.realpathSync(sc.commonOf(tree)), fs.realpathSync(path.join(repo, '.git')));
  assert.strictEqual(sc.commonOf(repo), null, 'a checkout that is its own repo has none');
});
