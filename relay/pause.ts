// The room's Pause: one switch that stops all Claude work until the person resumes. While it is on, no
// session starts (relay/terminal.ts start answers 409 paused for a task, a reviewer, the PM, the manager,
// the COO and the security officer), the relay types nothing into any session (notSafeToType answers
// paused, so every saved message in relay/delivery.ts waits in its queue), and Autopilot, the review
// loop and the officers' timers do nothing that would start a turn. A session in a turn finishes it and is
// then held, never killed. Timers that only read GitHub keep running.
//
//   GET /pause              { paused, since, until, why, reason, now }                       why is person, usage-limit or sign-in
//   POST /pause             { until?, now? }  pauses; until is a full ISO time with an offset (the page sends one in the person's zone), or a plain 18:00 read on the relay's clock, now sends Esc to each working session
//   POST /resume            resumes; the held messages go in, once each, in the order they were saved
//
// Only the person pauses or resumes, and a session's token gets 403. One exception: the manager's token
// may POST /pause { why } while Let the manager pause the room is on (bun relay/ticket.ts pause --why "reason").
// That is the same pause with why manager and the reason kept, never Pause now and never an until time (400),
// at most MANAGER_PER_DAY in 24 hours (429 with the count, then the rest is the person's), 403 with the switch
// off, and 409 when the room is already paused. The manager may add evidence (one line). Each such pause is an incident (relay/incidents.ts). The manager never resumes. Its jam reads "pause: manager: <reason>".
// A pause has a row in the work table (relay/waits.ts, kind room, channel *): keep() writes or drops it in the same save as pause.json, and a restart reads it again. Its look again time is the until time, or an hour on.
// The state is kept in pause.json in the state folder (RELAY_PAUSE_FILE), so a restart or an Update keeps the room paused. A pause with an until
// time, and a pause for Claude's usage limit, end by themselves at their time. Each pause and resume is
// a jam of kind other whose text starts with "pause:", which Metrics leaves out of its stalls. See
//
//   isPaused()               true while the room is paused
//   view()                   the state as the routes and GET /autopilot give it
//   pause(opts) / resume(by) the same as the routes, for the relay itself
//   fromUsageLimit(channel, at, who)  pauses until at, when no pause is on, the person did not resume that same limit early, and no pause ended in the last 10 minutes (an old message redrawn)
//   fromSignIn(channel, who)  keeps a sign-in failure once, and pauses with no reset time: from a person's pause it leaves that pause as it is, from a usage-limit pause it takes the reset time away; none when the person resumed in the last 10 minutes
//                            and sends one push (relay/alert.ts), once per failure, never one per session
//                            Each pause and each resume also sends one push (relay/alert.ts, the one push channel); a failed send never blocks them
//   signInOf()               { at, who } while a sign-in failure is kept, until the room is resumed, or null
//   POST /pause/test-notification  the person only: sends one test push and answers { ok, message }
//   GET /pause/test-notification   the person only: answers { ok, set, name, host, onEgress, ignored, tested } for Settings (alert.status), never the topic or token
//   onPause(fn) / onResume(fn)  fn(state) runs after a pause starts; fn(state, heldMs) after it ends
import * as state from './state.ts';
import * as files from './store.ts';
import * as plan from './pause-plan.ts';
import { oneLine } from './clean.ts';
import * as alert from './alert.ts';
import { localOnly } from './local-only.ts';
import * as hooks from './hooks.ts';
import * as jamsModule from './jams.ts';
import * as config from './config.ts';
import * as waits from './waits.ts';
import * as incidents from './incidents.ts';

const FILE = state.file('pause.json', 'RELAY_PAUSE_FILE');
const MAX_WAIT = 24 * 60 * 60 * 1000;
const STALE_FOR = 10 * 60 * 1000;
const DAY = 24 * 60 * 60 * 1000;
const MANAGER_PER_DAY = 3;
const PAST_PAUSES = /\b(past|earlier|previous|prior|last|first)\s+(\w+\s+)?pauses?\b|\bpauses?\s+(before|earlier)\b|\bverdicts?\b|\bjudged\b/i;

