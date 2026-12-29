// The manager's weekly retro: once a week, and when the person asks (POST /manager/retro with the relay key), the relay
// types the retro to the manager session with the room's week in numbers (relay/manager-retro-plan.ts decides when).
// The session runs the retro skill and posts at most 3 proposals (POST /manager/retro with its token). The relay
// files each one in Triage with a Moves line, adds a note to a ticket that already has the change (open, or done in
// the last 30 days), and posts the retro note in #office. It also sorts the open "Follow-ups of PR N" tickets: a
// follow-up that can mislead gets a ticket of its own, two in one file are merged by a note, and an old one nobody
// asked for gets a note that it is ready to close. It never closes a ticket, which is the person's, and it starts,
// moves and merges nothing. It keeps its state in RELAY_MANAGER_RETRO_FILE.
// It reads, besides the room's numbers, git history for rework (relay/rework.ts, relay/rework-plan.ts): when a retro starts it
// reads the manager session's repo once, with a time limit and without blocking the loop, for merged PRs that a later PR
// replaced at least 20% and 10 lines of within 14 days. The prompt lists at most 3 pairs not yet reported (the file keeps
// reported, causes and the last read), and the manager answers each with a block "Rework EARLIER LATER: CAUSE" before its
// proposals. The post reads those blocks, never git. A pair is reported once. If git fails or the history is too short,
// the prompt and the note say it could not check. Planned and new-decision pairs are no mistake; a mistake cause seen
// a second time is the one the manager may propose a fix for. It adds no hold, status or setting.
import * as state from './state.ts';
import * as files from './store.ts';
import * as terminal from './terminal.ts';
import * as tasks from './tasks.ts';
import * as tickets from './tickets.ts';
import * as chat from './chat.ts';
import * as delivery from './delivery.ts';
import * as wake from './manager-wake.ts';
import * as jams from './jams.ts';
import { claim } from './lockfile.ts';
import { oneLine } from './clean.ts';
import { JAM_KINDS } from './metrics-plan.ts';
import * as plan from './manager-retro-plan.ts';
import * as rework from './rework.ts';
import * as reworkPlan from './rework-plan.ts';
import * as skills from './skills.ts';
import * as metricsModule from './metrics.ts';
import * as metricsPlanModule from './metrics-plan.ts';
import * as improvingPlanModule from './improving-plan.ts';

const FILE = state.file('manager-retro.json', 'RELAY_MANAGER_RETRO_FILE');
const ownsFile = claim(FILE);
let store = {};
if (ownsFile) store = files.load(FILE, {}, files.isRecordOfRecords);
function save() {
  if (!ownsFile) return;
  try {
    files.save(FILE, store);
  } catch (e) { console.error('Could not save the manager\'s retro to ' + FILE + ': ' + e.message); }
}
const chOf = (channel) => {
  const c = store[channel] || (store[channel] = {});
  return Object.assign(c, { startedAt: c.startedAt || 0, past: c.past || [], handled: c.handled || {}, sorted: c.sorted || null, posted: !!c.posted, runs: c.runs || 0, reported: c.reported || [], causes: c.causes || [], rework: c.rework || null });
};
const AGAIN_MS = 10 * 60 * 1000;
const PAST_KEPT = 40;
const REWORK_LIMIT_MS = 60 * 1000;
const REPORTED_KEPT = 200;
const CAUSE_LINE = /^Rework (\d+)\D+(\d+): *([a-z]+)/i;

