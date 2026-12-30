// The PM's check of a ticket before Autopilot starts it. Autopilot asks
// consult() on each look at the ticket it would start next. The first ask saves the check brief for the
// newest running PM through relay/delivery.ts, so it is typed only when the PM is idle. Before that, it reads the
// advice the PM already saved on the ticket. An answer is kept until it is used or the ticket is edited or moved,
// whichever ticket Autopilot looks at, and a ticket with an answer is never checked again. Each later ask says
// to wait, until the PM answers with ticket.ts advise (relay/tickets.ts calls answered), or until
// pmCheckMinutes pass, or the PM goes. The check never blocks the room: with no PM, no answer in time, or
// PM trust at Off, the answer is go, and the line in `said` tells why. A check is also charged to its ticket: the
// PM transcript's token totals are read when the check is asked and when it is answered, and the difference goes
// to relay/metrics.ts noteCheck as a `pm-check` row. A check that times out or whose PM goes is not charged.
// Before the PM is asked, the relay checks two things itself (relay/pm-check-code.ts reads, relay/pm-check-plan.ts decides): is the
// ticket done on main, and is it a duplicate. A clear answer comes back as { hold }, which Autopilot carries out through
// relay/tickets.ts holdByRelay with no PM turn (heldByCode counts it as answered by code, and holdFailed sends the ticket to
// the PM when the hold was refused). Otherwise what the relay searched goes into the brief (code), and the PM is counted as asked.
// Each answer the PM gives is kept as a verdict for the PM card on Metrics (notePm in relay/metrics.ts): one checked, plus moved for "first", held for a proposal or a block, closed or merged when the relay carried it out. Hours saved has no source, so it is not kept.
// A check the PM did not answer in time is counted as unanswered, and Metrics shows them a day.
// After two in a row the PM is silent. The relay then tests that the PM's terminal takes input (notSafeToType in relay/terminal.ts).
// It stops a PM that does not, and relay/pm-seat.ts starts it fresh. It does this once, when the second check goes unanswered.
// While the PM is silent a new check is still saved for it, but the answer is go at once, with no wait.
// Any answer from the PM ends the silence.
// The limit is the pm-check row of relay/wait-ladder.ts (ticket 2007): past it the step is its default, start without the check, and no session is asked.
// A ticket the PM is asked to check has a row in the work table (relay/waits.ts, kind pm-check, owner the PM, look again at the limit), written when it is asked and dropped when the ask ends. The asks live in memory, so a restart drops the rows too.
import * as hooks from './hooks.ts';
import * as lessonsModule from './lessons.ts';
import { githubOf } from './github-repo.ts';
import * as waits from './waits.ts';
import { stepOf } from './wait-ladder.ts';
import * as history from './ticket-history.ts';
import { checkBrief } from './pm-check-brief.ts';
import * as config from './config.ts';
import * as terminal from './terminal.ts';
import { DEAD } from './round-gate.ts';
import * as delivery from './delivery.ts';
import * as trust from './pm-trust.ts';
import * as prs from './pm-check-prs.ts';
import * as code from './pm-check-code.ts';
import * as codePlan from './pm-check-plan.ts';
import * as skills from './skills.ts';
import * as autopilotModule from './autopilot.ts';
import * as seatSteps from './seat-steps.ts';
import * as metrics from './metrics.ts';
import * as metricsPlan from './metrics-plan.ts';
import { oneLine } from './clean.ts';
import path from 'path';
const CLI = path.join(import.meta.dirname, 'ticket.ts');

