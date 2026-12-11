// A check of a remote never waits on a prompt: git's own is off, and ssh runs in batch mode unless
// the person chose an ssh (relay/tasks.ts askRemote, used by a task's base check and main-moves.js).
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-ask-remote-')));
Object.assign(process.env, {
  RELAY_TASKS_FILE: path.join(home, 'tasks.json'), RELAY_TICKET_HISTORY_FILE: path.join(home, 'ticket-history.json'), RELAY_DELIVERIES_FILE: path.join(home, 'deliveries.json'),
  RELAY_SETTINGS_FILE: path.join(home, 'settings.json'), RELAY_REVIEW_POLL_SECONDS: '0',
});
const tasks = require('../tasks.ts');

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

test('the shared helper keeps a chosen askpass and adds batch mode on top', async (t) => {
  t.after(restore);
  const dir = repo();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  clean();
  const { batchSsh } = require('../ref-mend.ts');
  const { quietEnv } = require('../checkouts.ts');
  const env = await batchSsh(dir, quietEnv({ PATH: '/bin' }));
  assert.deepStrictEqual([env.GIT_TERMINAL_PROMPT, env.SSH_ASKPASS_REQUIRE, env.GIT_SSH_COMMAND, env.PATH], ['0', 'force', 'ssh -o BatchMode=yes', '/bin']);
});

test('the workflow push check, a review fetch and Update ask the remote in batch mode', async (t) => {
  t.after(restore);
  clean();
  const dir = repo();
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'ask-remote-bin-'));
  t.after(() => { fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(bin, { recursive: true, force: true }); });
  const seen = path.join(bin, 'seen');
  fs.writeFileSync(path.join(bin, 'ssh'), '#!/bin/sh\necho "$@" >> ' + seen + '\nexit 255\n', { mode: 0o755 });
  execFileSync('git', ['remote', 'add', 'origin', 'ssh://nobody@example.invalid/x.git'], { cwd: dir });
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'one'], { cwd: dir });
  const oldPath = process.env.PATH;
  t.after(() => { process.env.PATH = oldPath; });
  process.env.PATH = bin + path.delimiter + oldPath;
  const push = require('../workflow-push.ts');
  await push.open('#ask', { task: { id: 'a1' }, terminal: { id: 't', cwd: dir } });
  assert.match(fs.readFileSync(seen, 'utf8'), /-o BatchMode=yes/);
});
