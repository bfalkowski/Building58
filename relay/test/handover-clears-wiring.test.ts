// 590: handBackWhenClear through the pass (relay/autopilot.ts look), in process with a fake gh. A PR handed over for
// red CI comes back when CI is green on a newer head: the task moves, the hand-over clears, one Activity line is
// written, and the desk that feeds Needs you no longer shows it. The pass is called directly, so no timer decides when.
// 583 deleted the same check as a whole-room test that timed out on CI.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';

const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'handover-wiring-')));
const ghDir = path.join(dir, 'gh');
fs.mkdirSync(ghDir);
const CH = 'room', PR = 'https://github.com/acme/widgets/pull/7';
const OLD = 'a'.repeat(40), NEW = 'b'.repeat(40);
const GREEN = [{ name: 'pipeline', status: 'COMPLETED', conclusion: 'SUCCESS' }];
const RED = [{ name: 'pipeline', status: 'COMPLETED', conclusion: 'FAILURE' }];
Object.assign(process.env, { RELAY_STATE_DIR: dir, GH_CMD: path.join(import.meta.dirname, 'fake-gh.ts'), FAKE_GH_DIR: ghDir, RELAY_GH_FRESH_MS: '0' });
const handedAt = '2026-12-04T10:00:00.000Z';
const handed = (extra?) => ({ verdicts: [], conflictAt: null, handedOver: 'CI failed on the reviewed commit.', handedOverAt: handedAt, handedOverHead: OLD, handedReason: 'ci-red', ...extra });
const mine = (id) => ({ id, ticket: 'T-' + id, title: 'Task ' + id, state: 'waiting_on_you', by: 'Autopilot', pr: PR, repo: dir, worktree: dir, base: 'main', owner: { terminal: 'gone-' + id }, history: [{ at: handedAt, type: 'moved', from: 'in_review', to: 'waiting_on_you', by: 'Autopilot', note: 'CI failed on the reviewed commit.' }] });
fs.writeFileSync(path.join(dir, 'autopilot.json'), JSON.stringify({ [CH]: { on: false, only: null, day: new Date().toISOString().slice(0, 10), merged: 0, prs: { [PR]: handed() }, notes: [] } }));
fs.writeFileSync(path.join(dir, 'tasks.json'), JSON.stringify({ [CH]: [mine('t1')] }));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
const autopilot = require('../autopilot.ts');
const tasks = require('../tasks.ts');
const { writeAnswers } = require('./helpers.ts');

const answer = (head, rollup) => writeAnswers(ghDir, JSON.stringify({ prs: { [PR]: { state: 'OPEN', headRefOid: head, mergeStateStatus: 'CLEAN', statusCheckRollup: rollup } }, api: { 'repos/acme/widgets/pulls/7/files': [{ filename: 'a.txt' }] } }));
const task = () => tasks.list(CH)[0];
const saved = () => JSON.parse(fs.readFileSync(path.join(dir, 'autopilot.json'), 'utf8'))[CH];
const moves = () => task().history.filter((h) => h.type === 'moved');

test('a PR handed over for red CI stays with the person while the head is the same or CI is not green', async () => {
  for (const [head, rollup] of [[OLD, GREEN], [NEW, RED], [NEW, []]]) {
    answer(head, rollup);
    await autopilot.look(CH);
    assert.strictEqual(task().state, 'waiting_on_you', head.slice(0, 1) + ' ' + JSON.stringify(rollup));
    assert.strictEqual(moves().length, 1);
    assert.ok(saved().prs[PR].handedOver, 'the hand-over stays');
    assert.deepStrictEqual(saved().notes, []);
  }
  assert.ok(autopilot.deskOf(CH, task()).handedOver, 'Needs you still lists it');
});

test('a gh failure leaves the hand-over as it was', async () => {
  writeAnswers(ghDir, JSON.stringify({ fail: 'gh is down' }));
  await autopilot.look(CH);
  assert.strictEqual(task().state, 'waiting_on_you');
  assert.ok(saved().prs[PR].handedOver);
  assert.deepStrictEqual(saved().notes, []);
});

test('CI green on a newer head moves the task back, clears the hand-over, writes one Activity line and clears Needs you', async () => {
  answer(NEW, GREEN);
  await autopilot.look(CH);
  assert.strictEqual(task().state, 'in_review');
  const last = moves().pop();
  assert.strictEqual(last.by, 'Autopilot');
  assert.strictEqual(last.from, 'waiting_on_you');
  assert.match(last.note, /^Autopilot: CI is green on bbbbbbb, a newer commit than the one that failed, so the task is back\.$/);
  const rec = saved().prs[PR];
  assert.deepStrictEqual([rec.handedOver, rec.handedOverAt, rec.handedOverHead, rec.handedReason], [null, null, null, null]);
  assert.deepStrictEqual(saved().notes.map((n) => n.text), ['T-t1 is back from Waiting on you: CI is green on bbbbbbb, a newer commit than the one that failed.']);
  assert.strictEqual(autopilot.deskOf(CH, task()).handedOver, null, 'Needs you drops the item');
  await autopilot.look(CH);
  assert.strictEqual(saved().notes.length, 1, 'a second pass says nothing more');
  assert.strictEqual(moves().length, 2);
});
