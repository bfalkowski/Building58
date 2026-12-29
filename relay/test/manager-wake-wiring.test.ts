// The wiring of wakeManager (relay/manager-watch.ts): it asks relay/manager-wake.ts only when the channel has a manager
// session that runs, and what it sends is saved as a delivery under the key manager-wake, to that session, for one hour.
// A turn that was not delivered is logged and tried again on the next look. The terminal and the delivery are fakes.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'manager-wake-wiring-'));
Object.assign(process.env, { RELAY_STATE_DIR: dir, RELAY_MANAGER_WAKE_FILE: path.join(dir, 'manager-wake.json') });
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
const { swappable } = require('./fake-module.ts');
const terminal = swappable('terminal.ts'), delivery = swappable('delivery.ts');
const { wakeManager, chOf, begin } = await import('../manager-watch.ts');
const lines = [];
begin({ log: (m) => lines.push(String(m)) });

const HOUR = 3600000;
const manager = (over = {}) => Object.assign({ id: 'm1', role: 'manager', sessionId: 'sess-1', exited: false, stopped: false }, over);
const saved = [];
delivery.save = (channel, d) => { saved.push({ channel, ...d }); return d; };
const note = (channel, seq, reason) => chOf(channel).notes.push({ seq, at: '2026-12-29T10:00:00.000Z', key: 'k' + seq, kind: 'stall', reason });

test('no manager that runs gets no turn, and a manager that runs is typed to once for a change, to its session', () => {
  const ch = 'wiring-1';
  terminal.all = () => [manager()];
  wakeManager(ch, HOUR);
  terminal.all = () => [manager({ exited: true }), manager({ id: 'm2', stopped: true }), manager({ id: 'd1', role: 'dev' })];
  note(ch, 1, 'T-1 stopped moving');
  wakeManager(ch, 5 * HOUR);
  assert.deepStrictEqual(saved, [], 'an exited, a stopped and a Dev session are not the manager');

  terminal.all = () => [manager()];
  note(ch, 2, 'T-2 stopped moving');
  wakeManager(ch, 8 * HOUR);
  assert.strictEqual(saved.length, 1);
  const turn = saved[0];
  assert.deepStrictEqual([turn.channel, turn.key, turn.terminal, turn.sessionId, turn.expiresAt], [ch, 'manager-wake', 'm1', 'sess-1', 9 * HOUR]);
  assert.match(turn.text, /T-2 stopped moving/);
  turn.on('delivered');
  wakeManager(ch, 8 * HOUR + 1000);
  assert.strictEqual(saved.length, 1, 'a delivered turn with nothing new is not sent again');
});

test('a turn that was not delivered is logged and sent again on the next look', () => {
  const ch = 'wiring-2';
  saved.length = 0;
  terminal.all = () => [manager()];
  wakeManager(ch, HOUR);
  note(ch, 1, 'T-3 stopped moving');
  wakeManager(ch, 5 * HOUR);
  assert.strictEqual(saved.length, 1);
  saved[0].on('failed', 'the session is busy');
  assert.ok(lines.some((l) => l.includes('Manager: The manager was not woken: the session is busy')), lines.join('\n'));
  wakeManager(ch, 6 * HOUR);
  assert.strictEqual(saved.length, 2, 'the same change is tried again');
});
