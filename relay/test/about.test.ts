// About this room (relay/about.ts): GET /about answers each group, from made-up git, image, cgroup and
// /proc data in collect(), and from a real relay for the person. A session's token gets 401, a page from
// another site gets 403, and the answer holds no key.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { collect, startOf } from '../about.ts';
import { relay, makeRepo, sessionToken, until } from './helpers.ts';

const FAKE_ANTHROPIC = ['sk', 'ant', 'api03', 'secret'.repeat(4)].join('-');
const FAKE_GITHUB = 'ghs' + '_' + 'abcdefghijklmnopqrstuvwxyz0123';
const SECRET = /(gh[opsu]_[A-Za-z0-9]{20,}|sk-ant-[A-Za-z0-9_-]{10,}|-----BEGIN [A-Z ]*PRIVATE KEY-----)/;

function fakeIo(over?) {
  const files = Object.assign({
    '/sys/fs/cgroup/memory.max': '12884901888\n',
    '/sys/fs/cgroup/cpu.max': '600000 100000\n',
    '/proc/stat': 'cpu 1 2 3\nbtime 1800000000\n',
    '/proc/1/stat': '1 (tini) S 0 1 1 0 -1 4194560 0 0 0 0 0 0 0 0 20 0 1 0 12000 1000 100',
    '/proc/66/stat': '66 (bun session) S 1 1 1 0 -1 4194560 0 0 0 0 0 0 0 0 20 0 1 0 12500 1000 100',
    '/proc/66/cmdline': 'bun\0/home/node/building58/relay/session-host.ts\0',
    '/proc/53/cmdline': 'bun\0/home/node/building58/relay/server.ts\0',
    '/home/node/.config/gh/hosts.yml': 'github.com:\n    git_protocol: https\n    user: room-app[bot]\n',
    '/home/node/.claude/plugins/installed_plugins.json': JSON.stringify({ plugins: { 'mattpocock-skills@claude-plugins-official': [{ version: '1.3.1' }, { version: '1.3.1' }], 'pstack@cursor-plugins': [{ version: '0.15.40' }] } }),
    '/relay/package.json': JSON.stringify({ version: '0.6.0' }),
    '/relay/plugins.json': JSON.stringify({ plugins: [{ name: 'mattpocock-skills', version: '1.3.1' }, { name: 'pstack', version: '0.15.48' }] })
  }, over && over.files);
  const git = Object.assign({
    '/relay': { head: 'aaaaaaaaaaaa1111 2026-12-08T22:00:00-05:00', tag: 'v0.7.1', branch: 'main' },
    '/opt/building58': { head: 'aaaaaaaaaaaa1111 2026-12-08T22:00:00-05:00', tag: 'v0.7.1', branch: 'HEAD' }
  }, over && over.git);
  return {
    git(dir, args) {
      const g = git[dir];
      if (!g) return null;
      if (args[0] === 'rev-parse' && args[1] === '--git-dir') return '.git';
      if (args[0] === 'log') return g.head;
      if (args[0] === 'describe') return g.tag;
      if (args[0] === 'rev-parse') return g.branch;
      return null;
    },
    read: (f) => (f in files ? files[f] : null),
    list: (d) => (d === '/proc' ? ['1', '53', '66', 'self', 'stat'] : []),
    env: Object.assign({ RELAY_IN_CONTAINER: '1', RELAY_STARTS: '3', CLAUDE_CODE_OAUTH_TOKEN: FAKE_ANTHROPIC }, over && over.env),
    versions: { bun: '1.4.4', node: '24.3.0' },
    arch: 'x64', platform: 'linux',
    cpus: () => 8, memory: () => 16 * 1024 * 1024 * 1024, home: () => '/home/node', hostname: () => 'a118ba90bded',
    now: () => Date.parse('2026-12-09T04:00:00Z'), uptime: () => 3600
  };
}
const live = (over?) => Object.assign({
  relayDir: '/relay', claude: { version: '2.1.330', oldest: '2.1.330', newest: '2.1.330', ok: true }, update: null,
  repos: [{ full: 'bfalkowski/Building58', name: 'Building58' }], rollback: true, goodCommit: 'aaaaaaaaaaaa1111ffff',
  safety: { trustLevel: 5, trustName: 'Autopilot', paused: true, ticketsAtOnce: 1, wipLimit: 1, mergesADay: 30 }
}, over);

