// setup.sh and the signed-in address (ticket 2486). The prompts are answered one at a time, so the token is never
// echoed by the pty before setup.sh turns echo off. docker and curl are stubs: docker logs each call to calls.log, and
// curl answers what the file "code" holds, so a fake address stands in for Cloudflare.
// No: .env and the docker calls are the same as before. A yes with one empty answer: setup stops, names it, writes nothing and
// starts no tunnel. The address answering with no sign-in: setup turns the tunnel off and says so. Refused: setup says done.
// The token sits only in .tunnel.env, which only the tunnel service reads.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawnSync } from 'child_process';

const hasPython = spawnSync('python3', ['-I', '-c', '']).status === 0;
const skip = hasPython ? false : 'python3 is needed for the pty';
const root = path.join(import.meta.dirname, '..', '..');
const TOKEN = 'eyJ-SECRET-TUNNEL-TOKEN-123';
const ADDRESS = 'https://room.example.com';

const STUBS = {
  docker: '#!/bin/sh\necho "docker $*" >> calls.log\n[ -f rmfail ] && [ "$2" = "--profile" ] && [ "$4" = "rm" ] && exit 1\n[ "$1 $2" = "compose logs" ] && printf "Repos: none\\nSkills: none\\n"\nexit 0\n',
  curl: '#!/bin/sh\nfor a in "$@"; do case "$a" in *example.com*) cat code; exit 0 ;; esac; done\nexit 0\n',
  bun: '#!/bin/sh\n[ "$1" = "-e" ] && { echo 1; exit 0; }\nexit 0\n',
  open: '#!/bin/sh\nexit 0\n',
};

const PTY = [
  'import os, pty, sys, json, termios',
  'script = json.loads(sys.argv[1])',
  'pid, fd = pty.fork()',
  'if pid == 0:',
  '    os.execvp("sh", ["sh", "setup.sh"])',
  'out = b""',
  'pos = 0',
  'def read():',
  '    global out',
  '    chunk = os.read(fd, 4096)',
  '    if not chunk:',
  '        raise OSError()',
  '    out += chunk',
  'try:',
  '    for pattern, reply in script:',
  '        while pattern.encode() not in out[pos:]:',
  '            read()',
  '        pos = out.index(pattern.encode(), pos) + len(pattern)',
  '        if pattern.endswith("will not show):"):',
  '            while termios.tcgetattr(fd)[3] & termios.ECHO:',
  '                pass',
  '        os.write(fd, reply.encode() + b"\\n")',
  '    while True:',
  '        read()',
  'except OSError:',
  '    pass',
  'os.waitpid(pid, 0)',
  'sys.stdout.buffer.write(out)',
].join('\n');

const Q = 'Turn on the signed-in address';
const YES_ANSWERS = [
  ['Public address of the room', ADDRESS],
  ['Access team', 'myteam.cloudflareaccess.com'],
  ['Audience tag', 'aud123'],
  ["Owner's email", 'me@example.org'],
  ['will not show):', TOKEN],
  ['Let the owner use the whole room', ''],
];

function run(script, code = '403 ', env = '', stuck = false) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'setup-tunnel-'));
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin);
  for (const [name, body] of Object.entries<any>(STUBS)) fs.writeFileSync(path.join(bin, name), body, { mode: 0o755 });
  fs.copyFileSync(path.join(root, 'setup.sh'), path.join(dir, 'setup.sh'));
  fs.writeFileSync(path.join(dir, 'code'), code);
  if (stuck) fs.writeFileSync(path.join(dir, 'rmfail'), '');
  const before = 'RELAY_KEY=k\nCLAUDE_CODE_USE_BEDROCK=1\nGITHUB_APP_ID=1\nROOM_REPOS=a/b\nROOM_PLUGINS=none\n' + env;
  fs.writeFileSync(path.join(dir, '.env'), before, { mode: 0o600 });
  const e = { PATH: bin + ':/usr/bin:/bin', HOME: dir, SETUP_HEADLESS: '1' };
  const r = spawnSync('python3', ['-I', '-c', PTY, JSON.stringify(script)], { cwd: dir, env: e, encoding: 'utf8', timeout: 30000, killSignal: 'SIGKILL' });
  assert.ok(!r.error, 'setup.sh did not end in 30 seconds');
  const read = (f) => (fs.existsSync(path.join(dir, f)) ? fs.readFileSync(path.join(dir, f), 'utf8') : null);
  const result = { out: r.stdout + r.stderr, before, env: read('.env'), tunnelEnv: read('.tunnel.env'), calls: read('calls.log') || '' };
  fs.rmSync(dir, { recursive: true, force: true });
  return result;
}

