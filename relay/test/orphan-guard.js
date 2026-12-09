// Loaded into each test file by relay/test/run.js (node --require). A test file runs in a group of its own, so
// when the run that started it is killed, nothing stops it, and it keeps its relays and the memory they hold, with
// no time limit left to end it (T-1191). Every second the file checks that its parent is still the run. When it
// is not, it kills its own group, which holds the relays, and ends. A file started by hand has no run, so it does
// not load this.
'use strict';
const startedBy = process.ppid;
const guard = setInterval(() => {
  if (process.ppid === startedBy) return;
  if (process.platform !== 'win32') { try { process.kill(-process.pid, 'SIGKILL'); } catch (e) { /* no group of its own */ } }
  process.exit(1);
}, 1000);
guard.unref();
