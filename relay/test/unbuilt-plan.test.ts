// A PR that says a part is not built must name a ticket for it (ticket 2460): the plan, and the hold in the review gate.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'unbuilt-'));
process.env.RELAY_STATE_DIR = home;
process.env.RELAY_DELIVERIES_FILE = path.join(home, 'deliveries.json');
fs.writeFileSync(path.join(home, 'reviews.json'), JSON.stringify({ c: { prs: {} } }));
const { unbuiltOf } = require('../unbuilt-plan.ts');
const delivery = require('../delivery.ts');
const reviews = require('../reviews.ts');

test('a "Not built" line with no ticket is refused, and the same line with a ticket is allowed', () => {
  assert.deepStrictEqual(unbuiltOf('Ticket: #2460\n\nNot built: the fault harness case'), ['Not built: the fault harness case']);
  assert.deepStrictEqual(unbuiltOf('Not built: the fault harness case, ticket 2500'), []);
  assert.deepStrictEqual(unbuiltOf('Not built: the fault harness case (#2500)'), []);
  assert.deepStrictEqual(unbuiltOf('Not built: the fault harness case (B58-12)'), []);
  assert.deepStrictEqual(unbuiltOf('Left for later: the retry, proposal P4'), []);
});

test('a lowercase word with a digit is not an id', () => {
  assert.strictEqual(unbuiltOf('Not built: step-2 and p1 of the retry').length, 1);
  assert.deepStrictEqual(unbuiltOf('Not built: the retry, Ticket 12'), []);
});

test('the text the Dev gets names each line', () => {
  const { typedText } = require('../unbuilt-plan.ts');
  const text = typedText('pull/9', ['Not built: a', 'Left for later: b']);
  assert.match(text, /^The review of pull\/9 has not started: its description says a part is not built and names no ticket for it, or the ticket asks/);
  assert.match(text, /edit the description with gh pr edit\. "Not built: a" "Left for later: b"$/);
});

test('each phrase counts, and a line that says nothing of the kind is left alone', () => {
  assert.strictEqual(unbuiltOf('The retry is not in this PR.\nThe cache is left for later.\nThe form needs its own ticket.').length, 3);
  assert.deepStrictEqual(unbuiltOf('Everything is built.\nPR 2397 was reviewed.\nTicket: #2460'), []);
  assert.deepStrictEqual(unbuiltOf(''), []);
  assert.deepStrictEqual(unbuiltOf(null), []);
});

const PR = 'https://github.com/acme/app/pull/9';
function setup() {
  delivery.drop('c', 'unbuilt ' + PR);
  const dev = { id: 'd1', sessionId: 'bbbbbbbb-0001', cwd: home, role: 'dev', state: 'idle', exited: false };
  const rec: Record<string, any> = { count: 0, head: null, first: { from: home, dev: 'd1', at: 1 } };
  reviews.chOf('c').prs[PR] = rec;
  return { dev, rec };
}
const holds = (s, body) => reviews.unbuiltHolds('c', PR, s.rec, s.rec.first, body, { dev: s.dev });
const queued = () => delivery.pending('c').filter((p) => p.key === 'unbuilt ' + PR);

test('the review waits, the Dev is told once, and the review starts after the line names a ticket', () => {
  const s = setup();
  assert.strictEqual(holds(s, 'Not built: the fault harness case'), true);
  assert.strictEqual(queued().length, 1);
  assert.strictEqual(holds(s, 'Not built: the fault harness case'), true);
  assert.strictEqual(queued().length, 1, 'told once');
  assert.strictEqual(holds(s, 'Not built: the fault harness case, ticket 2500'), false);
  assert.strictEqual(s.rec.unbuilt, undefined);
  assert.strictEqual(holds(s, null), false, 'no body known: nothing held');
});

test('a ticket that asks for a report of one run is refused without one, and allowed with a runner report or a ticket', () => {
  const { unreportedOf } = require('../unbuilt-plan.ts');
  const brief = '## Acceptance criteria\n- [ ] A report of one run, with the real and the neutral brief, in the PR';
  assert.strictEqual(unreportedOf('Evidence: tests pass', brief).length, 1);
  assert.deepStrictEqual(unreportedOf('Evidence\nRunner report: run 7, 12 cases', brief), []);
  assert.deepStrictEqual(unreportedOf('The report of the run is not built, ticket 2500', brief), []);
  assert.deepStrictEqual(unreportedOf('Evidence: tests pass', '- [ ] One test fails before and passes after'), []);
  assert.deepStrictEqual(unreportedOf('Evidence: tests pass', null), []);
});

test('the hold names the missing report and ends once the description has one', () => {
  const s = setup();
  const brief = '- [ ] A report of one run in the PR';
  const h = (body) => reviews.unbuiltHolds('c', PR, s.rec, s.rec.first, body, { dev: s.dev, brief });
  assert.strictEqual(h('Evidence: tests'), true);
  assert.strictEqual(queued().length, 1);
  assert.strictEqual(h('Evidence: tests\nRunner report: 12 cases'), false);
});
