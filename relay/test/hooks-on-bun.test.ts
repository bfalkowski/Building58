// The hooks and commands the room writes for Claude Code run on Bun, by full path (ticket 1386). The hook
// settings name the bun that wrote them, since Claude Code may run a hook with a PATH that has no bun on
// it. On Node, office-hook.ts --install and --settings say to use bun, and change nothing. A task's
// pre-push hook runs the push hold on the program that runs the relay.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync, spawnSync } from 'child_process';
import test from 'node:test';
import assert from 'node:assert';
const { ROOT, bun, node } = require('./helpers.ts');

const HOOK = path.join(ROOT, 'relay', 'office-hook.ts');
const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hooks-on-bun-')));

test('every hook in the settings runs office-hook.ts with the full path of the bun that wrote them', () => {
  const out = execFileSync(bun(), [HOOK, '--settings'], { env: { ...process.env, OFFICE_RELAY_KEY: 'k' }, stdio: ['ignore', 'pipe', 'ignore'] }).toString();
  const commands = Object.values<any>(JSON.parse(out).hooks).flatMap((list) => list.flatMap((m) => m.hooks.map((h) => h.command)));
  assert.ok(commands.length > 5, 'there are hooks: ' + commands.length);
  const runner = fs.realpathSync(bun());
  for (const c of commands) assert.ok(c.endsWith(' ' + runner + ' ' + HOOK) || c.endsWith(" '" + runner + "' " + HOOK), c);
});

test('on Node, office-hook.ts --install says to use bun and leaves the settings alone', (t) => {
  const home = tmp();
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const r = spawnSync(node(), [HOOK, '--install'], { env: { ...process.env, HOME: home, OFFICE_RELAY_KEY: 'k', NODE_NO_WARNINGS: '1' }, encoding: 'utf8' });
  assert.strictEqual(r.status, 1, r.stderr);
  assert.match(r.stderr, /^The room runs on Bun, and so do its hooks\. Install Bun 1\.4 or later \(https:\/\/bun\.sh\), then run bun run office:hooks/);
  assert.ok(!fs.existsSync(path.join(home, '.claude', 'settings.json')), 'no settings file is written');
});

test('a task\'s pre-push hook runs the push hold on the program that runs the relay, by full path', (t) => {
  const repo = tmp();
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  execFileSync('git', ['init', '-q', repo]);
  assert.strictEqual(require('../push-hold-hooks.ts').ensure(repo, path.join(repo, '.git')), true);
  const pre = fs.readFileSync(path.join(repo, '.git', 'office-hooks', 'pre-push'), 'utf8');
  assert.ok(pre.includes("| '" + process.execPath + "' '" + path.join(ROOT, 'relay', 'push-hold.ts') + "' --pre-push"), pre);
  assert.doesNotMatch(pre, /\| node /);
});
