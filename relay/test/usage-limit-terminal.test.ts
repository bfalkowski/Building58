// A usage-limit message on a session's screen pauses the room (terminal.noteUsageLimit), also when a cursor
// move or an erase comes before it with no line break, and when the session was still in its turn as the
// message came and goes idle after it (terminal.checkUsageLimit, run again at Stop).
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

test('a message after an erase with no line break pauses the room', () => {
  const t = { state: 'idle', who: 'Ada' };
  terminal.noteUsageLimit('c', t, Buffer.from('\x1b[2K' + message()));
  assert.strictEqual(pause.isPaused(), true);
  assert.strictEqual(pause.view().why, 'usage-limit');
  pause.resume('the person', 'c');
});
