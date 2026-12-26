// Acceptance scenarios (relay/acceptance.ts, relay/acceptance-plan.ts, ticket 1359): the form of a scenario, the score
// and the status of a run, status.json on disk, and the wall that keeps the scenarios from a Dev and a reviewer.
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import { scenarioOf, judge } from '../acceptance-plan.ts';
import * as acceptance from '../acceptance.ts';
import * as seat from '../seat-folder.ts';

const scenario = (extra = {}) => ({ id: 'add-a-ticket', title: 'Add a ticket', goal: 'Open the page and add a ticket.', bar: 0.8, gates: [{ id: 'page-loads', text: 'The page loads' }, { id: 'ticket-shows', text: 'The ticket shows' }], ...extra });
const gates = (a, b) => [{ id: 'page-loads', passed: a, saw: 'the page' }, { id: 'ticket-shows', passed: b, saw: 'the board' }];

function inState(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acceptance-'));
  const before = process.env.RELAY_STATE_DIR;
  process.env.RELAY_STATE_DIR = dir;
  t.after(() => { if (before === undefined) delete process.env.RELAY_STATE_DIR; else process.env.RELAY_STATE_DIR = before; fs.rmSync(dir, { recursive: true, force: true }); });
  return dir;
}

test('a scenario needs an id, a title, a goal, a bar from 0 to 1 and gates that are not repeated', () => {
  assert.deepStrictEqual(scenarioOf(scenario()), scenario());
  for (const bad of [{ id: 'Bad Id' }, { id: '../x' }, { id: '' }, { title: ' ' }, { goal: '' }, { bar: 1.1 }, { bar: -0.1 }, { bar: '0.5' }, { bar: NaN }, { gates: [] }, { gates: 'x' },
    { gates: [{ id: 'a', text: '' }] }, { gates: [{ id: 'A', text: 'x' }] }, { gates: [{ id: 'a', text: 'x' }, { id: 'a', text: 'y' }] }]) {
    assert.throws(() => scenarioOf(scenario(bad)), /./, JSON.stringify(bad));
  }
  assert.throws(() => scenarioOf(null));
  assert.throws(() => scenarioOf([]));
  assert.deepStrictEqual(scenarioOf(scenario({ bar: 0 })).bar, 0);
  assert.deepStrictEqual(scenarioOf(scenario({ bar: 1 })).bar, 1);
});

test('a failed gate fails the run whatever the score', () => {
  const s = scenarioOf(scenario());
  for (const score of [0, 0.79, 0.8, 1]) assert.strictEqual(judge(s, { gates: gates(true, false), score }, 7, 'now').status, 'fail', 'score ' + score);
  assert.strictEqual(judge(s, { gates: gates(false, false), score: 1 }, 7, 'now').status, 'fail');
});

test('a gate that is not reported counts as failed, and says it was not checked', () => {
  const run = judge(scenarioOf(scenario()), { gates: [gates(true, true)[0]], score: 1 }, 7, 'now');
  assert.strictEqual(run.status, 'fail');
  assert.deepStrictEqual(run.gates[1], { id: 'ticket-shows', passed: false, saw: 'not checked' });
  assert.strictEqual(judge(scenarioOf(scenario()), { score: 1 }, 7, 'now').status, 'fail');
});

test('with every gate passed, the score against the bar is success at the bar and partial_success under it', () => {
  const s = scenarioOf(scenario());
  assert.strictEqual(judge(s, { gates: gates(true, true), score: 0.8 }, 7, 'now').status, 'success');
  assert.strictEqual(judge(s, { gates: gates(true, true), score: 1 }, 7, 'now').status, 'success');
  assert.strictEqual(judge(s, { gates: gates(true, true), score: 0.79 }, 7, 'now').status, 'partial_success');
  assert.strictEqual(judge(s, { gates: gates(true, true), score: 0 }, 7, 'now').status, 'partial_success');
});

test('a run is refused for a score outside 0 to 1, a gate the scenario does not have, or a gate twice', () => {
  const s = scenarioOf(scenario());
  for (const score of [-0.01, 1.01, NaN, '1', undefined, null]) assert.throws(() => judge(s, { gates: gates(true, true), score }, 7, 'now'), /score/, String(score));
  assert.throws(() => judge(s, null, 7, 'now'), /score/);
  assert.throws(() => judge(s, { gates: [{ id: 'other', passed: true }], score: 1 }, 7, 'now'), /not a gate/);
  assert.throws(() => judge(s, { gates: [...gates(true, true), gates(true, true)[0]], score: 1 }, 7, 'now'), /twice/);
});

