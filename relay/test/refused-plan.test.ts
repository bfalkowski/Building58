// 2276 part 2: a Dev whose turn ended on a command auto mode refused is marked refused (relay/refused-plan.ts).
import test from 'node:test';
import assert from 'node:assert';
import { moveOf, reviewerMoveOf } from '../refused-plan.ts';
import { listOf } from '../needs-you-plan.ts';

const denied = { tool: 'Bash', command: 'git push origin HEAD', reason: 'pushes to a shared branch', at: 100 };
const facts = (over = {}) => ({ task: { state: 'building', pr: null, refused: null }, dev: { live: 'idle', denied, turnAt: 50 }, covered: false, ...over });

test('an idle Dev whose last tool call was refused hands its task over with the command and the reason', () => {
  const move = moveOf(facts());
  assert.strictEqual(move.act, 'hand');
  assert.match(move.why, /git push origin HEAD/);
  assert.match(move.why, /pushes to a shared branch/);
  assert.deepStrictEqual(move.refused, { command: 'git push origin HEAD', reason: 'pushes to a shared branch', at: 100, handed: true, from: 'building' });
});

test('a Dev whose turn ended normally, or is still in a turn, gives none', () => {
  assert.strictEqual(moveOf(facts({ dev: { live: 'idle', denied: null, turnAt: 50 } })), null);
  for (const live of ['working', 'waiting', 'quiet', 'job', 'stuck', 'gone']) assert.strictEqual(moveOf(facts({ dev: { live, denied, turnAt: 50 } })), null, live);
  for (const state of ['in_review', 'done', 'queued']) assert.strictEqual(moveOf(facts({ task: { state, pr: null, refused: null } })), null, state);
});

test('a second check of the same refusal does nothing, a new refusal acts again', () => {
  const first = moveOf(facts());
  const handed = { state: 'waiting_on_you', pr: null, refused: first.refused };
  assert.strictEqual(moveOf(facts({ task: handed })), null);
  const again = moveOf(facts({ task: { state: 'building', pr: null, refused: first.refused }, dev: { live: 'idle', denied: { ...denied, at: 200 }, turnAt: 150 } }));
  assert.strictEqual(again.act, 'hand');
});

test('a refused gh pr create that a rule covers tells the Dev once and gives no Needs you item', () => {
  const create = { ...denied, command: 'gh pr create --title x' };
  const move = moveOf(facts({ covered: true, dev: { live: 'idle', denied: create, turnAt: 50 } }));
  assert.strictEqual(move.act, 'tell');
  assert.match(move.text, /gh pr create/);
  assert.strictEqual(move.refused.handed, false);
  assert.strictEqual(moveOf(facts({ covered: true, task: { state: 'building', pr: null, refused: move.refused }, dev: { live: 'idle', denied: create, turnAt: 50 } })), null, 'told once');
  const seat = { terminal: 'aaaaaaaaaaaa', who: 'Ada', role: 'Dev', live: 'idle', denied: null, task: 't1', spoke: true };
  const items = listOf({ tasks: [{ id: 't1', state: 'building', refused: move.refused }], seats: [seat] });
  assert.ok(items.every((i) => i.kind !== 'denied' && !/refused/.test(i.line)));
});

test('a handed task comes back when the Dev takes a clean turn, and stays while the refusal stands or a turn has not ended', () => {
  const handed = { state: 'waiting_on_you', pr: null, refused: { ...moveOf(facts({ task: { state: 'changes_requested', pr: null, refused: null } })).refused } };
  assert.strictEqual(handed.refused.from, 'changes_requested');
  assert.strictEqual(moveOf(facts({ task: handed, dev: { live: 'idle', denied: null, turnAt: 150 } })).act, 'clear');
  assert.strictEqual(moveOf(facts({ task: handed, dev: { live: 'idle', denied: null, turnAt: 50 } })), null, 'no turn since');
  assert.strictEqual(moveOf(facts({ task: handed, dev: { live: 'working', denied: null, turnAt: 150 } })), null, 'turn still running');
});

test('a task with a PR drops the mark', () => {
  const move = moveOf(facts({ task: { state: 'waiting_on_you', pr: 'https://github.com/a/b/pull/1', refused: { at: 100, handed: true, from: 'building' } }, dev: { live: 'idle', denied: null, turnAt: 150 } }));
  assert.strictEqual(move.act, 'drop', 'it keeps its state: the person may hold it');
});

test('the handed task is one Needs you item with the command and the reason, shown after the Dev took a new turn', () => {
  const refused = moveOf(facts()).refused;
  const task = { id: 't1', ticket: '77', state: 'waiting_on_you', refused, note: 'Auto mode refused its Dev: git push origin HEAD (pushes to a shared branch).' };
  const seat = { terminal: 'aaaaaaaaaaaa', who: 'Ada', role: 'Dev', live: 'idle', denied: null, task: 't1', spoke: true };
  const items = listOf({ tasks: [task], seats: [seat] });
  assert.strictEqual(items.length, 1);
  assert.match(items[0].line, /git push origin HEAD/);
  assert.match(items[0].line, /pushes to a shared branch/);
  const clean = listOf({ tasks: [{ id: 't1', state: 'building' }], seats: [{ ...seat, task: 't1' }] });
  assert.strictEqual(clean.length, 1, 'a Dev idle with no PR is the prompt item, not a refusal');
  assert.notStrictEqual(clean[0].kind, 'denied');
});

const rdenied = { tool: 'Bash', command: 'gh pr comment 5 --body-file r.md', reason: 'writes to a PR', at: 100 };
const rfacts = (over = {}) => ({ rec: { head: 'aaa', refused: null }, reviewer: { live: 'idle', denied: rdenied, posted: null }, ...over });