function facts(channel, now, stalls) {
  const metrics = metricsModule;
  const week = metrics.improvingOf(channel, now), input = metrics.inputOf(channel, '7d', now);
  const out: Record<string, any> = { measures: week.measures, problems: [] };
  const top = (week.labels || []).filter((l) => l.fixNowPerPr).sort((a, b) => b.fixNowPerPr - a.fixNowPerPr).slice(0, 2);
  for (const l of top) out.problems.push('review label ' + l.label + ': ' + l.fixNowPerPr + ' fix-now findings per PR');
  const kinds = Object.entries<number>(jams.listOf(channel).filter((j) => now - Date.parse(j.at) < plan.WEEK).reduce((m, j) => Object.assign(m, { [j.kind]: (m[j.kind] || 0) + 1 }), {} as Record<string, number>)).sort((a, b) => b[1] - a[1]).slice(0, 2);
  for (const [k, n] of kinds) out.problems.push(n + ' jams of the kind ' + (JAM_KINDS[k] || k));
  const stalled = Object.entries<number>(stalls || {}).sort((a, b) => b[1] - a[1]).slice(0, 2);
  for (const [k, n] of stalled) out.problems.push(n + ' stalls of the kind ' + k);
  const found = (key): Record<string, any> => week.measures.find((m) => m.key === key) || {};
  const get = (key) => found(key).now;
  if (get('roundsPerPr') > 1.5) out.problems.push(get('roundsPerPr') + ' review rounds per PR');
  if (found('mainRed').countNow) out.problems.push('main went red ' + found('mainRed').countNow + ' times');
  const slow = metricsPlanModule.shipped(input, now - plan.WEEK).sort((a, b) => b.minutes - a.minutes).slice(0, 3).filter((x) => x.ticket);
  if (slow.length) out.problems.push('slowest tickets: ' + slow.map((x) => x.ticket + ' (' + Math.round(x.minutes) + ' minutes)').join(', '));
  out.numbers = week.measures.map((m) => m.line);
  out.rework = chOf(channel).rework;
  out.causes = chOf(channel).causes;
  return out;
}

function reworkText(r, causes) {
  if (!r) return '';
  if (!r.ok) return ' Rework: ' + reworkPlan.couldNot(r.why) + ' Say that, not that there was none.';
  if (!r.pairs.length) return '';
  const known = [...new Set(causes.filter((x) => reworkPlan.MISTAKES.includes(x.cause)).map((x) => x.cause))];
  return ' Rewritten soon: ' + r.pairs.map(reworkPlan.describe).join('; ') + '. Read both PRs and tickets. For each pair post a block of its own, before the proposals: "Rework EARLIER LATER: CAUSE", CAUSE one of ' + Object.keys(reworkPlan.CAUSES).join(', ') + ' (only ticket, guess, review are mistakes). Propose a fix for rework only for a cause already seen' + (known.length ? ' (' + known.join(', ') + ')' : '') + ' or seen twice now, in the order of article 16; else propose nothing for it.';
}

function promptText(f, why, typed) {
  return 'Weekly retro. ' + (typed ? 'Run the retro skill above on the room\'s last week. ' : 'Run /mattpocock-skills:retro on the room\'s last week; if the command is not there, read the skill\'s SKILL.md from the mattpocock-skills plugin and follow it. ') +
    'Also read bun ticket.ts manager (stalls), bun ticket.ts jams 7d and bun ticket.ts metrics 7d. ' +
    'Follow the skill\'s rule: a mechanical problem gets a deterministic check (a lint rule, a test, a CI step) before any written rule; a judgement call is a lesson in CODING_STANDARDS.md, one entry for each, with its label and areas, which the reviewer enforces; CLAUDE.md only gets navigation pointers; nothing goes into a brief. A lesson a check can enforce is a check, not an entry. Propose removing a lesson whose label was not found in the last 60 days. ' +
    'Propose at most 3 changes, the ones with the most payoff. Each is a ticket for the person to approve; you cannot change code. Post them with bun ticket.ts manager retro --body - <<\'EOF\', then each proposal as its title on one line and its body below with a line "Moves: NAME" (one of: ' + improvingPlanModule.MEASURES.map((m) => m.name).join(', ') + '), proposals split by a line of only ---, then EOF. If there is nothing worth a change, run bun ticket.ts manager retro --none. ' +
    'The relay checks each one: a change that an open ticket, or one done in the last 30 days, already holds becomes a note on that ticket. It posts the retro note in #office, so do not post one. ' +
    'Why now: ' + why + '. The relay read these for you: ' + f.numbers.join(' ') + (f.problems.length ? ' The biggest: ' + f.problems.join('; ') + '.' : '') + reworkText(f.rework, f.causes || []);
}

