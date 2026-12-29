// A check the PM does not answer is counted. After two in a row the relay tests the PM's terminal and
// stops one that takes no input, and until the PM answers one check, Autopilot does not wait for it.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';

process.env.RELAY_STATE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-check-silent-'));
process.env.RELAY_PM_CHECK_MS = '60000';
const terminal = require('./fake-module.ts').swappable('terminal.ts');
const { fake } = require('./fake-module.ts');
const history = require('../ticket-history.ts');
const pmCheck = require('../pm-check.ts');
const code = require('../pm-check-code.ts');
const prsModule = require('../pm-check-prs.ts');

const CH = 'room';
const skew = (t) => {
  const Real = globalThis.Date, base = Real.now.bind(Real), clock = { ms: 0 };
  globalThis.Date = new Proxy(Real, { get: (target, key) => (key === 'now' ? () => base() + clock.ms : Reflect.get(target, key)) });
  t.after(() => { globalThis.Date = Real; });
  return clock;
};
const PM = { id: 'pm1', role: 'pm', startedAt: '2026-11-25T10:00:00Z', sessionId: 's1' };
const ticket = (id) => { const t = { id, createdAt: '2026-11-25T09:00:00Z', title: 'Ticket ' + id, status: 'ready', body: 'Do it.' }; code.seed(t, { merged: [], log: [] }); return t; };
let seq = 100;
const fresh = () => [0, 1, 2, 3].map(() => ticket(String(seq++)));
let T = fresh();
const MIN = 60000;

function setup(t, problem) {
  const saved = [], tallies = [], stopped = [];
  const real = { all: terminal.all, notSafeToType: terminal.notSafeToType, stop: terminal.stop };
  terminal.all = () => [PM];
  terminal.notSafeToType = () => problem.now;
  terminal.stop = (x) => stopped.push(x.id);
  fake('delivery.ts', { save: (channel, d) => { saved.push(d.key); }, drop: () => {} });
  pmCheck.forget(); prsModule.seed([]); pmCheck.onTally((who) => tallies.push(who));
  t.after(() => { Object.assign(terminal, real); fake('delivery.ts', {}); pmCheck.onTally(null); pmCheck.forget(); });
  return { saved, tallies, stopped };
}
const miss = (clock, tk) => { assert.ok(pmCheck.consult(CH, tk, T).wait, 'asked and waiting'); clock.ms += 11 * MIN; return pmCheck.consult(CH, tk, T); };

test('two unanswered checks stop a PM that takes no input, and the third check does not wait', (t) => {
  const clock = skew(t);
  T = fresh();
  const { tallies, stopped } = setup(t, { now: 'no_hooks' });
  const first = miss(clock, T[0]);
  assert.strictEqual(first.go, true);
  assert.deepStrictEqual(stopped, [], 'one miss is not enough');
  assert.strictEqual(pmCheck.silent(CH), false);
  const second = miss(clock, T[1]);
  assert.match(second.said, /brought back fresh/);
  assert.deepStrictEqual(stopped, ['pm1']);
  assert.strictEqual(pmCheck.silent(CH), true);
  const third = pmCheck.consult(CH, T[2], T);
  assert.strictEqual(third.go, true, 'no ten minute wait');
  assert.strictEqual(third.wait, undefined);
  assert.match(third.said, /does not wait/);
  assert.deepStrictEqual(tallies.filter((x) => x === 'unanswered'), ['unanswered', 'unanswered']);
});

test('a PM whose terminal takes input is not stopped, and an answer ends the silence', (t) => {
  const clock = skew(t);
  T = fresh();
  const { stopped, saved } = setup(t, { now: null });
  miss(clock, T[0]); const second = miss(clock, T[1]);
  assert.strictEqual(second.go, true);
  assert.deepStrictEqual(stopped, [], 'control: a PM that takes input stays');
  assert.strictEqual(pmCheck.silent(CH), true);
  assert.strictEqual(pmCheck.consult(CH, T[2], T).go, true);
  assert.ok(saved.includes('pm-check ' + T[2].id), 'the check still goes to the PM');
  assert.strictEqual(pmCheck.waiting(CH), false, 'a started ticket leaves no ask behind');
  history.add(CH, T[2], { stage: 'pm-advice', by: 'PM', answer: 'start', why: 'Fine.', rung: 1 });
  pmCheck.answered(CH, T[2].id, { answer: 'start', why: 'Fine.' }, 'advised');
  assert.strictEqual(pmCheck.silent(CH), false);
  assert.ok(pmCheck.consult(CH, T[3], T).wait, 'waits for the PM again');
});

test('an answer between two misses breaks the row', (t) => {
  const clock = skew(t);
  T = fresh();
  const { stopped } = setup(t, { now: 'no_hooks' });
  miss(clock, T[0]);
  history.add(CH, T[1], { stage: 'pm-advice', by: 'PM', answer: 'start', why: 'Fine.', rung: 1 });
  pmCheck.answered(CH, T[1].id, { answer: 'start', why: 'Fine.' }, 'advised');
  miss(clock, T[2]);
  assert.strictEqual(pmCheck.silent(CH), false);
  assert.deepStrictEqual(stopped, []);
});
