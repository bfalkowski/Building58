// The wiring of the no check step: what is kept and said when the close or the reopen fails.
import test from 'node:test';
import assert from 'node:assert';
import { run, deps as wire } from '../no-check.ts';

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

test('the glue passes each value to the call that needs it', async () => {
  const seen = { gh: [], notes: [], hands: [], saves: 0 };
  const d = wire({
    gh: (args, repo) => { seen.gh.push([args, repo]); return Promise.resolve(); }, repo: '/r', pr: 'P7', who: 'T1, PR 7',
    save: () => { seen.saves++; }, number: '#7', stamp: () => 'S', note: (t) => seen.notes.push(t), head: 'HEAD',
    handOver: (why, reason, head) => seen.hands.push([why, reason, head]),
  });
  await d.close(); await d.reopen();
  assert.deepStrictEqual(seen.gh, [[['pr', 'close', 'P7'], '/r'], [['pr', 'reopen', 'P7'], '/r']]);
  d.note('hi'); d.save(); d.handOver('why', 'no-ci');
  assert.deepStrictEqual(seen.notes, ['T1, PR 7: hi']);
  assert.deepStrictEqual(seen.hands, [['why', 'no-ci', 'HEAD']]);
  assert.strictEqual(seen.saves, 1);
  assert.strictEqual(d.number, '#7');
  assert.strictEqual(d.stamp(), 'S');
  assert.strictEqual(await run({ act: 'person', reason: 'r', why: 'W', track: {} }, {}, d), true);
  assert.deepStrictEqual(seen.hands[1], ['W PR #7, S.', 'r', 'HEAD']);
});
