// setup.sh on a server with no screen: before the GitHub step it prints the ssh -L command for the
// laptop, the helper is told the port and not to open a browser, links are printed in place of opened,
// and the room's own tunnel is printed at the end.
// setup.sh waits up to two minutes for the room's Skills: line, so the docker stub prints it. A stub
// without it made each run wait the whole two minutes inside spawnSync, which blocks the test runner's
// own timeout, so the file sat with no CPU and no output for eight minutes. Each run now has a limit
// of RUN_SECONDS and fails with a message that says what it waited on (T-1047).
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawn, spawnSync } from 'child_process';

const hasPython = spawnSync('python3', ['-I', '-c', '']).status === 0;
const skip = hasPython ? false : 'python3 is needed for the pty';

const root = path.join(import.meta.dirname, '..', '..');
const STUBS = {
  docker: '#!/bin/sh\n[ "$1 $2" = "compose logs" ] && printf "Repos: none\\nSkills: none\\n"\nexit 0\n',
  curl: '#!/bin/sh\nexit 0\n',
  bun: '#!/bin/sh\n[ "$1" = "-e" ] && { echo 1; exit 0; }\necho "BUN $*"\nexit 0\n',
  open: '#!/bin/sh\necho OPENED "$@"\n',
};

const PTY = [
  'import os, pty, sys',
  'pid, fd = pty.fork()',
  'if pid == 0:',
  '    os.execvp("sh", ["sh", "setup.sh"])',
  'os.write(fd, b"\\n" * 8)',
  'out = b""',
  'while True:',
  '    try:',
  '        chunk = os.read(fd, 4096)',
  '    except OSError:',
  '        break',
  '    if not chunk:',
  '        break',
  '    out += chunk',
  'os.waitpid(pid, 0)',
  'sys.stdout.buffer.write(out)',
].join('\n');

const RUN_SECONDS = 30;

function run(headless, env?) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'setup-'));
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin);
  for (const [name, body] of Object.entries<any>(STUBS)) fs.writeFileSync(path.join(bin, name), body, { mode: 0o755 });
  fs.copyFileSync(path.join(root, 'setup.sh'), path.join(dir, 'setup.sh'));
  fs.writeFileSync(path.join(dir, '.env'), 'RELAY_KEY=k\nCLAUDE_CODE_USE_BEDROCK=1\n' + (env || ''), { mode: 0o600 });
  const e = { PATH: bin + ':/usr/bin:/bin', HOME: dir, SETUP_HEADLESS: headless ? '1' : '0', SETUP_APP_PORT: '47123' };
  const r = spawnSync('python3', ['-I', '-c', PTY], { cwd: dir, env: e, encoding: 'utf8', timeout: RUN_SECONDS * 1000, killSignal: 'SIGKILL' });
  fs.rmSync(dir, { recursive: true, force: true });
  assert.ok(!r.error, 'setup.sh did not end within ' + RUN_SECONDS + ' seconds, so it was stopped. It waits in a loop for a line the stubs do not print.');
  return r.stdout + r.stderr;
}

test('with no display, it prints the ssh -L command and does not say a browser will open', { skip }, () => {
  const out = run(true);
  assert.match(out, /ssh -L 47123:localhost:47123 \S+@\S+/);
  assert.doesNotMatch(out, /Your browser will open/);
});

test('with no display, the Bun helper gets the port and --no-open', { skip }, () => {
  assert.match(run(true), /BUN relay\/github-app\.ts create --env \.env --port 47123 --no-open/);
});

test('with no display, it prints the room tunnel and the links, and opens nothing', { skip }, () => {
  const out = run(true, 'GITHUB_APP_ID=1\nROOM_REPOS=a/b\n');
  assert.match(out, /ssh -L 8787:localhost:8787 \S+@\S+/);
  assert.match(out, /Open this link in your browser: http:\/\/localhost:8787\/office\//);
  assert.doesNotMatch(out, /OPENED/);
});

test('github-app.ts create --no-open prints the link and starts no opener', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'setup-'));
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin);
  const mark = path.join(dir, 'opened');
  for (const name of ['open', 'xdg-open']) fs.writeFileSync(path.join(bin, name), '#!/bin/sh\ntouch "' + mark + '"\n', { mode: 0o755 });
  const child = spawn(process.execPath, [path.join(root, 'relay', 'github-app.ts'), 'create', '--env', path.join(dir, '.env'), '--port', '0', '--no-open'], { env: { PATH: bin + ':/usr/bin:/bin' } });
  return new Promise<void>((resolve) => {
    let out = '';
    child.stdout.on('data', (d) => { out += d; if ((out.match(/\n/g) || []).length >= 2) child.kill(); });
    child.on('close', () => {
      const opened = fs.existsSync(mark);
      fs.rmSync(dir, { recursive: true, force: true });
      assert.match(out, /Opening http:\/\/localhost:\d+\//);
      assert.match(out, /Open it in your browser/);
      assert.strictEqual(opened, false);
      resolve();
    });
  });
});

test('with a display, it prints no ssh command and opens the link', { skip }, () => {
  const out = run(false, 'GITHUB_APP_ID=1\nROOM_REPOS=a/b\n');
  assert.doesNotMatch(out, /ssh -L/);
  assert.match(out, /OPENED http:\/\/localhost:8787\/office\//);
});

test('github-app.ts create on a taken port says so plainly and exits 1', () => {
  const net = require('net');
  const busy = net.createServer();
  return new Promise<void>((resolve) => busy.listen(0, '127.0.0.1', () => {
    const port = busy.address().port;
    const child = spawn(process.execPath, [path.join(root, 'relay', 'github-app.ts'), 'create', '--print', '--port', String(port), '--no-open']);
    let err = '';
    child.stderr.on('data', (d) => { err += d; });
    child.on('close', (code) => {
      busy.close();
      assert.strictEqual(code, 1);
      assert.match(err, new RegExp('Port ' + port + ' is in use'));
      assert.doesNotMatch(err, /at .*\.js:\d+/);
      resolve();
    });
  }));
});
