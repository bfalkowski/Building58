// shared/pause-reason.js: the words of a Pause are written once, and the relay says which clock its times are on (1629, 1586).
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import '../../shared/pause-reason.js';
import * as plan from '../pause-plan.ts';

const at = Date.UTC(2026, 11, 29, 18, 5), end = Date.UTC(2026, 11, 30, 9, 0);

test('the same words come out for each clock, and the relay names UTC', () => {
  const p = { why: 'person', since: at, until: end };
  assert.strictEqual(globalThis.PauseReason.of(p, plan.whenUtc), 'Paused by the person at 18:05 UTC, until 2026-12-30 09:00 UTC.');
  assert.strictEqual(globalThis.PauseReason.of(p, (ms) => 'T' + ms % 1000), 'Paused by the person at T0, until T0.');
  assert.strictEqual(globalThis.PauseReason.of({ why: 'person', since: at }, plan.whenUtc), 'Paused by the person at 18:05 UTC, until they resume.');
  assert.match(globalThis.PauseReason.of({ why: 'usage-limit', since: at, until: end }, plan.whenUtc), /^Paused because Claude's usage limit was reached at 18:05 UTC\. It resumes by itself at 2026-12-30 09:00 UTC\.$/);
  assert.match(globalThis.PauseReason.of({ why: 'sign-in', since: at }, plan.whenUtc), /rejected the room's sign-in at 18:05 UTC\. Run claude setup-token/);
  assert.strictEqual(globalThis.PauseReason.of({ why: 'manager', since: at, reason: 'a loop. ' }, plan.whenUtc), 'Paused by the manager at 18:05 UTC: a loop. It stays paused until the person resumes.');
});

test('the room page and the relay keep no copy of the wording', () => {
  for (const f of ['../pause.ts', '../../office/pause.js']) assert.ok(!fs.readFileSync(new URL(f, import.meta.url), 'utf8').includes('Paused by the person at'), f);
  assert.match(fs.readFileSync(new URL('../../office/index.html', import.meta.url), 'utf8'), /shared\/pause-reason\.js[\s\S]*pause\.js/);
});
