// Stands a fake in for some functions of a relay module, for one test file. fake('config.ts', { get: () => 3 })
// gives every module that imports or requires relay/config.ts the real module with get replaced, even a module
// loaded before the call. fake('config.ts', {}) puts the real functions back. It uses bun:test's mock.module,
// which changes what an ES module exports, where a test that assigns to an export is refused. Each test file
// runs in a process of its own (relay/test/run.js), so a fake never reaches another file. Each module has one
// stand-in object, changed in place by each call, so a module that loaded while an earlier fake was in place
// sees the later one too.
// The module must be .ts: a CommonJS module that another module already required keeps its old functions.
// plant('terminal.ts', { all: () => [] }) puts a whole fake module in place of a .js or .ts module before any
// module loads it, where a test once wrote the fake into require.cache, which a module that imports does not read.
// Each function it exports calls the test's object at call time, so a test that later changes a function there
// (fake.find = ...) reaches every module; a key added later is not exported.
// swappable('terminal.ts') gives an object that stands for the module: each assignment to it (x.all = fn,
// Object.assign(x, {...}), x.all = saved) changes what every module that uses the module sees. Each call for one
// module gives the same object.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import path from 'path';
const BUN_TEST = 'bun:test';
const { mock } = require(BUN_TEST);

const reals = new Map();
const standIns = new Map();

function fake(file, over) {
  if (!file.endsWith('.ts')) throw new Error('fake-module: ' + file + ' is not a .ts module, so a module that already required it would not see the fake.');
  const full = path.join(import.meta.dirname, '..', file);
  if (!reals.has(full)) { reals.set(full, { ...require(full) }); standIns.set(full, {}); }
  const standIn = standIns.get(full);
  for (const k of Object.keys(standIn)) delete standIn[k];
  Object.assign(standIn, reals.get(full), over);
  mock.module(full, () => standIn);
  return standIn;
}

function plant(file, exports) {
  const callsThrough = {};
  for (const [k, v] of Object.entries(exports)) callsThrough[k] = typeof v === 'function' ? function (...args) { return exports[k].apply(this, args); } : v;
  mock.module(require.resolve(path.join(import.meta.dirname, '..', file)), () => callsThrough);
  return exports;
}

const proxies = new Map();

function swappable(file) {
  if (proxies.has(file)) return proxies.get(file);
  const standIn = fake(file, {});
  const full = path.join(import.meta.dirname, '..', file);
  const proxy = new Proxy(standIn, {
    set(target, key, value) { target[key] = value; mock.module(full, () => standIn); return true; },
    deleteProperty(target, key) { delete target[key]; mock.module(full, () => standIn); return true; }
  });
  proxies.set(file, proxy);
  return proxy;
}

export { fake, plant, swappable };
