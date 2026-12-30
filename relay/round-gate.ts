// The gate from round 3 on: who decides each finding, and what a PR owes once they have. Autopilot keeps the gate
// on the posted verdict and applies gateOf (relay/autopilot.ts).
//
// findingsOf(body) reads a posted review: each finding that is blocking or fix now, with the id f1, f2 and so on in
// the order it appears, its tag (technical unless the line says functional) and whether the line says blocking.
// A finding marked follow-up is already a follow-up and is not asked.
// A technical finding goes to the Lead only. If the Lead has not answered a blocking one in GATE_MINUTES it is asked once more
// (chaseLead in relay/autopilot.ts). If it is still silent GATE_MINUTES after that, the relay tests the Lead's terminal
// The times come from the round-gate row of relay/wait-ladder.ts (ticket 2007): the limit is GATE_MINUTES, the repeat is its ask step, and the test is its default step.
// (terminal.notSafeToType, a state in DEAD means it takes no input) and brings the Lead back fresh (terminal.replaceLead). A terminal that takes input is tested again on each tick, and a paused room brings nobody back. RELAY_GATE_MINUTES sets GATE_MINUTES for tests.
import { oneLine } from './clean.ts';
import { parse } from './findings-plan.ts';
import { stepOf } from './wait-ladder.ts';

const GATE_FROM = 3, GATE_MINUTES = Number(process.env.RELAY_GATE_MINUTES) > 0 ? Number(process.env.RELAY_GATE_MINUTES) : 10;
const FIX = 'fix', FOLLOW = 'follow-up';
const limitsOf = () => ({ gateMs: GATE_MINUTES * 60000, askMs: GATE_MINUTES * 60000 });
const DEAD = ['no_hooks', 'no_prompt', 'menu', 'trust'];

const deciderOf = (finding) => (finding.tag === 'functional' ? 'pm' : 'lead');
const gated = (round) => round >= GATE_FROM;

function answerOf(finding, answers, askedAt, now) {
  const given = (answers || {})[finding.id];
  if (given === FIX || given === FOLLOW) return { answer: given, by: deciderOf(finding) };
  if (!finding.blocking && stepOf('round-gate', { since: askedAt, now }, limitsOf()).step !== 'wait') return { answer: FOLLOW, by: 'timeout' };
  return null;
}

function gateOf({ round, findings, answers, askedAt, now }) {
  if (!gated(round)) return { gated: false, open: [], fix: [], followUp: [], mergeReady: false };
  const open = [], fix = [], followUp = [];
  for (const f of findings || []) {
    const a = answerOf(f, answers, askedAt, now);
    if (!a) open.push({ id: f.id, to: deciderOf(f) });
    else if (a.answer === FIX) fix.push(f.id);
    else followUp.push(f.id);
  }
  return { gated: true, open, fix, followUp, mergeReady: !open.length && !fix.length };
}

function chaseStep(gate, open, now) {
  if (!open.some((o) => o.to === 'lead')) return null;
  const step = stepOf('round-gate', { since: gate.askedAt, now, askedAt: gate.repeatedAt }, limitsOf());
  if (step.step === 'ask-session') return 'repeat';
  return step.step === 'relay-default' && !gate.freshAt ? 'test' : null;
}

const gateOfVerdict = (v, now) => gateOf({ round: v.gate.round, findings: v.gate.findings, answers: v.gate.answers, askedAt: v.gate.askedAt, now });
function gatedVerdict(v, now) {
  if (!v || !v.gate || v.kind !== 'fix' || !v.posted) return v;
  const g = gateOfVerdict(v, now);
  if (g.mergeReady) return Object.assign({}, v, { kind: 'merge', gated: true });
  return g.open.length ? Object.assign({}, v, { gateOpen: g.open }) : v;
}

const findingsOf = (body) => parse(body).findings.filter((f) => f.weight === 'fix-now')
  .map((f, i) => ({ id: 'f' + (i + 1), tag: f.side === 'functional' ? 'functional' : 'technical', blocking: f.blocking, text: f.text }));

const askText = (cli, pr, f, round) => oneLine('Round ' + round + ' of PR ' + pr + ' asks you to decide one finding, ' + f.id + ' (' + f.tag + (f.blocking ? ', blocking' : '') + '): ' + f.text +
  ' Decide whether it is fixed in this PR or becomes a follow-up. Run bun ' + JSON.stringify(cli) + ' gate ' + pr + ' ' + f.id + ' fix, or bun ' + JSON.stringify(cli) + ' gate ' + pr + ' ' + f.id + ' follow-up. ' +
  (f.blocking ? 'It is blocking, so it stays open until you answer.' : 'With no answer in ' + GATE_MINUTES + ' minutes it becomes a follow-up.'), 900);

const fixText = (pr, fix, findings) => oneLine('The gate on PR ' + pr + ' is decided. Fix only ' + fix.map((id) => id + ' (' + (findings.find((f) => f.id === id) || {}).text + ')').join('; ') + ' in this PR. Every other finding of that review is a follow-up: leave it. Run the tests and push.', 1200);

export { gatedVerdict, gateOfVerdict, findingsOf, askText, fixText, gateOf, chaseStep, deciderOf, gated, GATE_FROM, GATE_MINUTES, FIX, FOLLOW, DEAD };
