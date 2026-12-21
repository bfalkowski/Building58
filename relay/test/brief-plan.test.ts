// When the Lead's brief waits (relay/brief-plan.ts): never typed on a guess.
import test from 'node:test';
import assert from 'node:assert';
import { briefHeld } from '../brief-plan.ts';

test('an idle session nobody has spoken to is briefed, and one that works, waits or is not idle holds it', () => {
  assert.strictEqual(briefHeld({ state: 'idle', spoke: false, hooked: false }), false);
  for (const state of ['working', 'waiting', 'quiet', 'stuck']) assert.strictEqual(briefHeld({ state, spoke: false, hooked: false }), true, state);
});
test('a session spoken to with no hook ever heard may be at a question, and one whose hooks reach the relay is not', () => {
  assert.strictEqual(briefHeld({ state: 'idle', spoke: true, hooked: false }), true);
  assert.strictEqual(briefHeld({ state: 'idle', spoke: true, hooked: true }), false);
  assert.strictEqual(briefHeld({ state: 'idle', spoke: undefined, hooked: undefined }), false);
});
