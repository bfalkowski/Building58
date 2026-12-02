// A Dev waits for a command with relay/wait.js, which always ends, and the Dev's brief names it.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const test = require('node:test');
const assert = require('node:assert');

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-wait-')));
Object.assign(process.env, { HOME: home, RELAY_STATE_DIR: home });
test.after(() => fs.rmSync(home, { recursive: true, force: true }));
const tasks = require('../tasks.js');

const WAIT = path.join(__dirname, '..', 'wait.js');
const run = (args) => spawnSync(process.execPath, [WAIT, ...args], { encoding: 'utf8', timeout: 20000 });

test('the Dev brief names wait.js and the limit, and no open until loop', () => {
  const text = tasks.briefing({ title: 'T', worktree: home, branch: 'task/t', base: 'main', ticket: '1' });
  assert.ok(text.includes('node ' + WAIT + ' --limit'), 'the brief names wait.js with --limit');
  assert.match(text, /Never write an until or while loop/);
});

test('wait.js passes the output and the exit code of a command that ends', () => {
  const r = run(['--limit', '10', '--', process.execPath, '-e', 'console.log("hi"); process.exit(3)']);
  assert.strictEqual(r.stdout, 'hi\n');
  assert.strictEqual(r.status, 3);
});

test('wait.js ends a command that never ends, with its children, and exits 124', () => {
  const marker = path.join(home, 'child.pid');
  const code = 'const c=require("child_process").spawn(process.execPath,["-e","setInterval(()=>{},1000)"],{stdio:"ignore"});require("fs").writeFileSync(' + JSON.stringify(marker) + ',String(c.pid));setInterval(()=>{},1000)';
  const r = run(['--limit', '1', '--', process.execPath, '-e', code]);
  assert.strictEqual(r.status, 124);
  assert.match(r.stderr, /ended it after 1 second/);
  const pid = Number(fs.readFileSync(marker, 'utf8'));
  assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' }, 'the child of the command is gone too');
});

test('wait.js refuses a call with no limit or no command', () => {
  assert.strictEqual(run(['--', 'true']).status, 2);
  assert.strictEqual(run(['--limit', '5']).status, 2);
});
