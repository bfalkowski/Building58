// One prompt holds one relay message (T-1092). relay/delivery.ts as it is, with a stand-in for
// relay/terminal.ts. A newer note with the same key as one just typed replaces it in the saved list, but
// the older one may still be in the prompt, so the newer one waits out the hold like any other note.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
const { fakeClock } = require('./fake-clock.ts');

const HOLD = 600;
const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-joined-')));
Object.assign(process.env, { RELAY_DELIVERIES_FILE: path.join(home, 'deliveries.json'), RELAY_SETTINGS_FILE: path.join(home, 'settings.json'), RELAY_TOLD_CHECK_MS: '3600000', RELAY_TOLD_HOLD_MS: String(HOLD), RELAY_DELIVERY_EVERY_MS: '50' });
test.after(() => fs.rmSync(home, { recursive: true, force: true }));

const sessions = [];
const typed = [];
const fake = {
  everyone: () => [], all: () => sessions.filter((t) => !t.exited), leadOf: () => null, find: () => null, onWork: () => {}, onEnd: () => {},
  notSafeToType: (t) => (!t || t.exited ? 'ended' : t.state !== 'idle' ? t.state : null),
  questionOnScreen: () => null, noteShown: () => false,
  typeIfSafe: (t, text, wanted, done) => { typed.push({ id: t.id, text, at: clock.now() }); done(null); },
  nudge: (t, text, wanted, done) => done('working'),
};
require('./fake-module.ts').plant('terminal.ts', fake);
const delivery = require('../delivery.ts');
const clock = fakeClock();
delivery.useClock(clock);
const EVERY = 50;
const typedTo = (id) => typed.filter((x) => x.id === id);

test('a newer note with the same key waits out the hold after the older one went in', () => {
  const t: Record<string, any> = { id: 'j1', sessionId: 'sess-j1', state: 'idle' };
  sessions.push(t);
  delivery.save('test', { key: 'same j1', terminal: t.id, sessionId: t.sessionId, text: 'Commit A.' });
  clock.advance(EVERY);
  assert.strictEqual(typedTo('j1').length, 1, 'the first note');
  const first = typedTo('j1')[0].at;
  delivery.save('test', { key: 'same j1', terminal: t.id, sessionId: t.sessionId, text: 'Commit B.' });
  clock.advance(HOLD / 3);
  assert.deepStrictEqual(typedTo('j1').map((x) => x.text), ['Commit A.'], 'not typed on top of the first');
  clock.advance(HOLD - HOLD / 3 - EVERY);
  assert.strictEqual(typedTo('j1').length, 1, 'still held just before the hold ends');
  clock.advance(EVERY);
  assert.strictEqual(typedTo('j1').length, 2, 'the newer note after the hold');
  assert.ok(typedTo('j1')[1].at - first >= HOLD, 'not before the hold: ' + (typedTo('j1')[1].at - first) + ' ms');
});

test('a newer note with the same key goes in at once when a turn began after the older one', () => {
  const t: Record<string, any> = { id: 'j2', sessionId: 'sess-j2', state: 'idle' };
  sessions.push(t);
  delivery.save('test', { key: 'same j2', terminal: t.id, sessionId: t.sessionId, text: 'Commit A.' });
  clock.advance(EVERY);
  assert.strictEqual(typedTo('j2').length, 1, 'the first note');
  t.turnAt = clock.now();
  delivery.save('test', { key: 'same j2', terminal: t.id, sessionId: t.sessionId, text: 'Commit B.' });
  clock.advance(EVERY);
  assert.strictEqual(typedTo('j2').length, 2, 'the newer note');
  assert.ok(typedTo('j2')[1].at - typedTo('j2')[0].at < HOLD, 'no wait for the hold');
});

test('a note dropped while it waits behind the hold is never typed', () => {
  const t = { id: 'j3', sessionId: 'sess-j3', state: 'idle' };
  sessions.push(t);
  delivery.save('test', { key: 'one j3', terminal: t.id, sessionId: t.sessionId, text: 'First.' });
  clock.advance(EVERY);
  assert.strictEqual(typedTo('j3').length, 1, 'the first note');
  delivery.save('test', { key: 'stale j3', terminal: t.id, sessionId: t.sessionId, text: 'The pipeline failed.' });
  delivery.drop('test', 'stale j3');
  clock.advance(HOLD * 2);
  assert.strictEqual(typedTo('j3').length, 1);
});
