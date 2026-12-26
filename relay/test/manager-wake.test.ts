// The manager's turns (relay/manager-wake.ts): none when nothing changed, one inside the cache when something did,
// changing text after stable text, and the brief no longer lets the manager keep a timer of its own.
import test from 'node:test';
import assert from 'node:assert';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const wakeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'manager-wake-'));
process.env.RELAY_MANAGER_WAKE_FILE = path.join(wakeDir, 'manager-wake.json');
const wake = require('../manager-wake.ts');
const { managerBrief } = require('../manager-brief.ts');

const WAKE = 50 * 60000;
let n = 0;
const room = () => 'ch' + ++n;
const facts = (over = {}) => Object.assign({ notes: [], open: [], level: 5 }, over);
const run = (channel, f, now, problem = null) => {
  const sent = [];
  const out = wake.consider({ channel, facts: f, now, wakeMs: WAKE, send: (text, done) => { sent.push(text); done(problem); } });
  return { out, sent };
};

test('no turn when nothing changed, however many looks', () => {
  const ch = room();
  assert.strictEqual(run(ch, facts(), 1000).out, 'none');
  for (let i = 1; i <= 20; i++) { const r = run(ch, facts(), 1000 + i * 3600000); assert.strictEqual(r.out, 'none'); assert.deepStrictEqual(r.sent, []); }
});

test('a change is sent at once when the cache is gone, and waits for the wake time when it is not', () => {
  const ch = room();
  run(ch, facts(), 0);
  const first = run(ch, facts({ notes: [{ seq: 1, reason: 'T-1 is quiet.' }], open: ['quiet:T-1'] }), 2 * 3600000);
  assert.strictEqual(first.out, 'sent');
  assert.match(first.sent[0], /T-1 is quiet\./);
  const t = 2 * 3600000;
  const soon = run(ch, facts({ notes: [{ seq: 1, reason: 'a' }, { seq: 2, reason: 'T-2 has a red check.' }], open: ['quiet:T-1', 'check:T-2'] }), t + 5 * 60000);
  assert.strictEqual(soon.out, 'waiting');
  assert.deepStrictEqual(soon.sent, []);
  const later = run(ch, facts({ notes: [{ seq: 1, reason: 'a' }, { seq: 2, reason: 'T-2 has a red check.' }], open: ['quiet:T-1', 'check:T-2'] }), t + WAKE);
  assert.strictEqual(later.out, 'sent');
  assert.match(later.sent[0], /T-2 has a red check\./);
  assert.doesNotMatch(later.sent[0], /T-1 is quiet/, 'a change already told is not told again');
  assert.ok(WAKE < 60 * 60000, 'inside the cache lifetime');
});

test('a stall that clears, or a new trust level, is a change; the same state is not', () => {
  const ch = room();
  run(ch, facts({ open: ['a'] }), 0);
  assert.strictEqual(run(ch, facts({ open: [] }), WAKE).out, 'sent');
  assert.strictEqual(run(ch, facts({ open: [] }), 2 * WAKE).out, 'none');
  assert.strictEqual(run(ch, facts({ open: [], level: 4 }), 3 * WAKE).out, 'sent');
});

test('a turn that could not be typed is tried again, and a daily or retro turn holds the next one back', () => {
  const ch = room();
  run(ch, facts(), 0);
  const changed = facts({ open: ['a'] });
  assert.strictEqual(run(ch, changed, WAKE, 'busy').out, 'sent');
  assert.strictEqual(run(ch, changed, WAKE + 60000).out, 'sent', 'the failed one did not count');
  assert.strictEqual(run(ch, changed, 2 * WAKE).out, 'none');
  const ch2 = room();
  run(ch2, facts(), 0);
  wake.touch(ch2, 10 * 60000);
  assert.strictEqual(run(ch2, facts({ open: ['a'] }), 20 * 60000).out, 'waiting');
});

test('a turn still being typed is not sent twice', () => {
  const ch = room();
  run(ch, facts(), 0);
  const f = facts({ open: ['a'] });
  let finish;
  assert.strictEqual(wake.consider({ channel: ch, facts: f, now: WAKE, wakeMs: WAKE, send: (t, done) => { finish = done; } }), 'sent');
  assert.strictEqual(run(ch, f, WAKE + 1000).out, 'busy');
  finish(null);
  assert.strictEqual(run(ch, f, WAKE + 2000).out, 'none');
});

test('the text puts what changes after what stays the same', () => {
  const a = wake.wakeText([{ reason: 'T-1 is quiet.' }], facts({ open: ['quiet:T-1'] }));
  const b = wake.wakeText([{ reason: 'T-9 is stuck in review.' }], facts({ open: ['review:T-9'], level: 3 }));
  assert.ok(a.startsWith(wake.STABLE) && b.startsWith(wake.STABLE));
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  assert.ok(i >= wake.STABLE.length, 'the texts differ only after the stable text');
  assert.ok(a.indexOf('T-1 is quiet.') > wake.STABLE.length);
});

test('the retro text puts its changing part last', () => {
  const { promptText } = require('../manager-retro.ts');
  const a = promptText({ numbers: ['3 PRs.'], problems: ['x'] }, 'it is a week since the last one', true);
  const b = promptText({ numbers: ['9 PRs.'], problems: [] }, 'the person asked', true);
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  assert.ok(a.indexOf('Why now:') >= i - 'Why now: '.length, 'the first difference is in the last part');
  assert.ok(i > a.length * 0.8, 'the stable text is most of the start');
});

test('the brief tells the manager to keep no timer of its own', () => {
  const text = managerBrief({ cli: '/x/ticket.ts', skills: '' });
  assert.match(text, /Do not set a timer, a loop or a schedule of your own/);
  assert.doesNotMatch(text, /every 2 hours/);
});

test('a relay restart keeps what the manager was told: no second first look, no repeat of a told change', () => {
  const ch = room();
  run(ch, facts(), 0);
  const told = run(ch, facts({ notes: [{ seq: 1, reason: 'T-1 is quiet.' }], open: ['quiet:T-1'] }), 2 * 3600000);
  assert.strictEqual(told.out, 'sent');
  const path = require.resolve('../manager-wake.ts');
  delete require.cache[path];
  const again = require('../manager-wake.ts');
  const sent = [];
  const send = (text, done) => { sent.push(text); done(null); };
  const same = facts({ notes: [{ seq: 1, reason: 'T-1 is quiet.' }], open: ['quiet:T-1'] });
  assert.strictEqual(again.consider({ channel: ch, facts: same, now: 2 * 3600000 + 1000, wakeMs: WAKE, send }), 'none');
  const soon = facts({ notes: [{ seq: 1, reason: 'T-1 is quiet.' }, { seq: 2, reason: 'T-2 is red.' }], open: ['quiet:T-1', 'check:T-2'] });
  assert.strictEqual(again.consider({ channel: ch, facts: soon, now: 2 * 3600000 + 60000, wakeMs: WAKE, send }), 'waiting');
  assert.strictEqual(again.consider({ channel: ch, facts: soon, now: 2 * 3600000 + WAKE, wakeMs: WAKE, send }), 'sent');
  assert.match(sent[0], /T-2 is red/);
});
