// When an update that waits for a quiet moment restarts the relay (relay/update.ts does the work). Plain
// functions with no side effects, so the tests give each decision a fake clock and a fake room.
//
//   forceAt(waitSince, waitLimitMs, lastForcedAt, forcedEveryMs) -> the time a busy room is restarted anyway:
//     the limit after the wait began, and never sooner than the batch gap after the last forced restart.
//   tick({ now, busy, waitSince, waitLimitMs, lastForcedAt, forcedEveryMs, forcing, toolOpen, toolWaitMs })
//     -> { act: 'restart', forced } when no session is busy, or the time has come and no tool call holds it
//        { act: 'restart', forced: true, forcing } past the time, once a tool call has held it for toolWaitMs
//        { act: 'wait', forcing? } otherwise. forcing is when the time came and the tool wait began (0 before).
const forceAt = (waitSince, waitLimitMs, lastForcedAt, forcedEveryMs) => Math.max(waitSince + waitLimitMs, lastForcedAt ? lastForcedAt + forcedEveryMs : 0);

function tick(s) {
  if (!s.busy) return { act: 'restart', forced: false };
  if (s.now < forceAt(s.waitSince, s.waitLimitMs, s.lastForcedAt, s.forcedEveryMs)) return { act: 'wait' };
  const forcing = s.forcing || s.now;
  if (s.toolOpen && s.now - forcing < s.toolWaitMs) return { act: 'wait', forcing };
  return { act: 'restart', forced: true, forcing };
}

export { forceAt, tick };
