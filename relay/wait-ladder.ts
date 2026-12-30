// The ladder of every wait on a session (ticket 1942, epic 1931, Ladder 4). Work that waits on the PM, the Lead, the
// manager or a reviewer has an owner, a reason and a limit, and when the limit passes it moves one step up, never
// waits in silence:
//   wait            inside the limit: nothing runs, the session may still answer.
//   ask-session     the limit passed: ask a fresh session once (askedAt is then set by the caller).
//   relay-default   the fresh session had its time (ASK_MS) and did not answer: the relay does its safe default.
//   person          there is no safe default, or it ran: one push message to the person, then a reminder every REMIND_MS.
//   done            the wait was answered, so no step runs.
// WAITS is the table: id, who is waited on, why, the limit (a function of the room's limits, so a setting moves it),
// whether a fresh session is asked, and the safe default, or null when only the person can decide.
// stepOf is a pure function: it reads the facts it is handed and a time, no clock and no reads, so a test moves time
// by hand (relay/test/fake-clock.ts). ASK_MS can be set with RELAY_ASK_LIMIT_MS, and the red-idle limit with RELAY_RED_IDLE_LIMIT_MS (for a test relay). The proposal row runs: sweepProposals in
// relay/tickets.ts calls stepOf on each tick of Autopilot. Every other row runs too (ticket 2007, Ladder 4 part 2): pm-check in relay/pm-check.ts (the limit is the setting pmCheckMinutes), round-gate in relay/round-gate.ts (a finding's time and the chase of a silent Lead), lead-stuck in relay/needs-you-plan.ts (the Lead's turn before Needs you, the setting leadWaitMinutes), review in relay/review-wait-plan.ts, and manager-sign in relay/manager-watch.ts (a sign the manager has not explained: one more wake, then a flag on its Needs you item). limits.askMs sets the fresh session's time for one caller, as the gate does with its own minutes.
// The red-idle row (ticket 2084, part 2) runs: the mechanic's red-idle row (relay/rule-table.ts) asks stepOf when the newest commit has been red and its Dev idle since, and the PR goes to the person at the limit. It asks no session and has no default: the Dev was already told and the rerun already ran (2084).
// The PM check and the review skip the ask on purpose: the PM check already ends at its own limit with no PM, and a review
// that never posts is replaced by a new reviewer, so asking the same seat again adds a wait.
// See relay/test/wait-ladder.test.ts.
const MIN = 60 * 1000;
const ASK_MS = Number(process.env.RELAY_ASK_LIMIT_MS) > 0 ? Number(process.env.RELAY_ASK_LIMIT_MS) : 10 * MIN;
const REMIND_MS = 60 * MIN;

const WAITS = [
  { id: 'pm-check', on: 'pm', why: 'the PM checks a ticket before it starts', limit: (l) => l.pmCheckMs, ask: false, fallback: 'start-without-check' },
  { id: 'proposal', on: 'pm', why: 'the PM decides a proposal a Dev filed', limit: (l) => l.proposalMs, ask: true, fallback: 'file-in-triage' },
  { id: 'round-gate', on: 'lead-or-pm', why: 'the Lead or the PM decides a finding from round 3', limit: (l) => l.gateMs, ask: true, fallback: 'follow-up-if-not-blocking' },
  { id: 'lead-stuck', on: 'lead', why: 'the Lead acts on a stuck item', limit: (l) => l.leadMs, ask: true, fallback: null },
  { id: 'review', on: 'reviewer', why: 'a reviewer posts the review of a PR', limit: (l) => l.reviewMs, ask: false, fallback: 'start-new-reviewer' },
  { id: 'red-idle', on: 'dev', why: 'the Dev of a PR with a red pipeline is idle', limit: (l) => l.redIdleMs, ask: false, fallback: null },
  { id: 'manager-sign', on: 'manager', why: 'the manager acts on a sign it raised', limit: (l) => l.managerMs, ask: true, fallback: null },
];

const LIMITS = { pmCheckMs: 10 * MIN, proposalMs: 30 * MIN, gateMs: 10 * MIN, leadMs: 30 * MIN, reviewMs: 10 * MIN, managerMs: 60 * MIN, askMs: ASK_MS, redIdleMs: Number(process.env.RELAY_RED_IDLE_LIMIT_MS) > 0 ? Number(process.env.RELAY_RED_IDLE_LIMIT_MS) : 30 * MIN };
const rowOf = (id) => WAITS.find((w) => w.id === id) || null;

function stepOf(wait, f, limits: Partial<typeof LIMITS> = LIMITS) {
  const row = typeof wait === 'string' ? rowOf(wait) : wait;
  if (!row) return { step: 'none', why: 'no such wait' };
  if (f.answered) return { step: 'done' };
  const lims = Object.assign({}, LIMITS, limits), askMs = lims.askMs;
  const now = f.now, since = f.since, limit = row.limit(lims);
  if (now - since < limit) return { step: 'wait', dueAt: since + limit };
  if (row.ask && !f.askedAt) return { step: 'ask-session', on: row.on, once: true };
  const askBase = row.ask ? f.askedAt : since + limit;
  if (row.fallback && !f.defaultAt && now - askBase >= (row.ask ? askMs : 0)) return { step: 'relay-default', action: row.fallback };
  if (row.fallback && !f.defaultAt) return { step: 'wait', dueAt: askBase + askMs };
  const from = f.defaultAt || askBase;
  if (!row.fallback && row.ask && now - askBase < ASK_MS) return { step: 'wait', dueAt: askBase + askMs };
  const pushedAt = f.pushedAt || 0;
  if (!pushedAt) return { step: 'person', push: true, since: from };
  if (now - (f.remindedAt || pushedAt) >= REMIND_MS) return { step: 'person', push: false, remind: true, since: from };
  return { step: 'wait', dueAt: (f.remindedAt || pushedAt) + REMIND_MS };
}

export { WAITS, LIMITS, ASK_MS, REMIND_MS, rowOf, stepOf };
