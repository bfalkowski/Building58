// The start check: before Autopilot starts a ticket, and when a Dev session starts, the checkout must be able to commit (git has a
// user.name and a user.email) and its remote must answer the session's credentials (git ls-remote). A plain function with no side
// effects and no clock of its own, so the tests run it with a time they hand it. relay/start-check.ts gathers the facts and acts.
//
//   planOf({ now, repo, failed, track }) -> { ok, track, items, jams }
//   repo     the name of the checkout's folder, for the lines.
//   failed   the checks that failed now: [{ check: 'identity' | 'remote', why }]. An empty list means every check passed.
//   track    what the last call returned for this checkout, { [check]: { since } }, kept by the caller.
//
// ok is true only when nothing failed: nothing starts while ok is false. Each failed check gives one item (kind start-check, id
// "start-check|repo|check") that names the check, and one jam, logged by the relay with kind other and "start-check: " in front, the
// first time the check fails. A failure period lasts from that call until a call where the check passes; the item goes with it,
// and a check that fails again later is a new period with its own jam.
import { oneLine } from './clean.ts';

const CHECKS = ['identity', 'remote'];
const NAMES = { identity: 'Git identity', remote: 'Remote' };
const when = (at) => new Date(at).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';

function lineOf(check, repo, why, since) {
  const what = check === 'identity'
    ? 'the commit identity check failed in ' + repo + ': ' + why + '. Set it with git config user.name and git config user.email'
    : 'the remote check failed in ' + repo + ': git ls-remote got no answer with the session credentials (' + why + '). Fix the remote or its credentials';
  return oneLine('Nothing starts: ' + what + '. Failing since ' + when(since) + '.', 600);
}

function planOf(i) {
  const failed = (i.failed || []).filter((f) => CHECKS.includes(f.check));
  const was = i.track || {};
  const track = {}, items = [], jams = [];
  for (const f of failed) {
    const since = was[f.check] ? was[f.check].since : i.now;
    const why = oneLine(f.why, 200) || 'no reason given';
    track[f.check] = { since };
    items.push({ id: 'start-check|' + i.repo + '|' + f.check, kind: 'start-check', check: f.check, line: lineOf(f.check, i.repo, why, since) });
    if (!was[f.check]) jams.push({ check: f.check, since, fix: oneLine('start-check: ' + NAMES[f.check] + ' check failed in ' + i.repo + ': ' + why, 200) });
  }
  return { ok: failed.length === 0, track, items, jams };
}

const idleOf = (items) => items.map((x) => x.line.replace(/ Failing since .*$/, '')).join(' ');

export { planOf, idleOf, CHECKS };
