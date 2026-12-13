// The move off CommonJS (docs/constitution.md article 14, ticket 1402) is done, and this test keeps it done.
// package.json has "type": "module", so Bun and Node read each .js file as an ES module. No file the repo
// tracks sets module.exports or exports.x, and a .js file calls require only through createRequire. The
// relay's own files (relay/**, not its tests) are all .ts: a new relay file is written as .ts. The scan skips
// this file and relay/test/page-script.test.ts, which hold CommonJS lines as samples.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';

const ROOT = path.join(import.meta.dirname, '..', '..');
const SAMPLES = ['relay/test/commonjs-left.test.ts', 'relay/test/page-script.test.ts'];
const tracked = () => execFileSync('git', ['ls-files', '*.js', '*.cjs', '*.mjs', '*.ts'], { cwd: ROOT, encoding: 'utf8' }).split('\n').filter((f) => f && !SAMPLES.includes(f));

function commonjs(file, text) {
  const found = [];
  if (/(?<![\w.'"$\\])module\.exports\s*=|^\s*exports\.[\w$]+\s*=/m.test(text)) found.push(file + ' sets module.exports');
  if (/\.(?:js|cjs)$/.test(file) && /(?<![\w.'"])require\(/.test(text) && !/\bcreateRequire\b/.test(text)) found.push(file + ' calls require with no createRequire');
  if (file.endsWith('.cjs')) found.push(file + ' is a .cjs file');
  return found;
}

test('package.json makes every .js file an ES module', () => {
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).type, 'module');
});

test('no file the repo tracks is CommonJS', () => {
  const found = tracked().flatMap((f) => commonjs(f, fs.readFileSync(path.join(ROOT, f), 'utf8')));
  assert.deepStrictEqual(found, []);
});

test('the scan finds each CommonJS form, and passes import, export and createRequire', () => {
  assert.deepStrictEqual(commonjs('a.js', "  if (typeof module !== 'undefined') module.exports = api;"), ['a.js sets module.exports']);
  assert.deepStrictEqual(commonjs('a.ts', "const BROKEN = \"'use strict';\\nmodule.exports = { n };\\n\";"), [], 'nor text in a string that a test writes to a file');
  assert.deepStrictEqual(commonjs('a.js', "module.exports = { a };"), ['a.js sets module.exports']);
  assert.deepStrictEqual(commonjs('a.js', "exports.a = 1;"), ['a.js sets module.exports']);
  assert.deepStrictEqual(commonjs('a.js', "const fs = require('fs');"), ['a.js calls require with no createRequire']);
  assert.deepStrictEqual(commonjs('a.cjs', "export {};"), ['a.cjs is a .cjs file']);
  assert.deepStrictEqual(commonjs('a.js', "import { createRequire } from 'module';\nconst require = createRequire(import.meta.url);\nrequire('x');"), []);
  assert.deepStrictEqual(commonjs('a.js', "export { a };\nconst t = \"require('x')\";"), []);
  assert.deepStrictEqual(commonjs('a.ts', "const x = require('./y.ts');"), [], 'a .ts file reaches require through createRequire, which the type check sees');
});

test('the relay\'s own files are all .ts', () => {
  const js = fs.readdirSync(path.join(ROOT, 'relay'), { recursive: true }).map(String).filter((f) => f.endsWith('.js') && !f.startsWith('test' + path.sep) && !f.includes('node_modules'));
  assert.deepStrictEqual(js, []);
});