async function start(channel, now, why, stalls) {
  const c = chOf(channel);
  if (now - c.startedAt < AGAIN_MS) return { ok: false, started: false, why: 'A retro started less than 10 minutes ago.' };
  const manager = terminal.all(channel).find((t) => t.role === 'manager');
  if (!manager) return { ok: false, started: false, why: 'There is no manager session to run it.' };
  c.startedAt = now; c.runs++; c.sorted = null; c.posted = false; c.rework = null;
  save();
  c.rework = await lookAtRework(c, manager.cwd, now);
  save();
  const f = facts(channel, now, stalls);
  const first = skills.start('manager');
  delivery.promptOnce(channel, manager.id, skills.startWith(first, oneLine(promptText(f, why, !!first), 3000)), (problem) => { if (!problem) wake.touch(channel, Date.now()); });
  try { await sort(channel, now); } catch (e) { console.error('The retro could not sort the follow-ups: ' + e.message); }
  return { ok: true, started: true };
}

async function lookAtRework(c, dir, now) {
  let out;
  try { out = await rework.read({ dir, from: now - 2 * plan.WEEK, to: now, limitMs: REWORK_LIMIT_MS }); } catch (e) { out = { ok: false, why: 'it failed: ' + oneLine(e && e.message, 80) }; }
  if (!out.ok) return { ok: false, why: oneLine(out.why, 120), pairs: [] };
  const pairs = reworkPlan.fresh(out.pairs, c.reported);
  c.reported = c.reported.concat(pairs.map(reworkPlan.keyOf)).slice(-REPORTED_KEPT);
  return { ok: true, pairs };
}

async function tick(channel, now, stalls) {
  if (!plan.due(chOf(channel).startedAt, now)) return false;
  return (await start(channel, now, 'it is a week since the last one', stalls)).ok;
}

function repoOf(channel, all) {
  const t = tasks.list(channel).find((x) => x.repo) || all.find((x) => x.repo);
  return t ? t.repo : null;
}

async function sort(channel, now) {
  const c = chOf(channel), all = await tickets.listAll(channel);
  const sorted = plan.followUps({ tickets: all, now, handled: c.handled });
  const repo = repoOf(channel, all);
  const made = [];
  for (const p of sorted.promote.slice(0, plan.MAX_FILE)) {
    const [code, out] = repo ? await tickets.fileAsManager(channel, { repo, title: oneLine('Fix what can mislead: ' + p.line, 80), body: p.line + '\n\nThis was a low follow-up on ticket ' + p.ticket + '. The weekly retro made it a ticket of its own because it can mislead or lose data. Filed by the manager\'s weekly retro (relay/manager-retro.ts).' }) : [0, {}];
    if (code < 300 && out.ticket) { c.handled[p.ticket] = 'promoted'; made.push(p.ticket); await tickets.noteAsManager(channel, p.ticket, 'The weekly retro made ticket ' + out.ticket.id + ' of the line that can mislead: ' + p.line); }
  }
  for (const m of sorted.merge) {
    const [code] = await tickets.noteAsManager(channel, m.ticket, 'The weekly retro found ticket ' + m.into + ' in the same file (' + m.area + '). Do both there. Close this one when it is done.');
    if (code < 300) c.handled[m.ticket] = 'merged';
  }
  for (const x of sorted.close) {
    const [code] = await tickets.noteAsManager(channel, x.ticket, 'The weekly retro found this follow-up ' + x.days + ' days old, and nobody asked for it. It is ready to close. Only the person closes a ticket: reject it, or add a note to keep it.');
    if (code < 300) c.handled[x.ticket] = 'ready to close';
  }
  c.sorted = { keep: sorted.keep.map((x) => x.ticket), merge: sorted.merge.map((x) => x.ticket + ' into ' + x.into), close: sorted.close.map((x) => x.ticket), promote: made };
  save();
  return c.sorted;
}

