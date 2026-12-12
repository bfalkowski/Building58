// A test file whose run was killed ends with everything it started (relay/test/orphan-guard.js, T-1191). The run is
// stood in for by a node process that starts a file in a group of its own, as relay/test/run.js does, and is then killed.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import test from 'node:test';
import assert from 'node:assert';
import path from 'path';
import { spawn } from 'child_process';
const { until } = require('./helpers.ts');

const GUARD = path.join(import.meta.dirname, 'orphan-guard.js');
const alive = (pid) => { try { process.kill(pid, 0); return !/^\d+ \(.*\) Z /.test(require('fs').readFileSync('/proc/' + pid + '/stat', 'utf8')); } catch (e) { return false; } };
const pids = [];
test.after(() => { for (const pid of pids) { try { process.kill(pid, 'SIGKILL'); } catch (e) { /* gone */ } } });

test('a file and what it started end once the run that started it is killed', { skip: process.platform === 'win32' }, async () => {
  const file = 'const { spawn } = require("child_process"); const c = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" }); console.log(process.pid + " " + c.pid); setInterval(() => {}, 1000);';
  const run = 'const { spawn } = require("child_process"); const f = spawn(process.execPath, ["--require", process.argv[1], "-e", process.argv[2]], { detached: true, stdio: ["ignore", "inherit", "inherit"] }); setInterval(() => {}, 1000);';
  const parent = spawn(process.execPath, ['-e', run, GUARD, file], { stdio: ['ignore', 'pipe', 'inherit'] });
  pids.push(parent.pid);
  let seen = '';
  parent.stdout.on('data', (d) => { seen += d; });
  const [filePid, childPid] = (await until(() => /\d+ \d+\n/.test(seen) && seen, 'the file to say its pids')).trim().split(' ').map(Number);
  pids.push(filePid, childPid);
  assert.ok(alive(filePid) && alive(childPid), 'both run while the run lives');
  parent.kill('SIGKILL');
  await until(() => !alive(filePid) && !alive(childPid), 'the orphaned file and its child to end');
});
