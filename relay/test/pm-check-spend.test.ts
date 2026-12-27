// 1027: a PM check puts the PM's tokens on its ticket. pm-check.ts reads the PM transcript's totals when it asks for a
// check and when advise answers, and charges the difference to that ticket (metrics-plan.ts spanOf, noteSpend, spendOf).
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';

process.env.RELAY_STATE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-check-spend-'));
process.env.CLAUDE_CONFIG_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-check-spend-cfg-'));
process.env.RELAY_PM_CHECK_MS = '60000';
const terminal = require('./fake-module.ts').swappable('terminal.ts');
const { fake } = require('./fake-module.ts');
const history = require('../ticket-history.ts');
const pmCheck = require('../pm-check.ts');
const code = require('../pm-check-code.ts');
const plan = require('../metrics-plan.ts');
const metrics = require('../metrics.ts');
const seatSteps = require('../seat-steps.ts');
const prsModule = require('../pm-check-prs.ts');

const CH = 'room';
const CWD = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-check-spend-cwd-'));
const SESSION = '11111111-2222-3333-4444-555555555555';
const seeded = (t) => { code.seed(t, { merged: [], log: [] }); return t; };
const ticket = (id) => seeded({ id, createdAt: '2026-11-25T09:00:00Z', title: 'Ticket ' + id, status: 'ready', body: 'Do it.' });
const A = ticket('225'), B = ticket('472'), C = ticket('900'), D = ticket('901'), all = [A, B, C, D];
const file = seatSteps.fileOf(CWD, SESSION, process.env.CLAUDE_CONFIG_DIR);
let steps = 0;
function step(output) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const line = { type: 'assistant', message: { id: 'm' + ++steps, model: 'claude-sonnet-5-5', usage: { input_tokens: 10, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: output } } };
  fs.appendFileSync(file, JSON.stringify(line) + '\n');
}
function setup(t, pm) {
  const noted = [];
  const real = { all: terminal.all };
  terminal.all = () => [pm];
  fake('delivery.ts', { save: () => {}, drop: () => {} });
  pmCheck.onCheckSpend((ticketId, session, at, tokens) => { noted.push({ ticketId, session, tokens }); return true; });
  prsModule.forget();
  pmCheck.forget(); prsModule.seed([]);
  t.after(() => { Object.assign(terminal, { all: real.all }); fake('delivery.ts', {}); pmCheck.forget(); pmCheck.onCheckSpend(null); });
  return noted;
}
const advise = (tk) => {
  history.add(CH, tk, { stage: 'pm-advice', by: 'PM', answer: 'start', why: 'Fine.', rung: 1 });
  pmCheck.answered(CH, tk.id, { answer: 'start', why: 'Fine.' }, 'advised');
};

test('two checks in one PM session each charge only their own tokens to their ticket', (t) => {
  fs.rmSync(file, { force: true });
  const noted = setup(t, { id: 'pm1', role: 'pm', startedAt: '2026-11-25T10:00:00Z', sessionId: SESSION, cwd: CWD });
  step(500);
  assert.ok(pmCheck.consult(CH, A, all).wait);
  step(100); step(50);
  advise(A);
  step(7000);
  assert.ok(pmCheck.consult(CH, B, all).wait);
  step(300);
  advise(B);
  assert.deepStrictEqual(noted.map((n) => [n.ticketId, n.session, n.tokens.output, n.tokens.input]), [
    ['225', SESSION + ':check:225', 150, 20],
    ['472', SESSION + ':check:472', 300, 10]
  ]);
});

test('with the default sink, a check lands in the metrics store as a pm-check row on its ticket', (t) => {
  fs.rmSync(file, { force: true });
  setup(t, { id: 'pm1', role: 'pm', startedAt: '2026-11-25T10:00:00Z', sessionId: SESSION, cwd: CWD });
  pmCheck.onCheckSpend(null);
  const E = ticket('777');
  step(5);
  assert.ok(pmCheck.consult(CH, E, [E]).wait);
  step(90);
  advise(E);
  const rows = metrics.inputOf(CH, '7d', Date.parse('2026-11-24T12:00:00.000Z')).spend.filter((x) => x.role === plan.CHECK_ROLE);
  assert.deepStrictEqual(rows.map((x) => [x.ticket, x.id, x.tokens.output, x.tokens.input]), [['777', SESSION + ':check:777', 90, 10]]);
});

test('a PM with no transcript charges nothing, and a check answered twice charges once', (t) => {
  fs.rmSync(file, { force: true });
  const none = setup(t, { id: 'pm1', role: 'pm', startedAt: '2026-11-25T10:00:00Z', sessionId: SESSION, cwd: CWD });
  assert.ok(pmCheck.consult(CH, C, all).wait);
  step(40);
  advise(C);
  assert.deepStrictEqual(none, []);
  pmCheck.forget();
  fs.rmSync(file, { force: true });
  step(5);
  const once = setup(t, { id: 'pm1', role: 'pm', startedAt: '2026-11-25T10:00:00Z', sessionId: SESSION, cwd: CWD });
  assert.ok(pmCheck.consult(CH, D, all).wait);
  step(60);
  advise(D);
  advise(D);
  assert.strictEqual(once.length, 1);
});

test('spendOf puts a check row on its ticket without adding to the role totals, and spanOf never goes below zero', () => {
  const store = plan.blank();
  const at = Date.parse('2026-11-24T12:00:00.000Z');
  const tok = (output) => ({ input: 0, cacheWrite: 0, cacheRead: 0, output });
  plan.noteSpend(store, 'pmS', 'pm', null, at, tok(1000), 4);
  plan.noteSpend(store, 'pmS:check:T-1', plan.CHECK_ROLE, 'T-1', at, tok(150), 1);
  plan.noteSpend(store, 'x', 'bogus', 'T-1', at, tok(9), 1);
  const spend = plan.build({ now: at, range: '7d', spend: store.spend }).spend;
  assert.strictEqual(spend.roles.pm.tokens, 1000);
  assert.strictEqual(spend.roles.pm.sessions, 1);
  assert.strictEqual(spend.tokens, 1000);
  assert.strictEqual(spend.noTicket.tokens, 850);
  assert.strictEqual(store.spend.length, 2);
  assert.deepStrictEqual(plan.spanOf({ tokens: tok(10) }, { tokens: tok(4) }).tokens, tok(0));
});