async function propose(channel, body, stalls) {
  const c = chOf(channel), now = Date.now(), raw = body && Array.isArray(body.proposals) ? body.proposals.slice(0, 20) : null;
  if (!raw) return [400, { ok: false, error: 'bad_param', message: 'Send proposals: a list of { title, body }, empty when nothing is worth a change.' }];
  if (!c.runs) return [409, { ok: false, error: 'no_retro', message: 'No retro has started. The relay starts one each week.' }];
  if (c.posted) return [409, { ok: false, error: 'already_posted', message: 'This retro already has its proposals. The cap of ' + plan.MAX_FILE + ' is for each retro. The next one starts a week after this one started.' }];
  const all = await tickets.listAll(channel), repo = repoOf(channel, all);
  if (!repo) return [409, { ok: false, error: 'no_repo', message: 'The room has no repo to file a ticket in yet.' }];
  const given = raw.map((p) => CAUSE_LINE.exec(oneLine(p && p.title, 120))).filter(Boolean);
  const out = plan.plan({ proposals: raw.filter((p) => !CAUSE_LINE.test(oneLine(p && p.title, 120))), tickets: all, now });
  const seen = c.rework && c.rework.ok ? c.rework.pairs : [];
  const judged = [];
  for (const g of given) {
    const cause = g[3].toLowerCase(), pair = seen.find((x) => String(x.earlier) === g[1] && String(x.later) === g[2]);
    if (pair && reworkPlan.CAUSES[cause] && !judged.some((x) => x.pair === pair)) judged.push({ pair, cause });
  }
  const again = reworkPlan.repeats(c.causes, judged.map((x) => ({ cause: x.cause })));
  c.causes = c.causes.concat(judged.map((x) => ({ earlier: x.pair.earlier, later: x.pair.later, cause: x.cause, at: now }))).slice(-PAST_KEPT);
  const filed = [], before = facts(channel, now, stalls);
  for (const p of out.file) {
    const [code, made] = await tickets.fileAsManager(channel, { repo, title: p.title, body: p.body });
    if (code >= 300 || !made.ticket) { out.refused.push({ title: p.title, why: 'The relay could not file it.' }); continue; }
    filed.push({ id: made.ticket.id, title: p.title, name: plan.measureOf(p.measure).name });
    const m = before.measures.find((x) => x.key === p.measure);
    c.past.push({ ticket: made.ticket.id, measure: p.measure, was: m ? m.now : null, at: now, status: 'triage', outcome: null });
  }
  const noted = [];
  for (const n of out.notes) {
    const [code] = await tickets.noteAsManager(channel, n.ticket, n.text);
    if (code < 300) noted.push(n);
  }
  const f = before;
  for (const p of c.past) { const t = all.find((x) => x.id === p.ticket); if (t) p.status = t.status; }
  const results = plan.outcomes(c.past.filter((p) => !filed.some((x) => x.id === p.ticket)), f.measures);
  for (const r of results) c.past.find((p) => p.ticket === r.ticket).outcome = r.outcome;
  c.past = c.past.slice(-PAST_KEPT);
  c.posted = true;
  const text = plan.noteText({ looked: 'review findings and their labels, jams by kind, stalls, review rounds, red main runs, the slowest tickets of the last 7 days and merged PRs rewritten soon', problems: f.problems, filed, notes: noted, over: out.over, refused: out.refused, sorted: c.sorted, results, rework: c.rework ? { ok: c.rework.ok, why: c.rework.why, pairs: c.rework.pairs.map((x) => ({ ...x, cause: (judged.find((j) => j.pair === x) || {}).cause || null })), again } : null });
  chat.announce(channel, text, null, plan.NOTE_MAX);
  c.sorted = null;
  save();
  return [200, { ok: true, filed: filed.map((x) => x.id), noted: noted.map((n) => n.ticket), over: out.over.length, refused: out.refused, message: filed.length + ' ticket' + (filed.length === 1 ? '' : 's') + ' in Triage, ' + noted.length + ' note' + (noted.length === 1 ? '' : 's') + ' on tickets that already hold the change. The retro note is in #office.' }];
}

const viewOf = (channel) => ({ startedAt: chOf(channel).startedAt ? new Date(chOf(channel).startedAt).toISOString() : null, runs: chOf(channel).runs });

const WEEKExport = plan.WEEK;
export { lookAtRework, chOf, reworkText, viewOf, WEEKExport as WEEK, tick, start, sort, propose, facts, promptText };
