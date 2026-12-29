// The rollback signals: while the person has turned on Lower the trust level when a room merge goes wrong (Settings > Trust,
// rollbackSignals, off by default, separate from the manager's switch), a sign that a merge the Lead or Autopilot made let
// something bad through lowers the trust level by one (relay/trust-brake.ts, the same step as the manager's brake). The signals
// are in relay/rollback-signals-plan.ts: the PR is reverted on main, main goes red on its merge commit, its ticket is reopened, or a new
// bug ticket names it. Each rung from 3 to 6 names them (RUNGS there). A PR the person merged is never recorded, so it is never
// a signal, and a revert is matched to the PR by number, never by title.
//
// What it reads: each PR the room merged (recorded here when relay/autopilot.ts counts a merge by Autopilot or the Lead, the
// newest 200 for 14 days, in RELAY_ROLLBACK_SIGNALS_FILE, rollback-signals.json in the state folder), the merged PRs of those repos (gh pr list
// --state merged), the red mains of relay/main-ci.ts with the PR of the failing commit (gh api commits/<sha>/pulls), and the
// tickets (relay/tickets.ts). A signal older than the moment the switch went on does not count, and each signal counts once. Signals about the same PR within 24 hours count together: only the first lowers.
// It writes the trust switches one step down, through the brake, at most twice in 24 hours counted together with the manager's
// brake (the list in relay/manager-watch.ts), and it writes one item for Needs you for each signal, also when a limit, an earlier lowering for the same PR or a level
// with no rung kept it from lowering. It never raises a level, reverts no PR, reopens or rejects no ticket and stops no session.
// Answers nothing over HTTP: no session can reach the switch, since Settings is the person's.
import * as state from './state.ts';
import * as files from './store.ts';
import { claim } from './lockfile.ts';
import { oneLine } from './clean.ts';
import * as plan from './rollback-signals-plan.ts';
import * as brake from './trust-brake.ts';
import * as brakePlan from './trust-brake-plan.ts';
import * as hooks from './hooks.ts';
import * as config from './config.ts';
import * as tasks from './tasks.ts';
import * as tickets from './tickets.ts';
import * as managerWatch from './manager-watch.ts';
import * as mainCi from './main-ci.ts';
import * as gh from './gh.ts';

const FILE = state.file('rollback-signals.json', 'RELAY_ROLLBACK_SIGNALS_FILE');
const ROOM = new Set(['Autopilot', 'Lead']);
const KEEP_MERGES = 200, KEEP_DAYS = 14, KEEP_NOTES = 30, SHOWN_DAYS = 3, DAY = 24 * 3600 * 1000;
const REPO = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)$/;
const ownsFile = claim(FILE);
const store: Record<string, any> = ownsFile ? files.load(FILE, {}, files.isRecord) : {};
function save() {
  if (!ownsFile) return;
  try { files.save(FILE, store, { compact: true }); } catch (e) { console.error('Could not save the rollback signals to ' + FILE + ': ' + e.message); }
}
const chOf = (channel) => {
  const c = store[channel] || (store[channel] = {});
  return Object.assign(c, { on: c.on || null, merges: c.merges || [], seen: c.seen || {}, lowered: c.lowered || [], notes: c.notes || [] });
};
const isOn = () => !!config.get('rollbackSignals');

function merged(channel, task, by) {
  const m = REPO.exec(String(task.pr || ''));
  if (!m || !ROOM.has(by)) return;
  const c = chOf(channel), now = Date.now();
  if (c.merges.some((x) => x.pr === task.pr)) return;
  c.merges.push({ pr: task.pr, number: Number(m[2]), repo: m[1], base: task.base || null, ticket: task.ticket || null, task: task.id || null, by, at: new Date(now).toISOString(), doneSeen: null });
  c.merges = c.merges.filter((x) => now - Date.parse(x.at) < KEEP_DAYS * DAY).slice(-KEEP_MERGES);
  save();
}
hooks.roomMerged(merged);

const sluggy = (s) => String(s || '').replace(/[^\w./-]/g, '');

async function listMerged(repo, base) {
  const args = ['pr', 'list', '--repo', sluggy(repo), '--state', 'merged', '--limit', '30', '--json', 'number,headRefName,body,mergedAt,url'];
  if (base) args.splice(4, 0, '--base', sluggy(base));
  return JSON.parse(await gh.run(args, { timeout: 30000 }));
}
const pulls = new Map<string, number[]>();
async function prsOfCommit(repo, sha) {
  const key = repo + '@' + sha;
  if (pulls.has(key)) return pulls.get(key);
  const list = JSON.parse(await gh.run(['api', 'repos/' + sluggy(repo) + '/commits/' + sluggy(sha) + '/pulls'], { timeout: 30000 }));
  const numbers = (Array.isArray(list) ? list : []).map((p) => Number(p.number)).filter(Boolean);
  pulls.set(key, numbers);
  return numbers;
}

async function factsOf(channel, c) {
  const facts: Record<string, any> = { merges: c.merges, reverts: [], reds: [], tickets: [] };
  const repos = new Map();
  for (const m of c.merges) repos.set(m.repo + '\n' + (m.base || ''), m);
  for (const m of repos.values()) {
    try { for (const p of await listMerged(m.repo, m.base)) { const n = plan.revertedPr(p); if (n !== null) facts.reverts.push({ number: Number(p.number), reverts: n, url: oneLine(p.url, 200), at: p.mergedAt }); } } catch (e) { console.error('Rollback: could not read the merged PRs of ' + m.repo + ': ' + e.message); }
  }
  const mine = new Set(c.merges.map((m) => m.repo));
  for (const red of mainCi.redOf(channel)) {
    const repo = (/github\.com\/([\w.-]+\/[\w.-]+)\/actions/.exec(String(red.run.url)) || [])[1];
    if (!repo || !mine.has(repo) || !/^[0-9a-f]{40}$/.test(String(red.run.sha))) continue;
    try { facts.reds.push({ url: red.run.url, sha: red.run.sha, at: red.run.at, prs: await prsOfCommit(repo, red.run.sha) }); } catch (e) { console.error('Rollback: could not read the PRs of ' + red.run.sha + ': ' + e.message); }
  }
  facts.tickets = await tickets.listAll(channel);
  return facts;
}

