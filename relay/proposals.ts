// The proposal list: what a session (a Dev, a reviewer, the Lead) wants filed as a ticket, kept in the relay's state
// folder (proposals.json, or RELAY_PROPOSALS_FILE), not in the PM's memory. ticket.ts create from such a session
// adds a proposal, P1, P2 and so on, and files nothing. The PM decides each one through POST /proposals/{id}: it files it,
// adds it as a note on a ticket, or drops it, always with a reason, and the relay tells the proposing session.
// A proposal waits until the PM decides, across a restart of the relay or of the PM, because the file holds it.
// A decided proposal stays in the file (the newest KEPT_DECIDED), with its outcome (filed-ready, filed-triage, noted
// or dropped), its reason, the ticket it became or went to, and its source (the proposer's role), for the counts that
// Metrics will show. RELAY_PROPOSALS=0 turns proposing off, so a session files as before: the relay tests set it, and
// the proposal tests turn it on. A proposal that waits has a row in the work table (relay/waits.ts, kind proposal, owner the PM, look again after RELAY_PROPOSAL_LIMIT_MS), written when it is added and dropped when it is decided. See relay/test/proposals.test.ts.
import * as state from './state.ts';
import { claim } from './lockfile.ts';
import * as files from './store.ts';
import * as waits from './waits.ts';

const FILE = state.file('proposals.json', 'RELAY_PROPOSALS_FILE');
const KEPT_DECIDED = 200;
const MAX_WAITING = 50;
const OUTCOMES = ['filed-ready', 'filed-triage', 'noted', 'dropped'];
const enabled = () => process.env.RELAY_PROPOSALS !== '0';

const ownsFile = claim(FILE);
let store = {};
const limitOf = () => (Number(process.env.RELAY_PROPOSAL_LIMIT_MS) > 0 ? Number(process.env.RELAY_PROPOSAL_LIMIT_MS) : 30 * 60 * 1000);
const rowOf = (p) => ({ id: p.id, state: 'waiting', code: 'proposal-wait', reason: 'The PM has not decided ' + p.id + ' "' + String(p.title).slice(0, 80) + '" yet.', at: p.at, lookAt: p.at + limitOf() });
if (ownsFile) store = files.load(FILE, {}, files.isRecordOfLists);
for (const channel of Object.keys(store)) waits.reconcileKind(channel, 'proposal', store[channel].filter((p) => !p.decided).map(rowOf));
function persist() {
  if (!ownsFile) return;
  try { files.save(FILE, store); } catch (e) { console.error('Could not save the proposals to ' + FILE + ': ' + e.message); }
}
const listOf = (channel) => store[channel] || (store[channel] = []);
const numberOf = (p) => Number(String(p.id).slice(1));

const waiting = (channel) => listOf(channel).filter((p) => !p.decided);
const get = (channel, id) => listOf(channel).find((p) => p.id === id) || null;
const decidedOf = (channel) => listOf(channel).filter((p) => p.decided);

function add(channel, fields) {
  const mine = listOf(channel);
  const same = mine.find((p) => !p.decided && p.terminal === fields.terminal && p.title.toLowerCase() === fields.title.toLowerCase());
  if (same) return { proposal: same, again: true };
  if (waiting(channel).length >= MAX_WAITING) return { full: MAX_WAITING };
  const proposal = Object.assign({}, fields, { id: 'P' + (Math.max(0, ...mine.map(numberOf)) + 1), at: Date.now(), decided: null });
  mine.push(proposal);
  const w = rowOf(proposal);
  waits.hold(channel, { kind: 'proposal', id: proposal.id }, w.state, w.code, w.reason, { at: w.at, lookAt: w.lookAt });
  persist();
  return { proposal };
}

function decide(channel, id, { outcome, why, ticket }: { outcome: string; why: string; ticket?: string }) {
  const p = get(channel, id);
  if (!p || p.decided || !OUTCOMES.includes(outcome)) return null;
  p.decided = { outcome, why, ticket: ticket || null, at: Date.now() };
  waits.release(channel, 'proposal', p.id);
  const done = decidedOf(channel);
  if (done.length > KEPT_DECIDED) store[channel] = listOf(channel).filter((x) => !x.decided || done.indexOf(x) >= done.length - KEPT_DECIDED);
  persist();
  return p;
}

function mark(channel, id, fields) {
  const p = get(channel, id);
  if (!p || p.decided) return null;
  Object.assign(p, fields);
  persist();
  return p;
}
const channels = () => Object.keys(store);

const view = (p) => ({ id: p.id, title: p.title, body: p.text, priority: p.priority, kind: p.kind || null, labels: p.labels || [], blockedBy: p.blockedBy || [], by: p.by, source: p.source, fromPr: p.fromPr || null, at: new Date(p.at).toISOString(), decided: p.decided ? { outcome: p.decided.outcome, why: p.decided.why, ticket: p.decided.ticket, at: new Date(p.decided.at).toISOString() } : null });

export { enabled, add, get, waiting, decidedOf, decide, mark, channels, view, OUTCOMES, MAX_WAITING };
