// A session that has sent no hook since it started, for a set time, is stuck before its first turn. Needs you shows it
// (relay/needs-you-plan.ts, kind stuck) and Update names it as a session it waits on (relay/update.ts). Both read the
// same event, the session's first hook (t.hooked), never a fixed sleep.
//
//   noFirstHook(t, now) -> true while a running session has no hook and started FIRST_HOOK_MS ago or more
//   FIRST_HOOK_MS -> the set time, 5 minutes (RELAY_FIRST_HOOK_MS sets it for a test)
//   Tests: relay/test/first-hook.test.ts, relay/test/needs-you-plan.test.ts

const FIRST_HOOK_MS = Number(process.env.RELAY_FIRST_HOOK_MS) >= 1 ? Number(process.env.RELAY_FIRST_HOOK_MS) : 5 * 60 * 1000;

function noFirstHook(t, now) {
  if (!t || t.exited || t.hooked) return false;
  const started = Date.parse(t.startedAt);
  return Number.isFinite(started) && now - started >= FIRST_HOOK_MS;
}

export { FIRST_HOOK_MS, noFirstHook };