const MAX_CHAIN = 3;
const HOLDING = ['not-needed', 'duplicate', 'part-of'];
const SILENT_AFTER = 2;
const misses = new Map<string, number>();
const asked = new Map<any, any>();
const chains = new Map<any, any>();
const preferred = new Map<any, any>();
const redirected = new Map<any, any>();
const held = new Map<any, any>();
const codeFacts = new Map<any, any>();
const codeSkipped = new Set<any>();
const CODE_LIMIT_MS = 60 * 1000;
const keyOf = (channel, id) => channel + '/' + id;
const deliveryKey = (id) => 'pm-check ' + id;
const limitMs = () => config.get('pmCheckMinutes') * 60 * 1000;
const overAt = (askedAt, now) => stepOf('pm-check', { since: askedAt, now }, { pmCheckMs: limitMs() }).step === 'relay-default';
const minutes = () => Math.max(1, Math.round(config.get('pmCheckMinutes') * 10) / 10);

function seat(channel) {
  const rank = (t) => (t.standing ? 1 : 0);
  return terminal.all(channel).filter((t) => t.role === 'pm' && !t.exited && !t.stopped).sort((a, b) => rank(b) - rank(a) || String(b.startedAt).localeCompare(String(a.startedAt)))[0] || null;
}
const sink = { note: (...args: any[]) => (metrics.noteCheck as any)(...args) };
function onCheckSpend(fn) { sink.note = fn || ((...args: any[]) => (metrics.noteCheck as any)(...args)); }
const tally = { note: (who: string) => (metrics.noteCheckBy as any)(who) };
function onTally(fn) { tally.note = fn || ((who: string) => (metrics.noteCheckBy as any)(who)); }
const verdicts = { note: (channel: string, v: any) => (metrics.notePm as any)(channel, v) };
function onVerdict(fn?) { verdicts.note = fn ? (channel, v) => fn(v) : (channel, v) => (metrics.notePm as any)(channel, v); }
const CARRIED = { 'not-needed': 'closed', duplicate: 'merged', 'part-of': 'merged' };
function verdictOf(answer, did) {
  const v = { checked: 1, held: 0, closed: 0, merged: 0, moved: answer.answer === 'first' ? 1 : 0 };
  if (did === 'proposed' || did === 'blocked') v.held = 1;
  if (did === 'carried out' && CARRIED[answer.answer]) v[CARRIED[answer.answer]] = 1;
  return v;
}
function totals(pm) {
  const file = pm && pm.sessionId && seatSteps.fileOf(pm.cwd, pm.sessionId, process.env.CLAUDE_CONFIG_DIR);
  if (!file) return null;
  const got = seatSteps.read(file, { steps: false });
  return got.found ? { session: pm.sessionId, cwd: pm.cwd, tokens: got.tokens, models: got.byModel } : null;
}
function charge(id, base) {
  const now = totals({ sessionId: base.session, cwd: base.cwd });
  if (!now) return;
  const span = metricsPlan.spanOf(base, now);
  sink.note(id, base.session + ':check:' + id, Date.now(), span.tokens, span.models);
}
const silent = (channel) => (misses.get(channel) || 0) >= SILENT_AFTER;
function missed(channel, pm): string {
  misses.set(channel, (misses.get(channel) || 0) + 1);
  tally.note('unanswered');
  if (!silent(channel) || !pm) return '';
  const problem = terminal.notSafeToType(pm);
  if (!problem || !DEAD.includes(problem)) return ' Its terminal is not dead (' + (problem || 'ready') + ').';
  terminal.stop(pm);
  return ' Its terminal did not take input (' + problem + '), so it is brought back fresh.';
}
const give = (channel, id) => {
  asked.delete(keyOf(channel, id));
  waits.release(channel, 'pm-check', id);
  delivery.drop(channel, deliveryKey(id));
  if (preferred.get(channel) === id) preferred.delete(channel);
};
type Answer = { go?: boolean; first?: any; said?: any; wait?: string; hold?: any };
const GO = (said?): Answer => ({ go: true, said: said || null });

