// A menu or trust question, a stuck job and an idle PM reach the stuck list, and clear when the case ends
// (716). Only the stuck job wakes the Lead, since the person owns the other two. Seats stand in for what Needs you reads, so the two agree.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import test from 'node:test';
import assert from 'node:assert';
import os from 'os';
import path from 'path';

process.env.RELAY_STUCK_FILE = path.join(os.tmpdir(), 'stuck-watch-' + process.pid + '.json');
process.env.RELAY_STUCK_WATCH_HOLD_MS = '30000';
const saved = [], pending = [];
let seats = [], board = [], taskList = [], unstick = false;
const { plant } = require('./fake-module.ts');
const fake = (name, exports) => plant(name.replace(/^\.\.\//, ''), exports);
fake('../terminal.js', { everyone: () => [], leadOf: () => ({ id: 'lead' }), onEnd() {}, all: () => [] });
fake('../tasks.js', { channels: () => ['t'], list: () => taskList, events: new (require('events'))() });
fake('../delivery.ts', { pending: () => pending, save: (c, d) => { saved.push(d); pending.splice(0, pending.length, d); }, drop() {}, onStuck() {} });
fake('../shadow.js', { asks: () => '' });
fake('../failures.js', { rooms: () => [], leadLines: () => [] });
fake('../config.ts', { get: (n) => (n === 'leadCheckMinutes' ? 60 : n === 'pmTalkMinutes' ? 30 : n === 'leadUnstick' ? unstick : false), every() {}, onChange() {} });
fake('../needs-you.js', { seatsOf: () => seats });
fake('../tickets.js', { listAll: async () => board });
const stuck = require('../stuck.ts');
const lead = require('../lead-check.ts');
const watch = require('../stuck-watch.ts');
const { listOf } = require('../needs-you-plan.ts');

const seat = (o?) => Object.assign({ terminal: 'aaaaaaaaaaaa', who: 'Ada', role: 'Dev', live: 'idle', screen: null, stuckJobs: [], since: 0, typedAt: null, task: null, pmIdle: false }, o);
const NOW = 10 * 60 * 60 * 1000;
const items = () => stuck.list('t').map((i) => i.kind + ' ' + i.owner);

test.beforeEach(() => { seats = []; board = []; taskList = []; unstick = false; stuck.reset(); saved.length = 0; pending.length = 0; });
lead.begin();

test('a menu is raised once it has held, wakes no Lead, and clears when it closes', async () => {
  seats = [seat({ screen: 'menu' })];
  await watch.look('t', NOW);
  assert.deepStrictEqual(items(), [], 'not before it has held');
  await watch.look('t', NOW + 31000);
  assert.deepStrictEqual(items(), ['menu-open person']);
  assert.strictEqual(saved.length, 0);
  seats = [seat({ screen: null })];
  await watch.look('t', NOW + 40000);
  assert.deepStrictEqual(items(), []);
});

test('a trust question is raised the same way', async () => {
  seats = [seat({ screen: 'trust' })];
  await watch.look('t', NOW);
  await watch.look('t', NOW + 31000);
  assert.match(stuck.list('t')[0].text, /trusts its folder/);
});

test('a stuck job is raised for the Lead, wakes it, and clears when the job ends', async () => {
  seats = [seat({ stuckJobs: [{ pid: 42, command: 'sleep 600', minutes: 31 }] })];
  await watch.look('t', NOW);
  await watch.look('t', NOW + 31000);
  assert.deepStrictEqual(items(), ['stuck-job lead']);
  assert.strictEqual(saved.length, 1);
  assert.match(saved[0].text, /sleep 600/);
  seats = [seat()];
  await watch.look('t', NOW + 60000);
  assert.deepStrictEqual(items(), []);
});

test('an idle PM with an empty Triage and Ready is raised for the person, wakes no Lead, and clears when a ticket arrives', async () => {
  seats = [seat({ role: 'PM', who: 'Pam', since: NOW - 31 * 60000 })];
  await watch.look('t', NOW);
  await watch.look('t', NOW + 31000);
  assert.deepStrictEqual(items(), ['pm-idle person']);
  assert.strictEqual(saved.length, 0);
  seats[0].pmIdle = true;
  const [line] = listOf({ seats });
  assert.strictEqual(line.kind, 'prompt', 'Needs you names the same PM');
  assert.match(line.line, /^Talk to Pam or stop it/);
  board = [{ status: 'ready' }];
  await watch.look('t', NOW + 60000);
  assert.deepStrictEqual(items(), []);
});

test('a PM that was talked to lately, or has tickets waiting, is not raised', async () => {
  seats = [seat({ role: 'PM', since: NOW - 31 * 60000, typedAt: NOW - 60000 })];
  await watch.look('t', NOW);
  await watch.look('t', NOW + 31000);
  assert.deepStrictEqual(items(), []);
  seats = [seat({ role: 'PM', since: NOW - 31 * 60000 })];
  board = [{ status: 'triage' }];
  await watch.look('t', NOW + 60000);
  await watch.look('t', NOW + 91000);
  assert.deepStrictEqual(items(), []);
});

test('a board that cannot be read raises no idle PM, and the other cases are still watched and cleared', async () => {
  fake('../tickets.js', { listAll: async () => { throw new Error('store down'); } });
  try {
    stuck.raise('t', { kind: 'menu-open', id: 'menu bbbbbbbbbbbb', text: 'old' });
    seats = [seat({ role: 'PM', since: NOW - 31 * 60000 }), seat({ terminal: 'cccccccccccc', stuckJobs: [{ pid: 7, command: 'sleep 9', minutes: 31 }] })];
    await watch.look('t', NOW);
    await watch.look('t', NOW + 31000);
    assert.deepStrictEqual(items(), ['stuck-job lead']);
  } finally { fake('../tickets.js', { listAll: async () => board }); }
});

test('a Dev stopped with no PR, and a waiting task with an idle Dev, are raised for the Lead only while Let the Lead unstick the board is on', async () => {
  const dev = seat({ task: 'k1', spoke: true });
  seats = [dev];
  taskList = [{ id: 'k1', ticket: 'T-5', state: 'building', pr: null }];
  await watch.look('t', NOW);
  await watch.look('t', NOW + 31000);
  assert.deepStrictEqual(items(), [], 'switch off: nothing is raised');
  unstick = true;
  await watch.look('t', NOW + 40000);
  await watch.look('t', NOW + 80000);
  assert.deepStrictEqual(items(), ['dev-idle lead']);
  assert.strictEqual(stuck.list('t')[0].id, 'dev-stopped aaaaaaaaaaaa');
  assert.match(stuck.list('t')[0].text, /Ada stopped on T-5 with no PR/);
  taskList = [{ id: 'k1', ticket: 'T-5', state: 'waiting_on_you', pr: null }];
  await watch.look('t', NOW + 90000);
  assert.deepStrictEqual(items(), [], 'the stopped item clears when its case ends');
  await watch.look('t', NOW + 130000);
  assert.deepStrictEqual(items(), ['waits-on-state lead']);
  seats = [seat({ task: 'k1', live: 'working' })];
  await watch.look('t', NOW + 140000);
  assert.deepStrictEqual(items(), [], 'a Dev at work clears it');
});

test('a Dev that just started, or a delivery stuck item for the same session, is not touched', async () => {
  unstick = true;
  taskList = [{ id: 'k1', ticket: 'T-5', state: 'building', pr: null }];
  seats = [seat({ task: 'k1', fresh: true })];
  await watch.look('t', NOW);
  await watch.look('t', NOW + 31000);
  assert.deepStrictEqual(items(), []);
  stuck.raise('t', { kind: 'dev-idle', id: 'session aaaaaaaaaaaa', text: 'stuck' });
  await watch.look('t', NOW + 40000);
  assert.deepStrictEqual(items(), ['dev-idle lead'], 'the watch clears only its own ids');
});

test('a Dev whose setup runs or failed is not given to the Lead, as Needs you gives no prompt for it', async () => {
  unstick = true;
  seats = [seat({ task: 'k1', spoke: true })];
  for (const setup of [{ state: 'running' }, { ok: false }]) {
    taskList = [{ id: 'k1', ticket: 'T-5', state: 'building', pr: null, briefed: false, setup }];
    await watch.look('t', NOW);
    await watch.look('t', NOW + 31000);
    assert.deepStrictEqual(items(), [], JSON.stringify(setup));
  }
  taskList = [{ id: 'k1', ticket: 'T-5', state: 'building', pr: null, briefed: true, setup: { ok: true } }];
  await watch.look('t', NOW + 40000);
  await watch.look('t', NOW + 80000);
  assert.deepStrictEqual(items(), ['dev-idle lead']);
});
