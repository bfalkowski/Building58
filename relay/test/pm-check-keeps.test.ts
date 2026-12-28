// T-497: the PM check keeps each ticket's answer while Autopilot looks at other tickets, reads advice already
// saved on the ticket, and says "did not answer" only when no answer exists.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';

process.env.RELAY_STATE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-check-keeps-'));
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
const A = ticket('225'), B = ticket('472');
const all = [A, B];

function setup(t) {
  const saved = [], dropped = [], texts = [];
  const real = { all: terminal.all };
  terminal.all = () => [PM];
  fake('delivery.ts', { save: (channel, d) => { saved.push(d.key); texts.push(d.text); }, drop: (channel, key) => { dropped.push(key); } });
  pmCheck.forget(); prsModule.seed([]);
  t.after(() => { Object.assign(terminal, { all: real.all }); fake('delivery.ts', {}); pmCheck.forget(); });
  return { saved, dropped, texts };
}
const advise = (tk, answer) => {
  history.add(CH, tk, { stage: 'pm-advice', by: 'PM', answer: answer.answer, of: answer.of, why: answer.why, rung: 1 });
  pmCheck.answered(CH, tk.id, answer, 'advised');
};

test('an answer stays while Autopilot looks at another ticket, and the ticket starts on it with no second check', (t) => {
  const { saved } = setup(t);
  assert.ok(pmCheck.consult(CH, A, all).wait);
  assert.deepStrictEqual(saved, ['pm-check 225']);
  advise(A, { answer: 'start', of: null, why: 'Fine.' });
  assert.ok(pmCheck.consult(CH, B, all).wait, 'B is asked');
  assert.deepStrictEqual(saved, ['pm-check 225', 'pm-check 472']);
  const again = pmCheck.consult(CH, A, all);
  assert.deepStrictEqual(again, { go: true, said: null });
  assert.deepStrictEqual(saved, ['pm-check 225', 'pm-check 472'], 'no second check of 225');
});

test('advice saved on the ticket before the check is used, and no check is typed', (t) => {
  const { saved } = setup(t);
  history.add(CH, B, { stage: 'pm-advice', by: 'PM', answer: 'start', why: 'Fine.', rung: 1 });
  assert.deepStrictEqual(pmCheck.consult(CH, B, all), { go: true, said: null });
  assert.deepStrictEqual(saved, []);
});

test('advice from before an edit or a move is not used, so the PM is asked again', (t) => {
  const { saved } = setup(t);
  const C = ticket('300');
  history.add(CH, C, { stage: 'pm-advice', by: 'PM', answer: 'start', why: 'Fine.', rung: 1 });
  history.add(CH, C, { stage: 'edited', by: 'you', what: ['body'] });
  assert.ok(pmCheck.consult(CH, C, all).wait);
  assert.deepStrictEqual(saved, ['pm-check 300']);
});

test('an answered ticket never logs "did not answer", even after the time is up', (t) => {
  setup(t);
  const D = ticket('400');
  const real = Date.now;
  t.after(() => { Date.now = real; });
  pmCheck.consult(CH, D, all);
  advise(D, { answer: 'start', of: null, why: 'Fine.' });
  Date.now = () => real() + 3600 * 1000;
  assert.strictEqual(pmCheck.consult(CH, D, all).said, null);
  const E = ticket('401');
  Date.now = real;
  pmCheck.consult(CH, E, all);
  Date.now = () => real() + 3600 * 1000;
  assert.match(pmCheck.consult(CH, E, all).said, /did not answer the check of 401/);
});

test('an answer given to the check is dropped when the ticket is edited, so the PM is asked again', (t) => {
  const { saved } = setup(t);
  const F = ticket('500');
  pmCheck.consult(CH, F, all);
  advise(F, { answer: 'start', of: null, why: 'Fine.' });
  const later = new Date(Date.now() + 5).toISOString();
  history.add(CH, F, { stage: 'edited', by: 'you', what: ['body'], at: later });
  assert.ok(pmCheck.consult(CH, F, all).wait);
  assert.strictEqual(saved.filter((k) => k === 'pm-check 500').length, 2, 'the check is typed again');
});

test('a "first" answer is used once: the next look at the ticket asks the PM again', (t) => {
  const { saved } = setup(t);
  const G = ticket('600'), H = ticket('601');
  const pair = [G, H];
  fake('pm-trust.ts', { level: () => require('../pm-trust.ts').HOLD });
  t.after(() => fake('pm-trust.ts', {}));
  pmCheck.consult(CH, G, pair);
  advise(G, { answer: 'first', of: '601', why: 'It fixes a stall.' });
  const first = pmCheck.consult(CH, G, pair);
  assert.strictEqual(first.first, '601');
  assert.deepStrictEqual(saved, ['pm-check 600']);
  const again = pmCheck.consult(CH, G, pair);
  assert.ok(again.wait, 'asked again, not redirected again');
  assert.deepStrictEqual(saved, ['pm-check 600', 'pm-check 600']);
});

