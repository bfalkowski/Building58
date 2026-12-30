// The Metrics page's numbers (office/metrics.html), as plain functions of what the relay already keeps and
// what relay/metrics.ts samples, so the tests can run them on made-up data. build() makes the answer of
// GET /metrics, and csv() the same numbers as rows. Only ids, times, counts, states and reason words go in:
// a ticket's title or body, a prompt and a key never reach this file's answer, because each field is picked
// here by name. The Lead section's failure channels are the room's jams of the kinds relay/failures-plan.ts
// signs for a shared failure (main-red, flake-blocks, check-blocks); other jams the room signs, such as a
// stuck job, show only in the stall table. A `pm-check` spend row (1027) is the PM tokens one check used, put on
// its ticket only: spendOf adds it to that ticket and takes it out of "no ticket", not to a role, day or total.
// A room sample row is [at, cpu, memory, limit, delayMs, anon, file, oomKill, max, memoryPressure, cpuPressure, cpus,
// memoryShare, cpuShare] (989): the last five come from relay/room-pressure.ts, pressure is the share of time work waited,
// and the shares are program memory over the limit and CPU over the CPUs. Shorter rows from before still read.
// Proposals (1157 part 3): proposals.outcomes counts each decided proposal of a Dev, a reviewer or the Lead once, at the time of the decision (relay/tickets.ts calls noteProposal), as filed to Ready, filed to Triage, noted or dropped, and by source; the relay's own proposals are not counted.
// Ready (1154 part 2): noteReady (a count that is not a whole number, as when the ticket store is not ready yet, is no sample and is asked again at the next tick) keeps one { at, channel, count } a day for each channel, the tickets in Ready, the first time it is asked on a UTC day; readyOf gives the days of the range, count null where no sample was kept, beside each day's merges (answer ready, CSV ready_tickets).
// Form (2427 part 3): form counts each ticket when it is filed, by anyone, once (a proposal counts when the PM files it) (relay/tickets.ts calls noteForm), as filed with all parts of the ticket form or with a part missing (relay/ticket-form.ts); share is the percent with all parts, null with no ticket in the range. Old tickets are not read.
// New tickets (1781): newTickets.byRole counts what a Dev, a reviewer, the PM and the manager filed, once each; a Lead's, the person's own and the relay's tickets are not counted (relay/tickets.ts calls noteFiled).
import * as runsOf from './autopilot-runs.ts';
import * as stopReason from './stop-reason.ts';
import * as dora from './dora.ts';
import * as redWeeks from './red-weeks-plan.ts';
import * as findings from './findings-plan.ts';
import * as traceModes from './trace-modes.ts';
import * as prices from './prices.ts';
import * as skillSteps from './skill-steps.ts';
import * as selfReviewRule from './self-review.ts';
import { STEPS } from './skill-names.ts';
import * as failuresPlan from './failures-plan.ts';
import * as workerAlive from './worker-alive-plan.ts';
import * as undonePlan from './undone-plan.ts';
import * as sideBySide from './head-to-head-compare.ts';

const KEEP_DAYS = 90;
const EVERY_MS = 5 * 60 * 1000;
const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;
const RANGES = { '1d': { days: 1, bucket: EVERY_MS }, '7d': { days: 7, bucket: HOUR }, '30d': { days: 30, bucket: 6 * HOUR } };
const WAIT_MINUTES = 10;
const MAX_ITEMS = 300;
const TOP_REASONS = 5;

const PARTS = { building: 'Building', waiting_review: 'Waiting for a review', in_review: 'In review', fixing: 'Fixing', waiting_you: 'Waiting on you' };
const WAIT_REASONS = { merge: 'Merge', rounds: 'Review rounds', protected: 'Protected file', question: 'Question', other: 'Other' };
const JAM_KINDS = {
  'no-first-review': 'No first review', 'desks-full': 'Desks full', 'news-untold': 'Review news untold', 'handed-over': 'Handed over',
  'waits-on-state': 'Waits on state', 'person-merge': 'Waits on a person merge', 'merged-not-done': 'Merged, not done', 'no-new-commit': 'No new commit', 'silent-ended': 'Silent, turn ended',
  'main-red': 'Main red', 'signing-key': 'Signing key', 'workflows-push': 'Workflows push', 'dev-idle': 'Dev idle', 'tunnel-down': 'Tunnel down', 'push-refused': 'Push refused', 'pr-create-refused': 'PR create refused', 'review-post-refused': 'Review post refused',
  'stuck-job': 'Job never ends', spinning: 'Session repeats one call', 'stale-cache': 'Stale GitHub read', 'out-of-rounds': 'Out of review rounds', 'permission-prompt': 'Permission prompt',
  'news-behind-menu': 'News behind a menu', 'dev-asks': 'Dev asks instead of acting', 'not-needed': 'Ticket not needed', 'handover-starts-new': 'Hand-over starts new work',
  'menu-open': 'Menu left open', 'pm-idle': 'PM left idle', 'filed-as-note': 'Ticket filed as a note', 'pm-check-held': 'Held by the relay check',
  'flake-blocks': 'Flaky test blocks', 'network-rerun': 'GitHub network failure', 'check-blocks': 'A check blocks PRs', 'push-hold-red-ci': 'Push hold on red CI', 'update-waits': 'Update waits',
  rollback: 'Rollback', revert: 'Revert merged', 'main-red-long': 'Main red over an hour',
  other: 'Other'
};
const STALLS = Object.assign({}, JAM_KINDS, { 'dev-stopped': 'Dev stopped with no PR', silent: 'Session silent', 'not-started': 'Not started on its brief', 'brief-lost': 'Brief not delivered', 'nothing-moved': 'Nothing moved it' });
const BLOCKED_KIND = { 'reviewer-not-started': 'no-first-review', 'dev-gone': 'dev-stopped', 'brief-not-delivered': 'brief-lost', 'conflict-dropped': 'other', stalled: 'nothing-moved' };

