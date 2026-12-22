// The relay takes the hooks for a missing office-hook.js out of ~/.claude/settings.json on start, and keeps the rest.
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import { relay, ROOT } from './helpers.ts';

test('start removes hooks for a missing office-hook.js and keeps the live ones', async (t) => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-test-')));
  const own = path.join(ROOT, 'relay', 'office-hook.ts');
  const cmd = (f) => ({ type: 'command', command: "'/bin/bun' '" + f + "'" });
  const file = path.join(home, '.claude', 'settings.json');
  const write = (hooks) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify({ hooks, theme: 'x' })); };
  const live = path.join(home, 'live', 'office-hook.js');
  fs.mkdirSync(path.dirname(live), { recursive: true });
  fs.writeFileSync(live, '');
  const stale = path.join(home, 'gone', 'office-hook.js');
  write({
    Stop: [{ hooks: [cmd(stale), cmd(own), { type: 'command', command: 'echo mine' }] }],
    PreToolUse: [{ hooks: [cmd(stale)] }, { hooks: [cmd(live)] }],
  });
  const R2 = await relay(undefined, home);
  t.after(() => R2.stop());
  const s = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.deepStrictEqual(s.hooks.Stop[0].hooks.map((h) => h.command), [cmd(own).command, 'echo mine'], 'the stale entry goes, the live and unrelated stay');
  assert.deepStrictEqual(s.hooks.PreToolUse.map((m) => m.hooks[0].command), [cmd(live).command], 'a js hook whose file exists stays');
  assert.strictEqual(s.theme, 'x');
});
