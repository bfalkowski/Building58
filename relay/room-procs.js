// What runs in the container, counted from /proc for the Health floor of Metrics (relay/room-health.js):
//   Claude sessions                       a process called claude, or node running a claude script
//   Chrome                                the processes of Chrome, Chromium or headless_shell (browser tests start them
//                                         headless, many at a time)
//   node in a task checkout               a node process whose working folder is in a task's checkout, with how many of
//                                         them belong to a done task (the ones relay/leftovers-watch.js stops). A bun
//                                         process counts as node: a test run with TEST_RUNTIME=bun starts relays on Bun
// summarize() also gives the top process groups by resident memory (VmRSS from /proc/<pid>/status), so a person who
// sees the memory item on Needs you knows what to stop. Groups are the Claude sessions, Chrome, node in each task's
// checkout, and any other program by its name. Shared pages count once for each process that maps them, so a group
// of many small processes reads as more than it holds.
// readAll(dir) reads the process folders under dir (/proc), and skips a process that ends while it is read. It gives
// each process's ppid, state (Z for a dead child its parent has not collected) and hwmKb (the most it held), and keeps
// a zombie, which holds no memory, so relay/room-host.js can count them. summarize() leaves zombies out.
// summarize(procs, checkouts) is plain: procs is [{ pid, ppid, state, comm, args, cwd, rssKb, hwmKb }], checkouts is
// [{ id, folder, done }] with real paths.
'use strict';
const fs = require('fs');
const path = require('path');
const { cwdOf } = require('./leftovers-plan.js');
const { oneLine } = require('./clean.js');

const TOP = 5;
const read = (file) => { try { return fs.readFileSync(file, 'utf8'); } catch (e) { return null; } };
const holds = (folder, cwd) => cwd === folder || cwd.startsWith(folder.endsWith(path.sep) ? folder : folder + path.sep);

function readAll(dir) {
  let names;
  try { names = fs.readdirSync(dir).filter((n) => /^\d+$/.test(n)); } catch (e) { return []; }
  const out = [];
  for (const n of names) {
    const status = read(dir + '/' + n + '/status');
    if (!status) continue;
    const comm = (status.match(/^Name:\s*(.+)$/m) || [])[1], rss = status.match(/^VmRSS:\s+(\d+) kB/m), hwm = status.match(/^VmHWM:\s+(\d+) kB/m);
    const state = ((status.match(/^State:\s*(\S)/m) || [])[1] || '').toUpperCase(), ppid = status.match(/^PPid:\s+(\d+)/m);
    if (!comm || (!rss && state !== 'Z')) continue;
    let cwd = null;
    try { cwd = fs.readlinkSync(dir + '/' + n + '/cwd'); } catch (e) { cwd = null; }
    out.push({ pid: Number(n), comm: comm.trim(), args: (read(dir + '/' + n + '/cmdline') || '').split('\0').filter(Boolean).slice(0, 3), cwd, rssKb: rss ? Number(rss[1]) : 0, hwmKb: hwm ? Number(hwm[1]) : null, ppid: ppid ? Number(ppid[1]) : null, state });
  }
  return out;
}

const base = (s) => path.basename(String(s || ''));
const isClaude = (p) => p.comm === 'claude' || (p.comm === 'node' && p.args.slice(0, 2).some((a) => base(a) === 'claude' || /\/claude-code\/(cli|bin\/claude)/.test(a)));
const isChrome = (p) => /^(chrome|chromium|headless_shell|chrome-headless)/i.test(p.comm) || /^(chrome|chromium|headless_shell)/i.test(base(p.args[0]));

function checkoutOf(cwd, checkouts) {
  let own = null;
  for (const c of checkouts) if (c.folder && holds(c.folder, cwd) && (!own || c.folder.length > own.folder.length)) own = c;
  return own;
}

function summarize(procs, checkouts) {
  const count = { claude: 0, chrome: 0, node: 0, nodeDone: 0 }, groups = new Map();
  const add = (name, p) => {
    const g = groups.get(name) || { name, count: 0, kb: 0 };
    g.count++; g.kb += p.rssKb;
    groups.set(name, g);
  };
  for (const p of procs || []) {
    if (p.state === 'Z') continue;
    if (isClaude(p)) { count.claude++; add('Claude sessions', p); continue; }
    if (isChrome(p)) { count.chrome++; add('Chrome', p); continue; }
    const cwd = p.comm === 'node' || p.comm === 'bun' ? cwdOf(p.cwd) : null, own = cwd ? checkoutOf(cwd, checkouts || []) : null;
    if (own) {
      count.node++;
      if (own.done) count.nodeDone++;
      add('node in the checkout of ' + oneLine(own.id, 40) + (own.done ? ' (done)' : ''), p);
      continue;
    }
    add(oneLine(p.comm, 40) || 'unknown', p);
  }
  const top = [...groups.values()].sort((a, b) => b.kb - a.kb || a.name.localeCompare(b.name)).slice(0, TOP).map((g) => ({ name: g.name, count: g.count, mb: Math.round(g.kb / 1024) }));
  return { ...count, groups: top };
}

module.exports = { readAll, summarize, isClaude, isChrome, TOP };
