// What the room sample keeps about pressure and the machine's limits, read from plain files (989, part 1):
//   pressure   the share of time work waited, 0 to 1, over the time between two readings. Linux gives it as the
//              "some" line of memory.pressure and cpu.pressure in the cgroup folder, or of /proc/pressure/memory
//              and /proc/pressure/cpu when the cgroup has none. The line's total is the microseconds work waited,
//              so the share is the rise in total over the time since the last reading. The room reads every minute and stores a row every 5 minutes, like CPU, so a stored share is for the last minute before the row. A Mac has no such file: the share is null,
//              never a guess from load.
//   cpus       the CPUs the room may use: the cgroup's cpu.max quota over its period, or the host's count
// A value the files do not give is null, so a sample made without it still reads.
// readPressure(cgroupDir, procDir) is { memory, cpu }, each the waited microseconds so far or null.
// pressureShare(was, now, elapsedMs) is the share of the time between the two readings, or null.
// shares(sample) is the memory and CPU use as a share of the machine's own limits, so a value means the same on
// another machine. Memory use is program memory (anon), never the file cache.
import fs from 'fs';
import os from 'os';

const read = (file) => { try { return fs.readFileSync(file, 'utf8'); } catch (e) { return null; } };
function totalOf(text) {
  const m = text && text.match(/^some .*\btotal=(\d+)/m);
  return m ? Number(m[1]) : null;
}
function readPressure(cgroupDir, procDir) {
  const one = (name) => {
    const own = totalOf(read(cgroupDir + '/' + name + '.pressure'));
    return own !== null ? own : totalOf(read(procDir + '/pressure/' + name));
  };
  return { memory: one('memory'), cpu: one('cpu') };
}
function pressureShare(was, now, elapsedMs) {
  if (was === null || now === null || !(elapsedMs > 0) || now < was) return null;
  return Math.round(Math.min(1, (now - was) / (elapsedMs * 1000)) * 10000) / 10000;
}
function readCpus(cgroupDir) {
  const m = (read(cgroupDir + '/cpu.max') || '').trim().match(/^(\d+) (\d+)$/);
  const host = os.cpus().length;
  return m && Number(m[2]) > 0 ? Math.max(0.01, Math.min(host, Math.round((Number(m[1]) / Number(m[2])) * 100) / 100)) : host;
}
function shares(sample) {
  const round = (v) => Math.round(v * 10000) / 10000;
  return {
    memory: sample.limit > 0 ? round(sample.used / sample.limit) : null,
    cpu: sample.cpus > 0 ? round(sample.cpu / (sample.cpus * 100)) : null,
  };
}

export { readPressure, pressureShare, readCpus, shares };
