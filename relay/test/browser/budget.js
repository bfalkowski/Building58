// The room-wide browser budget (T-1226). A full browser run once started 6 Chromiums at a time, two Devs
// ran it together, and the container reached its memory limit, so the kernel killed 197 Chrome processes
// and 14 sessions. Each Chromium with software WebGL holds 300 to 500 MB.
// A browser test file takes one slot from a pool of BROWSER_SLOTS (4 in the room) that every checkout on
// this computer shares (relay/test/slots.js, in building58-browser-slots under the system temp folder) as
// soon as relay/test/browser/page.js loads, before any test starts and so before any Chromium launches.
// It holds the slot until the file's process ends, which closes the pool. A file that ends on SIGINT,
// SIGTERM or SIGHUP lets go first. The slot is taken at load, not inside a test, so the wait does not
// count against node's test timeout. A file with no free slot says "Waiting for a browser slot in this
// room (since <time>)" and waits, and the files that wait go first in, first out. A slot whose process
// is gone is taken back by the next file that looks, so a file that was killed leaves no slot held. The
// file's Chromium dies with it (relay/test/run.js stops the file's whole group), so a slot is never free
// while its browser runs. The file says so when it waits and when it takes the slot, and run.js stops
// the file's time limit while it waits. A file run by hand with node, not by run.js, holds the slot the
// same way, but nothing stops a Chromium it leaves behind, so close the browser in the test.
// sizeOf says how many slots there are: BROWSER_SLOTS when it is a whole number (0 is no limit), else 4
// in the room, and 0 outside it. The room is a shell with OFFICE_HOOK_URL, which a room session has and
// the CI runner has not. CI also sets CI, which counts as outside. relay/test/run.js reads it before it
// strips OFFICE_* from each file's environment, and hands the file the answer as BROWSER_SLOTS.
// BROWSER_SLOTS_DIR moves the folder, for the budget's own tests.
'use strict';
const os = require('os');
const path = require('path');
const { slots } = require('../slots.js');

const ROOM_SLOTS = 4;
const ROOM_JOBS = 3;
const DIR = path.join(os.tmpdir(), 'building58-browser-slots');
const sizeOf = (env) => {
  if (/^\d+$/.test(env.BROWSER_SLOTS || '')) return Number(env.BROWSER_SLOTS);
  return env.OFFICE_HOOK_URL && !env.CI ? ROOM_SLOTS : 0;
};

// How many files a run starts at once: TEST_JOBS, else 3 for a run of only browser files in the room, else 6.
const jobsOf = (env, onlyBrowser) => Math.max(1, Number(env.TEST_JOBS) || (sizeOf(env) && onlyBrowser ? ROOM_JOBS : 6));

let held = null;
const WAITING = 'Waiting for a browser slot in this room';
const TOOK = 'Took a browser slot in this room';
const clock = (d) => d.toISOString().slice(11, 19) + ' UTC';

function hold(env = process.env) {
  const size = sizeOf(env);
  if (!size || held) return;
  const pool = slots({ dir: env.BROWSER_SLOTS_DIR || DIR, size });
  let waited = false;
  held = pool.takeSync(() => { waited = true; process.stderr.write(WAITING + ' (since ' + clock(new Date()) + ')\n'); });
  if (waited) process.stderr.write(TOOK + '\n');
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.once(signal, () => { pool.close(); process.exit(128 + os.constants.signals[signal]); });
  }
}

module.exports = { hold, WAITING, TOOK, sizeOf, jobsOf, ROOM_SLOTS, DIR };
