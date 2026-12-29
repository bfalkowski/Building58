// Is this session alive? One answer, from all the relay sees of it together: what its hooks last said
// (t.state, t.lastActAt), when it last printed (t.lastOutAt, which comes from the session host through
// relay/host-link.ts), whether its process ended (t.exited, t.stopped), and whether relay/delivery.ts
// found that it did not start on what it was told (t.stuck). The Floor (relay/floor.ts, relay/desk.ts),
// Autopilot's stall check (relay/autopilot.ts), the COO's stall count (relay/coo.ts) and huddles
// (relay/huddles.ts) ask this, and none of them reads hooks for it. Plain, so the tests can run it on its own.
//
//   livenessOf(t, now, stallMs) -> { state, since, cause }
//
//   gone     its process ended, or it was stopped and is ending
//   waiting  hooks say it waits on the person. Not stuck however long: the question is theirs.
//   idle     hooks say its turn ended
//   job      hooks say its turn ended, but a command it started still runs, such as npm test in the
//            background (relay/jobs.ts, which the session host runs), or a subagent it started is still open
//            (relay/subagents.ts). Busy, not idle: Autopilot does not count it as stalled, Update waits for
//            it, and it is not safe to stop. A job with no CPU and no new output for 30 minutes is stuck,
//            and does not count: the session is idle (stuckJobsOf).
//   working  in a turn, and a hook came within the stall time, or a subagent is open
//   quiet    in a turn, no hook for the stall time, but it printed within it
//   stuck    in a turn, with no hook and no output for the stall time (cause 'silent'), or out of a turn,
//            told something by the relay and no turn began after it (cause 'told', relay/delivery.ts)
//
// Subagents: a session that hands its work to subagents goes quiet in its own transcript while they run.
// The relay keeps each open subagent by agent_id, from SubagentStart to SubagentStop (relay/subagents.ts),
// and one counts as busy the way a running job does: in a turn, the session stays working however long its
// own hooks are silent, so it is never quiet or stuck; out of a turn, it is job. Only SubagentStop closes
// one, so a background Agent call, whose PostToolUse comes when it starts, stays open. A subagent that sent
// no hook and whose transcript did not grow for the subagent silence time (subagentSilentMinutes, 30 by
// default) no longer counts, so a lost SubagentStop cannot keep a session busy for ever.
//
// A session that repeats one failing call is busy, so this says working. That is the stuck kind spinning, which relay/spin-watch.ts
// raises (relay/stuck.ts): the same call failed 3 times in a row, or got the same result 4 times in a row. Liveness does not change for it.
//
// Only a hook is progress. Claude Code's spinner and its timer keep printing while it thinks, and while a
// long command runs, so output says only that the process is alive and drawing. Output never makes a
// session working: it only keeps a session whose hooks went silent from being called stuck. That session
// is quiet: it may be thinking, running a long command, or sending hooks that no longer reach the relay,
// and the relay cannot tell which. Nothing acts on quiet by itself. The Floor shows it, and the COO lists it.
//
// since: when the state began, as far as the relay can tell. For quiet and job, the last hook. For stuck, when the
// last hook or output came, whichever was later, or when it was told. null for gone.
// delivery's stuck stays decided in relay/delivery.ts, which watches a note it typed and tries once more.
// This module only reports it, so there is one place to ask.
import * as config from './config.ts';
import * as subagents from './subagents.ts';
const STALL = () => config.get('stallMinutes') * 60 * 1000;

let jobsSource: Function = () => null;
const useJobs = (fn) => { jobsSource = fn; };
const jobsOf = (t) => (!t ? null : t.jobs !== undefined ? t.jobs : jobsSource(t.id));

const stuckJobsOf = (t) => ((jobsOf(t) || {}).stuck || []);
const liveCommands = (t) => Math.max(0, ((jobsOf(t) || {}).count || 0) - stuckJobsOf(t).length);
const liveJobs = (t, now = Date.now()) => liveCommands(t) + subagents.liveCount(t, now);

function livenessOf(t, now, stallMs?) {
  const at = (state, since, cause?) => ({ state, since: since == null ? null : since, cause: cause || null });
  if (!t || t.exited || t.stopped) return at('gone', null);
  const stall = stallMs === undefined ? STALL() : stallMs;
  const hookAt = t.lastActAt || 0, outAt = t.lastOutAt || 0;
  if (t.state === 'waiting') return at('waiting', t.waitingAt || hookAt);
  if (t.state !== 'working') {
    if (t.stuck) return at('stuck', t.stuck.at, 'told');
    return liveJobs(t, now) > 0 ? at('job', hookAt) : at('idle', hookAt);
  }
  if (now - hookAt < stall || subagents.liveCount(t, now) > 0) return at('working', hookAt);
  if (now - outAt < stall) return at('quiet', hookAt);
  return at('stuck', Math.max(hookAt, outAt), 'silent');
}

const quietMin = (since, now) => Math.max(0, Math.floor((now - since) / 60000));
const stuckJobWords = (job, now) => 'stuck job: ' + (String(job.command || '').replace(/\s+/g, ' ').trim().slice(0, 120) || 'a command') + ', quiet for ' + quietMin(job.since, now) + ' min';

function jobWords(t) {
  const commands = liveCommands(t), helpers = subagents.liveCount(t, Date.now());
  const parts = [];
  if (commands) parts.push(commands > 1 ? commands + ' commands it started still run' : 'a command it started still runs');
  if (helpers) parts.push(helpers > 1 ? helpers + ' subagents it started still run' : 'a subagent it started still runs');
  return parts.join(', and ') || 'a command it started still runs';
}

export { livenessOf, jobsOf, stuckJobsOf, jobWords, stuckJobWords, useJobs, STALL };
