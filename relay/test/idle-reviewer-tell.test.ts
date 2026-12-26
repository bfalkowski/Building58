// 2026-12-15, ticket 1523: reviewers sat idle 53 and 80 minutes with no review posted, and only the Lead noticed.
// Autopilot now tells an idle reviewer once, after IDLE_TELL_MS, to post its review or say why it cannot.
import test from 'node:test';
import assert from 'node:assert';
import { idleTell, IDLE_TELL, IDLE_TELL_MS } from '../autopilot-plan.ts';

const idle = { state: 'idle', since: 1000, posted: false };

test('one tell after the wait, none before it, none once told, none after a review posts', () => {
  assert.strictEqual(idleTell(idle, 1000 + IDLE_TELL_MS, false), true, 'after the wait');
  assert.strictEqual(idleTell(idle, 1000 + IDLE_TELL_MS - 1, false), false, 'before the wait');
  assert.strictEqual(idleTell(idle, 1000 + IDLE_TELL_MS * 9, true), false, 'already told');
  assert.strictEqual(idleTell({ ...idle, posted: true }, 1000 + IDLE_TELL_MS * 9, false), false, 'review posted');
  assert.strictEqual(idleTell({ ...idle, state: 'working' }, 1000 + IDLE_TELL_MS * 9, false), false, 'not idle');
});

test('the tell asks for the post or the reason, and is shorter than the stall time', () => {
  assert.match(IDLE_TELL, /ticket\.ts verdict/);
  assert.match(IDLE_TELL, /say why/);
  assert.ok(IDLE_TELL_MS < 30 * 60 * 1000);
});
