// A test fakes a .ts relay module only through fake-module.ts. An ES module refuses a test that assigns to its
// exports (x.get = ..., Object.assign(x, ...)), and a module that imports it does not read a fake written into
// require.cache, so that fake is silently skipped and the test runs the real module. A .js module may still be
// swapped the old way until it moves to .ts (ticket 1402).
import fs from 'fs';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';

const RELAY = path.join(import.meta.dirname, '..');

function swapsOf(source) {
  const found = [];
  const bound = new Map();
  for (const m of source.matchAll(/(?:\b(?:const|let|var)\s+|,\s*)([\w$]+)\s*=\s*require\('\.\.\/([\w-]+\.(?:js|ts))'\)/g)) bound.set(m[1], m[2]);
  for (const [name, file] of bound) {
    const v = name.replace(/\$/g, '\\$');
    if (new RegExp('(?<![\\w.$])' + v + '\\.[\\w$]+\\s*=(?!=)').test(source)) found.push({ file, how: 'assigns to an export' });
    if (new RegExp('Object\\.assign\\(\\s*' + v + '\\s*,').test(source)) found.push({ file, how: 'Object.assign on the module' });
  }
  for (const m of source.matchAll(/require\('\.\.\/([\w-]+\.(?:js|ts))'\)\.[\w$]+\s*=(?!=)/g)) found.push({ file: m[1], how: 'assigns to an export' });
  for (const m of source.matchAll(/require\.cache\[\s*require\.resolve\('\.\.\/([\w-]+\.(?:js|ts))'\)\s*\]\s*=(?!=)/g)) found.push({ file: m[1], how: 'writes require.cache' });
  return found;
}

test('the scanner finds each way a test swaps a module, and nothing else', () => {
  const caught = [
    "const config = require('../config.ts');\nconfig.get = () => 1;",
    "const p = require('../pipeline.ts');\nObject.assign(p, { on: () => true });",
    "require('../merge-hold.ts').unsavedWork = () => 0;",
    "const tickets = require('../tickets.ts'), chat = require('../chat.ts');\nObject.assign(chat, { announce() {} });",
    "require.cache[require.resolve('../terminal.ts')] = { exports: {} };"
  ];
  for (const src of caught) assert.strictEqual(swapsOf(src).length, 1, 'caught: ' + src);
  const allowed = [
    "const { fake } = require('./fake-module.ts');\nfake('config.ts', { get: () => 1 });",
    "const config = require('../config.ts');\nassert.ok(config.get === config.get);",
    "const runs = require('../autopilot-runs.ts');\nconst r = Object.assign(runs.start({}), { moves: 1 });",
    "const config = require('../config.ts');\nconst copy = Object.assign({}, config);"
  ];
  for (const src of allowed) assert.deepStrictEqual(swapsOf(src), [], 'allowed: ' + src);
});

test('no test swaps or plants a .ts relay module except through fake-module.ts', () => {
  const bad = [];
  for (const name of fs.readdirSync(import.meta.dirname).filter((f) => f.endsWith('.js') && f !== path.basename(import.meta.filename))) {
    for (const s of swapsOf(fs.readFileSync(path.join(import.meta.dirname, name), 'utf8'))) {
      if (s.file.endsWith('.ts') || fs.existsSync(path.join(RELAY, s.file.replace(/\.js$/, '.ts')))) bad.push(name + ': ' + s.how + ' of ' + s.file);
    }
  }
  assert.deepStrictEqual(bad, [], 'Use fake() or plant() from relay/test/fake-module.ts for these.');
});
