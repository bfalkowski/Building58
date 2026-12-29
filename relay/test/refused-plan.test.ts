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