let saved = { on: null, ignored: null, resumedAt: 0, signIn: null, managerAt: [] as number[] };
{
  const r = files.load(FILE, null);
  if (r && typeof r === 'object') saved = { on: r.on && typeof r.on.since === 'number' ? r.on : null, ignored: typeof r.ignored === 'number' ? r.ignored : null, resumedAt: Number(r.resumedAt) || 0, signIn: r.signIn && typeof r.signIn.at === 'number' ? { at: r.signIn.at, who: oneLine(r.signIn.who, 60) } : null, managerAt: Array.isArray(r.managerAt) ? r.managerAt.filter((x) => typeof x === 'number') : [] };
}
function keep() {
  syncWait();
  try {
    files.save(FILE, saved, { compact: true });
  } catch (e) { console.error('Could not save the pause to ' + FILE + ': ' + e.message); }
}
function syncWait() {
  const p = saved.on;
  if (!p) { waits.release('*', 'room', 'pause'); return; }
  const code = 'pause-' + (['usage-limit', 'sign-in', 'manager'].includes(p.why) ? p.why : 'person');
  waits.hold('*', { kind: 'room', id: 'pause' }, 'paused', code, reasonOf(p), { at: p.since, lookAt: p.until || undefined });
}

const pauseFns = hooks.paused.fns, resumeFns = hooks.resumed.fns;
const onPause = hooks.paused;
const onResume = hooks.resumed;
const run = (fns, what, ...args) => { for (const fn of fns) { try { fn(...args); } catch (e) { console.error('After ' + what + ': ' + e.message); } } };

function isPaused() { return !!saved.on; }
function reasonOf(p) {
  if (p.why === 'sign-in') return 'Paused because Claude rejected the room\'s sign-in at ' + plan.when(p.since, p.since) + '. Run claude setup-token, put the new token in .env, restart the room, then resume.';
  if (p.why === 'usage-limit') return 'Paused because Claude\'s usage limit was reached at ' + plan.when(p.since, p.since) + (p.until ? '. It resumes by itself at ' + plan.when(p.until, p.since) : '') + '.';
  if (p.why === 'manager') return 'Paused by the manager at ' + plan.when(p.since, p.since) + ': ' + oneLine(p.reason, 200).replace(/[.\s]+$/, '') + '. It stays paused until the person resumes.';
  return 'Paused by the person at ' + plan.when(p.since, p.since) + (p.until ? ', until ' + plan.when(p.until, p.since) : ', until they resume') + '.';
}
function idleLine() { return saved.on ? reasonOf(saved.on).replace(/\.$/, '') : null; }
function view() {
  const p = saved.on;
  return p ? { paused: true, since: new Date(p.since).toISOString(), until: p.until ? new Date(p.until).toISOString() : null, why: p.why, now: !!p.now, reason: reasonOf(p) }
    : { paused: false, since: null, until: null, why: null, now: false, reason: null };
}

function jam(channel, fix) {
  if (!channel) return;
  try { jamsModule.record(channel, { kind: 'other', fix: oneLine('pause: ' + fix, 200), by: 'the relay' }); } catch (e) { console.error('Could not log the pause: ' + e.message); }
}

syncWait();
let timer = null;
function arm() {
  clearTimeout(timer); timer = null;
  const p = saved.on;
  if (!p || !p.until) return;
  timer = setTimeout(() => { timer = null; if (saved.on && saved.on.until && Date.now() >= saved.on.until) resume('the clock'); else arm(); }, Math.max(0, Math.min(p.until - Date.now(), MAX_WAIT)));
  timer.unref();
}

