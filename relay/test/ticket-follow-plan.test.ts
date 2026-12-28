// The status a ticket with a task should have (relay/ticket-follow-plan.ts). Each case has an input the rule must refuse next to one it must allow.
// The rule reads no clock, so these tests need none.
import test from 'node:test';
import assert from 'node:assert';
import { statusOf } from '../ticket-follow-plan.ts';

const base = { ticketStatus: 'started', hasTask: true, taskState: 'done', notNeeded: false, partsOwed: false };

test('a done task closes a started ticket, unless the PR still owes a part of it', () => {
  assert.strictEqual(statusOf(base), 'done');
  assert.strictEqual(statusOf({ ...base, partsOwed: true }), 'started');
});

test('a done task does not close a ticket that was closed as not needed, and a task still going keeps it started', () => {
  assert.strictEqual(statusOf({ ...base, notNeeded: true }), 'started');
  assert.strictEqual(statusOf({ ...base, taskState: 'working' }), 'started');
  assert.strictEqual(statusOf({ ...base, ticketStatus: 'done', taskState: 'working' }), 'started');
});

test('a done ticket with a done task stays done even if parts are owed, and one with no task is left alone', () => {
  assert.strictEqual(statusOf({ ...base, ticketStatus: 'done', partsOwed: true }), 'done');
  assert.strictEqual(statusOf({ ...base, hasTask: false }), null);
  assert.strictEqual(statusOf({ ...base, ticketStatus: 'ready' }), null);
});
