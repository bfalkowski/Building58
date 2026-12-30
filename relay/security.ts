// The security officer: when the person asks, a session reads what access the room's sessions run
// with and writes a one-page report with at most three recommendations. It frames the risk and says
// when to escalate, and it does not decide: it proposes only.
//
// The measures come from relay/access.ts, names only. The last reports stay in security.json, each with
// the measures it was written from. A report that holds a key, or the value of a variable the measures
// name, is refused, so the report cannot carry a secret the session found.
//
// Like the terminal, this answers only the room page on this machine, while RELAY_TERMINAL=1.
// The secret check (.githooks/check-secrets.js) is loaded with createRequire, not import: the relay may run from a
// folder with no .githooks, and then the report says the check is missing. An import of a missing file stops the relay.
import { keepLines } from './clean.ts';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import * as state from './state.ts';
import * as files from './store.ts';
import * as terminal from './terminal.ts';
import * as delivery from './delivery.ts';
import * as config from './config.ts';
import * as access from './access.ts';
import * as sessionEnv from './session-env.ts';
import { claim } from './lockfile.ts';
import { localOnly } from './local-only.ts';
import * as skillsModule from './skills.ts';
import * as seatReceipt from './seat-receipt.ts';
import { keeper } from './brief-parts.ts';
import type { Piece } from './brief-parts.ts';
import * as seatFolderModule from './seat-folder.ts';
import crypto from 'crypto';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const secretCheck = () => { try { return require('../.githooks/check-secrets.js'); } catch (e) { return null; } };

const FILE = state.file('security.json', 'RELAY_SECURITY_FILE');
const GRACE = () => config.get('securityGraceSeconds') * 1000;
const MAX_REPORTS = 20, MAX_REPORT = 20000;
const ROOT = path.join(import.meta.dirname, '..');
const CLI = path.join(import.meta.dirname, 'ticket.ts');

let store = {};
store = files.load(FILE, {}, files.isRecordOfRecords);
const ownsFile = claim(FILE);
function save() {
  if (!ownsFile) return;
  try {
    files.save(FILE, store);
  } catch (e) { console.error('Could not save the security reports to ' + FILE + ': ' + e.message); }
}
function of(channel) {
  const s = store[channel] || (store[channel] = {});
  if (!Array.isArray(s.reports)) s.reports = [];
  return s;
}
const clean = keepLines;
const roleOf = (t) => (t.lead ? 'Lead' : t.role === 'pm' ? 'PM' : t.role === 'manager' ? 'Manager' : t.role === 'coo' ? 'COO' : t.role === 'security' ? 'Security' : t.role === 'reviewer' ? 'reviewer' : t.task ? 'Dev' : 'session');
const nameOf = (t) => clean(t.who || 'Session ' + String(t.sessionId).slice(0, 8), 80);

