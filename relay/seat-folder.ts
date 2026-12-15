// The folder a watching session starts in, and the second wall around the relay's own folder.
// The manager and the security officer do not work on code, so they start in a small folder of their own
// under the state folder (not the relay's folder), and their settings deny Edit and Write under the
// relay's folder. A change there runs at the next reload, and a changed tracked file stops an Update.
// The Lead has the same wall. It starts in the room's repo folder (relay/repo-folder.ts), and only when that
// is the relay's folder or inside it does outside() move it to a folder of its own in seats, for a new
// Lead and for a restored one (relay/terminal.ts start). The COO still starts in the relay's folder. With a session
// user (relay/session-user.ts), the seats folder and each seat's folder belong to that user, so the
// session can start there while the rest of the state folder stays closed to it.
import fs from 'fs';
import path from 'path';
import * as state from './state.ts';
import * as sessionUser from './session-user.ts';

const ROOT = path.join(import.meta.dirname, '..');
const ROLES = ['manager', 'security', 'lead'];
const real = (p) => { try { return fs.realpathSync(p); } catch (e) { return path.resolve(p); } };

function dirOf(role) {
  const dir = path.join(state.dir(), 'seats', role);
  fs.mkdirSync(dir, { recursive: true });
  sessionUser.own(path.dirname(dir));
  sessionUser.own(dir);
  return dir;
}
function deny(role) {
  if (!ROLES.includes(role)) return [];
  const roots = [...new Set([path.resolve(ROOT), real(ROOT)])];
  return roots.flatMap((r) => ['Edit', 'Write'].map((tool) => tool + '(/' + r.replace(/\\/g, '/') + '/**)'));
}

function outside(role, cwd) {
  const here = real(cwd), root = real(ROOT);
  return here === root || here.startsWith(root + path.sep) ? dirOf(role) : cwd;
}

export { dirOf, deny, outside, ROOT, ROLES };
