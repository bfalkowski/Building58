// Where the relay keeps its state: one folder, ~/.office-world unless RELAY_STATE_DIR names another.
// A second room on the same computer needs only its own port and its own folder. A file's own
// variable, such as RELAY_TICKETS_FILE, still wins over the folder. shown() writes a path under the home
// folder as ~/..., for briefs, except when sessions run as their own user (ROOM_SESSION_USER), whose ~ is
// another folder: then the path stays whole.
// The state is kept in JSON files in this folder, through the files store of relay/store.ts, the only store so far.
// A Postgres store (tickets 1526, 1527) will need Bun and a setting, and will say here how to switch to it.
import os from 'os';
import path from 'path';

const home = (p) => (p === '~' ? os.homedir() : p.startsWith('~/') ? path.join(os.homedir(), p.slice(2)) : p);
function dir() {
  const given = process.env.RELAY_STATE_DIR;
  return given ? path.resolve(home(given)) : path.join(os.homedir(), '.office-world');
}
function file(name, variable?) {
  return (variable && process.env[variable]) || path.join(dir(), name);
}
function shown(p) {
  if (process.env.ROOM_SESSION_USER) return p;
  const h = os.homedir();
  return p === h || p.startsWith(h + path.sep) ? '~' + p.slice(h.length) : p;
}
export { dir, file, shown };
