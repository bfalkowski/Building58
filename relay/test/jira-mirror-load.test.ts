// The relay loads relay/tasks.ts before relay/tickets.ts, and the two import each other. With Jira as the mirror, tickets.ts
// wires its Jira comments while it loads (commentOnJira), so it must not read a value of tasks.ts at that moment: tasks.ts has
// not run yet. PR 2415 read tasks.channels there, the relay stopped at its start on the room with the mirror on, and Update
// rolled back 179 times in 13 hours (2026-12-30). CI has no mirror, so no test loaded the modules in this order with it.
// Each case loads the module in a process of its own, since a module loads once in a process.
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawnSync } from 'child_process';
import test from 'node:test';
import assert from 'node:assert';

const relay = path.join(import.meta.dirname, '..');
const load = (file, mirror) => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'jira-mirror-load-')));
  const env: Record<string, string> = { PATH: process.env.PATH || '', HOME: dir, RELAY_STATE_DIR: dir, RELAY_TICKET_COMPARE: 'off' };
  if (mirror) Object.assign(env, { RELAY_TICKET_MIRROR: 'jira', RELAY_JIRA_URL: 'http://127.0.0.1:9', RELAY_JIRA_PROJECT: 'T', RELAY_JIRA_USER: 'u', RELAY_JIRA_TOKEN: 't' });
  const script = 'await import(' + JSON.stringify(path.join(relay, file)) + '); process.exit(0);';
  try { return spawnSync(process.execPath, ['-e', script], { env, encoding: 'utf8', timeout: 60000 }); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
};

test('with Jira as the mirror, the relay loads when tasks.ts comes first, as the relay loads it', () => {
  const r = load('tasks.ts', true);
  assert.strictEqual(r.status, 0, 'tasks.ts first, with the mirror: ' + String(r.stderr).split('\n').filter((l) => /Error/.test(l)).join(' '));
});

test('the same load works with tickets.ts first, and with no mirror', () => {
  assert.strictEqual(load('tickets.ts', true).status, 0, 'tickets.ts first, with the mirror');
  assert.strictEqual(load('tasks.ts', false).status, 0, 'tasks.ts first, with no mirror');
});

test('a module that reads the other while it loads does stop, so the check can fail', () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'jira-mirror-load-control-')));
  try {
    fs.writeFileSync(path.join(dir, 'a.ts'), "import * as b from './b.ts';\nconst value = () => 1;\nexport { value, b };\n");
    fs.writeFileSync(path.join(dir, 'b.ts'), "import * as a from './a.ts';\nconst kept = { value: a.value };\nexport { kept };\n");
    const r = spawnSync(process.execPath, ['-e', 'await import(' + JSON.stringify(path.join(dir, 'a.ts')) + ');'], { encoding: 'utf8', timeout: 60000 });
    assert.notStrictEqual(r.status, 0);
    assert.match(String(r.stderr), /before initialization/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