test('build.behind carries the relay\'s line while it is behind main, and is null when it is not', () => {
  const line = { merges: 2, since: 1, says: 'behind by 2 merges since 1970-01-01 00:00 UTC' };
  assert.deepStrictEqual(collect(fakeIo(), live({ behind: line })).build.behind, line);
  assert.strictEqual(collect(fakeIo(), live()).build.behind, null);
});

test('each group is filled from the container\'s git, image, cgroup and /proc', () => {
  const a = collect(fakeIo(), live());
  assert.deepStrictEqual(a.build.relay, { dir: '/relay', commit: 'aaaaaaaaaaaa', date: '2026-12-08T22:00:00-05:00', tag: 'v0.7.1', branch: 'main' });
  assert.deepStrictEqual(a.build.image, { commit: 'aaaaaaaaaaaa', tag: 'v0.7.1', date: '2026-12-08T22:00:00-05:00' });
  assert.strictEqual(a.build.packageVersion, '0.6.0');
  assert.strictEqual(a.runtime.bun, '1.4.4');
  assert.deepStrictEqual(a.runtime.claudeCode, { version: '2.1.330', oldest: '2.1.330', newest: '2.1.330', tested: true });
  assert.deepStrictEqual(a.runtime.plugins.map((p) => [p.id, p.versions, p.pinned, p.ok]), [
    ['mattpocock-skills@claude-plugins-official', ['1.3.1'], '1.3.1', true],
    ['pstack@cursor-plugins', ['0.15.40'], '0.15.48', false]
  ]);
  assert.strictEqual(a.where.container, true);
  assert.strictEqual(a.where.host, null, 'a container does not give its own random name as the host');
  assert.strictEqual(collect(fakeIo({ env: { ROOM_HOST: 'b58-room-1 (Hetzner)' } }), live()).where.host, 'b58-room-1 (Hetzner)');
  assert.strictEqual(a.where.memoryGb, 12);
  assert.strictEqual(a.where.cpus, 6);
  assert.deepStrictEqual(a.where.repos, [{ name: 'bfalkowski/Building58', dir: '/home/node/repos/Building58', setupFile: null }]);
  assert.deepStrictEqual(a.identity, { github: { login: 'room-app[bot]', kind: 'app' }, claude: 'oauth' });
  assert.strictEqual(a.uptime.container, new Date((1800000000 + 120) * 1000).toISOString());
  assert.strictEqual(a.uptime.sessionHost, new Date((1800000000 + 125) * 1000).toISOString());
  assert.strictEqual(a.uptime.relay, '2026-12-09T03:00:00.000Z');
  assert.deepStrictEqual([a.uptime.relayStarts, a.uptime.relayReloads], [3, 2]);
  assert.deepStrictEqual(a.safety, { rollback: true, goodCommit: 'aaaaaaaaaaaa', trustLevel: 5, trustName: 'Autopilot', paused: true, ticketsAtOnce: 1, wipLimit: 1, mergesADay: 30 });
});

test('a package.json that disagrees with the tag, an untested Claude Code, a plugin off its pin and a relay past its image are warnings', () => {
  const a = collect(fakeIo({ git: { '/relay': { head: 'bbbbbbbbbbbb2222 2026-12-09T01:00:00Z', tag: 'v0.7.1-3-gbbbbbbb', branch: 'main' } } }), live({ claude: { version: '2.1.340', oldest: '2.1.330', newest: '2.1.330', ok: false } }));
  assert.strictEqual(a.build.versionMismatch, true);
  assert.deepStrictEqual(a.warnings, [
    'package.json says 0.6.0, but the code is at v0.7.1-3-gbbbbbbb.',
    'The sessions run Claude Code 2.1.340, outside the tested range 2.1.330 to 2.1.330.',
    'The relay runs v0.7.1-3-gbbbbbbb, not the image\'s own v0.7.1: Update has moved it on since the image was built.',
    'The plugin pstack@cursor-plugins is at 0.15.40, but plugins.json pins 0.15.48.'
  ]);
  const same = collect(fakeIo({ files: { '/relay/package.json': JSON.stringify({ version: '0.7.1' }), '/home/node/.claude/plugins/installed_plugins.json': '{}' } }), live());
  assert.deepStrictEqual([same.build.versionMismatch, same.warnings], [false, []]);
});

