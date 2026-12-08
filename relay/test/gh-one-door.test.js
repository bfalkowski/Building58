'use strict';
// Every gh call the relay makes goes through relay/gh.js, so it is counted and obeys the budget (T-264).
// The named exceptions run once, at start, before the door is open.
const fs = require('fs');
const path = require('path');
const test = require('node:test');
const assert = require('node:assert');

const EXCEPTIONS = ['container-setup.js'];
const root = path.join(__dirname, '..');
function files(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? (['test', 'node_modules'].includes(e.name) ? [] : files(p)) : /\.(c|m)?[jt]s$/.test(e.name) ? [p] : [];
  });
}

test('no file in relay/ outside gh.js runs gh, except the named exceptions', () => {
  const runs = /\b(?:execFile|execFileSync|spawn|spawnSync|exec|execSync)\(\s*(?:GH\b|process\.env\.GH_CMD|o\.gh\b|'gh'|"gh"|`gh`)/;
  const mentions = /GH_CMD/;
  const bad = files(root).filter((f) => path.basename(f) !== 'gh.js' && !EXCEPTIONS.includes(path.basename(f)))
    .filter((f) => { const s = fs.readFileSync(f, 'utf8'); return runs.test(s) || (/child_process/.test(s) && mentions.test(s)); })
    .map((f) => path.relative(root, f));
  assert.deepStrictEqual(bad, [], 'these files run gh themselves: send the call through relay/gh.js (door.exec or door.run)');
});

test('each named exception still exists and still runs gh', () => {
  for (const name of EXCEPTIONS) assert.ok(/'gh'/.test(fs.readFileSync(path.join(root, name), 'utf8')), name + ' no longer runs gh: remove it from the list');
});
