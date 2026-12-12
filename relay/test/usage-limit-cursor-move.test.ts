// A cursor move along the row inside a usage-limit message does not split it (terminal.noteUsageLimit). A file of its own: a pause that ends blocks the next one for 10 minutes.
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

test('a cursor move along the row inside the message does not split it', () => {
  const t = { state: 'idle', who: 'Ada' };
  terminal.noteUsageLimit('c', t, Buffer.from("\x1b[2KYou've\x1b[1Chit\x1b[1Cyour\x1b[1C5-hour\x1b[1Climit\x1b[1C·\x1b[1Cresets\x1b[1C" + clockOf(later())));
  assert.strictEqual(pause.isPaused(), true);
});
