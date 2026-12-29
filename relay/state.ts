// Where the relay keeps its state: one folder, ~/.office-world unless RELAY_STATE_DIR names another.
// A second room on the same computer needs only its own port and its own folder. A file's own
// variable, such as RELAY_TICKETS_FILE, still wins over the folder. shown() writes a path under the home
// folder as ~/..., for briefs, except when sessions run as their own user (ROOM_SESSION_USER), whose ~ is
// another folder: then the path stays whole.
// underTemp() says the state folder is under the temp folder: a relay a test started. Such a relay does not do the live room's
// housekeeping on the repo it came from (workflow branch scans, relay/workflow-push.ts) unless RELAY_SCAN_OWN_REPO=1 (ticket 2163).
// Which store keeps the state (relay/store.ts): the JSON files in this folder (the default), or PostgreSQL (relay/store-postgres.ts).
// To switch, set RELAY_STORE=postgres and RELAY_DATABASE_URL=<connection string> in .env, and restart. They are read once at start by
// relay/store-start.ts, and the connection string is then removed from the environment. The first start with postgres imports every
// state file in this folder, once, and leaves the files in place as a backup. To switch back, remove RELAY_STORE (or set it to files):
// the files are then as they were at the import, and what was saved in postgres since is not in them. Postgres runs on Bun only.
import fs from 'fs';
import os from 'os';
import path from 'path';

const home = (p) => (p === '~' ? os.homedir() : p.startsWith('~/') ? path.join(os.homedir(), p.slice(2)) : p);
function dir() {
  const given = process.env.RELAY_STATE_DIR;
  return given ? path.resolve(home(given)) : path.join(os.homedir(), '.office-world');
}
const real = (p) => { try { return fs.realpathSync(p); } catch (e) { return path.resolve(p); } };
function underTemp() {
  const rel = path.relative(real(os.tmpdir()), real(dir()));
  return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel);
}
function file(name, variable?) {
  return (variable && process.env[variable]) || path.join(dir(), name);
}
function shown(p) {
  if (process.env.ROOM_SESSION_USER) return p;
  const h = os.homedir();
  return p === h || p.startsWith(h + path.sep) ? '~' + p.slice(h.length) : p;
}
export { dir, file, shown, underTemp };
