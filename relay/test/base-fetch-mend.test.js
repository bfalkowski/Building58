'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const test = require('node:test');
const assert = require('node:assert');
const { execFileSync } = require('child_process');
const { makeRepo } = require('./helpers.js');

const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-base-fetch-')));
Object.assign(process.env, {
  RELAY_TASKS_FILE: path.join(scratch, 'tasks.json'), RELAY_TICKET_HISTORY_FILE: path.join(scratch, 'ticket-history.json'),
  RELAY_DELIVERIES_FILE: path.join(scratch, 'deliveries.json'), RELAY_SETTINGS_FILE: path.join(scratch, 'settings.json'),
});
const fake = {
  all: () => [], leadOf: () => null, notSafeToType: () => 'ended', onWork: () => {}, onEnd: () => {}, find: () => null, typeIfSafe: () => {},
};
require.cache[require.resolve('../terminal.js')] = { id: 'terminal', filename: require.resolve('../terminal.js'), loaded: true, exports: fake };
const tasks = require('../tasks.js');

const sh = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, encoding: 'utf8' }).trim();

test('a copy of a ref does not stop the base fetch when a task starts (T-261)', async (t) => {
  const home = scratch;
  t.after(() => fs.rmSync(scratch, { recursive: true, force: true }));
  const origin = makeRepo(home, 'origin'), clone = path.join(home, 'clone');
  sh(home, 'clone', '-q', origin, clone);
  fs.writeFileSync(path.join(origin, 'b.txt'), 'more\n');
  sh(origin, 'add', 'b.txt'); sh(origin, 'commit', '-qm', 'ahead');
  const ahead = sh(origin, 'rev-parse', 'HEAD');
  const copy = path.join(sh(clone, 'rev-parse', '--absolute-git-dir'), 'refs', 'stash 2');
  fs.writeFileSync(copy, '0123456789012345678901234567890123456789\n');
  assert.throws(() => sh(clone, 'fetch', '-q', '--no-tags', 'origin', '+refs/heads/main:refs/remotes/origin/main'), /bad object/, 'git fails on the copy');
  const found = await tasks.checkRemote(clone, 'main');
  assert.strictEqual(found.state, 'behind');
  assert.strictEqual(found.start, ahead);
  assert.ok(!fs.existsSync(copy), 'the copy is removed');
});
