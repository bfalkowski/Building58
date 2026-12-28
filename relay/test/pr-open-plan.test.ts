// When the relay opens a task's PR itself (relay/pr-open-plan.ts): the cases it must open, and the ones it must leave alone.
import test from 'node:test';
import assert from 'node:assert';
import { planOf, BODY_FILE } from '../pr-open-plan.ts';

const base = (o?) => Object.assign({ pr: null, stopped: false, dev: 'idle', idleMs: 120000, pushed: true, ahead: 2, bodyFile: '', commits: 'first\n\nsecond', ticket: '2017', title: 'Jam: x', tried: false }, o);

test('a pushed branch with commits ahead, no PR and an idle Dev gets a PR from the body file', () => {
  const p = planOf(base({ bodyFile: 'What I did.\n' }));
  assert.strictEqual(p.act, 'open');
  assert.strictEqual(p.from, 'file');
  assert.strictEqual(p.title, '2017: Jam: x');
  assert.ok(p.body.startsWith('What I did.'));
  assert.ok(p.body.split('\n').includes('Ticket: #2017'));
});

test('with no body file the body is the commit messages', () => {
  const p = planOf(base({ bodyFile: '  \n' }));
  assert.strictEqual(p.from, 'commits');
  assert.ok(p.body.includes('first') && p.body.includes('second'));
});

test('a body that already links the ticket is not given a second link', () => {
  const p = planOf(base({ bodyFile: 'Ticket: #2017\nDone.' }));
  assert.strictEqual(p.body.match(/Ticket: #2017/g).length, 1);
});

test('it opens nothing for a PR, a Dev at work, an unpushed branch, no commits ahead, a stopped task or a try already made', () => {
  for (const o of [{ pr: 'https://github.com/a/b/pull/1' }, { dev: 'working' }, { idleMs: 5000 }, { dev: 'waiting' }, { pushed: false }, { ahead: 0 }, { stopped: true }, { tried: true }]) {
    assert.strictEqual(planOf(base(o)).act, null, JSON.stringify(o));
  }
  assert.strictEqual(planOf(base({ dev: 'gone' })).act, 'open');
});

test('the body file has one known name', () => assert.strictEqual(BODY_FILE, '.pr-body.md'));

test('an idle Dev gets exactly one minute before the relay opens its PR', () => {
  assert.strictEqual(planOf(base({ idleMs: 59999 })).act, null);
  assert.strictEqual(planOf(base({ idleMs: 60000 })).act, 'open');
});

test('a task with no ticket, or an id that is not safe text, gets no Ticket line, and a title with no ticket prefix', () => {
  const none = planOf(base({ ticket: null, bodyFile: 'Words.' }));
  assert.strictEqual(none.body, 'Words.');
  assert.strictEqual(none.title, 'Jam: x');
  assert.strictEqual(planOf(base({ ticket: 'B58 1/x', bodyFile: 'Words.' })).body, 'Words.');
  for (const id of ['T-1', 'B58-123']) assert.strictEqual(planOf(base({ ticket: id, bodyFile: 'Words.' })).body, 'Words.\n\nTicket: #' + id);
  assert.strictEqual(planOf(base({ ticket: '2017', bodyFile: 'Words.' })).body, 'Words.\n\nTicket: #2017');
});
