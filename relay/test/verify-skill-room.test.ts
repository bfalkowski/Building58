// The verify skill's step 1 and step 4 (.claude/skills/verify/SKILL.md), run as written: the room answers /health, then nothing answers and no process from the checkout is left.
import fs from 'fs';
import os from 'os';
import net from 'net';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import { spawnSync } from 'child_process';
import { setTimeout as wait } from 'timers/promises';

const ROOT = path.resolve(import.meta.dirname, '../..');
const SKILL = fs.readFileSync(path.join(ROOT, '.claude/skills/verify/SKILL.md'), 'utf8');
const FREE = () => new Promise<number>((res) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });

function step(n: number) {
  const body = SKILL.split(new RegExp('^## ' + n + '\\. .*$', 'm'))[1];
  assert.ok(body, 'the skill has a step ' + n);
  const m = body.match(/```bash\n([\s\S]*?)```/);
  assert.ok(m, 'step ' + n + ' has a bash block');
  return m[1];
}

function holders(dir: string) {
  const found: string[] = [];
  for (const pid of fs.readdirSync('/proc').filter((d) => /^\d+$/.test(d))) {
    try {
      if (fs.readlinkSync('/proc/' + pid + '/cwd') === dir) found.push(pid + ' ' + fs.readFileSync('/proc/' + pid + '/cmdline', 'utf8').replace(/\0/g, ' '));
    } catch { /* the process ended */ }
  }
  return found;
}

test('step 4 waits for the room to stop, not a fixed time', () => {
  const four = step(4);
  assert.ok(!/^\s*kill .*;\s*sleep \d/m.test(four), 'step 4 does not sleep a fixed time after kill');
  assert.match(four, /for i in \$\(seq \d+\); do .*find \/proc .*&& break; sleep/, 'step 4 polls until the room and its sessions have ended');
});

test('step 1 starts a room that answers /health and step 4 leaves nothing running', { timeout: 120000 }, async (t) => {
  const port = await FREE();
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'verify-skill-')));
  for (const d of ['relay', 'shared', 'office', 'node_modules', 'package.json', 'bun.lock']) if (fs.existsSync(path.join(ROOT, d))) fs.symlinkSync(path.join(ROOT, d), path.join(dir, d));
  fs.writeFileSync(path.join(dir, '.env'), 'PORT=' + port + '\n');
  const run = (script: string) => spawnSync('bash', ['-c', script], { cwd: dir, encoding: 'utf8', timeout: 90000, env: { PATH: process.env.PATH, HOME: os.tmpdir() } });
  const start = step(1);
  const rebuilt = start.split('\n').slice(0, 3).join('\n');
  t.after(() => { run(rebuilt + '\nkill -KILL $(cat $SCRATCH/pid) 2>/dev/null; rm -rf $SCRATCH'); fs.rmSync(dir, { recursive: true, force: true }); });
  const health = () => spawnSync('curl', ['-s', '-o', '/dev/null', '-w', '%{http_code}', 'http://127.0.0.1:' + port + '/health'], { encoding: 'utf8' }).stdout;

  const up = run(start);
  assert.strictEqual(up.status, 0, up.stdout + up.stderr);
  assert.ok(!up.stdout.includes('did not start'), up.stdout);
  assert.strictEqual(health(), '200', 'step 1 leaves a room that answers /health');
  assert.ok(holders(dir).length > 0, 'the room runs from the checkout folder');

  const down = run(rebuilt + '\n' + step(4));
  assert.strictEqual(down.status, 0, down.stdout + down.stderr);
  const lines = down.stdout.trim().split('\n');
  assert.strictEqual(lines[0], '000', 'step 4 prints 000: nothing answers');
  assert.strictEqual(lines.length, 1, 'pgrep prints nothing: ' + down.stdout);
  assert.strictEqual(health(), '000');
  let left = holders(dir);
  for (let n = 0; left.length && n < 120; n++) { await wait(250); left = holders(dir); }
  assert.deepStrictEqual(left, [], 'no process from the checkout is left');
  assert.ok(!fs.existsSync('/tmp/verify-' + port), 'step 4 removes its scratch folder');
});
