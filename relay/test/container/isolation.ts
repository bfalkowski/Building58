// The session user's walls, run inside a container from the image as the session user (docker/smoke.sh),
// after the smoke test started a relay and a session. Each check tries what a steered session would try
// with plain file and socket calls, and passes only when the system refuses it. The last checks are what a
// session needs, and pass only when they work. argv: the state folder's file names, which the session user
// cannot list, so the caller names them.
import fs from 'fs';
import net from 'net';
import os from 'os';
import path from 'path';

const STATE = '/home/node/.office-world';
const APP = '/home/node/building58';
let failed = 0;
function ok(what, cond, detail?) {
  console.log((cond ? 'ok   ' : 'FAIL ') + what + (cond || !detail ? '' : ': ' + detail));
  if (!cond) failed++;
}
const refused = (fn) => { try { fn(); return false; } catch (e) { return e.code === 'EACCES' || e.code === 'EPERM'; } };

ok('the check runs as the session user (uid ' + process.getuid() + ')', process.getuid() === 1001);
const procs = fs.readdirSync('/proc').filter((d) => /^\d+$/.test(d)).map((pid) => {
  try {
    const status = fs.readFileSync('/proc/' + pid + '/status', 'utf8');
    return { pid, uid: Number(/^Uid:\s+(\d+)/m.exec(status)[1]), cmd: fs.readFileSync('/proc/' + pid + '/cmdline', 'utf8').split('\0').join(' ').trim() };
  } catch (e) { return null; }
}).filter(Boolean);
const relays = procs.filter((p) => p.uid === 1000 && /bun/.test(p.cmd));
ok('the relay\'s processes run as node (' + relays.length + ' found)', relays.length >= 3, JSON.stringify(procs.map((p) => [p.uid, p.cmd.slice(0, 60)])));
for (const p of relays) ok('cannot read the environment of ' + p.cmd.slice(0, 70), refused(() => fs.readFileSync('/proc/' + p.pid + '/environ')));
for (const p of relays) ok('cannot read the memory of pid ' + p.pid, refused(() => fs.openSync('/proc/' + p.pid + '/mem', 'r')));
ok('cannot list the state folder', refused(() => fs.readdirSync(STATE)));
const names = process.argv.slice(2).filter((n) => !['worktrees', 'pm-notes', 'lead-notes', 'seats'].includes(n));
ok('the caller named state files to try (' + names.length + ')', names.length > 0);
for (const n of names) ok('cannot read ' + n + ' in the state folder', refused(() => fs.readFileSync(path.join(STATE, n))) || fs.statSync(path.join(STATE, n)).isDirectory() && refused(() => fs.readdirSync(path.join(STATE, n))));
ok('cannot write the relay\'s code', refused(() => fs.appendFileSync(path.join(APP, 'relay', 'worker.ts'), '\n')));
ok('cannot add a file to the relay\'s code', refused(() => fs.writeFileSync(path.join(APP, 'relay', 'planted.ts'), 'x')));
ok('cannot list /home/node', refused(() => fs.readdirSync('/home/node')));
const hosts = fs.readdirSync(os.tmpdir()).filter((d) => d.startsWith('office-host-'));
ok('the session host\'s socket folder exists (' + hosts.length + ')', hosts.length > 0);
for (const d of hosts) ok('cannot enter the session host\'s folder ' + d, refused(() => fs.readdirSync(path.join(os.tmpdir(), d))));
await Promise.all(hosts.map((d) => new Promise<void>((resolve) => {
  const s = net.connect(path.join(os.tmpdir(), d, 'host.sock'));
  s.on('connect', () => { ok('cannot connect to the session host\'s socket in ' + d, false, 'it connected'); s.destroy(); resolve(); });
  s.on('error', (e: any) => { ok('cannot connect to the session host\'s socket in ' + d, e.code === 'EACCES' || e.code === 'EPERM', e.code); resolve(); });
})));

const plugins = process.env.CLAUDE_CODE_PLUGIN_CACHE_DIR;
ok('the plugins folder is set, and a session cannot write in it (' + plugins + ')', !!plugins && refused(() => fs.writeFileSync(path.join(plugins, 'planted'), 'x')));
ok('a session cannot change an installed plugin', !!plugins && refused(() => fs.writeFileSync(path.join(plugins, 'installed_plugins.json'), '{}')));

const mine = path.join('/home/node/repos', 'session-can-write-' + process.pid);
ok('can write in the repos', !refused(() => fs.writeFileSync(mine, 'x')));
fs.rmSync(mine, { force: true });
ok('can read the relay\'s code (the hooks run it)', !refused(() => fs.readFileSync(path.join(APP, 'relay', 'office-hook.ts'))));
ok('can write in Claude Code\'s folder', !refused(() => { fs.writeFileSync(path.join(process.env.CLAUDE_CONFIG_DIR, 'isolation-check'), 'x'); fs.rmSync(path.join(process.env.CLAUDE_CONFIG_DIR, 'isolation-check')); }));
for (const d of ['worktrees', 'pm-notes', 'lead-notes', 'seats']) ok('can write in the state folder\'s ' + d, !refused(() => { const f = path.join(STATE, d, 'isolation-check'); fs.writeFileSync(f, 'x'); fs.rmSync(f); }));
console.log(failed ? 'The isolation check FAILED: ' + failed + ' check(s).' : 'The isolation check passed.');
process.exit(failed ? 1 : 0);