const MAX_HISTORY = 12;
function historyLine(channel, ticket) {
  const list = history.view(channel, ticket, null).history.slice(-MAX_HISTORY);
  return list.map((e) => oneLine((e.at || '').slice(0, 10) + ' ' + e.stage + (e.by ? ' by ' + e.by : '') + (e.to ? ' to ' + e.to : '') + (e.answer ? ' ' + e.answer : '') + (e.why ? ' (' + e.why + ')' : ''), 160)).join('; ') || null;
}

function codeCheck(channel, ticket, all, rung): Answer | null {
  const key = keyOf(channel, ticket.id);
  code.look(ticket);
  const got = code.facts(ticket, Date.now(), CODE_LIMIT_MS);
  if (!got) return { wait: 'Checking ' + ticket.id + ' against main, the merged pull requests and the Board before the PM sees it.' };
  const decision = codePlan.plan({ ticket, rung: codeSkipped.has(key) ? 0 : rung, merged: got.merged, log: got.log, tickets: all, settled: history.answeredOf(channel, ticket), now: Date.now() });
  if (decision.do === 'hold') return { hold: decision };
  codeFacts.set(key, decision.facts);
  return null;
}

function consult(channel, ticket, all): Answer {
  const rung = trust.level();
  if (rung < trust.ADVISE) {
    for (const other of [...asked.keys()]) if (other.startsWith(channel + '/')) give(channel, other.slice(channel.length + 1));
    return GO();
  }
  prs.refresh();
  const id = ticket.id, key = keyOf(channel, id);
  for (const [other, q] of [...asked]) if (other.startsWith(channel + '/') && other !== key && !q.answer) give(channel, other.slice(channel.length + 1));
  let p = asked.get(key);
  if (p && p.answer && history.changedSince(channel, ticket, p.answeredAt)) { give(channel, id); p = undefined; }
  if (!p || !p.answer) {
    const saved = history.advice(channel, ticket);
    if (saved && !(saved.answer === 'first' && saved.at <= (redirected.get(key) || '')) && !saved.proposed && !(rung >= trust.HOLD && saved.rung >= trust.HOLD && HOLDING.includes(saved.answer))) {
      give(channel, id);
      return decide(channel, id, saved, rung, all);
    }
  }
  if (!p) {
    const checked = codeCheck(channel, ticket, all, rung);
    if (checked) return checked;
  }
  const pm = seat(channel);
  if (p && p.answer) {
    give(channel, id);
    return decide(channel, id, p.answer, rung, all);
  }
  if (!pm) {
    if (p) give(channel, id);
    return GO('No PM is running, so nobody checked ' + id + ' before it started.');
  }
  if (!p && prs.pending()) return { wait: 'Reading the pull requests before the PM checks ' + id + '.' };
  if (!p) {
    p = { askedAt: Date.now(), answer: null, base: totals(pm) };
    asked.set(key, p);
    waits.hold(channel, { kind: 'pm-check', id }, 'asked', 'pm-check', 'The PM is asked to check ' + id + ' before it starts, and the ticket does not start until it answers or the limit passes.', { at: p.askedAt, lookAt: p.askedAt + limitMs() });
    delivery.save(channel, { key: deliveryKey(id), terminal: pm.id, sessionId: pm.sessionId, text: skills.startWith(skills.start('pm'), checkBrief({ ticket, all, rung, cli: CLI, minutes: minutes(), prs: prs.lines(), history: historyLine(channel, ticket), code: codeFacts.get(key) || null, lessons: lessonsModule.blockFor('pm', pm, { repo: githubOf(ticket.repo), title: ticket.title, text: ticket.body }) })), expiresAt: p.askedAt + limitMs() });
    tally.note('pm');
  }
  const left = p.askedAt + limitMs() - Date.now();
  if (overAt(p.askedAt, Date.now())) {
    give(channel, id);
    const step = silent(channel) ? '' : missed(channel, pm);
    return GO('The PM did not answer the check of ' + id + ' within ' + minutes() + ' ' + (minutes() === 1 ? 'minute' : 'minutes') + ', so it started without it.' + step);
  }
  if (silent(channel)) {
    asked.delete(key);
    waits.release(channel, 'pm-check', id);
    return GO('The PM has not answered the last ' + misses.get(channel) + ' checks, so ' + id + ' does not wait for it.');
  }
  return { wait: 'Waiting for the PM to check ' + id + ' before it starts: it gives up in ' + Math.ceil(left / 60000) + ' min.' };
}

