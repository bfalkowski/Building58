// Each relay reads its files once and writes them whole, so two relays on one file would erase
// each other's work. The first to claim a file owns it; a claim by a dead relay does not count.
//
// A claim holds the relay's pid. A relay that is killed leaves its claims, and the pid can be another
// process by the time the next relay starts: after a reboot, or in a new container, which numbers its
// processes from 1 again. So a claim counts only while its pid is still a relay (relay/server.ts), read
// from /proc/<pid>/cmdline, or from ps where there is no /proc. If neither can say, it counts.
//
// Where the state folder has no hard links, a claim is made by creating the lock empty and then writing
// the pid. A lock that is empty and younger than FILLING counts as held by the relay still writing, so a
// second relay does not take it over in between. An empty lock older than that was left by a relay that
// died before it wrote, and is stale, as is one with an mtime more than that far ahead (a clock that runs ahead). The age
// comes from the file's mtime, so no one waits. A relay that meets a fresh empty lock does not claim the file.
import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';

const FILLING = 5000;
const RELAY = /relay[\\/]server\.[jt]s/;
function alive(pid) { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } }
function isRelay(pid) {
  if (fs.existsSync('/proc/self')) {
    try { return RELAY.test(fs.readFileSync('/proc/' + pid + '/cmdline', 'utf8')); } catch (e) { return e.code !== 'ENOENT'; }
  }
  try { return RELAY.test(execFileSync('ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf8', timeout: 3000 })); } catch (e) { return e.status !== 1; }
}
function quietly(fn) { try { return fn(); } catch (e) { return undefined; } }
function filling(lock, text) {
  if (text !== '') return false;
  try { const age = Date.now() - fs.statSync(lock).mtimeMs; return Math.abs(age) < FILLING; } catch (e) { return false; }
}
function owned(lock) {
  let text;
  try { text = fs.readFileSync(lock, 'utf8'); } catch (e) { return false; }
  const pid = Number(text);
  if (filling(lock, text)) return true;
  return !!pid && alive(pid) && isRelay(pid);
}
function holdOnExit(lock) {
  process.on('exit', () => { try { if (fs.readFileSync(lock, 'utf8') === String(process.pid)) fs.unlinkSync(lock); } catch (e) { /* already gone */ } });
}
function create(file) {
  const temp = file + '.' + process.pid + '.tmp';
  fs.writeFileSync(temp, String(process.pid), { mode: 0o600 });
  try {
    try { fs.linkSync(temp, file); } catch (e) {
      if (e.code !== 'EPERM' && e.code !== 'ENOSYS') throw e;
      fs.writeFileSync(file, String(process.pid), { flag: 'wx', mode: 0o600 });
    }
  } finally { quietly(() => fs.unlinkSync(temp)); }
}
function sweepTemps(file) {
  const dir = path.dirname(file), prefix = path.basename(file) + '.';
  for (const name of quietly(() => fs.readdirSync(dir)) || []) {
    const m = name.startsWith(prefix) && /\.(\d+)\.tmp$/.exec(name);
    if (m && Number(m[1]) !== process.pid && !alive(Number(m[1]))) quietly(() => fs.unlinkSync(path.join(dir, name)));
  }
}
function takeOver(lock) {
  const guard = lock + '.takeover';
  for (let tries = 0; tries < 2; tries++) {
    try { create(guard); } catch (e) {
      if (e.code !== 'EEXIST') return false;
      if (owned(guard)) return false;
      try { fs.unlinkSync(guard); } catch (e2) { /* someone else got there */ }
      continue;
    }
    try {
      if (owned(lock)) return false;
      try { fs.unlinkSync(lock); } catch (e) { if (e.code !== 'ENOENT') return false; }
      try { create(lock); } catch (e) { return false; }
      return true;
    } finally { quietly(() => fs.unlinkSync(guard)); }
  }
  return false;
}
function claim(file) {
  const lock = file + '.lock';
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  sweepTemps(file);
  for (let tries = 0; tries < 2; tries++) {
    try {
      create(lock);
      holdOnExit(lock);
      return true;
    } catch (e) {
      if (e.code !== 'EEXIST') { console.error('Could not claim ' + file + ': ' + e.message); return true; }
      let text;
      try { text = fs.readFileSync(lock, 'utf8'); } catch (e2) { continue; }
      const pid = Number(text);
      if (pid === process.pid) return true;
      if (filling(lock, text)) { console.error('Another relay is claiming ' + file + '. This one will not save to it.'); return false; }
      if (pid && alive(pid) && isRelay(pid)) { console.error('Another relay (pid ' + pid + ') owns ' + file + '. This one will not save to it.'); return false; }
      if (takeOver(lock)) { holdOnExit(lock); return true; }
      if (owned(lock)) return false;
    }
  }
  return false;
}
export { claim, isRelay };
