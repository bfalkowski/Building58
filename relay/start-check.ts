// The start check, the part that looks and acts (the rule is relay/start-check-plan.ts): gate(channel, folder) asks the checkout whether a
// commit can be made (git config has user.name and user.email, or the GIT_AUTHOR_ and GIT_COMMITTER_ variables of both are set) and whether its remote answers git ls-remote with the session's
// credentials. Autopilot calls it before it starts a ticket, and a Dev session start calls it before it makes a checkout. A repo with no
// remote has nothing to ask, so the remote check passes, and so does RELAY_START_CHECK_REMOTE=0, which the test relays set because their repos name remotes
// that are not there. An answer of "no refs" is an answer. A failed gate gives { ok: false, idle }:
// nothing starts, Needs you shows one item for each failed check (needsOf), and a jam is logged once for each failure period.
// A pass is kept for 20 seconds, so Autopilot's check and the start it leads to ask the remote once. The periods are kept in memory.
import path from 'path';
import { git, batchSsh } from './ref-mend.ts';
import * as jams from './jams.ts';
import { planOf, idleOf } from './start-check-plan.ts';

const KEEP_MS = 20 * 1000;
const ASK_MS = 15000;
const BY = 'the relay';
const kept: Record<string, Record<string, any>> = {};
const shown: Record<string, Record<string, any[]>> = {};
const recent = new Map<string, { at: number, answer: any }>();

async function identityFailure(top) {
  const missing = [];
  for (const [key, who] of [['user.name', 'NAME'], ['user.email', 'EMAIL']]) {
    const set = (await git(top, ['config', '--get', key]).catch(() => '')) || (process.env['GIT_AUTHOR_' + who] && process.env['GIT_COMMITTER_' + who]);
    if (!set) missing.push(key);
  }
  return missing.length ? { check: 'identity', why: 'git has no ' + missing.join(' and ') } : null;
}
async function remoteFailure(top) {
  if (process.env.RELAY_START_CHECK_REMOTE === '0') return null;
  const remotes = (await git(top, ['remote']).catch(() => '')).split('\n').filter(Boolean);
  if (!remotes.length) return null;
  const remote = remotes.includes('origin') ? 'origin' : remotes[0];
  try {
    await git(top, ['ls-remote', '--heads', remote], { timeout: ASK_MS, env: await batchSsh(top, process.env) });
    return null;
  } catch (e) {
    return { check: 'remote', why: 'git ls-remote ' + remote + ' failed: ' + e.message };
  }
}

async function gate(channel, folder, now = Date.now()) {
  const top = path.resolve(folder), key = channel + '|' + top;
  const have = recent.get(key);
  if (have && now - have.at < KEEP_MS) return have.answer;
  const failed = (await Promise.all([identityFailure(top), remoteFailure(top)])).filter(Boolean);
  const repo = path.basename(top);
  const plan = planOf({ now, repo, failed, track: (kept[channel] || {})[top] || null });
  (kept[channel] = kept[channel] || {})[top] = plan.track;
  (shown[channel] = shown[channel] || {})[top] = plan.items;
  if (!plan.items.length) delete shown[channel][top];
  for (const j of plan.jams) {
    try { jams.record(channel, { kind: 'other', by: BY, since: new Date(j.since).toISOString(), fix: j.fix }); } catch (e) { console.error('Could not log the start check jam: ' + e.message); }
  }
  const answer = plan.ok ? { ok: true, idle: '' } : { ok: false, idle: idleOf(plan.items) };
  if (plan.ok) recent.set(key, { at: now, answer }); else recent.delete(key);
  return answer;
}

const needsOf = (channel) => Object.values(shown[channel] || {}).flat().map(({ id, line }) => ({ id, kind: 'start-check', line }));

export { gate, needsOf };