function say(channel, s, now, from) {
  const c = chOf(channel);
  c.lowered = c.lowered.filter((x) => now - Date.parse(x.at) < DAY);
  const rung = from === null ? null : brakePlan.NAMES[from];
  const head = 'Rollback signal: ' + plan.wording(s) + '. PR ' + s.pr + '.';
  const level = brake.levelNow(channel), name = level === null ? 'no level' : level + ', ' + brakePlan.NAMES[level];
  if (!plan.RUNGS[level] || !plan.RUNGS[level].includes(s.kind)) return { text: head + ' The room is at ' + name + ', which has no rollback signals, so the trust level stays.', lowered: false };
  if (c.lowered.some((x) => x.pr === s.pr)) return { text: head + ' The trust level was already lowered for this PR in the last day, so it stays at ' + level + ', ' + brakePlan.NAMES[level] + '. The rest is yours.', lowered: false };
  const out = brake.stepDown(channel, managerWatch.lowerings(channel), now);
  if (out.limit) return { text: head + ' The trust level was lowered ' + brake.PER_DAY + ' times in the last day already, so it stays at ' + level + ', ' + brakePlan.NAMES[level] + '. The rest is yours.', lowered: false };
  if (out.none) return { text: head + ' The trust level stays at ' + name + ': there is no step down.', lowered: false };
  const { step, done, missed, got, where, at } = out;
  const said = head + ' The relay lowered the trust level from ' + step.from + ', ' + rung + ': ' + done.join(', ') + '. ' + where + '.' + (missed.length ? ' It could not change ' + missed.join(', ') + '.' : '') + ' Raising it again is yours.';
  brake.keep(managerWatch.lowerings(channel), { at, key: s.key, from: step.from, to: got, saw: oneLine(plan.wording(s), 300), said: oneLine(said, 600), say: oneLine('Lowered the trust level' + (got === null ? ' a step' : ' to ' + got + ', ' + brakePlan.NAMES[got]) + '. ' + plan.wording(s) + '.', 140) });
  managerWatch.save();
  c.lowered.push({ pr: s.pr, at: new Date(now).toISOString() });
  save();
  return { text: said, lowered: true };
}

function apply(channel, found, now) {
  const c = chOf(channel);
  if (!isOn()) return [];
  const acted = [];
  for (const s of found) {
    if (c.seen[s.key]) continue;
    c.seen[s.key] = new Date(now).toISOString();
    save();
    if (s.at && Date.parse(s.at) < c.on) continue;
    const out = say(channel, s, now, brake.levelNow(channel));
    c.notes.push({ id: s.key, at: new Date(now).toISOString(), kind: s.kind, pr: s.pr, ticket: s.ticket || null, text: oneLine(out.text, 600), lowered: out.lowered });
    c.notes = c.notes.slice(-KEEP_NOTES);
    acted.push(Object.assign({}, s, { lowered: out.lowered }));
  }
  const keys = Object.keys(c.seen);
  for (const k of keys.slice(0, Math.max(0, keys.length - 500))) delete c.seen[k];
  save();
  return acted;
}

async function look(channel, now) {
  const c = chOf(channel);
  if (!c.merges.length) return [];
  const facts = await factsOf(channel, c);
  for (const m of c.merges) {
    const t = m.ticket && facts.tickets.find((x) => x.id === m.ticket);
    if (t && plan.isDone(t) && !m.doneSeen) m.doneSeen = new Date(now).toISOString();
  }
  const found = plan.signalsOf(facts);
  const out = apply(channel, found, now);
  for (const s of found) if (s.kind === 'reopened') { const m = c.merges.find((x) => x.number === s.number); if (m) m.doneSeen = null; }
  save();
  return out;
}

let sweeping = false;
async function sweep() {
  if (sweeping || gh.paused()) return;
  sweeping = true;
  try {
    for (const channel of tasks.channels()) {
      const c = chOf(channel);
      if (!isOn()) { if (c.on) { c.on = null; save(); } continue; }
      if (!c.on) { c.on = Date.now(); save(); }
      try { await look(channel, Date.now()); } catch (e) { console.error('Rollback: ' + e.message); }
    }
  } finally { sweeping = false; }
}

const needsOf = (channel, now) => chOf(channel).notes.filter((n) => now - Date.parse(n.at) < SHOWN_DAYS * DAY).map((n) => ({ id: 'rollback|' + n.id, line: n.text, pr: n.pr, ticket: n.ticket }));
const view = (channel) => ({ on: isOn(), merges: chOf(channel).merges.map((m) => ({ pr: m.pr, by: m.by, at: m.at })), notes: chOf(channel).notes.slice() });

function begin() {
  config.onChange((names) => { if (names.includes('rollbackSignals')) for (const channel of tasks.channels()) { const c = chOf(channel); c.on = isOn() ? Date.now() : null; save(); } });
  config.every('chatPollSeconds', sweep, 1000);
}

export { begin, sweep, look, apply, merged, needsOf, view, chOf, FILE };
