// The spend cap per ticket end to end in the relay (relay/spend-cap.ts): off by default, the warning at its share, the stop at the cap
// with one hold, raise and resume going on, keep stopped staying stopped, and the reserve refusing a start.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import fs from 'fs';
import os from 'os';
import path from 'path';
const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-spend-cap-')));
process.env.RELAY_STATE_DIR = home;
const test = require('node:test');
const assert = require('node:assert');
const { fake, swappable } = require('./fake-module.ts');
const settings: Record<string, any> = { spendCap: false, spendCapUsd: 20, spendCapWarnPercent: 80, spendCapReservePercent: 50, spendCapTotalUsd: 0 };
fake('config.ts', { get: (name) => (name in settings ? settings[name] : undefined) });
const terminal = swappable('terminal.ts');
const history = swappable('ticket-history.ts');
const seatSteps = swappable('seat-steps.ts');
const tickets = swappable('tickets.ts');
const tasks = swappable('tasks.ts');
let spend = 0;
const stopped: string[] = [], notes: string[] = [], resumed: string[] = [];
const task: Record<string, any> = { id: 'abc123', ticket: '7', state: 'building', worktree: '/w', owner: { terminal: 't1', sessionId: 's1' } };
const file = path.join(home, 's1.jsonl');
fs.writeFileSync(file, 'x');
Object.assign(terminal, { find: (c, id) => (id === 't1' && !stopped.includes('t1') ? { id: 't1' } : null), stop: (t) => stopped.push(t.id) });
Object.assign(history, { devSessions: () => [{ sessionId: 's1', cwd: '/w', task: 'abc123', ticket: '7', at: 1 }] });
Object.assign(seatSteps, { fileOf: () => file, read: () => ({ usd: spend }) });
Object.assign(tickets, { noteAsRelay: async (c, id, text) => { notes.push(id + ': ' + text); } });
Object.assign(tasks, { list: () => [task], record: () => {}, save: () => {}, reserveProblem: () => null, resume: (c, t) => { if (t.spendHold) return [409, { ok: false, error: 'spend_cap' }]; resumed.push(t.id); return [200, { ok: true }]; } });
const cap = require('../spend-cap.ts');
const grow = (usd) => { spend = usd; fs.appendFileSync(file, 'x'); };

test('off by default: a ticket far over any cap is not warned or stopped', () => {
  settings.spendCap = false;
  grow(500);
  cap.check('c');
  assert.deepEqual([stopped, notes], [[], []]);
  assert.equal(task.spendHold, undefined);
});

test('it warns once at the share and stops nothing', async () => {
  settings.spendCap = true;
  grow(16);
  cap.check('c'); cap.check('c');
  assert.equal(notes.length, 1);
  assert.match(notes[0], /^7: Spend warning: \$16\.00 of the \$20\.00/);
  assert.equal(cap.deskOf(task).level, 'warn');
  assert.deepEqual(stopped, []);
});

test('at the cap it stops the Dev once and holds the task', () => {
  grow(20.5);
  cap.check('c'); cap.check('c');
  assert.deepEqual(stopped, ['t1']);
  assert.equal(task.spendHold.spentUsd, 20.5);
  assert.equal(task.spendHold.capUsd, 20);
  assert.equal(notes.length, 2);
  assert.equal(cap.deskOf(task).words, '$20.50 of the $20.00 spend cap: stopped');
});

test('a cap at or under the spend is refused and keeps the hold', () => {
  const [code, out] = cap.decide('c', { task: 'abc123', decision: 'resume', capUsd: 20.5 }, {});
  assert.equal(code, 400);
  assert.equal(out.error, 'bad_cap');
  assert.ok(task.spendHold);
  assert.deepEqual(resumed, []);
});

test('a cap that is not finite or is above the Settings maximum is refused and keeps the hold', () => {
  for (const capUsd of [Infinity, 1e308, 10001, NaN, 'abc']) {
    const [code, out] = cap.decide('c', { task: 'abc123', decision: 'resume', capUsd }, {});
    assert.equal(code, 400, String(capUsd));
    assert.equal(out.error, 'bad_cap');
  }
  assert.ok(task.spendHold);
  assert.deepEqual(resumed, []);
});

test('a resume that would pass the total spend cap is refused and keeps the hold', () => {
  const real = tasks.reserveProblem;
  tasks.reserveProblem = () => 'over the total';
  const [code, out] = cap.decide('c', { task: 'abc123', decision: 'resume', capUsd: 40 }, {});
  tasks.reserveProblem = real;
  assert.equal(code, 409);
  assert.equal(out.error, 'spend_reserve');
  assert.ok(task.spendHold);
  assert.deepEqual(resumed, []);
});

test('a resume that the task refuses leaves the hold and the cap as they were', () => {
  const real = tasks.resume;
  tasks.resume = () => [409, { ok: false, error: 'no_session' }];
  const [code] = cap.decide('c', { task: 'abc123', decision: 'resume', capUsd: 40 }, {});
  tasks.resume = real;
  assert.equal(code, 409);
  assert.ok(task.spendHold);
  assert.equal(task.spendCapUsd, undefined);
});

test('raise and resume lifts the hold, sets the cap and goes on', () => {
  const [code, out] = cap.decide('c', { task: 'abc123', decision: 'resume', capUsd: 40 }, {});
  assert.equal(code, 200);
  assert.equal(out.capUsd, 40);
  assert.equal(task.spendHold, undefined);
  assert.equal(task.spendCapUsd, 40);
  assert.deepEqual(resumed, ['abc123']);
  stopped.length = 0;
  cap.check('c');
  assert.deepEqual(stopped, []);
});

test('keep stopped leaves the Dev stopped, resume is refused, and the hold stays', () => {
  grow(45);
  stopped.length = 0;
  Object.assign(terminal, { find: (c, id) => (id === 't1' ? { id: 't1' } : null) });
  cap.check('c');
  assert.deepEqual(stopped, ['t1']);
  const [code] = cap.decide('c', { task: 'abc123', decision: 'keep' }, {});
  assert.equal(code, 200);
  assert.equal(task.spendHold.kept, true);
  const before = resumed.length;
  cap.check('c');
  assert.equal(resumed.length, before);
  assert.equal(tasks.resume('c', task, {}, {})[1].error, 'spend_cap');
});

test('a task with no hold answers 404', () => {
  delete task.spendHold;
  assert.equal(cap.decide('c', { task: 'abc123', decision: 'keep' }, {})[0], 404);
});