const MOVES = ['moved', 'pr', 'merged'];
const PAUSE_NOTE = /^pause:/;
const counted = (j) => Object.hasOwn(JAM_KINDS, j.kind) && !PAUSE_NOTE.test(j.fix || '');
const AUTOPILOT = 'autopilot';
const LEAD = 'Lead';
const ROOM = 'room';
const RELAY = 'the relay';
const byHand = (j) => counted(j) && j.by !== AUTOPILOT && j.by !== LEAD && j.by !== ROOM && j.by !== RELAY;
const byRelay = (j) => counted(j) && j.by === RELAY;
const SLOWEST = 3;
const idOf = (x) => (typeof x === 'string' && /^[\w.:/#-]{1,200}$/.test(x) ? x : null);
const ms = (iso) => Date.parse(iso);
const iso = (at) => new Date(at).toISOString();
const dayOf = (at) => iso(at).slice(0, 10);
const round1 = (n) => Math.round(n * 10) / 10;
const hours = (millis) => round1(Math.max(0, millis) / HOUR);
function median(list) {
  if (!list.length) return null;
  const s = [...list].sort((a, b) => a - b), m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : round1((s[m - 1] + s[m]) / 2);
}
const rangeOf = (text) => (Object.hasOwn(RANGES, text) ? text : null);

function blank(): Record<string, any> { return { desks: {}, room: [], reviews: [], pm: [], skills: [], findings: [], spend: [], wakes: [], refused: [], filed: [], forms: [], ready: [], proposals: [], leftovers: [], github: [], quiet: [], traces: [], at: 0 }; }
function shape(store) {
  const s = store && typeof store === 'object' ? store : {};
  const out = blank();
  out.desks = s.desks && typeof s.desks === 'object' ? s.desks : {};
  for (const k of ['room', 'reviews', 'pm', 'skills', 'findings', 'spend', 'wakes', 'refused', 'filed', 'forms', 'ready', 'proposals', 'leftovers', 'quiet', 'github', 'traces']) if (Array.isArray(s[k])) out[k] = s[k];
  out.at = Number(s.at) || 0;
  return out;
}
function prune(store, now) {
  const from = now - KEEP_DAYS * DAY;
  let changed = false;
  const keep = (list, at) => { const kept = list.filter((x) => at(x) >= from); if (kept.length !== list.length) changed = true; return kept; };
  for (const [channel, list] of Object.entries<any>(store.desks)) {
    const kept = keep(list, (x) => x[0]);
    if (kept.length) store.desks[channel] = kept; else { delete store.desks[channel]; changed = true; }
  }
  store.room = keep(store.room, (x) => x[0]);
  store.reviews = keep(store.reviews, (x) => x.at);
  store.pm = keep(store.pm, (x) => x.at);
  store.skills = keep(store.skills, (x) => x.at);
  store.findings = keep(store.findings, (x) => x.at);
  store.spend = keep(store.spend, (x) => x.at);
  store.wakes = keep(store.wakes, (x) => x.at);
  store.refused = keep(store.refused, (x) => x.at);
  store.filed = keep(store.filed, (x) => x.at);
  store.forms = keep(store.forms, (x) => x.at);
  store.proposals = keep(store.proposals, (x) => x.at);
  store.ready = keep(store.ready, (x) => x.at);
  store.leftovers = keep(store.leftovers, (x) => x.at);
  store.github = keep(store.github, (x) => x.at);
  store.quiet = keep(store.quiet, (x) => x.at);
  store.traces = keep(store.traces, (x) => x.at);
  return changed;
}
function roomRow(now, room) {
  const base = [now, room.cpu, room.memory, room.limit, room.delayMs];
  const parts = room.parts ? [room.parts.anon, room.parts.file, room.parts.oomKill, room.parts.max] : [null, null, null, null];
  if (!Number.isFinite(room.cpus)) return room.parts ? [...base, ...parts] : base;
  const n = (v) => (Number.isFinite(v) ? v : null);
  const own = [...base, ...parts, n(room.memoryPressure), n(room.cpuPressure), room.cpus, n(room.memoryShare), n(room.cpuShare)];
  return room.machine && typeof room.machine.id === 'string' ? [...own, room.machine.id] : own;
}
function take(store, now, desks, room) {
  if (now - store.at < EVERY_MS) return false;
  store.at = now;
  for (const [channel, row] of Object.entries<any>(desks)) (store.desks[channel] || (store.desks[channel] = [])).push([now, ...row]);
  if (room) store.room.push(roomRow(now, room));
  prune(store, now);
  return true;
}
const SKILL_ROLES = ['lead', 'dev', 'reviewer', 'pm', 'manager', 'coo', 'security'];
const SPEND_ROLES = SKILL_ROLES.concat('ask');
const CHECK_ROLE = 'pm-check';
const stepsOf = (x) => (x && Array.isArray(x.asked) && Array.isArray(x.ran) ? { asked: x.asked.filter((n) => typeof n === 'string').slice(0, 20), ran: x.ran.filter((n) => typeof n === 'string').slice(0, 20), pr: !!x.pr, review: !!x.review, late: !!x.late, owes: !!x.owes, verify: !!x.owes && !!x.verify } : null);
const namesOf = (x) => { const out: Record<string, any> = {}; if (x && typeof x === 'object') for (const k of Object.keys(x).slice(0, 30)) { const v = Math.floor(Number(x[k])); if (v > 0 && /^[\w.:-]{1,100}$/.test(k)) skillSteps.put(out, k, v); } return out; };
const typedName = (x) => (typeof x === 'string' && /^[\w.:-]{1,100}$/.test(x) ? x : undefined);
function noteSkills(store, session, role, at, calls, steps?, ticket?, names?, typed?) {
  const id = idOf(session);
  if (!id || !SKILL_ROLES.includes(role) || !Number.isFinite(at)) return false;
  const n = Math.max(0, Math.floor(Number(calls) || 0));
  const got = role === 'dev' ? stepsOf(steps) : null;
  const by = namesOf(names), first = typedName(typed);
  const was = store.skills.find((x) => x.id === id);
  const keep = role === 'dev' ? ticket || (was && was.ticket) || undefined : undefined;
  if (was) {
    if (was.calls === n && was.role === role && JSON.stringify(was.steps || null) === JSON.stringify(got) && JSON.stringify(was.names || {}) === JSON.stringify(by) && was.ticket === keep && was.typed === first) return false;
    was.calls = n; was.names = by; was.typed = first; was.role = role; was.steps = got || undefined; was.ticket = keep;
    return true;
  }
  store.skills.push({ id, at, role, calls: n, names: by, typed: first, steps: got || undefined, ticket: keep });
  return true;
}
const handedOf = (runs) => new Set((runs || []).filter((r) => (r.selfSkipped || (r.handed && r.handed.reason === 'no-self-review')) && r.ticket).map((r) => r.ticket));
const missedSelfReview = (x, handed) => selfReviewRule.groupOf(x, handed) === 'never';
function typedStartsOf(list, from) {
  const out: Record<string, any> = {};
  const rowOf = (rows, skill, step) => {
    const k = skillSteps.short(skill);
    if (!rows.has(k)) rows.set(k, { skill, step, started: 0, ran: 0 });
    return rows.get(k);
  };
  for (const r of SKILL_ROLES) {
    const rows = new Map<string, any>();
    for (const st of STEPS[r] || []) rowOf(rows, st.skill, st.when.replace(/,? run$/, ''));
    out[r] = { sessions: 0, started: 0, ran: 0, rows };
  }
  for (const x of list || []) if (x.at >= from && Object.hasOwn(out, x.role)) {
    const o = out[x.role], first = x.typed ? skillSteps.short(x.typed) : null;
    o.sessions++;
    if (first) { o.started++; rowOf(o.rows, x.typed, null).started++; }
    const ran = Object.keys(x.names || {}).filter((k) => skillSteps.short(k) !== first);
    if (ran.length) o.ran++;
    for (const k of ran) rowOf(o.rows, k, null).ran++;
  }
  for (const r of SKILL_ROLES) { out[r].skills = [...out[r].rows.values()]; delete out[r].rows; }
  return out;
}
function skillsOf(list, from, handed = new Set()) {
  const roles: Record<string, any> = {};
  for (const r of SKILL_ROLES) roles[r] = { sessions: 0, calls: 0 };
  const selfReview: Record<string, any> = { prs: 0, before: 0, after: 0, without: 0, share: null };
  const names: Record<string, any> = {};
  for (const r of SKILL_ROLES) names[r] = {};
  const owed = { sessions: 0, owed: 0, ran: 0 };
  for (const x of list || []) if (x.at >= from && Object.hasOwn(roles, x.role)) {
    roles[x.role].sessions++; roles[x.role].calls += x.calls;
    for (const k of Object.keys(x.names || {})) skillSteps.bump(names[x.role], k, x.names[k]);
    if (x.role === 'dev' && x.steps) { owed.sessions++; if (x.steps.owes) { owed.owed++; if (x.steps.verify) owed.ran++; } }
    if (x.steps && x.steps.pr) { selfReview.prs++; const g = selfReviewRule.groupOf(x, handed); if (g === 'never') selfReview.without++; else selfReview[g]++; }
  }
  if (selfReview.prs) selfReview.share = Math.round(1000 * selfReview.without / selfReview.prs) / 10;
  return { roles, calls: SKILL_ROLES.reduce((a, r) => a + roles[r].calls, 0), sessions: SKILL_ROLES.reduce((a, r) => a + roles[r].sessions, 0), selfReview, names, verifyOwed: owed, starts: typedStartsOf(list, from) };
}
function noteRounds(store, input) {
  const pr = idOf(input.pr);
  if (!pr) return false;
  let changed = false;
  const mine = (round) => store.findings.filter((x) => x.pr === pr && x.commit === round.commit);
  input.rounds.forEach((round, i) => {
    const read = findings.parse(round.body);
    if (findings.noteAll(store.findings, { pr, ticket: input.ticket, commit: round.commit, reviewer: input.reviewerOf ? input.reviewerOf(round) : null, at: round.at || Date.now(), findings: read.findings })) changed = true;
    if (!i) return;
    const before = input.rounds[i - 1], open = mine(before).filter((f) => f.state === 'open');
    if (!open.length) return;
    const changes = input.changesOf ? input.changesOf(before.commit, round.commit) : null;
    const lengths = input.lengthsOf ? input.lengthsOf(before.commit) : null;
    findings.resolve(open, read.findings, { answered: before.answers.length > 0, changes, lengths });
    if (open.some((f) => f.state !== 'open')) changed = true;
  });
  return changed;
}
const TOKEN_KINDS = ['input', 'cacheWrite', 'cacheRead', 'output'];
const SPEND_TOP = 5;
const tokenTotal = (t) => TOKEN_KINDS.reduce((a, k) => a + (Number(t && t[k]) || 0), 0);
const MAX_MODELS = 8, MODEL_ID = /^[\w.:[\]-]{1,100}$/;
function cleanModels(models) {
  const out: Record<string, any> = {};
  const whole = (v) => Math.max(0, Math.floor(Number(v) || 0));
  for (const [model, row] of Object.entries(models && typeof models === 'object' ? models : {}).slice(0, MAX_MODELS)) {
    if (!MODEL_ID.test(model) || !row) continue;
    const tiers: Record<string, any> = {};
    for (const tier of ['std', 'long']) {
      tiers[tier] = {};
      for (const k of prices.KINDS) tiers[tier][k] = whole(row[tier] && row[tier][k]);
    }
    out[model] = tiers;
  }
  return out;
}
function noteSpend(store, session, role, ticket, at, tokens, turns, models?) {
  const id = idOf(session);
  if (!id || !(SPEND_ROLES.includes(role) || role === CHECK_ROLE) || !Number.isFinite(at)) return false;
  const t: Record<string, any> = {};
  for (const k of TOKEN_KINDS) t[k] = Math.max(0, Math.floor(Number(tokens && tokens[k]) || 0));
  const n = Math.max(0, Math.floor(Number(turns) || 0));
  const m = cleanModels(models);
  const was = store.spend.find((x) => x.id === id);
  const tk = idOf(ticket) || (was ? was.ticket : null);
  if (was) {
    if (was.role === role && was.ticket === tk && was.turns === n && TOKEN_KINDS.every((k) => was.tokens[k] === t[k]) && JSON.stringify(was.models || {}) === JSON.stringify(m)) return false;
    Object.assign(was, { role, ticket: tk, tokens: t, turns: n, models: m });
    return true;
  }
  store.spend.push({ id, at, role, ticket: tk, tokens: t, turns: n, models: m });
  return true;
}
function spanOf(before, after) {
  const tokens: Record<string, any> = {}, models: Record<string, any> = {};
  const gap = (a, b) => Math.max(0, (Number(a) || 0) - (Number(b) || 0));
  for (const k of TOKEN_KINDS) tokens[k] = gap(after && after.tokens && after.tokens[k], before && before.tokens && before.tokens[k]);
  const was = (before && before.models) || {};
  for (const [model, row] of Object.entries<any>((after && after.models) || {})) {
    const out: Record<string, any> = {};
    for (const tier of ['std', 'long']) { out[tier] = {}; for (const k of prices.KINDS) out[tier][k] = gap(row && row[tier] && row[tier][k], was[model] && was[model][tier] && was[model][tier][k]); }
    models[model] = out;
  }
  return { tokens, models };
}
const tokensOf = (store, ticket) => store.spend.filter((x) => x.ticket === idOf(ticket)).reduce((sum, x) => sum + TOKEN_KINDS.reduce((n, k) => n + (Number(x.tokens && x.tokens[k]) || 0), 0), 0);
const asksOf = (store, ticket) => store.spend.filter((x) => x.role === 'ask' && x.ticket === idOf(ticket)).length;
function noteAsk(store, ticket, session, at, tokens, models) {
  return noteSpend(store, session, 'ask', ticket, at, tokens, 1, models);
}
function noteTrace(store, session, ticket, task, at, counts) {
  const id = idOf(session);
  if (!id || !Number.isFinite(at) || !counts) return false;
  const c: Record<string, any> = {};
  for (const k of Object.keys(traceModes.KEYS)) c[k] = Math.max(0, Math.floor(Number(counts[k]) || 0));
  const was = store.traces.find((x) => x.id === id);
  const tk = idOf(ticket) || (was ? was.ticket : null), tsk = idOf(task) || (was ? was.task : null);
  if (was) {
    if (was.ticket === tk && was.task === tsk && Object.keys(c).every((k) => was.counts[k] === c[k])) return false;
    Object.assign(was, { ticket: tk, task: tsk, counts: c });
    return true;
  }
  store.traces.push({ id, at, ticket: tk, task: tsk, counts: c });
  return true;
}
function tracesOf(list, from, now) {
  const keys = Object.keys(traceModes.KEYS), mine = (list || []).filter((x) => x.at >= from);
  const share = (n, of) => (of ? round1((n / of) * 100) : null);
  const total = (rows, k) => rows.filter((x) => x.counts[k] > 0).length;
  const days = perDay(from, now, (day) => {
    const rows = mine.filter((x) => dayOf(x.at) === day), row = { day, sessions: rows.length };
    for (const k of keys) { row[k] = total(rows, k); row[k + 'Share'] = share(row[k], rows.length); }
    return row;
  });
  const totals: Record<string, any> = {};
  for (const k of keys) totals[k] = { label: traceModes.KEYS[k], sessions: total(mine, k), count: mine.reduce((a, x) => a + x.counts[k], 0), share: share(total(mine, k), mine.length) };
  return { sessions: mine.length, keys: traceModes.KEYS, totals, days };
}
const REFUSED_LIMITS = { triage_full: 'Triage full', pr_tickets_full: 'Too many tickets for one PR' };
function noteRefused(store, limit, at) {
  if (!REFUSED_LIMITS[limit] || !Number.isFinite(at)) return false;
  store.refused.push({ at, limit });
  return true;
}
function refusedOf(list, from, now) {
  const mine = (list || []).filter((x) => x.at >= from && REFUSED_LIMITS[x.limit]);
  const counts: Record<string, any> = {};
  for (const k of Object.keys(REFUSED_LIMITS)) counts[k] = mine.filter((x) => x.limit === k).length;
  return { total: mine.length, limits: REFUSED_LIMITS, counts, days: perDay(from, now, (day) => { const row = { day }; for (const k of Object.keys(REFUSED_LIMITS)) row[k] = mine.filter((x) => x.limit === k && dayOf(x.at) === day).length; return row; }) };
}
const ROLES_FILED = ['dev', 'reviewer', 'pm', 'manager'];
function noteFiled(store, role, at) {
  if (!ROLES_FILED.includes(role) || !Number.isFinite(at)) return false;
  store.filed.push({ at, role });
  return true;
}
function newTicketsOf(list, from, now, mergedDays) {
  const mine = (list || []).filter((x) => x.at >= from);
  const merged = mergedDays.reduce((a, d) => a + d.autopilot + d.person, 0);
  return {
    total: mine.length, byRole: ROLES_FILED.map((role) => ({ role, count: mine.filter((x) => x.role === role).length })), merged, perMergedPr: merged ? round1(mine.length / merged) : null,
    days: mergedDays.map((m) => ({ day: m.day, filed: mine.filter((x) => dayOf(x.at) === m.day).length, merged: m.autopilot + m.person }))
  };
}
function noteForm(store, whole, at) {
  if (typeof whole !== 'boolean' || !Number.isFinite(at)) return false;
  store.forms.push({ at, whole });
  return true;
}
function formsOf(list, from) {
  const mine = (list || []).filter((x) => x.at >= from);
  const whole = mine.filter((x) => x.whole).length;
  return { total: mine.length, whole, needDetail: mine.length - whole, share: mine.length ? Math.round((whole / mine.length) * 1000) / 10 : null };
}
const PROPOSAL_OUTCOMES = { 'filed-ready': 'Filed to Ready', 'filed-triage': 'Filed to Triage', noted: 'Noted', dropped: 'Dropped' };
const PROPOSAL_SOURCES = ['dev', 'reviewer', 'lead'];
function noteProposal(store, outcome, source, at) {
  if (!Object.hasOwn(PROPOSAL_OUTCOMES, outcome) || !PROPOSAL_SOURCES.includes(source) || !Number.isFinite(at)) return false;
  store.proposals.push({ at, outcome, source });
  return true;
}
function proposalsOf(list, from) {
  const mine = (list || []).filter((x) => x.at >= from);
  const count = (outcome, source) => mine.filter((x) => x.outcome === outcome && (!source || x.source === source)).length;
  return {
    total: mine.length,
    outcomes: Object.keys(PROPOSAL_OUTCOMES).map((outcome) => ({ outcome, label: PROPOSAL_OUTCOMES[outcome], count: count(outcome, null), bySource: PROPOSAL_SOURCES.map((source) => ({ source, count: count(outcome, source) })) })),
    sources: PROPOSAL_SOURCES.map((source) => ({ source, count: mine.filter((x) => x.source === source).length }))
  };
}
function noteReady(store, channel, count, at) {
  if (typeof channel !== 'string' || !channel || !Number.isInteger(count) || count < 0 || !Number.isFinite(at)) return false;
  if (store.ready.some((x) => x.channel === channel && dayOf(x.at) === dayOf(at))) return false;
  store.ready.push({ at, channel, count });
  return true;
}
function readyOf(list, channel, mergedDays) {
  const mine = (list || []).filter((x) => x.channel === channel);
  return { days: mergedDays.map((m) => { const x = mine.find((r) => dayOf(r.at) === m.day); return { day: m.day, ready: x ? x.count : null, merged: m.autopilot + m.person }; }) };
}
function noteLeftovers(store, count, at) {
  if (!(count > 0) || !Number.isFinite(at)) return false;
  store.leftovers.push({ at, count: Math.floor(count) });
  return true;
}
function leftoversOf(list, from, now) {
  const mine = (list || []).filter((x) => x.at >= from);
  return { total: mine.reduce((a, x) => a + x.count, 0), stops: mine.length, days: perDay(from, now, (day) => ({ day, count: mine.filter((x) => dayOf(x.at) === day).reduce((a, x) => a + x.count, 0) })) };
}
const GITHUB_SORTS = ['list', 'comments', 'read', 'write', 'merge'];
function noteGithub(store, sort, at) {
  if (!GITHUB_SORTS.includes(sort) || !Number.isFinite(at)) return false;
  const hour = Math.floor(at / HOUR) * HOUR;
  let row = store.github.find((x) => x.at === hour);
  if (!row) { row = { at: hour, list: 0, comments: 0, read: 0, write: 0, merge: 0 }; store.github.push(row); }
  row[sort]++;
  return true;
}
function githubOf(list, from) {
  const hours = (list || []).filter((x) => x.at + HOUR > from).sort((a, b) => a.at - b.at).map((x) => { const row = { hour: iso(x.at) }; for (const k of GITHUB_SORTS) row[k] = Math.max(0, Number(x[k]) || 0); return row; });
  const counts = Object.fromEntries(GITHUB_SORTS.map((k) => [k, hours.reduce((a, h) => a + h[k], 0)]));
  return { total: GITHUB_SORTS.reduce((a, k) => a + counts[k], 0), sorts: { list: 'List', comments: 'Comments', read: 'Read', write: 'Write', merge: 'Merge' }, counts, busiest: hours.reduce((m, h) => Math.max(m, GITHUB_SORTS.reduce((a, k) => a + h[k], 0)), 0), hours };
}
const MINUTE = 60 * 1000;
function noteQuiet(store, channel, since, from, now, work) {
  const key = idOf(channel);
  if (!key || ![since, from, now].every(Number.isFinite) || now < from) return false;
  const open = store.quiet.find((x) => x.channel === key && x.since === since && x.work === !!work);
  if (open) {
    if (open.at === now) return false;
    open.at = now;
    return true;
  }
  store.quiet.push({ at: now, channel: key, since, from, work: !!work });
  return true;
}
function quietOf(list, from, now) {
  const mine = (list || []).filter((x) => x.work && x.at > from);
  const minutes = (day) => {
    const lo = Date.parse(day), hi = lo + DAY;
    return Math.floor(mine.reduce((a, x) => a + Math.max(0, Math.min(x.at, hi, now) - Math.max(x.from, lo, from)), 0) / MINUTE);
  };
  const days = perDay(from, now, (day) => ({ day, minutes: minutes(day) }));
  return { target: 0, total: days.reduce((a, d) => a + d.minutes, 0), days };
}
function handDays(jams, from, now) {
  return perDay(from, now, (day) => ({ day, count: (jams || []).filter((j) => ms(j.at) >= from && byHand(j) && dayOf(ms(j.at)) === day).length }));
}
function zeroOf(input, from, now) {
  const quiet = quietOf(input.quiet, from, now), hand = handDays(input.jams, from, now);
  return { target: 0, quietMinutes: quiet.total, jamsFixedByHand: hand.reduce((a, d) => a + d.count, 0), days: quiet.days.map((d, i) => ({ day: d.day, quietMinutes: d.minutes, jamsFixedByHand: hand[i].count })) };
}
const WAKE_ROLES = ['lead', 'pm'];
const WAKE_COUNTS = ['turns', 'steps', 'input', 'cacheRead', 'cacheWrite', 'output'];
function noteWakes(store, session, role, at, got) {
  const id = idOf(session);
  if (!id || !WAKE_ROLES.includes(role) || !Number.isFinite(at) || !got || !Array.isArray(got.groups)) return false;
  const groups = got.groups.map((g) => {
    const o = { group: String(g.group), kind: g.kind ? String(g.kind) : null };
    for (const k of WAKE_COUNTS) o[k] = Math.max(0, Number(g[k]) || 0);
    return o;
  });
  const rec = { id, at, role, groups, steps: Math.max(0, Number(got.steps) || 0), context: { median: Math.max(0, Number(got.context && got.context.median) || 0), max: Math.max(0, Number(got.context && got.context.max) || 0) }, compactions: Math.max(0, Number(got.compactions) || 0) };
  const was = store.wakes.find((x) => x.id === id);
  if (was) {
    if (JSON.stringify(Object.assign({}, was, { at: 0 })) === JSON.stringify(Object.assign({}, rec, { at: 0 }))) return false;
    Object.assign(was, rec, { at: was.at });
    return true;
  }
  store.wakes.push(rec);
  return true;
}
function wakesOf(list, from) {
  const roles: Record<string, any> = {};
  for (const r of WAKE_ROLES) roles[r] = { sessions: [], groups: [] };
  const rows: Record<string, any> = {};
  for (const x of (list || []).filter((w) => w.at >= from && WAKE_ROLES.includes(w.role))) {
    roles[x.role].sessions.push({ id: x.id, at: iso(x.at), steps: x.steps, medianContext: x.context.median, maxContext: x.context.max, compactions: x.compactions });
    const mine = rows[x.role] || (rows[x.role] = new Map());
    for (const g of x.groups) {
      const key = g.group + ':' + (g.kind || '');
      const row = mine.get(key) || Object.assign({ group: g.group, kind: g.kind || null }, Object.fromEntries(WAKE_COUNTS.map((k) => [k, 0])));
      for (const k of WAKE_COUNTS) row[k] += g[k];
      mine.set(key, row);
    }
  }
  for (const r of WAKE_ROLES) {
    roles[r].groups = rows[r] ? [...rows[r].values()].sort((a, b) => b.cacheRead - a.cacheRead) : [];
    roles[r].sessions.sort((a, b) => a.at.localeCompare(b.at));
  }
  return { estimate: true, roles };
}
const zeroKinds = () => ({ tokens: 0, input: 0, cacheWrite: 0, cacheRead: 0, output: 0 });
const addKinds = (to, t) => { for (const k of TOKEN_KINDS) { const n = Number(t && t[k]) || 0; to[k] += n; to.tokens += n; } return to; };
const noCost = () => ({ usd: 0, guess: false, unpriced: 0 });
function addCost(to, p) { to.usd += p.usd; if (p.guess) to.guess = true; if (p.unpriced) to.unpriced++; return to; }
const SPEND_LABEL = 'estimated at API prices';
function spendOf(list, from, now, mergedTickets, mergedCounts, table = prices.TABLE) {
  const inRange = (list || []).filter((x) => x.at >= from);
  const mine = inRange.filter((x) => SPEND_ROLES.includes(x.role));
  const checks = inRange.filter((x) => x.role === CHECK_ROLE && x.ticket);
  const roles: Record<string, any> = {};
  for (const r of SPEND_ROLES) roles[r] = Object.assign({ sessions: 0, turns: 0, cost: noCost() }, zeroKinds());
  const byTicket = new Map<any, any>(), byDay = new Map<any, any>(), none = zeroKinds(), all = noCost();
  for (const x of mine) {
    const n = tokenTotal(x.tokens), p = prices.priceModels(x.models, table);
    addCost(all, p);
    roles[x.role].sessions++; roles[x.role].turns += Number(x.turns) || 0; addKinds(roles[x.role], x.tokens); addCost(roles[x.role].cost, p);
    const day = byDay.get(dayOf(x.at)) || Object.assign({ roles: {}, costByRole: {}, cost: noCost() }, zeroKinds());
    addKinds(day, x.tokens); addCost(day.cost, p);
    addKinds(day.roles[x.role] || (day.roles[x.role] = zeroKinds()), x.tokens);
    addCost(day.costByRole[x.role] || (day.costByRole[x.role] = noCost()), p);
    byDay.set(dayOf(x.at), day);
    if (!x.ticket) { addKinds(none, x.tokens); continue; }
    const row = byTicket.get(x.ticket) || { ticket: x.ticket, tokens: 0, cost: noCost(), roles: {} };
    row.tokens += n;
    addCost(row.cost, p); addCost(row.roles[x.role] || (row.roles[x.role] = noCost()), p);
    byTicket.set(x.ticket, row);
  }
  for (const x of checks) {
    const p = prices.priceModels(x.models, table), row = byTicket.get(x.ticket) || { ticket: x.ticket, tokens: 0, cost: noCost(), roles: {} };
    row.tokens += tokenTotal(x.tokens);
    addCost(row.cost, p); addCost(row.roles.pm || (row.roles.pm = noCost()), p);
    byTicket.set(x.ticket, row);
    for (const k of TOKEN_KINDS) { const n = Math.min(none[k], Number(x.tokens && x.tokens[k]) || 0); none[k] -= n; none.tokens -= n; }
  }
  const merged = [...byTicket.values()].filter((t) => mergedTickets.has(t.ticket));
  const mergedTokens = merged.reduce((a, t) => a + t.tokens, 0);
  const mergedCost = noCost();
  for (const r of SPEND_ROLES) roles[r].costMerged = noCost();
  for (const t of merged) {
    mergedCost.usd += t.cost.usd; mergedCost.unpriced += t.cost.unpriced; mergedCost.guess = mergedCost.guess || t.cost.guess;
    for (const [r, c] of Object.entries<any>(t.roles)) { const to = roles[r].costMerged; to.usd += c.usd; to.unpriced += c.unpriced; to.guess = to.guess || c.guess; }
  }
  const per = (usd) => (merged.length ? usd / merged.length : null);
  for (const r of SPEND_ROLES) roles[r].usdPerMerged = per(roles[r].costMerged.usd);
  const biggest = mine.map((x) => Object.assign({ role: x.role, ticket: x.ticket || null, turns: Number(x.turns) || 0 }, addKinds(zeroKinds(), x.tokens))).sort((a, b) => b.tokens - a.tokens).slice(0, SPEND_TOP);
  return {
    estimate: true,
    prices: { version: table.version, checked: table.checked, label: SPEND_LABEL },
    roles,
    tokens: SPEND_ROLES.reduce((a, r) => a + roles[r].tokens, 0),
    cost: all,
    costMerged: mergedCost,
    usdPerMerged: per(mergedCost.usd),
    noTicket: none,
    days: perDay(from, now, (day) => {
      const d = byDay.get(day) || Object.assign({ roles: {}, costByRole: {}, cost: noCost() }, zeroKinds()), m = mergedCounts.get(day) || 0;
      return Object.assign({ day }, { tokens: d.tokens, input: d.input, cacheWrite: d.cacheWrite, cacheRead: d.cacheRead, output: d.output, roles: d.roles, cost: d.cost, costByRole: d.costByRole, usdPerMerged: m ? d.cost.usd / m : null, merged: m, tokensPerMerged: m ? Math.round(d.tokens / m) : null });
    }),
    biggest,
    mergedTickets: merged.length,
    tokensPerMerged: merged.length ? Math.round(mergedTokens / merged.length) : null
  };
}
function noteReview(store, pr, round, at) {
  const id = idOf(pr);
  if (!id || store.reviews.some((x) => x.pr === id && x.round === (round || 0))) return false;
  store.reviews.push({ pr: id, round: round || 0, at });
  return true;
}

function bucketed(rows, from, size, fields, peak = false) {
  const groups = new Map<any, any>();
  for (const row of rows) {
    if (row[0] < from) continue;
    const at = Math.floor(row[0] / size) * size, g = groups.get(at) || { n: 0, sum: fields.map(() => 0) };
    g.n++; fields.forEach((_, i) => { const v = Number(row[i + 1]) || 0; g.sum[i] = peak ? Math.max(g.sum[i], v) : g.sum[i] + v; });
    groups.set(at, g);
  }
  return [...groups.entries()].sort((a, b) => a[0] - b[0]).map(([at, g]) => Object.assign({ at: iso(at) }, ...fields.map((f, i) => ({ [f]: round1(peak ? g.sum[i] : g.sum[i] / g.n) }))));
}

const MB = 1048576;
const kills = (r) => (Number.isFinite(r[7]) ? r[7] : null);
function oomKillsOf(room, from) {
  const rows = (room || []).filter((r) => kills(r) !== null), out = [];
  for (let i = 1; i < rows.length; i++) if (rows[i][0] >= from && rows[i][7] > rows[i - 1][7]) out.push(rows[i][0]);
  return out;
}
const mean4 = (list) => (list.length ? Math.round((list.reduce((a, b) => a + b, 0) / list.length) * 10000) / 10000 : null);
function memoryPoints(room, from, bucket) {
  const groups = new Map<any, any>();
  let last = null;
  for (const r of room || []) {
    const was = last;
    if (kills(r) !== null) last = kills(r);
    if (r[0] < from) continue;
    const at = Math.floor(r[0] / bucket) * bucket, g = groups.get(at) || { n: 0, mem: 0, lim: 0, parts: 0, anon: 0, file: 0, killed: false, mp: [], cp: [], ms: [], cs: [] };
    g.n++; g.mem += r[2] / MB; g.lim += r[3] / MB;
    if (Number.isFinite(r[5]) && Number.isFinite(r[6])) { g.parts++; g.anon += r[5] / MB; g.file += r[6] / MB; }
    for (const [list, i] of [[g.mp, 9], [g.cp, 10], [g.ms, 12], [g.cs, 13]] as const) if (Number.isFinite(r[i])) list.push(r[i]);
    if (was !== null && kills(r) !== null && kills(r) > was) g.killed = true;
    groups.set(at, g);
  }
  return [...groups.entries()].sort((a, b) => a[0] - b[0]).map(([at, g]) => ({
    at: iso(at), memoryMb: round1(g.mem / g.n), limitMb: round1(g.lim / g.n),
    programMb: g.parts ? round1(g.anon / g.parts) : null, cacheMb: g.parts ? round1(g.file / g.parts) : null, killed: g.killed,
    memoryShare: mean4(g.ms), cpuShare: mean4(g.cs), memoryPressure: mean4(g.mp), cpuPressure: mean4(g.cp),
  }));
}

const mergePoints = (cpu, mem) => cpu.map((p, i) => ({ ...p, ...mem[i] }));

function mergedAtOf(task) {
  const m = (task.history || []).find((x) => x.type === 'merged' && x.pr === task.pr);
  if (m) return m.at;
  const d = (task.history || []).find((x) => x.type === 'moved' && x.to === 'done');
  return task.pr && task.state === 'done' && d ? d.at : null;
}
function startsOf(reviews, pr) {
  return reviews.filter((x) => x.pr === pr).map((x) => x.at).sort((a, b) => a - b);
}
function addTo(parts, name, millis) { parts[name] = (parts[name] || 0) + Math.max(0, millis); }
function partsOf(task, run, reviews, start, end) {
  const parts: Record<string, any> = {}, starts = task && task.pr ? startsOf(reviews, task.pr) : [];
  if (!task) {
    const pr = run && run.prAt ? ms(run.prAt) : null;
    if (pr && pr > start && pr < end) { addTo(parts, 'building', pr - start); addTo(parts, 'in_review', end - pr); } else addTo(parts, 'building', end - start);
    return parts;
  }
  const close = (state, a, b) => {
    a = Math.max(a, start); b = Math.min(b, end);
    if (b <= a) return;
    if (state === 'building') addTo(parts, 'building', b - a);
    else if (state === 'changes_requested') addTo(parts, 'fixing', b - a);
    else if (state === 'waiting_on_you') addTo(parts, 'waiting_you', b - a);
    else if (state === 'in_review' || state === 'queued') {
      const s = starts.find((x) => x >= a && x <= b);
      if (s) { addTo(parts, 'waiting_review', s - a); addTo(parts, 'in_review', b - s); } else addTo(parts, 'in_review', b - a);
    }
  };
  let state = 'building', since = start;
  for (const h of (task.history || []).filter((x) => x.type === 'moved').sort((a, b) => (a.at < b.at ? -1 : 1))) {
    if (ms(h.at) < start) { state = h.to; continue; }
    close(state, since, ms(h.at)); state = h.to; since = ms(h.at);
    if (state === 'done') return parts;
  }
  close(state, since, end);
  return parts;
}

function ghostOf(run) {
  if (!run || !run.moves || !run.moves.length) return null;
  const history = run.moves.map((m) => ({ type: 'moved', to: m.state, at: m.at, by: m.by, note: m.note }));
  if (run.mergedAt) history.push({ type: 'merged', at: run.mergedAt, pr: run.pr });
  return { id: run.task, ticket: run.ticket, pr: run.pr, state: 'done', createdAt: run.startedAt, history };
}
function withGhosts(input) {
  const tasks = input.tasks || [], have = new Set(tasks.map((t) => t.id));
  return tasks.concat((input.runs || []).filter((r) => !have.has(r.task)).map(ghostOf).filter(Boolean));
}
function shipped(input, from) {
  const tasks = withGhosts(input), runs = input.runs || [], reviews = input.reviews || [];
  const seen = new Set(), out = [];
  const add = (task, run) => {
    const mergedIso = (run && run.mergedAt) || (task && mergedAtOf(task));
    if (!mergedIso || ms(mergedIso) < from) return;
    const start = ms(run ? run.startedAt : task.createdAt), end = ms(mergedIso);
    const parts = partsOf(task, run, reviews, start, end);
    const changes = task ? (task.history || []).filter((x) => x.type === 'moved' && x.to === 'changes_requested').length : (run.verdicts || []).filter((v) => v.kind === 'fix').length;
    out.push({ ticket: idOf((run && run.ticket) || (task && task.ticket)), at: end, by: run ? (run.mergedBy === 'Autopilot' ? 'autopilot' : 'person') : 'person', run, parts, minutes: round1((end - start) / 60000), rounds: changes + 1, hasPr: !!(task ? task.pr : run.pr) });
  };
  for (const r of runs) { const t = tasks.find((x) => x.id === r.task) || null; seen.add(r.task); add(t, r); }
  for (const t of tasks) if (!seen.has(t.id)) add(t, null);
  return out.sort((a, b) => a.at - b.at);
}

function waitsOf(input, from, now) {
  const out = [], byTask = new Map<any, any>((input.runs || []).filter((r) => r.task).map((r) => [r.task, r]));
  for (const h of input.hands || []) {
    const at = ms(h.at);
    if (at >= from) out.push({ at, millis: (h.endedAt ? ms(h.endedAt) : now) - at, reason: 'question' });
  }
  for (const task of withGhosts(input)) {
    const hist = task.history || [], run = byTask.get(task.id);
    hist.forEach((x, i) => {
      if (x.type !== 'moved' || x.to !== 'waiting_on_you' || ms(x.at) < from) return;
      const next = hist.slice(i + 1).find((y) => y.type === 'moved' || y.type === 'merged');
      if (x.by === 'Autopilot' && next && next.type === 'moved' && next.by === 'Autopilot' && /, so the task is back\.$/.test(next.note || '')) return;
      const why = run && run.handed ? run.handed.reason : null;
      const reason = why === 'protected-file' ? 'protected' : why === 'rounds' ? 'rounds' : run && run.blocked && run.blocked.reason === 'question' ? 'question' : task.pr ? 'merge' : 'other';
      out.push({ at: ms(x.at), millis: (next ? ms(next.at) : now) - ms(x.at), reason });
    });
  }
  return out.sort((a, b) => a.at - b.at);
}

function spells(rows, from, test) {
  const out = [];
  let open = null;
  for (const row of rows.filter((x) => x[0] >= from)) {
    if (test(row)) { if (open) open.n++; else { open = { at: row[0], n: 1 }; out.push(open); } } else open = null;
  }
  return out.map((s) => ({ at: s.at, millis: s.n * EVERY_MS }));
}
function stallsOf(input, from, now) {
  const out = [], runs = input.runs || [], reviews = input.reviews || [];
  const add = (kind, at, millis) => { if (at >= from) out.push({ kind, at, millis: Math.max(0, millis) }); };
  for (const e of input.events || []) {
    const at = ms(e.at), end = e.endedAt ? ms(e.endedAt) : now;
    if (e.kind === 'stall') add('silent', at, end - at);
    else if (e.kind === 'not_started') add('not-started', at, end - at);
    else if (e.kind === 'crash') add('other', at, 0);
  }
  const taskOf = new Map<any, any>((input.tasks || []).map((t) => [t.id, t]));
  const blockEnd = (run) => {
    const end = ms(run.mergedAt || (run.handed && run.handed.at) || iso(now)), task = taskOf.get(run.task), from = ms(run.blocked.at);
    if (!task) return end;
    const hist = task.history || [], moved = hist.find((x) => MOVES.includes(x.type) && ms(x.at) > from);
    if (moved) return Math.min(end, ms(moved.at));
    return end;
  };
  for (const run of runs) {
    if (run.blocked && BLOCKED_KIND[run.blocked.reason]) add(BLOCKED_KIND[run.blocked.reason], ms(run.blocked.at), blockEnd(run) - ms(run.blocked.at));
    if (run.handed && run.handed.reason === 'news-untold') {
      const last = (run.verdicts || []).map((v) => ms(v.at)).sort((a, b) => b - a)[0] || ms(run.handed.at);
      add('news-untold', ms(run.handed.at), ms(run.handed.at) - last);
    }
  }
  const lost = new Set(runs.filter((r) => r.blocked && r.blocked.reason === 'reviewer-not-started').map((r) => r.task));
  for (const task of input.tasks || []) {
    if (lost.has(task.id) || !task.pr) continue;
    const entry = (task.history || []).find((x) => x.type === 'moved' && x.to === 'in_review');
    if (!entry) continue;
    const first = startsOf(reviews, task.pr).find((x) => x >= ms(entry.at));
    if (first && first - ms(entry.at) > WAIT_MINUTES * 60000) add('no-first-review', ms(entry.at), first - ms(entry.at));
  }
  for (const s of spells(input.desks || [], from, (r) => r[5] === 0)) add('desks-full', s.at, s.millis);
  for (const s of spells(input.desks || [], from, (r) => r[6] > 0)) add('main-red', s.at, s.millis);
  const kinds: Record<string, any> = {};
  const row = (kind) => kinds[kind] || (kinds[kind] = { kind, label: STALLS[kind], detected: { count: 0, millis: 0 }, hand: { count: 0, millis: 0 } });
  for (const s of out) { const r = row(s.kind).detected; r.count++; r.millis += s.millis; }
  for (const j of input.jams || []) {
    const at = ms(j.at);
    if (at < from || !counted(j) || j.by === AUTOPILOT || j.by === LEAD || j.by === RELAY) continue;
    const r = row(j.kind)[j.by === ROOM ? 'detected' : 'hand'];
    r.count++; r.millis += j.since ? Math.max(0, at - ms(j.since)) : 0;
  }
  const side = (x) => ({ count: x.count, hours: hours(x.millis) });
  return Object.values<any>(kinds).map((k) => ({ kind: k.kind, label: k.label, detected: side(k.detected), hand: side(k.hand), count: k.detected.count, hours: hours(k.detected.millis) }))
    .sort((a, b) => (b.detected.hours + b.hand.hours) - (a.detected.hours + a.hand.hours) || (b.detected.count + b.hand.count) - (a.detected.count + a.hand.count) || (a.kind < b.kind ? -1 : 1));
}

function leadOf(jams, from) {
  const mine = (jams || []).filter((j) => ms(j.at) >= from && counted(j) && j.by === LEAD);
  const part = (outcome) => mine.filter((j) => (j.outcome || 'fixed') === outcome);
  const byKind = (list) => {
    const counts: Record<string, any> = {};
    for (const j of list) counts[j.kind] = (counts[j.kind] || 0) + 1;
    return Object.entries<any>(counts).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([kind, count]) => ({ kind, label: JAM_KINDS[kind], count }));
  };
  const fixed = part('fixed'), passed = part('passed'), seen = part('seen');
  const acts = fixed.filter((j) => j.since).map((j) => ({ ticket: idOf(j.ticket), pr: idOf(j.pr), kind: j.kind, minutes: round1(Math.max(0, ms(j.at) - ms(j.since)) / 60000) }));
  const channels = (jams || []).filter((j) => ms(j.at) >= from && counted(j) && j.by === ROOM && failuresPlan.JAM_KINDS.includes(j.kind));
  return {
    available: mine.length > 0 || channels.length > 0,
    timeToAct: { count: acts.length, medianMinutes: median(acts.map((x) => x.minutes)), slowest: acts.slice().sort((a, b) => b.minutes - a.minutes).slice(0, SLOWEST) },
    fixed: { total: fixed.length, kinds: byKind(fixed) },
    passed: { total: passed.length, kinds: byKind(passed) },
    neverActed: { total: seen.length, kinds: byKind(seen) },
    failures: { channels: channels.length, prsBlocked: channels.reduce((a, j) => a + (Number(j.blocked) || 0), 0), medianHours: median(channels.filter((j) => j.since).map((j) => hours(ms(j.at) - ms(j.since)))) }
  };
}

function outcomesOf(runs, from) {
  const counts = { success: 0, flawed: 0, blocked: 0, manual: 0, open: 0 }, reasons = { flawed: {}, blocked: {}, manual: {} }, stops = {};
  for (const run of runs.filter((r) => ms(r.startedAt) >= from)) {
    const o = runsOf.outcomeOf(run) || 'open';
    counts[o]++;
    const why = o === 'blocked' ? run.blocked.reason : o === 'manual' ? (run.handed ? run.handed.reason : 'merged-by-person') : o === 'flawed' ? ((run.verdicts || []).some((v) => v.kind === 'fix') ? 'review-sent-back' : 'fix-after-merge') : null;
    if (why) reasons[o][why] = (reasons[o][why] || 0) + 1;
    if (o === 'blocked' && run.blocked.stop) stops[run.blocked.stop] = (stops[run.blocked.stop] || 0) + 1;
  }
  const top = (o) => Object.entries<any>(reasons[o]).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, TOP_REASONS).map(([reason, count]) => ({ reason, label: runsOf.REASONS[reason] || (reason === 'review-sent-back' ? 'a review asked for a fix' : reason === 'fix-after-merge' ? 'a bug ticket named it after it merged' : reason), count }));
  const stopped = Object.entries<any>(stops).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([kind, count]) => ({ kind, label: stopReason.labelOf(kind) || kind, retry: stopReason.retryable(kind), count }));
  return { counts, reasons: { flawed: top('flawed'), blocked: top('blocked'), manual: top('manual') }, stops: stopped };
}

