// The wiring of the no check step: what is kept and said when the close or the reopen fails.
import test from 'node:test';
import assert from 'node:assert';
import { run } from '../no-check.ts';

const reopen = { act: 'reopen', track: { noCheckHead: 'h', noCheckSince: 99, reopenedHead: 'h' }, why: 'Closing and reopening.' };
const deps = (over?) => {
  const seen = { notes: [], hands: [], calls: [] };
  return { seen, d: { save() {}, number: '#5', stamp: () => 'T', note: (t) => seen.notes.push(t), handOver: (why, reason) => seen.hands.push([why, reason]),
    close: async () => { seen.calls.push('close'); }, reopen: async () => { seen.calls.push('reopen'); }, ...over } };
};

test('a failed close keeps the old count and tells nobody it reopened', async () => {
  const { seen, d } = deps({ close: async () => { throw new Error('boom'); } });
  const rec: Record<string, any> = { noCheckHead: 'h', noCheckSince: 1, reopenedHead: null };
  assert.strictEqual(await run(reopen, rec, d), false);
  assert.deepStrictEqual(rec, { noCheckHead: 'h', noCheckSince: 1, reopenedHead: null });
  assert.strictEqual(seen.hands.length, 0);
  assert.match(seen.notes[0], /boom/);
});
test('a close and reopen keeps the new count and says so', async () => {
  const { seen, d } = deps();
  const rec: Record<string, any> = {};
  assert.strictEqual(await run(reopen, rec, d), true);
  assert.deepStrictEqual(seen.calls, ['close', 'reopen']);
  assert.strictEqual(rec.reopenedHead, 'h');
  assert.strictEqual(rec.act, 'wait');
  assert.strictEqual(seen.notes[0], reopen.why);
});
test('a reopen that fails twice hands the task over and says the PR is closed', async () => {
  const { seen, d } = deps({ reopen: async () => { throw new Error('no'); } });
  assert.strictEqual(await run(reopen, {}, d), true);
  assert.match(seen.hands[0][0], /The PR is closed/);
  assert.strictEqual(seen.hands[0][1], 'no-ci');
});
test('a reopen that works on the second try is not handed over', async () => {
  let n = 0;
  const { seen, d } = deps({ reopen: async () => { if (!n++) throw new Error('once'); } });
  assert.strictEqual(await run(reopen, {}, d), true);
  assert.strictEqual(seen.hands.length, 0);
});
test('the person step hands over with the PR and the time', async () => {
  const { seen, d } = deps();
  const rec = {};
  assert.strictEqual(await run({ act: 'person', reason: 'no-ci', why: 'Still none.', track: {} }, rec, d), true);
  assert.strictEqual(seen.hands[0][0], 'Still none. PR #5, T.');
});
