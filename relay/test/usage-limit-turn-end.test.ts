// A usage-limit message that lands while the session is still in its turn pauses the room when the turn ends
// (terminal.checkUsageLimit, run again at Stop). A file of its own: a pause that ends blocks the next one for 10 minutes.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-usage-limit-terminal-')));
Object.assign(process.env, { RELAY_DELIVERIES_FILE: path.join(home, 'deliveries.json'), RELAY_SETTINGS_FILE: path.join(home, 'settings.json'), RELAY_PAUSE_FILE: path.join(home, 'pause.json'), RELAY_JAMS_FILE: path.join(home, 'jams.json'), RELAY_STATE_DIR: home });
test.after(() => fs.rmSync(home, { recursive: true, force: true }));
const pause = require('../pause.ts');
const terminal = require('../terminal.ts');

const later = () => new Date(Date.now() + 2 * 3600000);
const clockOf = (d) => { const h = d.getHours(); return ((h + 11) % 12 + 1) + ':' + String(d.getMinutes()).padStart(2, '0') + (h < 12 ? 'am' : 'pm'); };
const message = () => "You've hit your 5-hour limit · resets " + clockOf(later());

test('a message that lands in a turn pauses the room when the turn ends', () => {
  const t = { state: 'working', who: 'Ada' };
  terminal.noteUsageLimit('c', t, Buffer.from('\r\n' + message()));
  assert.strictEqual(pause.isPaused(), false, 'held while the session is in its turn');
  t.state = 'idle';
  terminal.checkUsageLimit('c', t);
  assert.strictEqual(pause.isPaused(), true);
  pause.resume('the person', 'c');
});
