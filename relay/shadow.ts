// Shadow mode: a rung of the trust ladder (article 5) earns its place on real work before it acts. SHADOW NEVER
// ACTS. It starts no ticket, moves no card, merges and closes no PR, sends no session a word and changes no
// setting but its own switches. It reads what the room already knows, records what a rung that is off would
// have done, and compares that with what the person did.
//
//   GET  /shadow                 { window, rungs: [{ rung, name, moves, on, active, since, built }], agreement: [...] }
//   POST /shadow                 { rung, on }  turns the shadow of one rung on or off
//
// Only the person turns a switch: a session's token gets 403 (relay/worker.ts), and so does a request that
// carries a token here. A switch is off by default and can be on only while its rung is off: turning it on
// while the rung is on answers 409 rung_on, and a switch that is on when the rung is turned on goes off at the
// next look, with a line in the log. Rungs 3 and 4 (the Lead) answer 409 not_built: the Lead's answers at its
// heartbeat come with ticket 1607, and until then no source decides for them. Rung 5 uses Autopilot's own plan
// (autopilot.wouldStart and autopilot.wouldMerge), which read and do nothing else. They are an approximation of
// Autopilot: they skip the PM check, the hold for work left out of the PR and the last fresh gh read, so the
// agreement is read as "close to Autopilot", not "exactly Autopilot".
//
// Each look (every Check every of Autopilot) for each channel with a switch on, for each active rung:
//   1. record a decision for the ticket the rung would start next and each PR it would merge, once for each
//      ticket or PR while no case settles it;
//   2. settle the person's acts since the switch was turned on: a task the person started from a ticket, a PR
//      that merged, a PR that was closed (relay/shadow-plan.ts has the rules: match, miss or wrong);
//   3. settle a decision the person did not act on within Shadow window (shadowMinutes) as a wrong move.
//
// The records are JSON lines in shadow.jsonl in the state folder (RELAY_SHADOW_FILE): ids, words from fixed
// lists and times, never a ticket's or a PR's words. A restart reads them again, so the cases stay. The
// switches are in shadow.json (RELAY_SHADOW_SWITCHES_FILE). A line that cannot be written is not kept in memory
// either, so the next look tries again.
//
//   handle(req, res, channel, rest, ctx)   the two routes
//   view(channel)                          what GET /shadow answers
//   recordsOf()                            every record read or written, for Metrics
//   look(channel)                          one look, for the tests and the timer
import fs from 'fs';
import path from 'path';
import * as state from './state.ts';
import * as files from './store.ts';
import * as config from './config.ts';
import * as terminal from './terminal.ts';
import * as tasks from './tasks.ts';
import * as autopilot from './autopilot.ts';
import * as plan from './shadow-plan.ts';
import { localOnly } from './local-only.ts';

const FILE = state.file('shadow.jsonl', 'RELAY_SHADOW_FILE');
const SWITCHES = state.file('shadow.json', 'RELAY_SHADOW_SWITCHES_FILE');
const BUILT = new Set([5]);
const WINDOW_MS = () => config.get('shadowMinutes') * 60 * 1000;

let switches: Record<string, Record<string, { since: number }>> = files.load(SWITCHES, {}, files.isRecord);
const records: any[] = plan.parse(fs.existsSync(FILE) ? fs.readFileSync(FILE, 'utf8') : '');
const decisions = new Map<string, any[]>();
const settled = new Set<string>();
const remember = (r) => {
  const key = plan.keyOf(r);
  if (r.k === 'case') settled.add(key); else decisions.set(key, (decisions.get(key) || []).concat(r));
};
for (const r of records) remember(r);

function keep() {
  try {
    files.save(SWITCHES, switches, { compact: true });
    return true;
  } catch (e) { console.error('Could not save the shadow switches to ' + SWITCHES + ': ' + e.message); return false; }
}
function append(r) {
  try {
    fs.mkdirSync(path.dirname(FILE), { recursive: true, mode: 0o700 });
    fs.appendFileSync(FILE, JSON.stringify(r) + '\n', { mode: 0o600 });
  } catch (e) { console.error('Could not write the shadow record to ' + FILE + ': ' + e.message); return false; }
  records.push(r);
  remember(r);
  return true;
}

function rungOn(channel, rung) {
  const lead = terminal.leadOf(channel);
  return autopilot.isOn(channel) || (rung === 3 && !!lead && lead.starts > 0) || (rung === 4 && !!lead && !!lead.merge);
}
const sinceOf = (channel, rung) => (switches[channel] && switches[channel][rung] ? switches[channel][rung].since : null);
const activeOf = (channel) => plan.RUNGS.filter((rung) => sinceOf(channel, rung) !== null && !rungOn(channel, rung));

function turn(channel, rung, on) {
  if (!plan.RUNGS.includes(rung)) return [400, { ok: false, error: 'bad_param', message: '"rung" is 3, 4 or 5.' }];
  if (typeof on !== 'boolean') return [400, { ok: false, error: 'bad_param', message: '"on" is true or false.' }];
  if (on && !BUILT.has(rung)) return [409, { ok: false, error: 'not_built', message: 'Shadow for rung ' + rung + ' needs the Lead\'s answers at its heartbeat (ticket 1607), which are not built yet.' }];
  if (on && rungOn(channel, rung)) return [409, { ok: false, error: 'rung_on', message: 'Rung ' + rung + ' (' + plan.NAMES[rung] + ') is on, so there is nothing to shadow. Turn it off first.' }];
  const was = switches[channel] ? switches[channel][rung] : undefined;
  if (on === !!was) return [200, { ok: true, ...view(channel) }];
  const before = JSON.stringify(switches);
  switches[channel] = Object.assign({}, switches[channel]);
  if (on) switches[channel][rung] = { since: Date.now() }; else delete switches[channel][rung];
  if (!keep()) { switches = JSON.parse(before); return [500, { ok: false, error: 'not_saved', message: 'The switch could not be saved.' }]; }
  console.log('Shadow for rung ' + rung + ' is ' + (on ? 'on' : 'off') + ' on ' + channel + '.');
  return [200, { ok: true, ...view(channel) }];
}

