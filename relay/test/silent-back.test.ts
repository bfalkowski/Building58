// autopilot.backFromSilent: a task handed over as silent goes back to where it was, with the hand-over and the stuck
// record gone; a task that is not waiting on the person is left alone.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert';

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-silent-back-')));
test.after(() => fs.rmSync(home, { recursive: true, force: true }));
const PR = 'https://github.com/acme/widgets/pull/7';
const task = (id, state) => ({ id, title: 'T', state, pr: PR, ticket: '9', history: [] });
fs.writeFileSync(path.join(home, 'tasks.json'), JSON.stringify({ t: [task('a', 'waiting_on_you'), task('b', 'in_review')] }));
fs.writeFileSync(path.join(home, 'autopilot.json'), JSON.stringify({ t: { on: false, only: null, day: null, merged: 0, notes: [], prs: { [PR]: { verdicts: [], handedOver: 'Its Dev sent no hook.', handedReason: 'silent' } }, stuck: { a: { sessionId: 's', from: 'in_review', at: '2026-12-21T01:00:00.000Z' } } } }));
process.env.RELAY_STATE_DIR = home;
process.env.RELAY_TASKS_FILE = path.join(home, 'tasks.json');
process.env.RELAY_AUTOPILOT_FILE = path.join(home, 'autopilot.json');

test('backFromSilent: a handed-over task goes back to where it was; one not waiting on the person does not move', async () => {
  const autopilot = await import('../autopilot.ts');
  const tasks = await import('../tasks.ts');
  const [a, b] = tasks.list('t');
  assert.strictEqual(autopilot.handedReasonFor('t', a), 'silent');
  assert.strictEqual(autopilot.backFromSilent('t', b, 'x'), false);
  assert.strictEqual(b.state, 'in_review');
  assert.strictEqual(autopilot.backFromSilent('t', a, 'its turn ended'), true);
  assert.strictEqual(a.state, 'in_review');
  assert.strictEqual(autopilot.handedReasonFor('t', a), null, 'the hand-over is gone');
  assert.strictEqual(autopilot.backFromSilent('t', a, 'again'), false, 'not twice');
  const saved = JSON.parse(fs.readFileSync(path.join(home, 'autopilot.json'), 'utf8'));
  assert.deepStrictEqual(saved.t.stuck, {}, 'the stuck record is gone');
});