function perDay(from, now, make) {
  const out = [];
  for (let at = Date.parse(dayOf(from)); at <= now; at += DAY) out.push(make(dayOf(at)));
  return out;
}

function briefsOf(list, from) {
  const sizes = [];
  for (const task of list || []) for (const h of task.history || []) if (h && h.type === 'briefed' && Number.isFinite(h.bytes) && h.bytes >= 0 && ms(h.at) >= from) sizes.push({ ticket: idOf(task.ticket) || idOf(task.id), bytes: h.bytes });
  const largest = sizes.reduce((m, x) => (!m || x.bytes > m.bytes ? x : m), null);
  return { count: sizes.length, medianBytes: median(sizes.map((x) => x.bytes)), largestBytes: largest ? largest.bytes : null, largestTicket: largest ? largest.ticket : null };
}

function build(input) {
  const now = input.now, key = rangeOf(input.range) || '7d', size = RANGES[key], from = now - size.days * DAY;
  const items = shipped(input, from), desks = input.desks || [];
  const waits = waitsOf(input, from, now), stalls = stallsOf(input, from, now);
  const mergedDays = perDay(from, now, (day) => ({ day, autopilot: items.filter((x) => x.by === 'autopilot' && dayOf(x.at) === day).length, person: items.filter((x) => x.by === 'person' && dayOf(x.at) === day).length }));
  const tickets = items.map((x) => ({ ticket: x.ticket, mergedAt: iso(x.at), minutes: x.minutes, parts: Object.fromEntries(Object.keys(PARTS).map((p) => [p, round1((x.parts[p] || 0) / 60000)])) }));
  const totals = Object.fromEntries(Object.keys(PARTS).map((p) => [p, round1(tickets.reduce((a, t) => a + t.parts[p], 0))]));
  const withRun = items.filter((x) => x.run);
  const handFixed = new Set((input.jams || []).filter((j) => byHand(j) && idOf(j.ticket)).map((j) => idOf(j.ticket)));
  const noPerson = withRun.filter((x) => x.by === 'autopilot' && !x.run.handed && !handFixed.has(x.ticket));
  const waitDays = perDay(from, now, (day) => {
    const mine = waits.filter((w) => dayOf(w.at) === day), row = { day, count: mine.length, minutes: round1(mine.reduce((a, w) => a + w.millis, 0) / 60000) };
    for (const r of Object.keys(WAIT_REASONS)) row[r] = mine.filter((w) => w.reason === r).length;
    return row;
  });
  const rounds = { 1: 0, 2: 0, 3: 0 };
  for (const x of items.filter((y) => y.hasPr)) rounds[Math.min(3, x.rounds)]++;
  const pmDays = perDay(from, now, (day) => {
    const mine = (input.pm || []).filter((x) => dayOf(x.at) === day), sum = (k) => mine.reduce((a, x) => a + (Number(x[k]) || 0), 0);
    return { day, checked: sum('checked'), held: sum('held'), closed: sum('closed'), merged: sum('merged'), moved: sum('moved') };
  });
  const checkDays = perDay(from, now, (day) => {
    const mine = (input.pm || []).filter((x) => dayOf(x.at) === day), sum = (k) => mine.reduce((a, x) => a + (Number(x[k]) || 0), 0);
    return { day, byCode: sum('byCode'), toPm: sum('toPm'), unanswered: sum('unanswered') };
  });
  return {
    ok: true, at: iso(now), range: key, days: size.days, since: iso(from), keptDays: KEEP_DAYS, bucketMinutes: size.bucket / 60000,
    numbers: {
      merged: items.length, medianMinutes: median(items.map((x) => x.minutes)), waitingOnYouHours: hours(waits.reduce((a, w) => a + w.millis, 0)),
      stalledHours: round1(stalls.reduce((a, s) => a + s.hours, 0)),
      jamsFixedByHand: (input.jams || []).filter((j) => ms(j.at) >= from && byHand(j)).length,
      quietMinutes: quietOf(input.quiet, from, now).total,
      noHelpShare: withRun.length ? round1((withRun.filter((x) => runsOf.outcomeOf(x.run) === 'success').length / withRun.length) * 100) : null,
      noPersonShare: withRun.length ? round1((noPerson.length / withRun.length) * 100) : null
    },
    merged: { days: mergedDays },
    headToHead: sideBySide.build({ pairs: input.headToHead }),
    perTicket: { parts: PARTS, medianMinutes: median(items.map((x) => x.minutes)), tickets: tickets.slice(-MAX_ITEMS) },
    where: { parts: PARTS, minutes: totals },
    outcomes: outcomesOf(input.runs || [], from),
    stalls: { kinds: stalls },
    waits: { reasons: WAIT_REASONS, days: waitDays, items: waits.slice(-MAX_ITEMS).map((w) => ({ at: iso(w.at), minutes: round1(Math.max(0, w.millis) / 60000), reason: w.reason })) },
    rounds: { prs: [{ rounds: '1', count: rounds[1] }, { rounds: '2', count: rounds[2] }, { rounds: '3 or more', count: rounds[3] }] },
    desks: { points: bucketed(desks, from, size.bucket, ['working', 'idle', 'waiting', 'stuck', 'free']) },
    load: { points: mergePoints(bucketed((input.room || []).map((r) => [r[0], r[1]]), from, size.bucket, ['cpu']), memoryPoints(input.room, from, size.bucket)), delay: { points: bucketed((input.room || []).filter((r) => Number.isFinite(r[4])).map((r) => [r[0], r[4]]), from, size.bucket, ['delayMs'], true) } },
    lead: leadOf(input.jams, from),
    relayFixed: workerAlive.fixesOf((input.jams || []).filter(byRelay), now, JAM_KINDS),
    undone: undonePlan.summary(input.undone, from),
    skills: skillsOf(input.skills, from, handedOf(input.runs)),
    briefs: briefsOf(input.tasks, from),
    findings: findings.summary(input.findings || [], from),
    wakes: wakesOf(input.wakes, from),
    refused: refusedOf(input.refused, from, now),
    newTickets: newTicketsOf(input.filed, from, now, mergedDays),
    form: formsOf(input.forms, from),
    proposals: proposalsOf(input.proposals, from),
    ready: readyOf(input.ready, input.channel, mergedDays),
    leftovers: leftoversOf(input.leftovers, from, now),
    github: githubOf(input.github, from),
    zero: zeroOf(input, from, now),
    traces: tracesOf(input.traces, from, now),
    spend: spendOf(input.spend, from, now, new Set(items.map((x) => x.ticket).filter(Boolean)), items.reduce((m, x) => m.set(dayOf(x.at), (m.get(dayOf(x.at)) || 0) + 1), new Map()), input.prices),
    redWeeks: redWeeks.weeks(input.reds, now),
    dora: dora.build({ now, from, days: size.days, updates: input.updates, reds: input.reds, tickets }),
    pm: { available: pmDays.some((d) => d.checked || d.held || d.closed || d.merged || d.moved) || checkDays.some((d) => d.byCode || d.toPm || d.unanswered), days: pmDays, checks: { byCode: checkDays.reduce((a, d) => a + d.byCode, 0), toPm: checkDays.reduce((a, d) => a + d.toPm, 0), unanswered: checkDays.reduce((a, d) => a + d.unanswered, 0), days: checkDays } }
  };
}