function pause(opts, channel) {
  const o = opts || {}, at = Date.now();
  let until = null;
  if (o.until !== undefined && o.until !== null && o.until !== '') {
    const r = plan.untilOf(o.until, at);
    if (r.error) return { status: 400, body: { ok: false, error: 'bad_until', message: r.error } };
    until = r.at;
  }
  if (o.now !== undefined && typeof o.now !== 'boolean') return { status: 400, body: { ok: false, error: 'bad_param', message: '"now" is true or false.' } };
  const was = saved.on;
  if (was && until === null) until = was.until;
  const why = ['usage-limit', 'sign-in', 'manager'].includes(o.why) ? o.why : 'person';
  saved.on = { since: was ? was.since : at, until, why: was && o.why === undefined ? was.why : why, now: !!o.now || !!(was && was.now), channel: channel || (was && was.channel) || null, by: o.by || 'the person', past: o.past || (was && was.past) || null, reason: why === 'manager' ? oneLine(o.reason, 200) : was && was.reason, evidence: why === 'manager' ? oneLine(o.evidence, 400) || null : was && was.evidence };
  saved.ignored = null;
  if (!was && why === 'manager') saved.managerAt = saved.managerAt.filter((x) => at - x < DAY).concat(at);
  keep(); arm();
  if (!was) jam(saved.on.channel, saved.on.why === 'manager' ? 'manager: ' + saved.on.reason : saved.on.why === 'sign-in' ? 'paused because Claude rejected the sign-in' : saved.on.why === 'usage-limit' ? 'paused for Claude\'s usage limit' + (until ? ' until ' + plan.when(until, at) : '') : 'paused by the person' + (until ? ' until ' + plan.when(until, at) : '') + (o.now ? ', sessions stopped at once' : ''));
  else if (o.now && !was.now) jam(saved.on.channel, 'stopped the working sessions at once');
  console.log(reasonOf(saved.on));
  if (!was) void alert.paused(saved.on);
  run(pauseFns, 'a pause', saved.on, !was || (!!o.now && !was.now));
  return { status: 200, body: Object.assign({ ok: true }, view()) };
}
function resume(by, channel?) {
  const p = saved.on;
  if (!p) return { status: 409, body: { ok: false, error: 'not_paused', message: 'The room is not paused.' } };
  saved.on = null;
  saved.signIn = null;
  saved.resumedAt = Date.now();
  saved.ignored = p.why === 'usage-limit' && by !== 'the clock' ? p.until : null;
  keep(); arm();
  jam(channel || p.channel, 'resumed by ' + oneLine(by || 'the person', 40) + ' after ' + Math.max(1, Math.round((Date.now() - p.since) / 60000)) + ' min');
  console.log('The room resumed.');
  void alert.resumed(p, by);
  run(resumeFns, 'a resume', p, Date.now() - p.since, oneLine(by || 'the person', 40));
  return { status: 200, body: Object.assign({ ok: true }, view()) };
}
function managerPause(body, channel) {
  if (!config.get('managerPausesRoom')) return { status: 403, body: { ok: false, error: 'forbidden', message: 'The person has not let the manager pause the room. They turn it on with Let the manager pause the room in Settings.' } };
  if (body && (body.now !== undefined || body.until !== undefined)) return { status: 400, body: { ok: false, error: 'bad_param', message: 'The manager pauses until the person resumes, and never uses Pause now. Send only "why".' } };
  const why = oneLine(body && body.why, 200);
  if (!why) return { status: 400, body: { ok: false, error: 'bad_param', message: 'Say why: what you saw, in one line.' } };
  if (saved.on) return { status: 409, body: { ok: false, error: 'already_paused', message: 'The room is already paused. ' + reasonOf(saved.on) } };
  const past = incidents.pastCount(channel);
  if (past.total > 0 && !PAST_PAUSES.test(why)) return { status: 400, body: { ok: false, error: 'past_pauses', message: 'The manager has paused the room ' + past.total + ' time' + (past.total === 1 ? '' : 's') + ' before. Read bun relay/ticket.ts incidents pauses, then say in --why what the past pauses taught you (for example "past pauses: 2 of 3 judged needed, and this is like the first").' } };
  const now = Date.now(), today = saved.managerAt.filter((x) => now - x < DAY);
  if (today.length >= MANAGER_PER_DAY) return { status: 429, body: { ok: false, error: 'limit', message: 'The manager paused the room ' + today.length + ' times in the last day already (the most is ' + MANAGER_PER_DAY + '). The rest is the person\'s.' } };
  return pause({ why: 'manager', past, reason: why, evidence: body && body.evidence, by: 'the manager' }, channel);
}
function fromUsageLimit(channel, at, who) {
  if (saved.on || !Number.isFinite(at) || at <= Date.now() || Date.now() - saved.resumedAt < STALE_FOR) return false;
  if (saved.ignored && Math.abs(saved.ignored - at) < 60 * 1000) return false;
  const r = pause({ until: at, why: 'usage-limit', by: who || 'a session' }, channel);
  return r.status === 200;
}
function fromSignIn(channel, who) {
  if (saved.signIn || Date.now() - saved.resumedAt < STALE_FOR) return false;
  saved.signIn = { at: Date.now(), who: oneLine(who || 'a session', 60) };
  alert.send(alert.pushOf({ why: 'sign-in' }).body, undefined, { title: alert.pushOf({ why: 'sign-in' }).title, priority: 4, tags: ['stop_sign'] });
  if (!saved.on) return pause({ why: 'sign-in', by: saved.signIn.who }, channel).status === 200;
  if (saved.on.why === 'usage-limit') {
    saved.on.why = 'sign-in'; saved.on.until = null;
    keep(); arm();
    jam(saved.on.channel, 'sign-in failed during the usage-limit pause, so it no longer ends by itself');
  } else keep();
  return true;
}
const signInOf = () => saved.signIn;

