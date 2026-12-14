// The session user: in the container (Dockerfile), each session runs as its own user, not as the relay's,
// so a session cannot read the relay's key, its other secrets, its process environments or its state, and
// cannot change its code. ROOM_SESSION_USER names that user, ROOM_SESSION_UID and ROOM_SESSION_GID give its
// numbers, and ROOM_SESSION_HOME its home. With no ROOM_SESSION_USER, as on a Mac, a session runs as the
// relay's user, and the security officer names that as a gap (relay/access.ts).
//
// launch() is what the session host (relay/session-host.ts) runs for a session: with a session user, the
// command goes through setpriv, which takes the session user's ids, clears every capability the relay holds
// (docker/start.sh), and sets no_new_privs, so nothing the session runs can gain them back. own() gives a
// folder or file the relay made in a session's place, such as a seat's folder, to the session user.
// shared() is a folder both can read, for files the relay writes for sessions (ROOM_SHARED_DIR).
//
// The relay holds capabilities that its children would inherit (docker/start.sh). Code from before the
// session user (no session-user.ts in its folder, as after a rollback) would start sessions with them, so
// behind() says when a folder's code is that old, and bare() starts a command with every capability
// dropped and without the session user's variables: such code runs as node did before, and sessions it
// starts cannot reach what is now the session user's, so it fails closed. The supervisor (relay/supervisor.ts)
// starts the relay and the session host through it.
import fs from 'fs';
import path from 'path';

const on = (env?) => !!(env || process.env).ROOM_SESSION_USER;
const SETPRIV = ['--init-groups', '--inh-caps=-all', '--ambient-caps=-all', '--no-new-privs'];

function launch(cmd, env, base?) {
  const e = base || process.env;
  if (!on(e)) return { cmd, env };
  const user = e.ROOM_SESSION_USER;
  const home = e.ROOM_SESSION_HOME || '/home/' + user;
  return {
    cmd: ['setpriv', '--reuid=' + user, '--regid=' + user].concat(SETPRIV, ['--'], cmd),
    env: Object.assign({}, env, { HOME: home, USER: user, LOGNAME: user })
  };
}

function own(p, env?) {
  const e = env || process.env;
  if (!on(e)) return false;
  const uid = Number(e.ROOM_SESSION_UID), gid = Number(e.ROOM_SESSION_GID || e.ROOM_SESSION_UID);
  if (!(uid > 0) || !(gid > 0)) return false;
  try { fs.chownSync(p, uid, gid); return true; } catch (e2) { return false; }
}

const shared = (env?) => ((env || process.env).ROOM_SESSION_USER && (env || process.env).ROOM_SHARED_DIR) || null;

const NAMES = ['ROOM_SESSION_USER', 'ROOM_SESSION_UID', 'ROOM_SESSION_GID', 'ROOM_SESSION_HOME', 'ROOM_SHARED_DIR'];
const behind = (dir, env?) => on(env) && !fs.existsSync(path.join(dir, 'session-user.ts'));
function bare(cmd, env) {
  const e = Object.assign({}, env);
  for (const n of NAMES) delete e[n];
  return { cmd: ['setpriv', '--inh-caps=-all', '--ambient-caps=-all', '--'].concat(cmd), env: e };
}

export { on, launch, own, shared, behind, bare };
