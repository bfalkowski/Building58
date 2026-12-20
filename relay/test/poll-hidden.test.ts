// pollEvery (shared/poll.js): a poll tick sends nothing while the tab is hidden, runs while it is shown,
// and a tab that shows again runs the poll once at once.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import vm from 'node:vm';

function load() {
  const listeners = [];
  const timers = [];
  const document = { hidden: false, addEventListener: (type, fn) => { if (type === 'visibilitychange') listeners.push(fn); } };
  const window: { pollEvery?: typeof globalThis.pollEvery } = {};
  const context = { document, window, setInterval: (fn, ms) => { timers.push({ fn, ms }); return timers.length; } };
  vm.runInNewContext(fs.readFileSync(new URL('../../shared/poll.js', import.meta.url), 'utf8'), context);
  return { document, window, listeners, timers };
}

test('a tick polls while shown and does nothing while hidden', () => {
  const { document, window, timers } = load();
  let calls = 0;
  window.pollEvery!(() => { calls++; }, 2000);
  assert.strictEqual(timers[0].ms, 2000);
  timers[0].fn();
  assert.strictEqual(calls, 1, 'a shown tab polls');
  document.hidden = true;
  timers[0].fn(); timers[0].fn(); timers[0].fn();
  assert.strictEqual(calls, 1, 'a hidden tab sends nothing');
});

test('showing the tab again polls once at once, and hiding it does not', () => {
  const { document, window, listeners } = load();
  let calls = 0;
  window.pollEvery!(() => { calls++; }, 2000);
  document.hidden = true;
  listeners.forEach((fn) => fn());
  assert.strictEqual(calls, 0, 'hiding the tab does not poll');
  document.hidden = false;
  listeners.forEach((fn) => fn());
  assert.strictEqual(calls, 1, 'showing the tab polls at once');
});
