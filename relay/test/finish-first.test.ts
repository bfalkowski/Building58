import test from 'node:test';
import assert from 'node:assert';
import * as finishFirst from '../finish-first.ts';

const wait = (id, at, extra = {}) => Object.assign({ id, pr: 'https://github.com/a/b/pull/' + id, state: 'in_review', needsDev: { at, for: 'news' } }, extra);
const review = (id) => ({ id, pr: 'https://github.com/a/b/pull/' + id, state: 'in_review' });

test('open PRs that need their Dev add to the load, and PRs that wait only on a review add nothing', () => {
  const waiting = [wait('1', 1), wait('2', 2), wait('3', 3)];
  assert.strictEqual(finishFirst.load(0, waiting), 3);
  const reviewing = [review('1'), review('2'), review('3')];
  assert.strictEqual(finishFirst.load(0, reviewing), 0);
});

test('a task the build count already holds is left out by the caller, and a done or PR-less task adds nothing', () => {
  const list = [wait('1', 1), wait('2', 2, { state: 'done' }), wait('3', 3, { pr: null }), wait('4', 4, { state: 'waiting_on_you' })];
  assert.strictEqual(finishFirst.load(1, list.filter((t) => t.id !== '1')), 1);
  assert.strictEqual(finishFirst.load(1, list), 2);
});

test('a freed desk goes to the Dev owed longest, and to none when no PR waits for its Dev', () => {
  const list = [wait('b', 5), review('x'), wait('a', 2)];
  assert.strictEqual(finishFirst.first(list).id, 'a');
  assert.strictEqual(finishFirst.first([review('x')]), null);
});

test('a full floor frees one desk for the Dev owed longest, and no more while it is away; no owed Dev frees as before', () => {
  const list = [wait('b', 5), wait('a', 2)];
  const step = finishFirst.deskStep(list);
  assert.strictEqual(step.owed.id, 'a');
  assert.strictEqual(step.free, true);
  (list[1].needsDev as any).freed = true;
  assert.strictEqual(finishFirst.deskStep(list).free, false);
  assert.deepStrictEqual(finishFirst.deskStep([review('x')]), { owed: null, free: true });
});
