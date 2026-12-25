// The plain rules of the spend cap per ticket (relay/spend-cap-plan.ts): off by default, the warning at its share, the stop at the cap,
// the reserve a start holds, and the line on Needs you.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const test = require('node:test');
const assert = require('node:assert');
const plan = require('../spend-cap-plan.ts');
const config = require('../config.ts');
const { listOf } = require('../needs-you-plan.ts');

test('the cap is off by default, whatever a ticket spent', () => {
  assert.equal(config.get('spendCap'), false);
  assert.equal(plan.levelOf({ on: config.get('spendCap'), capUsd: 20, spentUsd: 9999, warnPercent: 80 }), 'off');
  assert.equal(plan.levelOf({ on: true, capUsd: 0, spentUsd: 5, warnPercent: 80 }), 'off');
});

test('it warns at the share of the cap and stops at the cap', () => {
  const at = (spentUsd) => plan.levelOf({ on: true, capUsd: 20, spentUsd, warnPercent: 80 });
  assert.equal(at(0), 'ok');
  assert.equal(at(15.99), 'ok');
  assert.equal(at(16), 'warn');
  assert.equal(at(19.99), 'warn');
  assert.equal(at(20), 'stop');
  assert.equal(at(35), 'stop');
});

test('a start reserves a share of its cap, and tickets together cannot pass the total', () => {
  const base = { on: true, totalUsd: 30, capUsd: 20, reservePercent: 50 };
  assert.equal(plan.reservedOf(20, 50), 10);
  assert.equal(plan.startProblem({ ...base, list: [{ spentUsd: 0, capUsd: 20 }, { spentUsd: 0, capUsd: 20 }] }), null);
  assert.match(plan.startProblem({ ...base, list: [{ spentUsd: 0, capUsd: 20 }, { spentUsd: 0, capUsd: 20 }, { spentUsd: 0, capUsd: 20 }] }), /\$30\.00 of the \$30\.00 total/);
  assert.match(plan.startProblem({ ...base, list: [{ spentUsd: 25, capUsd: 20 }, { spentUsd: 0, capUsd: 20 }] }), /hold \$35\.00/);
  assert.equal(plan.startProblem({ ...base, totalUsd: 0, list: [{ spentUsd: 99, capUsd: 20 }] }), null);
  assert.equal(plan.startProblem({ ...base, on: false, list: [{ spentUsd: 99, capUsd: 20 }] }), null);
});

test('Raise and resume offers a cap above the spend, and Needs you shows one line for a held task', () => {
  assert.equal(plan.raiseTo(20, 20), 40);
  assert.equal(plan.raiseTo(5, 60), 61);
  const task = (hold) => ({ id: 'abc123', ticket: '7', state: 'building', spendHold: hold });
  const items = listOf({ seats: [{ terminal: 't1', who: 'Dev', role: 'Dev', live: 'gone', task: 'abc123' }], tasks: [task({ spentUsd: 20.5, capUsd: 20, kept: false })] });
  assert.equal(items.length, 1);
  assert.equal(items[0].kind, 'spend-cap');
  assert.match(items[0].line, /\$20\.50 spent of \$20\.00/);
  assert.deepEqual(items[0].link, { spendCap: 'abc123', raiseTo: 40 });
  assert.equal(listOf({ seats: [], tasks: [task({ spentUsd: 20.5, capUsd: 20, kept: true })] }).length, 0);
});

test('the line names the ticket, or a task, with the spend and the cap', () => {
  assert.equal(plan.lineOf({ ticket: '7', spentUsd: 3, capUsd: 2.5 }), 'Ticket 7 reached its spend cap: $3.00 spent of $2.50, so its Dev was stopped. Raise the cap and resume it, or keep it stopped.');
  assert.match(plan.lineOf({ spentUsd: 3, capUsd: 2.5 }), /^A task reached/);
  assert.equal(plan.startProblem({ on: true, totalUsd: 30, capUsd: 0, reservePercent: 50, list: [] }), null);
});
