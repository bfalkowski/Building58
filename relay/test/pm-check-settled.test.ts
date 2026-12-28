// 2117: a twin the PM answered for a ticket (a pm-advice naming it) is settled: answeredOf lists it and the PM check passes it to the plan.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';

process.env.RELAY_STATE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-check-settled-'));
process.env.RELAY_PM_CHECK_MS = '60000';
const terminal = require('./fake-module.ts').swappable('terminal.ts');
const { fake } = require('./fake-module.ts');
const history = require('../ticket-history.ts');
const pmCheck = require('../pm-check.ts');
const code = require('../pm-check-code.ts');
const prsModule = require('../pm-check-prs.ts');

const CH = 'room';
const PM = { id: 'pm1', role: 'pm', startedAt: '2026-11-25T10:00:00Z', sessionId: 's1' };
const seeded = (t) => { code.seed(t, { merged: [], log: [] }); return t; };
const ticket = (id) => seeded({ id, createdAt: '2026-11-25T09:00:00Z', title: 'Ticket ' + id, status: 'ready', body: 'Do it.' });

function setup(t) {
  const saved = [], dropped = [], texts = [];
  const real = { all: terminal.all };
  terminal.all = () => [PM];
  fake('delivery.ts', { save: (channel, d) => { saved.push(d.key); texts.push(d.text); }, drop: (channel, key) => { dropped.push(key); } });
  pmCheck.forget(); prsModule.seed([]);
  t.after(() => { Object.assign(terminal, { all: real.all }); fake('delivery.ts', {}); pmCheck.forget(); });
  return { saved, dropped, texts };
}

test('2117: answeredOf keeps the ticket a PM answer named across an edit and a move, and ignores an answer that names none', () => {
  const E = ticket('910'), F = ticket('911');
  history.add(CH, E, { stage: 'pm-advice', by: 'PM', answer: 'duplicate', of: '1700', why: 'Same.', rung: 2 });
  history.add(CH, E, { stage: 'edited', by: 'you', what: ['body'] });
  history.add(CH, E, { stage: 'moved', by: 'you', from: 'ready', to: 'triage' });
  assert.deepStrictEqual(history.answeredOf(CH, E), ['1700']);
  history.add(CH, F, { stage: 'pm-advice', by: 'PM', answer: 'start', why: 'Fine.', rung: 2 });
  assert.deepStrictEqual(history.answeredOf(CH, F), []);
});

test('2117: the check passes the answered tickets to the plan, so a settled twin goes to the PM and an unsettled one is held', (t) => {
  const { saved } = setup(t);
  const was = process.env.RELAY_PM_TRUST;
  process.env.RELAY_PM_TRUST = '2';
  t.after(() => { if (was === undefined) delete process.env.RELAY_PM_TRUST; else process.env.RELAY_PM_TRUST = was; });
  const twin = (id) => ({ ...ticket(id), title: 'PM check before a start: code checks first', createdAt: '2026-11-01T00:00:00Z' });
  const G = { ...ticket('920'), title: 'PM check before a start: code checks first' };
  const X = twin('921');
  assert.deepStrictEqual(Object.keys(pmCheck.consult(CH, G, [G, X])), ['hold'], 'control: an unsettled twin is held');
  history.add(CH, G, { stage: 'pm-advice', by: 'PM', answer: 'duplicate', of: '921', why: 'Same.', rung: 2 });
  pmCheck.forget(); prsModule.seed([]);
  history.add(CH, G, { stage: 'edited', by: 'you', what: ['body'] });
  assert.ok(pmCheck.consult(CH, G, [G, X]).wait, 'the settled twin is not held again; the PM is asked');
  assert.deepStrictEqual(saved, ['pm-check 920']);
});
