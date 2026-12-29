// The words of a Pause, written once (1629). The relay (relay/pause.ts: the reason in GET /pause, the Lead's idle line, the
// console line) and the room page (office/pause.js: the banner and the Pause choice) both read them here, so the two never differ.
// It is a plain script, like the other files in shared/: it sets globalThis.PauseReason.
//
//   PauseReason.of(p, when)   p is { why, since, until, reason } with since and until as milliseconds (until may be null or 0),
//                             reason a manager's one line; when(ms, since) says a time in the caller's clock, and it never says
//                             a time without naming its clock when the caller is the relay (relay/pause-plan.ts whenUtc)
(function () {
function of(p, when) {
  if (p.why === 'sign-in') return 'Paused because Claude rejected the room\'s sign-in at ' + when(p.since, p.since) + '. Run claude setup-token, put the new token in .env, restart the room, then resume.';
  if (p.why === 'usage-limit') return 'Paused because Claude\'s usage limit was reached at ' + when(p.since, p.since) + (p.until ? '. It resumes by itself at ' + when(p.until, p.since) : '') + '.';
  if (p.why === 'manager') return 'Paused by the manager at ' + when(p.since, p.since) + ': ' + String(p.reason || '').replace(/[.\s]+$/, '') + '. It stays paused until the person resumes.';
  return 'Paused by the person at ' + when(p.since, p.since) + (p.until ? ', until ' + when(p.until, p.since) : ', until they resume') + '.';
}
globalThis.PauseReason = { of };
})();
