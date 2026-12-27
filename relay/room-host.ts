// What the Health floor of Metrics reads about the container and the session host (relay/session-host.ts) from
// /proc (RELAY_PROC_DIR in the tests), for relay/uptime-plan.ts:
//   bootOf(dir)            when the container started, in ms: the machine's boot time (btime in /proc/stat) plus the
//                          start of process 1, which is what a container runs first. null when /proc has neither.
//   startOf(dir, pid)      when a process started, in ms, the same way
//   hostOf(dir, procs, socket, parent)  the session host's row, or null when none runs. procs is relay/room-procs.ts
//                          readAll(). The host is the node process running session-host.ts with the socket the supervisor
//                          named, and with none named (a relay that started its own host), the one that is parent's child.
//                          memoryKb and peakKb are its VmRSS and VmHWM, cpuMs its user and system time, openFiles the
//                          entries in its fd folder, held the pty-holder.py processes that name a socket in its folder and live (a host that took sessions over
//                          from another has none as children), and zombies its
//                          children that ended and were never collected.
// The kernel counts time in ticks of 10 ms in /proc (USER_HZ is 100 on every Linux).
import fs from 'fs';
import path from 'path';

const TICK_MS = 10;
const read = (file) => { try { return fs.readFileSync(file, 'utf8'); } catch (e) { return null; } };

function statOf(dir, pid) {
  const text = read(dir + '/' + pid + '/stat'), end = text ? text.lastIndexOf(')') : -1;
  if (end < 0) return null;
  const f = text.slice(end + 2).trim().split(/\s+/);
  const user = Number(f[11]), system = Number(f[12]), started = Number(f[19]);
  return Number.isFinite(user) && Number.isFinite(system) && Number.isFinite(started) ? { cpuMs: (user + system) * TICK_MS, startTicks: started } : null;
}

function startOf(dir, pid) {
  const btime = (read(dir + '/stat') || '').match(/^btime (\d+)$/m), stat = statOf(dir, pid);
  return btime && stat ? Number(btime[1]) * 1000 + stat.startTicks * TICK_MS : null;
}
const bootOf = (dir) => startOf(dir, 1);

function hostOf(dir, procs, socket, parent?) {
  const mine = (p) => (socket ? p.args.includes(socket) : p.ppid === parent);
  const host = (procs || []).find((p) => p.state !== 'Z' && p.args.some((a) => /^session-host\.[jt]s$/.test(path.basename(a))) && mine(p));
  if (!host) return null;
  const stat = statOf(dir, host.pid), kids = procs.filter((p) => p.ppid === host.pid), socketArg = host.args.find((a) => /\.sock$/.test(a)) || '', folder = path.dirname(socketArg);
  let openFiles = null;
  try { openFiles = fs.readdirSync(dir + '/' + host.pid + '/fd').length; } catch (e) { openFiles = null; }
  return {
    pid: host.pid,
    startedAt: startOf(dir, host.pid),
    memoryKb: host.rssKb,
    peakKb: host.hwmKb,
    cpuMs: stat ? stat.cpuMs : null,
    openFiles,
    held: (procs || []).filter((p) => p.state !== 'Z' && p.args.some((a) => path.basename(a) === 'pty-holder.py') && p.args.some((a) => path.dirname(a) === folder)).length,
    zombies: kids.filter((p) => p.state === 'Z').length,
  };
}

export { bootOf, startOf, hostOf };
