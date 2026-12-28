// The end check of bun run test (ticket 2163). Every test file runs with TEST_RUN_ID set to the id of its run, and the
// environment of a child comes from its parent, so a process a test started, even one in a group or session of its own, carries it.
// survivors(id) lists the live processes whose environment holds that id, read from /proc, so the run can fail when a test left a relay
// (or any other child) running after its file ended. A zombie does not count. On a computer with no /proc it lists none.
import fs from 'fs';

function survivors(id, self = process.pid) {
  let pids;
  try { pids = fs.readdirSync('/proc').filter((n) => /^\d+$/.test(n)); } catch (e) { return []; }
  const mark = 'TEST_RUN_ID=' + id;
  const found = [];
  for (const n of pids) {
    if (Number(n) === self) continue;
    try {
      if (/^\d+ \(.*\) Z /.test(fs.readFileSync('/proc/' + n + '/stat', 'utf8'))) continue;
      if (!fs.readFileSync('/proc/' + n + '/environ', 'utf8').split('\0').includes(mark)) continue;
      found.push({ pid: Number(n), command: fs.readFileSync('/proc/' + n + '/cmdline', 'utf8').split('\0').join(' ').trim().slice(0, 200) });
    } catch (e) { /* gone, or not ours */ }
  }
  return found;
}

export { survivors };
