// The installed hook settings name every event the relay's noteHook handles.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import test from 'node:test';
import assert from 'node:assert';
const { ROOT, bun } = require('./helpers.js');

const handled = () => {
  const src = fs.readFileSync(path.join(ROOT, 'relay', 'terminal.ts'), 'utf8');
  const from = src.indexOf('function noteHook(channel, ev)');
  const body = src.slice(from, src.indexOf('\n}\n', from));
  const names = new Set<string>();
  for (const m of body.matchAll(/name === '(\w+)'/g)) names.add(m[1]);
  for (const m of body.matchAll(/\[([^\]]*)\]\.includes\(name\)/g)) for (const n of m[1].matchAll(/'(\w+)'/g)) names.add(n[1]);
  return names;
};

test('the hook settings name every event noteHook handles', () => {
  const out = execFileSync(bun(), [path.join(ROOT, 'relay', 'office-hook.ts'), '--settings'], { env: { ...process.env, OFFICE_RELAY_KEY: 'k' }, stdio: ['ignore', 'pipe', 'ignore'] }).toString();
  const hooks = JSON.parse(out).hooks;
  const events = handled();
  assert.ok(events.has('Stop') && events.has('StopFailure'), 'the scan finds the events');
  for (const e of events) assert.ok(hooks[e], e + ' is handled by the relay but the hook is not installed for it');
  assert.strictEqual(hooks.StopFailure[0].hooks[0].async, true);
});