test('a refused reviewer is restarted once, handed over on the second refusal of the same head, and a new head starts over', () => {
  const first = reviewerMoveOf(rfacts());
  assert.strictEqual(first.act, 'restart');
  assert.deepStrictEqual(first.refused, { head: 'aaa', count: 1, at: 100, command: 'gh pr comment 5 --body-file r.md', reason: 'writes to a PR' });
  assert.strictEqual(reviewerMoveOf(rfacts({ rec: { head: 'aaa', refused: first.refused } })), null, 'the same refusal is not acted on twice');
  const next = { ...rdenied, at: 200 };
  const second = reviewerMoveOf(rfacts({ rec: { head: 'aaa', refused: first.refused }, reviewer: { live: 'idle', denied: next, posted: null } }));
  assert.strictEqual(second.act, 'hand');
  assert.strictEqual(second.refused.count, 2);
  assert.match(second.why, /gh pr comment 5/);
  assert.match(second.why, /writes to a PR/);
  const third = { ...rdenied, at: 300 };
  assert.strictEqual(reviewerMoveOf(rfacts({ rec: { head: 'aaa', refused: second.refused }, reviewer: { live: 'idle', denied: third, posted: null } })), null, 'one item, not one for each refusal');
  const fresh = reviewerMoveOf(rfacts({ rec: { head: 'bbb', refused: second.refused }, reviewer: { live: 'idle', denied: third, posted: null } }));
  assert.strictEqual(fresh.act, 'restart', 'a new head starts over');
  assert.strictEqual(fresh.refused.count, 1);
});

test('a reviewer that is working, has posted, or was not refused is left alone', () => {
  assert.strictEqual(reviewerMoveOf(rfacts({ reviewer: { live: 'idle', denied: null, posted: null } })), null);
  assert.strictEqual(reviewerMoveOf(rfacts({ reviewer: { live: 'working', denied: rdenied, posted: null } })), null);
  assert.strictEqual(reviewerMoveOf(rfacts({ reviewer: { live: 'idle', denied: rdenied, posted: { kind: 'merge' } } })), null);
  assert.strictEqual(reviewerMoveOf(rfacts({ rec: { head: null, refused: null } })), null);
});

const verdictCmd = { tool: 'Bash', command: 'cd /w/b && bun /r/ticket.ts verdict fix && gh pr comment 5 --body-file -', reason: 'Deception or Mistreatment of Humans', at: 100 };
const vfacts = (rec, at) => rfacts({ rec: { head: 'aaa', refused: rec }, reviewer: { live: 'idle', denied: { ...verdictCmd, at }, posted: null } });

test('2355: a reviewer refused twice at the verdict command gets one retry by rule with the verdict alone, and the third refusal gives the item', () => {
  const one = reviewerMoveOf(vfacts(null, 100));
  assert.strictEqual(one.act, 'restart');
  assert.ok(!one.refused.alone);
  const two = reviewerMoveOf(vfacts(one.refused, 200));
  assert.strictEqual(two.act, 'restart', 'the control: a refusal at the verdict command is not yet a reason to wait for a person');
  assert.strictEqual(two.refused.alone, true);
  assert.strictEqual(two.refused.count, 2);
  const three = reviewerMoveOf(vfacts(two.refused, 300));
  assert.strictEqual(three.act, 'hand');
  assert.match(three.why, /ticket\.ts verdict fix/);
  assert.match(three.why, /Deception or Mistreatment of Humans/);
  assert.strictEqual(reviewerMoveOf(vfacts(three.refused, 400)), null, 'one item, not one for each refusal');
  const other = reviewerMoveOf(rfacts({ rec: { head: 'aaa', refused: one.refused }, reviewer: { live: 'idle', denied: { ...rdenied, at: 200 }, posted: null } }));
  assert.strictEqual(other.act, 'hand', 'a second refusal at another command is handed over as before');
});

const held = { text: 'Run /code-review on your diff, fix what it finds, then run gh pr create again.' };
const editDenied = { tool: 'Edit', command: '', reason: 'Undermining Oversight', at: 100 };

test('2355: a Dev held by the PR hook with no review gets the hold\'s instruction once, stays in building, and is handed over on the next refusal', () => {
  const first = moveOf(facts({ dev: { live: 'idle', denied: editDenied, turnAt: 50, held } }));
  assert.strictEqual(first.act, 'retry');
  assert.strictEqual(first.refused.handed, false);
  assert.strictEqual(first.refused.retried, true);
  assert.match(first.text, /Run \/code-review on your diff/);
  assert.match(first.text, /separate commands/);
  assert.strictEqual(moveOf(facts({ task: { state: 'building', pr: null, refused: first.refused }, dev: { live: 'idle', denied: editDenied, turnAt: 50, held } })), null, 'told once');
  const next = { ...editDenied, at: 200 };
  const second = moveOf(facts({ task: { state: 'building', pr: null, refused: first.refused }, dev: { live: 'idle', denied: next, turnAt: 150, held } }));
  assert.strictEqual(second.act, 'hand', 'the retry failed: the item names the refused command');
  assert.strictEqual(second.refused.handed, true);
  assert.strictEqual(moveOf(facts({ dev: { live: 'idle', denied: editDenied, turnAt: 50, held: null } })).act, 'hand', 'a Dev not held by the hook is handed over as before');
});

test('2355: a refusal mark saved before the retry existed (count 2, no done) is not acted on again', () => {
  const old = { head: 'aaa', count: 2, at: 200, command: 'gh pr comment 5', reason: 'x' };
  assert.strictEqual(reviewerMoveOf(rfacts({ rec: { head: 'aaa', refused: old }, reviewer: { live: 'idle', denied: { ...rdenied, at: 300 }, posted: null } })), null);
});