const cell = (v) => { const s = v === null || v === undefined ? '' : String(v); return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
function csv(data) {
  const rows = [['chart', 'when', 'label', 'series', 'value']];
  const add = (chart, when, label, series, value) => rows.push([chart, when, label, series, value]);
  for (const [k, v] of Object.entries<any>(data.numbers)) add('numbers', '', '', k, v);
  for (const d of data.merged.days) { add('merged', d.day, '', 'autopilot', d.autopilot); add('merged', d.day, '', 'person', d.person); }
  for (const t of data.perTicket.tickets) for (const p of Object.keys(data.perTicket.parts)) add('time_per_ticket', t.mergedAt, t.ticket, p, t.parts[p]);
  for (const p of Object.keys(data.where.parts)) add('where_the_time_went', '', '', p, data.where.minutes[p]);
  for (const [o, n] of Object.entries<any>(data.outcomes.counts)) add('outcomes', '', '', o, n);
  for (const [o, list] of Object.entries<any>(data.outcomes.reasons)) for (const r of list) add('outcome_reasons', '', r.reason, o, r.count);
  for (const x of data.outcomes.stops) add('stop_kinds', '', x.kind, 'blocked', x.count);
  for (const s of data.stalls.kinds) for (const side of ['detected', 'hand']) { add('stalls', '', s.kind, side + '_count', s[side].count); add('stalls', '', s.kind, side + '_hours', s[side].hours); }
  for (const d of data.waits.days) for (const r of Object.keys(data.waits.reasons)) add('waits_on_you', d.day, '', r, d[r]);
  for (const w of data.waits.items) add('wait_minutes', w.at, w.reason, 'minutes', w.minutes);
  for (const r of data.rounds.prs) add('review_rounds', '', r.rounds, 'prs', r.count);
  for (const p of data.desks.points) for (const s of ['working', 'idle', 'waiting', 'stuck', 'free']) add('desks', p.at, '', s, p[s]);
  for (const p of data.load.points) { add('room_load', p.at, '', 'cpu_percent_of_one_core', p.cpu); add('room_load', p.at, '', 'memory_mb', p.memoryMb); if (p.programMb !== null) add('room_load', p.at, '', 'program_memory_mb', p.programMb); for (const [k, v] of [['memory_share_of_limit', p.memoryShare], ['cpu_share_of_limit', p.cpuShare], ['memory_pressure_share', p.memoryPressure], ['cpu_pressure_share', p.cpuPressure]]) if (v !== null && v !== undefined) add('room_load', p.at, '', k, v); }
  for (const p of data.load.delay.points) add('relay_delay', p.at, '', 'p99_ms', p.delayMs);
  for (const m of data.improving ? data.improving.measures : []) for (const w of ['first', 'last', 'now']) add('improving', w, m.name, m.key, m[w]);
  for (const t of data.moves || []) add('improvement_tickets', t.ticket, t.measure, t.outcome, t.now);
  for (const h of data.github.hours) for (const k of Object.keys(data.github.sorts)) add('github_requests', h.hour, '', k, h[k]);
  for (const d of data.zero.days) { add('zero_target', d.day, '', 'quiet_minutes', d.quietMinutes); add('zero_target', d.day, '', 'jams_fixed_by_hand', d.jamsFixedByHand); }
  for (const d of data.leftovers.days) add('leftover_processes_stopped', d.day, '', 'count', d.count);
  for (const d of data.newTickets.days) { add('new_tickets', d.day, '', 'filed', d.filed); add('new_tickets', d.day, '', 'merged_prs', d.merged); }
  for (const o of data.proposals.outcomes) for (const x of o.bySource) add('proposals', o.outcome, '', x.source, x.count);
  for (const d of data.ready.days) if (d.ready !== null) add('ready_tickets', d.day, '', 'ready', d.ready);
  for (const d of data.refused.days) for (const k of Object.keys(data.refused.limits)) add('refused_tickets', d.day, '', k, d[k]);
  for (const r of data.relayFixed.rows) data.relayFixed.days.forEach((day, i) => add('relay_fixed', day, r.kind, r.worker, r.days[i]));
  const lead = data.lead;
  add('lead', '', '', 'minutes_to_act_median', lead.timeToAct.medianMinutes);
  for (const x of lead.timeToAct.slowest) add('lead_slowest', '', (x.pr || x.ticket || '') + ' ' + x.kind, 'minutes', x.minutes);
  for (const o of ['fixed', 'passed', 'neverActed']) for (const k of lead[o].kinds) add('lead_' + o, '', k.kind, 'jams', k.count);
  for (const w of data.undone.workers) for (const k of Object.keys(w.kinds)) add('undone_by_person', '', w.worker + ' ' + k, 'actions', w.kinds[k]);
  add('lead', '', '', 'failure_channels', lead.failures.channels);
  add('lead', '', '', 'failure_prs_blocked', lead.failures.prsBlocked);
  for (const w of data.redWeeks) { add('red_weeks', w.from, '', 'red_runs', w.reds); add('red_weeks', w.from, '', 'timeouts_in_untouched_tests', w.timeouts); }
  const d4 = data.dora, na = d4.enough ? '' : 'not enough data';
  add('dora', '', '', 'updates_kept', d4.updatesKept);
  add('dora', '', 'deployment_frequency', 'updates', d4.enough ? d4.deployment.count : na);
  add('dora', '', 'deployment_frequency', 'updates_per_day', d4.enough ? d4.deployment.perDay : na);
  add('dora', '', 'lead_time', 'prs', d4.enough ? d4.leadTime.count : na);
  add('dora', '', 'lead_time', 'median_minutes', d4.enough ? d4.leadTime.medianMinutes : na);
  for (const x of d4.enough ? d4.leadTime.slowest : []) add('dora_lead_time_slowest', '', 'PR ' + x.pr, 'minutes', x.minutes);
  add('dora', '', 'ticket_to_merge', 'median_minutes', d4.leadTime.ticketToMerge.medianMinutes);
  for (const x of d4.leadTime.ticketToMerge.slowest) add('dora_ticket_to_merge_slowest', '', x.ticket, 'minutes', x.minutes);
  add('dora', '', 'change_failure_rate', 'updates', d4.enough ? d4.changeFailure.updates : na);
  add('dora', '', 'change_failure_rate', 'updates_followed_by_failure', d4.enough ? d4.changeFailure.failed : na);
  add('dora', '', 'change_failure_rate', 'percent', d4.enough ? d4.changeFailure.ratePercent : na);
  for (const k of Object.keys(d4.changeFailure.kinds)) add('dora', '', 'failures', k, d4.changeFailure.kinds[k]);
  add('dora', '', 'time_to_restore', 'median_minutes', d4.enough ? d4.restore.medianMinutes : na);
  add('dora', '', 'time_to_restore', 'longest_minutes', d4.enough ? d4.restore.longestMinutes : na);
  for (const d of data.pm.days) for (const s of ['checked', 'held', 'closed', 'merged', 'moved']) add('pm', d.day, '', s, d[s]);
  for (const d of data.pm.checks.days) for (const s of ['byCode', 'toPm', 'unanswered']) add('pm_checks', d.day, '', s, d[s]);
  for (const l of data.findings.labels) for (const s of ['count', 'fixNow', 'falseAlarms', 'fixed', 'unmeasured']) add('review_findings', '', l.label, s, l[s]);
  for (const f of data.findings.files) add('finding_files', '', f.file, 'count', f.count);
  for (const r of Object.keys(data.spend.roles)) for (const k of ['sessions', 'turns', 'tokens', ...TOKEN_KINDS]) add('tokens_by_role', '', r, k, data.spend.roles[r][k]);
  for (const d of data.spend.days) {
    add('tokens_per_merged', d.day, '', 'tokens', d.tokensPerMerged);
    for (const r of Object.keys(d.roles)) for (const k of ['tokens', ...TOKEN_KINDS]) add('tokens_by_role_and_day', d.day, r, k, d.roles[r][k]);
  }
  const money = (kind, day, who, c) => { add(kind, day, who, 'usd', c.usd); add(kind, day, who, 'unpriced_sessions', c.unpriced); add(kind, day, who, 'guess', c.guess ? 1 : 0); };
  for (const r of Object.keys(data.spend.roles)) { money('usd_by_role', '', r, data.spend.roles[r].cost); add('usd_per_merged_by_role', '', r, 'usd', data.spend.roles[r].usdPerMerged); }
  add('usd_per_merged', '', '', 'usd', data.spend.usdPerMerged);
  for (const d of data.spend.days) { money('usd_by_day', d.day, '', d.cost); add('usd_per_merged', d.day, '', 'usd', d.usdPerMerged); }
  for (const k of ['tokens', ...TOKEN_KINDS]) add('tokens_no_ticket', '', '', k, data.spend.noTicket[k]);
  for (const x of data.spend.biggest) for (const k of ['tokens', 'turns', ...TOKEN_KINDS]) add('biggest_sessions', '', x.role + ' ' + (x.ticket || 'no ticket'), k, x[k]);
  for (const d of data.traces.days) for (const k of Object.keys(data.traces.keys)) { add('trace_failure_modes', d.day, k, 'sessions', d[k]); add('trace_failure_modes', d.day, k, 'share_percent', d[k + 'Share']); }
  for (const k of Object.keys(data.traces.keys)) add('trace_failure_modes', '', k, 'count', data.traces.totals[k].count);
  for (const r of Object.keys(data.skills.roles)) { add('skill_calls', '', r, 'calls', data.skills.roles[r].calls); add('skill_calls', '', r, 'sessions', data.skills.roles[r].sessions); }
  for (const r of Object.keys(data.skills.names)) for (const k of Object.keys(data.skills.names[r]).sort()) add('skill_calls_by_name', '', r + ' ' + k, 'calls', data.skills.names[r][k]);
  add('verify_owed', '', 'dev', 'sessions', data.skills.verifyOwed.sessions);
  add('verify_owed', '', 'dev', 'sessions_owing', data.skills.verifyOwed.owed);
  add('verify_owed', '', 'dev', 'sessions_owing_ran', data.skills.verifyOwed.ran);
  add('self_review', '', 'dev', 'prs', data.skills.selfReview.prs);
  add('self_review', '', 'dev', 'prs_without', data.skills.selfReview.without);
  return rows.map((r) => r.map(cell).join(',')).join('\n') + '\n';
}

export { byRelay, asksOf, tokensOf, noteAsk, oomKillsOf, handedOf, missedSelfReview, shipped, byHand, JAM_KINDS, leadOf, build, csv, take, prune, noteRounds, noteReview, noteSkills, noteSpend, spanOf, CHECK_ROLE, noteWakes, noteRefused, noteFiled, noteForm, formsOf, newTicketsOf, noteReady, readyOf, noteProposal, proposalsOf, noteLeftovers, leftoversOf, noteGithub, githubOf, noteQuiet, quietOf, handDays, noteTrace, SKILL_ROLES, shape, blank, rangeOf, KEEP_DAYS, EVERY_MS, RANGES, PARTS, STALLS, WAIT_REASONS, WAIT_MINUTES };