function decide(channel, id, answer, rung, all): Answer {
  if (answer.answer === 'first') redirected.set(keyOf(channel, id), new Date().toISOString());
  const chain = chains.get(channel) || [];
  if (answer.answer === 'first' && rung >= trust.HOLD) {
    const other = all.find((t) => t.id === answer.of);
    if (!other || other.status !== 'ready' || chain.includes(other.id) || chain.length >= MAX_CHAIN) {
      chains.delete(channel);
      return GO('The PM says ' + answer.of + ' goes first, but it cannot be checked next here, so ' + id + ' started.');
    }
    chains.set(channel, chain.concat(id));
    preferred.set(channel, other.id);
    return { first: other.id, said: 'The PM says ' + other.id + ' goes before ' + id + ': ' + answer.why + ' Autopilot checks ' + other.id + ' next.' };
  }
  chains.delete(channel);
  return GO();
}

const WORDS = { 'not-needed': 'not needed', duplicate: 'a duplicate', 'part-of': 'part of another ticket', later: 'not startable until the ticket named is done' };
function answered(channel, id, answer, did) {
  misses.delete(channel);
  verdicts.note(channel, verdictOf(answer, did));
  const p = asked.get(keyOf(channel, id));
  if (p && p.base) { charge(id, p.base); p.base = null; }
  if (did === 'advised') {
    const kept = p || { askedAt: Date.now(), answer: null };
    kept.answer = answer;
    kept.answeredAt = new Date().toISOString();
    asked.set(keyOf(channel, id), kept);
    return;
  }
  if (p) give(channel, id);
  chains.delete(channel);
  const said = 'The PM says ' + id + ' is ' + WORDS[answer.answer] + (answer.of ? ' (' + answer.of + ')' : '') + ': ' + answer.why + ' ' + (did === 'proposed' ? 'It does not start. A proposal waits for the person.' : 'The relay carried it out.');
  (held.get(channel) || held.set(channel, []).get(channel)).push(said);
}
const heldByCode = (channel, id) => { codeFacts.delete(keyOf(channel, id)); codeSkipped.delete(keyOf(channel, id)); tally.note('code'); };
const holdFailed = (channel, id) => { codeSkipped.add(keyOf(channel, id)); };
const takeHeld = (channel) => { const said = held.get(channel) || []; held.delete(channel); return said; };
const prefer = (channel) => preferred.get(channel) || null;
const clearPrefer = (channel) => { preferred.delete(channel); };
const waiting = (channel) => [...asked].some(([k, p]) => k.startsWith(channel + '/') && (p.answer ? autopilotModule.isOn(channel) && Date.now() - Date.parse(p.answeredAt) < limitMs() : !overAt(p.askedAt, Date.now())));
const forget = () => { for (const k of asked.keys()) { const at = String(k).indexOf('/'); waits.release(String(k).slice(0, at), 'pm-check', String(k).slice(at + 1)); } codeFacts.clear(); codeSkipped.clear(); misses.clear(); asked.clear(); chains.clear(); preferred.clear(); held.clear(); redirected.clear(); prs.forget(); };

for (const r of waits.list()) if (r.item.kind === 'pm-check') waits.release(r.channel, 'pm-check', r.item.id);
hooks.refreshHolds((t) => t.role === 'pm' && waiting(t.channel));

export { onCheckSpend, onTally, onVerdict, heldByCode, holdFailed, consult, answered, takeHeld, silent, prefer, clearPrefer, waiting, seat, forget };