function view(channel) {
  return {
    window: WINDOW_MS() / 60000,
    rungs: plan.RUNGS.map((rung) => ({ rung, name: plan.NAMES[rung], moves: plan.MOVES[rung], on: sinceOf(channel, rung) !== null, active: sinceOf(channel, rung) !== null && !rungOn(channel, rung),
      since: sinceOf(channel, rung) === null ? null : new Date(sinceOf(channel, rung)).toISOString(), built: BUILT.has(rung) })),
    agreement: plan.agreement(records, channel)
  };
}

function decide(channel, rung, move, id, kind, now) {
  const key = plan.keyOf({ channel, rung, move, id });
  if (settled.has(key) || (decisions.get(key) || []).some((d) => Date.parse(d.at) >= sinceOf(channel, rung))) return;
  if (plan.idOf(id)) append(plan.decision({ channel, rung, move, id, kind, at: now }));
}
function act(channel, rung, move, id, kind, how, at) {
  const key = plan.keyOf({ channel, rung, move, id });
  if (settled.has(key) || !plan.idOf(id)) return;
  const mine = (decisions.get(key) || []).filter((d) => Date.parse(d.at) >= sinceOf(channel, rung));
  const result = plan.settle(mine, { how, at }, WINDOW_MS());
  if (result) append(plan.caseOf({ channel, rung, move, id, kind: kind || (mine[0] && mine[0].kind), result, at: Date.now() }));
}
const mergedAt = (task) => { const h = (task.history || []).find((x) => x.type === 'merged' && x.pr === task.pr); return h ? Date.parse(h.at) : null; };

async function look(channel) {
  for (const rung of plan.RUNGS) {
    if (sinceOf(channel, rung) !== null && rungOn(channel, rung)) { console.log('Rung ' + rung + ' is on, so its shadow on ' + channel + ' is off.'); turn(channel, rung, false); }
  }
  const rungs = activeOf(channel), now = Date.now();
  if (!rungs.length) return;
  const doing = (move) => rungs.filter((r) => plan.MOVES[r].includes(move));
  if (doing('start').length) {
    const next = await autopilot.wouldStart(channel).catch((e) => { console.error('Shadow could not read the next ticket: ' + e.message); return null; });
    if (next) for (const rung of doing('start')) decide(channel, rung, 'start', next.id, next.kind, now);
  }
  let closed = [];
  if (doing('merge').length) {
    const would = await autopilot.wouldMerge(channel).catch((e) => { console.error('Shadow could not read the PRs: ' + e.message); return { merge: [], closed: [] }; });
    for (const x of would.merge) for (const rung of doing('merge')) decide(channel, rung, 'merge', x.pr, x.kind, now);
    closed = would.closed;
  }
  for (const rung of rungs) {
    const since = sinceOf(channel, rung);
    for (const t of tasks.list(channel)) {
      const made = Date.parse(t.createdAt);
      if (plan.MOVES[rung].includes('start') && t.ticket && t.by === 'you' && made >= since) act(channel, rung, 'start', t.ticket, t.kind, 'start', made);
      const merged = t.pr ? mergedAt(t) : null;
      if (plan.MOVES[rung].includes('merge') && merged !== null && merged >= since && t.by !== 'Autopilot') act(channel, rung, 'merge', t.pr, t.kind, 'merge', merged);
    }
    if (plan.MOVES[rung].includes('merge')) for (const x of closed) act(channel, rung, 'merge', x.pr, x.kind, 'close', now);
  }
  for (const [key, list] of decisions) {
    const first = list[0];
    if (first.channel !== channel || settled.has(key) || !rungs.includes(first.rung)) continue;
    const mine = list.filter((d) => Date.parse(d.at) >= sinceOf(channel, first.rung));
    if (plan.overdue(mine, now, WINDOW_MS())) append(plan.caseOf({ channel, rung: first.rung, move: first.move, id: first.id, kind: first.kind, result: 'wrong', at: now }));
  }
}

let looking = false;
async function tick() {
  if (looking) return;
  looking = true;
  try { for (const channel of Object.keys(switches)) if (Object.keys(switches[channel]).length) await look(channel); } catch (e) { console.error('Shadow: ' + e.message); } finally { looking = false; }
}
config.every('autopilotTickSeconds', tick);

async function handle(req, res, channel, rest, ctx) {
  if (rest !== '/shadow') return false;
  const deny = localOnly(req, ctx.port);
  if (deny) { ctx.problem(res, 403, 'local_only', deny); return true; }
  if (ctx.agent) { ctx.problem(res, 403, 'person_only', 'Only the person turns shadow mode on or off.'); return true; }
  if (req.method === 'GET') { ctx.send(res, 200, { ok: true, ...view(channel) }); return true; }
  if (req.method !== 'POST') { ctx.problem(res, 405, 'method', 'GET reads the shadow, POST turns a rung\'s shadow on or off.'); return true; }
  const body = await ctx.readJson(req);
  const [status, out] = turn(channel, body && body.rung, body && body.on);
  ctx.send(res, status, out);
  return true;
}

const recordsOf = () => records;
export { handle, view, look, rungOn, recordsOf };
