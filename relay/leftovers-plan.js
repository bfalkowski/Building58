// Which processes a done task left running. A test run starts relays with their working folder in the task's
// checkout, and one that nothing stopped keeps its memory until the container runs out (T-1191). A plain
// function with no side effects, so the tests run it on a fake process list.
//
//   cwdOf(text) -> the folder a process runs in, without the " (deleted)" Linux adds once its folder is gone
//   planOf({ procs, checkouts, keep }) -> [{ id, folder, pids }]
//
// procs is [{ pid, cwd }]. checkouts is [{ id, folder, done }], every task's checkout, so a process is judged by
// the deepest checkout that holds its folder: a process in an open task's checkout is never in the plan, even
// when a done task's folder is its parent. keep is the pids that are never stopped: the relay and what started it.
// A process whose folder is in no checkout is left alone.
'use strict';
const path = require('path');

const DELETED = / \(deleted\)$/;
const cwdOf = (text) => (text ? String(text).replace(DELETED, '') : null);
const holds = (folder, cwd) => cwd === folder || cwd.startsWith(folder.endsWith(path.sep) ? folder : folder + path.sep);

function planOf({ procs, checkouts, keep }) {
  const kept = new Set(keep || []), byId = new Map();
  for (const p of procs || []) {
    const cwd = cwdOf(p.cwd);
    if (!cwd || kept.has(p.pid)) continue;
    let own = null;
    for (const c of checkouts || []) if (c.folder && holds(c.folder, cwd) && (!own || c.folder.length > own.folder.length)) own = c;
    if (!own || !own.done) continue;
    if (!byId.has(own.id)) byId.set(own.id, { id: own.id, folder: own.folder, pids: [] });
    byId.get(own.id).pids.push(p.pid);
  }
  return [...byId.values()].map((r) => Object.assign(r, { pids: r.pids.sort((a, b) => a - b) }));
}

module.exports = { planOf, cwdOf };
