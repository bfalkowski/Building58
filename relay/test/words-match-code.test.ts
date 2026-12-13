// A saved setting does not change the defaults that config.js lists: each setting's def is what the code
// starts with, whatever settings.json holds.
import fs from 'fs';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import os from 'os';
import { execFileSync } from 'child_process';
const EMPTY = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'words-')), 'settings.json');
fs.writeFileSync(EMPTY, '{}');
process.env.RELAY_SETTINGS_FILE = EMPTY;

test('a saved setting does not change the defaults the check reads', () => {
  const saved = path.join(path.dirname(EMPTY), 'trust-3.json');
  fs.writeFileSync(saved, JSON.stringify({ pmTrust: 3 }));
  const code = "const c = require('./relay/config.ts'); console.log(JSON.stringify([c.get('pmSortHours'), c.SETTINGS.find((s) => s.name === 'pmSortHours').def]))";
  const out = execFileSync(process.execPath, ['-e', code], { cwd: path.join(import.meta.dirname, '..', '..'), env: { ...process.env, RELAY_SETTINGS_FILE: saved } });
  assert.deepStrictEqual(JSON.parse(String(out)), [6, 0]);
});