function hookOn() {
  try { return execFileSync('git', ['-C', ROOT, 'config', 'core.hooksPath'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() === '.githooks'; } catch (e) { return false; }
}
function scan() {
  const check = secretCheck();
  if (!check) return ['the check is not in the relay\'s folder (.githooks/check-secrets.js)'];
  try { return check.tracked(ROOT); } catch (e) { return ['the check could not read the tracked files']; }
}
function measuresOf(channel) {
  const live = terminal.all(channel).map((t) => ({ who: nameOf(t), role: roleOf(t), cwd: t.cwd, board: !!t.board, merge: !!t.merge, starts: t.starts || 0 }));
  const claudeDir = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
  const measures = access.measure({ env: process.env, keysOut: !!config.get('sessionKeys'), home: os.homedir(), root: ROOT, live, claude: access.claudeSettings(claudeDir), secretCheck: { hookOn: hookOn(), found: scan() } });
  const prev = of(channel).reports.slice(-1)[0] || null;
  return { measures, previous: prev ? { at: prev.at, gaps: (prev.measures && prev.measures.gaps) || [] } : null };
}

function securityBrief(sink?: Piece[]) {
  const kept = keeper(sink);
  return (kept('role', 'You are the security officer. You frame risk and when to escalate; you do not decide. You propose only: change no code or access, open no PR, file no tickets, never start, stop or merge work or change a switch. ' +
    'In ' + ROOT + ', read CLAUDE.md and article 7 of docs/constitution.md. Run bun "' + CLI + '" access. It gives names only, and so do you: never print or copy the value of a variable, token or key. ' +
    'Write a one-page Markdown report: the logins sessions inherit, the folders they reach, what the relay takes out of their environment, what the secret check caught, the egress limit, against article 7, which rungs 3 and 4 wait for. ' +
    'Then at most 3 recommendations, each a ticket, limit or constitution change for the person to approve, with evidence. Say what they cannot show. ' +
    '') + kept('skills', skillsModule.brief('security')) +
    kept('report', 'Pipe the report into that command with access-report in place of access, and stop.'))
    .replace(/\s+/g, ' ').trim();
}
const running = (channel) => terminal.all(channel).find((t) => t.role === 'security') || null;
function ask(channel, body, ctx) {
  const now = running(channel);
  if (now) return [409, { ok: false, error: 'running', message: 'The security officer is already writing a report.', terminal: now.id }];
  const r = terminal.start(channel, { cwd: seatFolderModule.dirOf('security'), title: 'Security report', role: 'security', cols: body.cols, rows: body.rows }, ctx);
  if (r.status >= 400) return [r.status, r.body];
  const sink: Piece[] = [], typed = securityBrief(sink);
  seatReceipt.record(r.body.sessionId, 'security', sink);
  delivery.promptOnce(channel, r.body.id, typed, seatReceipt.done(r.body.sessionId, (problem) => { if (problem) ctx.log('The security officer was not briefed: ' + problem); }));
  return [201, { ok: true, terminal: r.body.id }];
}
function endAfterReport(t) {
  const talkedTo = () => !!t.keyedAt;
  if (t.ending || t.exited || talkedTo()) return;
  t.ending = setTimeout(() => { t.ending = null; if (!talkedTo()) terminal.stop(t); }, GRACE());
}
function noteHook(channel, ev) {
  const sid = String((ev && ev.session_id) || '');
  if (!sid || !['Stop', 'StopFailure'].includes(ev.hook_event_name)) return;
  const t = terminal.all(channel).find((x) => x.role === 'security' && x.reportedAt && x.sessionId.startsWith(sid));
  if (t) endAfterReport(t);
}

function secretsOf(channel, key) {
  const names = sessionEnv.names(process.env).loginLike;
  return [key].concat(terminal.all(channel).map((t) => t.token), names.map((n) => process.env[n])).filter((v) => typeof v === 'string' && v.length >= 8);
}
function secretIn(text, secrets) {
  const check = secretCheck();
  if (!check) return { what: 'something the secret check could not look at, since it is not in the relay\'s folder', line: 1 };
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const what = check.checkLine(lines[i], { allow: false }) || (secrets.some((v) => lines[i].includes(v)) ? 'a value of a key, token or login variable' : null);
    if (what) return { what, line: i + 1 };
  }
  return null;
}
function saveReport(channel, body, agent, ctx) {
  const text = clean(body.text, MAX_REPORT + 1).trim();
  if (!text) return [400, { ok: false, error: 'bad_report', message: 'The report is empty.' }];
  if (text.length > MAX_REPORT) return [400, { ok: false, error: 'bad_report', message: 'Keep the report to ' + MAX_REPORT + ' characters: one page.' }];
  const found = secretIn(text, secretsOf(channel, ctx.key));
  if (found) return [400, { ok: false, error: 'holds_a_secret', message: 'The report was not saved: line ' + found.line + ' looks like it holds ' + found.what + '. Name it, and leave its value out.' }];
  const { measures } = measuresOf(channel);
  const s = of(channel), report = { id: crypto.randomBytes(4).toString('hex'), at: new Date().toISOString(), by: agent ? nameOf(agent) : 'you', text, measures };
  s.reports.push(report);
  if (s.reports.length > MAX_REPORTS) s.reports.splice(0, s.reports.length - MAX_REPORTS);
  save();
  if (agent && agent.role === 'security') { agent.reportedAt = Date.now(); agent.keyedAt = 0; }
  return [201, { ok: true, report: { id: report.id, at: report.at } }];
}
const lastReport = (channel) => { const r = of(channel).reports, x = r[r.length - 1]; return x ? { id: x.id, at: x.at, by: x.by, text: x.text } : null; };

async function handle(req, res, channel, rest, ctx) {
  const route = rest.match(/^\/officers\/security(?:\/(ask|measures|report))?$/);
  if (!route) { if (!/^\/officers\/security(\/|$)/.test(rest)) return false; ctx.problem(res, 404, 'not_found', 'Unknown security route.'); return true; }
  const deny = localOnly(req, ctx.port);
  if (deny) { ctx.problem(res, 403, 'local_only', deny); return true; }
  if (!terminal.ENABLED) { ctx.problem(res, 404, 'terminal_off', 'The security officer needs the terminal. Start the relay with bun run office, or with RELAY_TERMINAL=1.'); return true; }
  const verb = route[1];
  let out;
  if (!verb && req.method === 'GET') { const t = running(channel); out = [200, { ok: true, running: t ? t.id : null, report: lastReport(channel) }]; }
  else if (verb === 'measures' && req.method === 'GET') out = [200, Object.assign({ ok: true }, measuresOf(channel))];
  else if (verb === 'ask' && req.method === 'POST') out = ask(channel, await ctx.readJson(req), ctx);
  else if (verb === 'report' && req.method === 'POST') out = saveReport(channel, await ctx.readJson(req), ctx.agent, ctx);
  if (!out) { ctx.problem(res, 404, 'not_found', 'Unknown security route.'); return true; }
  ctx.send(res, out[0], out[1]);
  return true;
}

export { handle, noteHook, securityBrief };
