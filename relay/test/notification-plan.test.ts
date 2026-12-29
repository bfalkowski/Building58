// What a Notification does to a session (relay/notification-plan.ts), decided from data.
import test from 'node:test';
import assert from 'node:assert';
import { notificationAct } from '../notification-plan.ts';

test('the question kinds, or a question message with no kind, are a question, and other kinds are not', () => {
  assert.strictEqual(notificationAct({ message: 'Claude needs your permission to use Bash', notification_type: 'permission_prompt' }, 'working'), 'question');
  assert.strictEqual(notificationAct({ message: 'Claude has a question for you', notification_type: 'elicitation_dialog' }, 'working'), 'question');
  assert.strictEqual(notificationAct({ message: 'Claude needs your permission to use Bash' }, 'working'), 'question');
  assert.strictEqual(notificationAct({ message: 'Signed in to Claude', notification_type: 'auth_success' }, 'working'), 'none');
  assert.strictEqual(notificationAct({ message: 'Claude is waiting for your input' }, 'working'), 'none');
  assert.strictEqual(notificationAct({}, 'working'), 'question', 'no message and no kind is not a wait for input');
});
test('idle_prompt makes a working session idle, and leaves a waiting, idle or quiet one as it is', () => {
  const ev = { message: 'Claude is waiting for your input', notification_type: 'idle_prompt' };
  assert.strictEqual(notificationAct(ev, 'working'), 'idle');
  for (const state of ['waiting', 'idle', 'quiet', 'stuck']) assert.strictEqual(notificationAct(ev, state), 'none', state);
});