test('with a no, .env and the docker calls are the same as when the question was never asked', { skip }, () => {
  const asked = run([[Q, 'n']]);
  const refused = run([[Q, '']]);
  assert.equal(asked.env, asked.before);
  assert.equal(refused.env, refused.before);
  assert.equal(asked.tunnelEnv, null);
  assert.equal(asked.calls, 'docker info\ndocker compose version\ndocker compose up -d\ndocker compose logs --no-log-prefix room\ndocker compose logs --no-log-prefix room\ndocker rm -f building58-setup-app\n');
  assert.equal(asked.calls, refused.calls);
  assert.doesNotMatch(asked.calls, /tunnel/);
});

for (const [missing, label] of [[0, 'public address'], [1, 'Access team'], [2, 'audience tag'], [3, 'owner\'s email'], [4, 'tunnel\'s token']] as const) {
  test(`with a yes and no ${label}, it stops, names it, saves nothing and starts no tunnel`, { skip }, () => {
    const answers = YES_ANSWERS.map((a, i) => (i === missing ? [a[0], ''] : a));
    const r = run([[Q, 'y'], ...answers.slice(0, missing + 1)]);
    assert.match(r.out, new RegExp(`The ${label} is missing`, 'i'));
    assert.equal(r.env, r.before);
    assert.equal(r.tunnelEnv, null);
    assert.doesNotMatch(r.calls, /compose (--profile tunnel )?up/);
    assert.ok(!r.out.includes(TOKEN));
  });
}

test('with a yes and a refused address, it saves, starts the tunnel, says done and never prints the token', { skip }, () => {
  const r = run([[Q, 'y'], ...YES_ANSWERS]);
  assert.match(r.out, /Done\. The address asks for a sign-in/);
  assert.match(r.calls, /docker compose --profile tunnel up -d/);
  assert.match(r.env, /^RELAY_REMOTE=1$/m);
  assert.match(r.env, /^RELAY_REMOTE_URL=https:\/\/room\.example\.com$/m);
  assert.match(r.env, /^RELAY_ACCESS_TEAM=myteam\.cloudflareaccess\.com$/m);
  assert.match(r.env, /^RELAY_ACCESS_AUD=aud123$/m);
  assert.match(r.env, /^RELAY_ACCESS_EMAIL=me@example\.org$/m);
  assert.match(r.env, /^RELAY_REMOTE_FULL=0$/m);
  assert.ok(!r.env.includes(TOKEN), 'the token is not in .env, which the room reads');
  assert.equal(r.tunnelEnv, `TUNNEL_TOKEN=${TOKEN}\n`);
  assert.ok(!r.out.includes(TOKEN));
  assert.ok(!r.calls.includes(TOKEN));
});

test('a redirect to Cloudflare sign-in counts as refused, a redirect elsewhere does not', { skip }, () => {
  assert.match(run([[Q, 'y'], ...YES_ANSWERS], '302 https://myteam.cloudflareaccess.com/cdn-cgi/access/login').out, /Done\./);
  assert.match(run([[Q, 'y'], ...YES_ANSWERS], '302 https://room.example.com/office/').out, /answered with no sign-in/);
});

test('when the address answers with no sign-in, it turns the tunnel off and says so', { skip }, () => {
  const r = run([[Q, 'y'], ...YES_ANSWERS], '200 ');
  assert.match(r.out, /answered with no sign-in, so the tunnel is turned off/);
  assert.doesNotMatch(r.out, /Done\./);
  assert.match(r.calls, /docker compose --profile tunnel rm -sf tunnel/);
  assert.equal(r.tunnelEnv, null);
  assert.ok(!r.out.includes(TOKEN));
});

