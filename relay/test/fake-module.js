// Stands a fake in for some functions of a relay module, for one test file. fake('config.ts', { get: () => 3 })
// gives every module that imports or requires relay/config.ts the real module with get replaced, even a module
// loaded before the call. fake('config.ts', {}) puts the real functions back. It uses bun:test's mock.module,
// which changes what an ES module exports, where a test that assigns to an export is refused. Each test file
// runs in a process of its own (relay/test/run.js), so a fake never reaches another file. Each module has one
// stand-in object, changed in place by each call, so a module that loaded while an earlier fake was in place
// sees the later one too.
// The module must be .ts: a CommonJS module that another module already required keeps its old functions.
// plant('terminal.js', { all: () => [] }) puts a whole fake module in place of a .js or .ts module before any
// module loads it, where a test once wrote the fake into require.cache, which a module that imports does not read.
'use strict';
const path = require('path');
const BUN_TEST = 'bun:test';
const { mock } = require(BUN_TEST);

const reals = new Map();
const standIns = new Map();

function fake(file, over) {
  if (!file.endsWith('.ts')) throw new Error('fake-module: ' + file + ' is not a .ts module, so a module that already required it would not see the fake.');
  const full = path.join(__dirname, '..', file);
  if (!reals.has(full)) { reals.set(full, { ...require(full) }); standIns.set(full, {}); }
  const standIn = standIns.get(full);
  for (const k of Object.keys(standIn)) delete standIn[k];
  Object.assign(standIn, reals.get(full), over);
  mock.module(full, () => standIn);
  return standIn;
}

function plant(file, exports) {
  mock.module(require.resolve(path.join(__dirname, '..', file)), () => exports);
  return exports;
}

module.exports = { fake, plant };
