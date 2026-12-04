'use strict';
// A check of a remote never waits on a prompt: git's own is off, and ssh runs in batch mode unless
// the person chose an ssh (relay/tasks.js askRemote, used by a task's base check and main-moves.js).
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const test = require('node:test');
const assert = require('node:assert');

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-ask-remote-')));
Object.assign(process.env, {
  RELAY_TASKS_FILE: path.join(home, 'tasks.json'), RELAY_TICKET_HISTORY_FILE: path.join(home, 'ticket-history.json'), RELAY_DELIVERIES_FILE: path.join(home, 'deliveries.json'),
  RELAY_SETTINGS_FILE: path.join(home, 'settings.json'), RELAY_REVIEW_POLL_SECONDS: '0',
});
const tasks = require('../tasks.js');

const SAVED = ['GIT_SSH_COMMAND', 'GIT_SSH'].map((k) => [k, process.env[k]]);
const clean = () => { delete process.env.GIT_SSH_COMMAND; delete process.env.GIT_SSH; };
const restore = () => SAVED.forEach(([k, v]) => { if (v === undefined) delete process.env[k]; else process.env[k] = v; });
const repo = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ask-remote-'));
  execFileSync('git', ['init', '-q'], { cwd: dir });
  return dir;
};

test('ssh runs in batch mode unless an ssh was chosen', async (t) => {
  t.after(restore);
  const dir = repo();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  clean();
  const ask = await tasks.askRemote(dir);
  assert.strictEqual(ask.env.GIT_TERMINAL_PROMPT, '0');
  assert.strictEqual(ask.env.GIT_SSH_COMMAND, 'ssh -o BatchMode=yes');
  process.env.GIT_SSH_COMMAND = 'ssh -i mine';
  assert.strictEqual((await tasks.askRemote(dir)).env.GIT_SSH_COMMAND, 'ssh -i mine');
  clean();
  process.env.GIT_SSH = '/opt/my-ssh';
  assert.strictEqual((await tasks.askRemote(dir)).env.GIT_SSH_COMMAND, undefined);
  clean();
  execFileSync('git', ['config', 'core.sshCommand', 'ssh -i theirs'], { cwd: dir });
  assert.strictEqual((await tasks.askRemote(dir)).env.GIT_SSH_COMMAND, undefined);
});
