// Starts an Update when origin's main is ahead of the code this relay runs, and keeps what Needs you says
// about it. main-moves.js calls check on each look at origin. An update that Autopilot or a person starts
// is left to finish, and one the same target sees twice in a row starts here, so a merge in a clone of
// another folder, or one made while the relay was down, still reaches the room. It tries each target once
// every RETRY_MS. It never starts one for a commit an Update went back from TRIES times (relay/update-steps.ts, relay/rollback.ts), even when a person
// checked out main since, only for a main that moved past it, and it tries again to file that commit's ticket (relay/rollback-ticket.ts).
// behindOf is what Needs you says: a relay more than BEHIND_MS behind main, or at once, with held and the files, when an
// Update the relay started by itself held a change to the room's setup for the person (relay/update.ts heldOf).
// offMainOf is { dir, branch } while the relay's folder is off main so Update refuses it (update.ts leftOff), looked at on each check, before
// any target test, so a rolled back folder with no newer main is named at once; Needs you gives the command that puts it back.
// lineOf is the same measure for the status (GET /about) and the Floor: { merges, since, says } with says "behind by N merges since T"
// while the relay is behind main, else null. The manager's behind sign reads it too (relay/manager-watch.ts), so merges are counted once.
import * as tasks from './tasks.ts';
import * as update from './update.ts';
import * as rollback from './rollback.ts';
import * as steps from './update-steps.ts';

const BEHIND_MS = 60 * 60 * 1000;
const RETRY_MS = 10 * 60 * 1000;
let seen = null, tried = null, measured = null, off = null;

const dateOf = (sec) => new Date(sec * 1000).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';

async function measure(running, target) {
  const dir = update.DIR;
  try {
    await tasks.git(dir, ['cat-file', '-e', target + '^{commit}']);
    const ran = Number(await tasks.git(dir, ['log', '-1', '--format=%ct', running]));
    const between = (await tasks.git(dir, ['log', '--first-parent', '--reverse', '--format=%ct', running + '..' + target])).split('\n').filter(Boolean).map(Number);
    const changed = (await tasks.git(dir, ['diff', '--name-only', running, target])).split('\n').filter(Boolean);
    return { running, target, date: dateOf(ran), merges: between.length, since: (between[0] || ran) * 1000, relay: changed.some(update.isRelayFile) };
  } catch (e) { return null; }
}

async function check(target, now = Date.now()) {
  off = update.updating() ? null : await update.leftOff();
  const running = update.loaded();
  if (!running || !target || running === target) { seen = null; measured = null; return null; }
  if (update.updating()) return null;
  update.fileRollbackTicket();
  if (steps.strikes(rollback.history(), target) >= steps.TRIES) return null;
  measured = (await measure(running, target)) || measured || { running, target, date: 'an earlier commit', merges: 0, since: now };
  if (measured.running !== running) measured = { running, target, date: 'an earlier commit', merges: 0, since: now };
  const again = seen && seen.target === target;
  seen = { target, at: seen && again ? seen.at : now };
  if (!again || (tried && tried.target === target && now - tried.at < RETRY_MS)) return null;
  tried = { target, at: now };
  const ctx = update.ctxOf();
  if (!ctx) return null;
  ctx.log('The relay runs ' + running.slice(0, 7) + ' and origin\'s main is at ' + target.slice(0, 7) + ', so the main poll starts an update.');
  const [status, out] = await update.run(ctx).catch((e) => [500, { message: e.message }]);
  measured = (await measure(running, target)) || measured;
  if (status >= 400) ctx.log('The main poll\'s update did not start: ' + out.message);
  return { status, message: out.message };
}

function behindOf(now = Date.now()) {
  const held = update.heldOf();
  if (held && update.loaded()) return { running: update.loaded(), held: held.files, to: held.to, date: (measured && measured.date) || 'an earlier commit', merges: (measured && measured.merges) || 0 };
  return measured && measured.relay !== false && now - measured.since > BEHIND_MS ? { running: measured.running, date: measured.date, merges: measured.merges } : null;
}
function lineOf() {
  if (!measured || measured.relay === false) return null;
  const merges = measured.merges, at = new Date(measured.since).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
  return { merges, since: measured.since, says: 'behind by ' + merges + (merges === 1 ? ' merge' : ' merges') + ' since ' + at };
}
const offMainOf = () => off;
const reset = () => { seen = null; tried = null; measured = null; off = null; };

export { check, behindOf, offMainOf, lineOf, reset, BEHIND_MS };