async function handle(req, res, channel, rest, ctx) {
  if (rest !== '/pause' && rest !== '/resume' && rest !== '/pause/test-notification' && rest !== '/pause/past' && rest !== '/pause/retro') return false;
  const deny = localOnly(req, ctx.port);
  if (deny) { ctx.problem(res, 403, 'local_only', deny); return true; }
  if (rest === '/pause/past') {
    if (req.method !== 'GET') { ctx.problem(res, 405, 'method', 'GET reads the past pauses.'); return true; }
    if (ctx.agent && !(ctx.agent.role === 'manager' && !ctx.agent.lead)) { ctx.problem(res, 403, 'person_only', 'Only the person and the manager read the past pauses.'); return true; }
    ctx.send(res, 200, { ok: true, pauses: incidents.pastPauses(channel), count: incidents.pastCount(channel) });
    return true;
  }
  if (rest === '/pause/retro') {
    if (req.method !== 'POST') { ctx.problem(res, 405, 'method', 'POST writes the retro.'); return true; }
    if (!ctx.agent || ctx.agent.role !== 'manager' || ctx.agent.lead) { ctx.problem(res, 403, 'manager_only', 'Only the manager writes a retro on a pause. The person answers on Needs you.'); return true; }
    const body = await ctx.readJson(req) || {};
    if (!incidents.NEEDED.includes(body.needed)) { ctx.problem(res, 400, 'bad_param', '"needed" is yes, partly or no.'); return true; }
    if (!incidents.retroPause(channel, String(body.id || ''), { needed: body.needed, why: body.why })) { ctx.problem(res, 404, 'gone', 'No resumed pause has that id. Read bun relay/ticket.ts incidents pauses.'); return true; }
    ctx.send(res, 200, { ok: true, message: 'Kept beside the person\'s verdict, which counts when they differ.' });
    return true;
  }
  if (rest === '/pause/test-notification') {
    if (ctx.agent) { ctx.problem(res, 403, 'person_only', 'Only the person sends a test notification.'); return true; }
    if (req.method === 'GET') { ctx.send(res, 200, Object.assign({ ok: true }, alert.status())); return true; }
    if (req.method !== 'POST') { ctx.problem(res, 405, 'method', 'POST sends the test notification, GET reads the channel.'); return true; }
    const r = await alert.test();
    ctx.send(res, 200, r);
    return true;
  }
  if (ctx.agent && !(rest === '/pause' && req.method === 'POST' && ctx.agent.role === 'manager' && !ctx.agent.lead)) { ctx.problem(res, 403, 'person_only', 'Only the person pauses or resumes the room.'); return true; }
  if (ctx.agent) { const r = managerPause(await ctx.readJson(req), channel); ctx.send(res, r.status, r.body); return true; }
  if (rest === '/pause' && req.method === 'GET') { ctx.send(res, 200, Object.assign({ ok: true }, view())); return true; }
  if (req.method !== 'POST') { ctx.problem(res, 405, 'method', rest === '/pause' ? 'GET reads the pause, POST pauses.' : 'POST resumes.'); return true; }
  const body = rest === '/pause' ? await ctx.readJson(req) : {};
  const r = rest === '/pause' ? pause({ until: body && body.until, now: body && body.now }, channel) : resume('the person', channel);
  ctx.send(res, r.status, r.body);
  return true;
}

arm();
export { handle, isPaused, view, idleLine, pause, resume, fromUsageLimit, fromSignIn, signInOf, onPause, onResume };
