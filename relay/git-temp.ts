// A temporary folder the relay makes for a git command to write in (a temporary index, a worktree). In the container git runs as the user
// that owns the folder it works in (docker/git-as-session.sh), the session user, while the relay is node and makes the folder (mode 700),
// so git cannot create a file there ("Unable to create index.lock: Permission denied"). handOver(tmp, place) gives tmp to the owner of
// place, the folder git works in, when that is another user than the relay, and to no one else. With one user nothing changes owner.
// A chown that fails is ignored: git then fails with its own words, which the caller shows. useOwner(ownerOf, chown) swaps how the owner is read and given, for a test with no second user.
import fs from 'fs';

let ownerOf = (folder: string): { uid: number, gid: number } | null => { try { const s = fs.statSync(folder); return { uid: s.uid, gid: s.gid }; } catch (e) { return null; } };
let chown = (p: string, uid: number, gid: number) => fs.chownSync(p, uid, gid);

function useOwner(owner?, change?) { if (owner) ownerOf = owner; if (change) chown = change; }
function handOver(tmp: string, place: string) {
  const who = ownerOf(place);
  if (!who || typeof process.getuid !== 'function' || who.uid === process.getuid()) return;
  try { chown(tmp, who.uid, who.gid); } catch (e) { return; }
}
export { handOver, useOwner };