test('only passed: true passes a gate, and what the runner saw is cleaned', () => {
  const run = judge(scenarioOf(scenario()), { gates: [{ id: 'page-loads', passed: 'yes', saw: 'a\u0007b\n  c' }, gates(true, true)[1]], score: 1, saw: 'x\ny' }, 7, 'now');
  assert.strictEqual(run.gates[0].passed, false);
  assert.strictEqual(run.gates[0].saw, 'a b c');
  assert.strictEqual(run.saw, 'x\ny');
});

test('status.json is written in the set form, one per scenario and PR, and read back', (t) => {
  const dir = inState(t);
  acceptance.saveScenario(scenario());
  acceptance.saveScenario(scenario({ id: 'second' }));
  assert.deepStrictEqual(acceptance.scenarios().map((s) => s.id), ['add-a-ticket', 'second']);
  const got = acceptance.record('add-a-ticket', 42, { gates: gates(true, true), score: 0.9, saw: 'It worked.' }, Date.UTC(2026, 11, 16));
  const file = path.join(dir, 'acceptance', 'runs', '42', 'add-a-ticket', 'status.json');
  const onDisk = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.deepStrictEqual(onDisk, { scenario: 'add-a-ticket', pr: 42, status: 'success', score: 0.9, bar: 0.8, gates: gates(true, true), saw: 'It worked.', at: '2026-12-16T00:00:00.000Z' });
  assert.deepStrictEqual(got, onDisk);
  assert.deepStrictEqual(acceptance.status('add-a-ticket', 42), onDisk);
  assert.strictEqual(acceptance.status('add-a-ticket', 43), null);
  assert.strictEqual(fs.statSync(file).mode & 0o077, 0, 'private');
  acceptance.record('add-a-ticket', 42, { gates: gates(true, false), score: 1 });
  assert.strictEqual(acceptance.status('add-a-ticket', 42).status, 'fail', 'a later run replaces the file');
});

test('a refused run leaves no status.json, and a missing scenario or bad PR is refused', (t) => {
  const dir = inState(t);
  acceptance.saveScenario(scenario());
  assert.throws(() => acceptance.record('add-a-ticket', 1, { gates: gates(true, true), score: 2 }));
  assert.throws(() => acceptance.record('nope', 1, { gates: [], score: 1 }), /No scenario/);
  for (const pr of [0, -1, 1.5, 'x']) assert.throws(() => acceptance.record('add-a-ticket', pr, { gates: gates(true, true), score: 1 }), /PR/, String(pr));
  assert.throws(() => acceptance.loadScenario('../x'));
  assert.strictEqual(fs.existsSync(path.join(dir, 'acceptance', 'runs')), false);
});

test('a scenario file outside the checkouts is not readable by a Dev\'s or a reviewer\'s settings', (t) => {
  const dir = inState(t);
  acceptance.saveScenario(scenario());
  const file = path.join(dir, 'acceptance', 'scenarios', 'add-a-ticket.json');
  assert.ok(fs.existsSync(file));
  const real = fs.realpathSync(dir);
  for (const rules of [seat.deny('dev', os.tmpdir()), seat.deny('dev'), seat.deny('reviewer', os.tmpdir())]) {
    for (const tool of ['Read', 'Edit', 'Write']) {
      assert.ok(rules.includes(tool + '(/' + path.join(real, 'acceptance') + '/**)'), tool + ' ' + rules.join(' '));
      assert.ok(rules.includes(tool + '(/' + path.join(dir, 'acceptance') + '/**)'), tool + ' ' + rules.join(' '));
    }
  }
  assert.ok(path.relative(path.resolve(import.meta.dirname, '..', '..'), file).startsWith('..'), 'outside this checkout');
});

test('the manager, the security officer and the Lead are not given the wall of a Dev for the scenarios', () => {
  for (const role of ['manager', 'security', 'lead']) assert.ok(!seat.deny(role).some((r) => r.includes('/acceptance/**')), role);
});

test('scenarios() skips a file that is not a scenario and lists the rest', (t) => {
  const dir = inState(t);
  acceptance.saveScenario(scenario());
  fs.writeFileSync(path.join(dir, 'acceptance', 'scenarios', 'bad.json'), JSON.stringify({ id: 'bad' }));
  fs.writeFileSync(path.join(dir, 'acceptance', 'scenarios', 'worse.json'), '{not json');
  const lines = [];
  const was = console.error;
  console.error = (m) => lines.push(String(m));
  t.after(() => { console.error = was; });
  assert.deepStrictEqual(acceptance.scenarios().map((s) => s.id), ['add-a-ticket']);
  assert.ok(lines.some((l) => /bad\.json/.test(l)), 'a log line names the skipped file');
});