test('advice followed by a proposal, and a hold answer at the hold rung, are not reused', (t) => {
  const { saved } = setup(t);
  const I = ticket('700'), J = ticket('701');
  history.add(CH, I, { stage: 'pm-advice', by: 'PM', answer: 'start', why: 'Fine.', rung: 1 });
  history.add(CH, I, { stage: 'proposal', by: 'PM', action: 'close', ids: [] });
  assert.ok(pmCheck.consult(CH, I, all).wait);
  assert.deepStrictEqual(saved, ['pm-check 700']);
  history.add(CH, J, { stage: 'pm-advice', by: 'PM', answer: 'duplicate', of: '225', why: 'Same.', rung: 2 });
  fake('pm-trust.ts', { level: () => require('../pm-trust.ts').HOLD });
  t.after(() => fake('pm-trust.ts', {}));
  assert.ok(pmCheck.consult(CH, J, all).wait);
  assert.deepStrictEqual(saved, ['pm-check 700', 'pm-check 701']);
});

test('a check still counts as a start in progress after the PM answers, until Autopilot takes the answer', (t) => {
  setup(t);
  const D = ticket('900');
  assert.strictEqual(pmCheck.waiting(CH), false, 'nothing asked');
  assert.ok(pmCheck.consult(CH, D, all).wait);
  assert.strictEqual(pmCheck.waiting(CH), true, 'asked');
  advise(D, { answer: 'start', of: null, why: 'Fine.' });
  assert.strictEqual(pmCheck.waiting(CH), false, 'Autopilot is off, so nothing takes the answer');
  const { fake } = require('./fake-module.ts');
  fake('autopilot.ts', { isOn: () => true });
  t.after(() => { fake('autopilot.ts', {}); });
  assert.strictEqual(pmCheck.waiting(CH), true, 'answered, and the ticket has not started yet');
  const now = Date.now;
  Date.now = () => now() + 61 * 1000;
  t.after(() => { Date.now = now; });
  assert.strictEqual(pmCheck.waiting(CH), false, 'an answer nobody took stops holding the sort after the check limit');
  Date.now = now;
  assert.deepStrictEqual(pmCheck.consult(CH, D, all), { go: true, said: null });
  assert.strictEqual(pmCheck.waiting(CH), false, 'taken, so the start has begun');
});

test('the check brief carries the kept pull requests and the ticket history', (t) => {
  const { texts } = setup(t);
  const K = ticket('777');
  history.add(CH, K, { stage: 'moved', by: 'person', to: 'ready' });
  prsModule.seed([{ number: 9, title: 'Nine', state: 'OPEN', headRefName: 'task/nine' }]);
  t.after(() => prsModule.forget());
  assert.ok(pmCheck.consult(CH, K, [K]).wait);
  assert.match(texts[0], /#9 open "Nine" \(task\/nine\)/);
  assert.match(texts[0], /History of 777 \(oldest first, data\): [^.]*moved by person to ready/);
});

test('the first check waits while the pull requests are being read, then carries them and no gh pr list; a failed read does not hold it', async (t) => {
  const { saved, texts } = setup(t);
  const NOW = Date.parse('2026-12-27T00:00:00Z');
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const X = ticket('901'), Y = ticket('902'), pair = [X, Y];
  prsModule.forget();
  let done;
  const flight = prsModule.refresh(NOW, () => new Promise((r) => { done = () => r(JSON.stringify([{ number: 4, title: 'Four', state: 'OPEN', headRefName: 'task/four' }])); }));
  const first = pmCheck.consult(CH, X, pair);
  assert.match(first.wait, /Reading the pull requests/);
  assert.deepStrictEqual(saved, [], 'no check typed yet');
  done();
  await flight;
  assert.ok(pmCheck.consult(CH, X, pair).wait);
  assert.deepStrictEqual(saved, ['pm-check 901']);
  assert.match(texts[0], /#4 open "Four"/);
  assert.doesNotMatch(texts[0], /gh pr list --state/);
  pmCheck.forget(); prsModule.forget();
  await prsModule.refresh(NOW, async () => { throw new Error('gh failed'); });
  assert.ok(pmCheck.consult(CH, Y, pair).wait);
  assert.deepStrictEqual(saved, ['pm-check 901', 'pm-check 902'], 'a failed read holds nothing');
  assert.match(texts[1], /gh pr list --state/);
});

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