test('on a computer, not a container, there is no image, no limits and no /proc times', () => {
  const io = fakeIo({ env: { RELAY_IN_CONTAINER: '', CLAUDE_CODE_OAUTH_TOKEN: '' } });
  io.read = (f) => (f.startsWith('/proc') || f.startsWith('/sys') ? null : fakeIo().read(f));
  io.list = () => [];
  const a = collect(io, live());
  assert.deepStrictEqual([a.build.image, a.where.memoryGb, a.where.cpus, a.uptime.container, a.uptime.sessionHost, a.identity.claude], [null, null, null, null, null, 'claude-login']);
  assert.strictEqual(startOf(io, 1), null);
  assert.strictEqual(a.where.host, 'a118ba90bded', 'on a computer, the host is its own name');
});

test('a container whose compose.yaml sets no RELAY_IN_CONTAINER is still a container, by the image\'s own code', () => {
  const io = fakeIo({ env: { RELAY_IN_CONTAINER: '' }, files: { '/opt/building58/package.json': JSON.stringify({ version: '0.6.0' }) } });
  const a = collect(io, live());
  assert.deepStrictEqual([a.where.container, a.where.memoryGb, a.where.cpus, a.build.image && a.build.image.tag], [true, 12, 6, 'v0.7.1']);
});

test('the answer holds no key, even when the environment has one', () => {
  const a = collect(fakeIo({ env: { ANTHROPIC_API_KEY: FAKE_ANTHROPIC, GH_TOKEN: FAKE_GITHUB } }), live());
  assert.ok(!SECRET.test(JSON.stringify(a)), JSON.stringify(a));
  assert.ok(!JSON.stringify(a).includes('secret'));
});

test('GET /about: the person reads it, a session token gets 401, another site gets 403, and it holds no key', async (t) => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-about-')));
  const R = await relay({}, home);
  t.after(async () => { await R.kill().catch(() => {}); await R.remove(); });
  const r = await R.call('GET', '/about');
  assert.strictEqual(r.status, 200);
  for (const k of ['build', 'runtime', 'where', 'identity', 'uptime', 'safety', 'warnings']) assert.ok(k in r.body, 'the answer has ' + k);
  assert.ok(r.body.build.relay && r.body.build.relay.commit, 'the relay\'s commit: ' + JSON.stringify(r.body.build));
  assert.strictEqual(typeof r.body.safety.paused, 'boolean');
  assert.strictEqual(r.body.build.behind, null, 'a room that is up to date has no line');
  assert.ok(!SECRET.test(JSON.stringify(r.body)));
  assert.ok(!JSON.stringify(r.body).includes('test-key-for-the-relay-tests'), 'the relay key is not in it');
  assert.strictEqual((await R.call('POST', '/about')).status, 405);
  const s = (await R.call('POST', '/terminals', { cwd: makeRepo(home) })).body;
  const token = await until(() => { try { return sessionToken(s.sessionId); } catch (e) { return null; } }, 'the token');
  assert.strictEqual((await R.call('GET', '/about', null, { 'X-Office-Token': token })).status, 401);
  const other = await fetch(R.base + '/about', { headers: { Authorization: 'Bearer test-key-for-the-relay-tests', Host: 'example.com', Origin: 'https://evil.example' } });
  assert.strictEqual(other.status, 403);
});

test('the plugins come from CLAUDE_CODE_PLUGIN_CACHE_DIR when it is set, not from the claude volume', () => {
  const files = { '/opt/claude-plugins/installed_plugins.json': JSON.stringify({ plugins: { 'pstack@cursor-plugins': [{ version: '0.15.48' }] } }), '/relay/plugins.json': JSON.stringify({ plugins: [{ name: 'pstack', version: '0.15.48' }] }) };
  const a = collect(fakeIo({ files, env: { CLAUDE_CODE_PLUGIN_CACHE_DIR: '/opt/claude-plugins' } }), live());
  assert.deepStrictEqual(a.runtime.plugins.map((p) => [p.id, p.versions, p.pinned, p.ok]), [['pstack@cursor-plugins', ['0.15.48'], '0.15.48', true]]);
});

test('where.repos carries each repo\'s setup file text, and null for a repo with no file', () => {
  const files = { '/home/node/repos/Building58': '{"cleanup":"docker compose down"}' };
  const a = collect(fakeIo(), live({
    repos: [{ full: 'o/Building58', name: 'Building58' }, { full: 'o/Plain', name: 'Plain' }],
    setupFile: (dir) => (dir in files ? files[dir] : null)
  }));
  assert.deepStrictEqual(a.where.repos.map((r) => [r.name, r.setupFile]), [['o/Building58', '{"cleanup":"docker compose down"}'], ['o/Plain', null]]);
});