test('when docker cannot stop the tunnel, setup says so, keeps the token file, and does not say it is turned off', { skip }, () => {
  const r = run([[Q, 'y'], ...YES_ANSWERS], '200 ', '', true);
  assert.match(r.out, /The tunnel could NOT be stopped/);
  assert.doesNotMatch(r.out, /so the tunnel is turned off/);
  assert.equal(r.tunnelEnv, `TUNNEL_TOKEN=${TOKEN}\n`);
  const later = run([[Q, 'n']], '403 ', 'RELAY_REMOTE=1\n', true);
  assert.match(later.out, /could NOT be stopped/);
  assert.doesNotMatch(later.out, /the tunnel is stopped/);
});

test('the whole room is asked, and a yes saves RELAY_REMOTE_FULL=1 and says it runs commands', { skip }, () => {
  const r = run([[Q, 'y'], ...YES_ANSWERS.slice(0, 5), ['Let the owner use the whole room', 'y']]);
  assert.match(r.env, /^RELAY_REMOTE_FULL=1$/m);
  assert.match(r.out, /run commands on this server/);
});

test('a no on a later run turns the address and the tunnel off', { skip }, () => {
  const r = run([[Q, 'n']], '403 ', 'RELAY_REMOTE=1\n');
  assert.match(r.env, /^RELAY_REMOTE=0$/m);
  assert.match(r.calls, /docker compose --profile tunnel rm -sf tunnel/);
  assert.doesNotMatch(r.calls, /--profile tunnel up/);
});

test('in compose.yaml the token is in the tunnel service only, and the image is pinned by version and digest', () => {
  const text = fs.readFileSync(path.join(root, 'compose.yaml'), 'utf8');
  const services = text.split('\nnetworks:')[0].split(/\n\x20{2}(?=[a-z]+:\n)/);
  const tunnel = services.find((s) => s.startsWith('tunnel:') || s.includes('\n  tunnel:\n') || /^tunnel:/.test(s));
  assert.ok(tunnel, 'tunnel service');
  assert.match(tunnel, /image: cloudflare\/cloudflared:\d+\.\d+\.\d+@sha256:[0-9a-f]{64}/);
  assert.match(tunnel, /profiles: \["tunnel"\]/);
  assert.doesNotMatch(tunnel, /ports:/);
  const withFile = services.filter((s) => s.includes('.tunnel.env') && !/^\s*#/.test(s.split('\n')[0]));
  assert.equal(withFile.filter((s) => /\n {4}env_file:\n {6}- path: \.tunnel\.env/.test(s)).length, 1);
  assert.ok(!/TUNNEL_TOKEN/.test(text.replace(/#.*$/gm, '')), 'no service names the token in its environment');
});

const hasDocker = spawnSync('docker', ['compose', 'version']).status === 0;
test('docker compose config: no service but the tunnel holds the token', () => {
  if (!hasDocker) return;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'compose-'));
  fs.copyFileSync(path.join(root, 'compose.yaml'), path.join(dir, 'compose.yaml'));
  fs.writeFileSync(path.join(dir, '.env'), 'RELAY_KEY=k\n');
  fs.writeFileSync(path.join(dir, '.tunnel.env'), `TUNNEL_TOKEN=${TOKEN}\n`);
  const r = spawnSync('docker', ['compose', '--profile', 'tunnel', 'config', '--format', 'json'], { cwd: dir, encoding: 'utf8', env: { ...process.env, [['POSTGRES', 'PASSWORD'].join('_')]: 'unused' } });
  fs.rmSync(dir, { recursive: true, force: true });
  assert.equal(r.status, 0, r.stderr);
  const cfg = JSON.parse(r.stdout);
  for (const [name, svc] of Object.entries<any>(cfg.services)) {
    assert.equal(JSON.stringify(svc.environment || {}).includes(TOKEN), name === 'tunnel', name);
  }
});
