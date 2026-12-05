// What the room sample keeps about memory, read from one cgroup folder (/sys/fs/cgroup in a container):
//   memory.current  everything the container holds, which includes the file cache
//   memory.max      the most it may hold
//   memory.stat     anon, the memory programs hold, and file, the cache the system frees when programs need room
//   memory.events   oom_kill, the programs the system killed, and max, the times the container hit its limit
// A value the folder does not give is null, so a sample made without it still reads. See docs/manual/how-it-works.html#metrics.
'use strict';
const fs = require('fs');

const read = (file) => { try { return fs.readFileSync(file, 'utf8'); } catch (e) { return null; } };
function field(text, name) {
  const m = text && text.match(new RegExp('^' + name + ' (\\d+)$', 'm'));
  return m ? Number(m[1]) : null;
}
function number(text) {
  const n = Number((text || '').trim());
  return Number.isFinite(n) && n > 0 ? n : null;
}

function readCgroup(dir) {
  const stat = read(dir + '/memory.stat'), events = read(dir + '/memory.events');
  return {
    current: number(read(dir + '/memory.current')),
    limit: number(read(dir + '/memory.max')),
    anon: field(stat, 'anon'),
    file: field(stat, 'file'),
    oomKill: field(events, 'oom_kill'),
    max: field(events, 'max'),
  };
}

module.exports = { readCgroup };
