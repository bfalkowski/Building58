// When relay/delivery.ts asks a session with no prompt on its screen to draw it again: relay/delivery.ts as it
// is, with a stand-in for relay/terminal.ts. The screen is what notSafeToType says, and redraw is counted.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
const { fakeClock } = require('./fake-clock.ts');

const AFTER = 600;  // RELAY_REDRAW_AFTER_MS
const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-redraw-')));
Object.assign(process.env, { RELAY_DELIVERIES_FILE: path.join(home, 'deliveries.json'), RELAY_SETTINGS_FILE: path.join(home, 'settings.json'), RELAY_REDRAW_AFTER_MS: String(AFTER), RELAY_DELIVERY_EVERY_MS: '50' });
test.after(() => fs.rmSync(home, { recursive: true, force: true }));

const sessions = [];
const redrawn = [];
const session = (id, o?) => { const t = Object.assign({ id, sessionId: 'sess-' + id, state: 'idle', screen: 'no_prompt' }, o); sessions.push(t); return t; };
const fake = {
  everyone: () => [], all: () => sessions.filter((t) => !t.exited), leadOf: () => null, find: () => null, onWork: () => {}, onEnd: () => {},
  notSafeToType: (t) => (!t || t.exited ? 'ended' : t.state !== 'idle' ? t.state : t.screen),
  questionOnScreen: () => null, noteShown: () => false,
  typeIfSafe: (t, text, wanted, done) => done(fake.notSafeToType(t)),
  nudge: (t, text, wanted, done) => done(fake.notSafeToType(t)),
  redraw: (t) => redrawn.push(t.id),
};
require('./fake-module.ts').plant('terminal.ts', fake);
const delivery = require('../delivery.ts');
const clock = fakeClock();
delivery.useClock(clock);
const tell = (t, key) => delivery.save('test', { key, terminal: t.id, sessionId: t.sessionId, text: 'News for you.' });
const count = (id) => redrawn.filter((x) => x === id).length;

test('an idle session with no prompt and a message waiting is asked to draw its screen again, once', () => {
  const t = session('a1');
  tell(t, 'news a1');
  clock.advance(AFTER / 2);
  assert.strictEqual(count('a1'), 0, 'not before RELAY_REDRAW_AFTER_MS');
  clock.advance(AFTER);
  assert.strictEqual(count('a1'), 1, 'at RELAY_REDRAW_AFTER_MS');
  clock.advance(AFTER * 3);
  assert.strictEqual(count('a1'), 1, 'at most once in REDRAW_EVERY');
  assert.ok(delivery.REDRAW_EVERY >= 60 * 1000);
  assert.strictEqual(delivery.pending('test').find((d) => d.key === 'news a1').blocked, 'no_prompt');
  delivery.drop('test', 'news a1');
});

test('a session in a turn, or one with no message waiting, is left alone', () => {
  const busy = session('b1', { state: 'working' });
  session('b2');
  tell(busy, 'news b1');
  clock.advance(AFTER * 3);
  assert.strictEqual(count('b1'), 0, 'in a turn');
  assert.strictEqual(count('b2'), 0, 'nothing waits for it');
  delivery.drop('test', 'news b1');
});

test('the wait starts again when the screen shows something else for a moment', () => {
  const t = session('c1');
  tell(t, 'news c1');
  clock.advance(AFTER * 0.7);
  t.screen = 'menu';
  clock.advance(200);
  t.screen = 'no_prompt';
  clock.advance(AFTER * 0.7);
  assert.strictEqual(count('c1'), 0, 'not counted from the first time');
  clock.advance(AFTER * 0.7);
  assert.strictEqual(count('c1'), 1, 'a redraw');
  delivery.drop('test', 'news c1');
});
