// Finds and stops the processes whose working folder is in a checkout, for relay/leftovers-watch.js and for Clean
// up (relay/tasks.js). On Linux it reads /proc/<pid>/cwd. Elsewhere it asks lsof once for every process's folder.
// To stop a process it sends SIGTERM, then SIGKILL to each one still running after STOP_MS, and it resolves when
// they are all gone. A process that has ended and waits for its parent to read its exit counts as gone. It never stops the relay itself or the processes that started it (its parents).
'use strict';
const fs = require('fs');
const { execFile } = require('child_process');
const { planOf, cwdOf } = require('./leftovers-plan.js');

const STOP_MS = 5000;
const zombie = (pid) => { try { return /^\d+ \(.*\) Z /.test(fs.readFileSync('/proc/' + pid + '/stat', 'utf8')); } catch (e) { return false; } };
const alive = (pid) => { try { process.kill(pid, 0); return !zombie(pid); } catch (e) { return e.code === 'EPERM'; } };
const signal = (pid, sig) => { try { process.kill(pid, sig); } catch (e) { return false; } };
const realOf = (p) => { try { return fs.realpathSync(p); } catch (e) { return p; } };

function procsFromLsof(text) {
  const out = [];
  let pid = null;
  for (const line of String(text).split('\n')) {
    if (line[0] === 'p') pid = Number(line.slice(1));
    else if (line[0] === 'n' && pid) out.push({ pid, cwd: line.slice(1) });
  }
  return out;
}
function procs() {
  if (fs.existsSync('/proc/self/cwd')) {
    return fs.readdirSync('/proc').filter((n) => /^\d+$/.test(n)).map((n) => {
      try { return { pid: Number(n), cwd: fs.readlinkSync('/proc/' + n + '/cwd') }; } catch (e) { return null; }
    }).filter(Boolean);
  }
  return new Promise((resolve) => {
    execFile('lsof', ['-d', 'cwd', '-Fpn'], { maxBuffer: 64 * 1024 * 1024 }, (err, out) => resolve(err && !out ? [] : procsFromLsof(out)));
  });
}
function parents() {
  const out = [process.pid];
  for (let pid = process.ppid; pid > 1 && out.length < 50 && !out.includes(pid); ) {
    out.push(pid);
    try { pid = Number(fs.readFileSync('/proc/' + pid + '/stat', 'utf8').replace(/^.*\) \S+ /, '').split(' ')[0]); } catch (e) { break; }
  }
  return out;
}

async function planFor(checkouts) {
  const list = (checkouts || []).map((c) => Object.assign({}, c, { folder: realOf(c.folder) }));
  return planOf({ procs: await procs(), checkouts: list, keep: parents() });
}

function stop(pids, limit) {
  for (const pid of pids) signal(pid, 'SIGTERM');
  return new Promise((resolve) => {
    const began = Date.now();
    const tick = setInterval(() => {
      const left = pids.filter(alive);
      if (left.length && Date.now() - began < (limit || STOP_MS)) return;
      clearInterval(tick);
      for (const pid of left) signal(pid, 'SIGKILL');
      resolve(pids.length);
    }, 100);
  });
}

async function stopIn(folder) {
  const plan = await planFor([{ id: folder, folder, done: true }]);
  return plan.length ? stop(plan[0].pids) : 0;
}

module.exports = { planFor, stop, stopIn, procsFromLsof, cwdOf, STOP_MS };
