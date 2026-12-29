// One hidden scenario, run by hand (article 4, ticket 1359 part 2). The person starts it on one PR; the relay starts a separate
// session with role acceptance, in a seat folder of its own. It is not the PR's Dev and not its reviewer: it has no task, no PR
// of its own and no review to write. Only its brief holds the scenario (relay/acceptance-plan.ts briefOf), typed once to it. It has no receipt. The delivery queue (relay/delivery.ts) keeps the typed text in the state folder, outside every checkout, until the runner's first turn ends.
//   POST /acceptance/run     {scenario, pr}: the person's call (the room page, this computer only). pr is the PR's link.
//                            404 when the scenario is not kept, 409 while a run is going.
//   GET  /acceptance/run     the run that is going, or null. It holds no scenario text.
//   POST /acceptance/report  the runner's own token: {gates, score, saw}. The relay works out the status, posts it on the PR, then
//                            keeps status.json (relay/acceptance.ts). The scenario and the PR come from the run, not the report.
// A relay restart ends the run: the run is kept on the session in memory, so the restored session cannot report, and the person starts it again.
// The comment on the PR holds the status, score, bar and each gate's id with pass or fail, never the scenario text or what the
// runner saw (relay/acceptance-plan.ts commentOf). When gh cannot post it, nothing is kept, the answer is 502 and the runner may
// report again. A run reports once, even when status.json could not be written after the comment posted, and a second report while the first posts is refused too. The session leaves when its turn ends, as the security officer's does.
import path from 'path';
import * as terminal from './terminal.ts';
import * as delivery from './delivery.ts';
import * as config from './config.ts';
import * as door from './gh.ts';
import * as acceptance from './acceptance.ts';
import * as seatFolderModule from './seat-folder.ts';
import { briefOf, commentOf } from './acceptance-plan.ts';
import { localOnly } from './local-only.ts';
import { oneLine } from './clean.ts';

const CLI = path.join(import.meta.dirname, 'ticket.ts');
const PR_URL = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/pull\/(\d+)$/;
const GRACE = () => config.get('securityGraceSeconds') * 1000;
const running = (channel) => terminal.all(channel).find((t) => t.role === 'acceptance' && !t.exited) || null;

function ask(channel, body, ctx) {
  const link = String(body.pr || '').trim();
  const m = PR_URL.exec(link);
  if (!m) return [400, { ok: false, error: 'bad_param', message: 'pr is the link of one pull request, https://github.com/owner/repo/pull/12.' }];
  let scenario;
  try { scenario = acceptance.loadScenario(body.scenario); } catch (e) { return [400, { ok: false, error: 'bad_param', message: oneLine(e.message, 300) }]; }
  if (!scenario) return [404, { ok: false, error: 'no_scenario', message: 'No scenario ' + oneLine(body.scenario, 64) + ' is kept.' }];
  const now = running(channel);
  if (now) return [409, { ok: false, error: 'running', message: 'A hidden scenario is already running.', terminal: now.id }];
  const r = terminal.start(channel, { cwd: seatFolderModule.dirOf('acceptance'), title: 'Acceptance run', role: 'acceptance', cols: body.cols, rows: body.rows }, ctx);
  if (r.status >= 400) return [r.status, r.body];
  const t = terminal.all(channel).find((x) => x.id === r.body.id);
  if (t) t.acceptance = { scenario: scenario.id, pr: Number(m[3]), link, done: false };
  delivery.promptOnce(channel, r.body.id, briefOf(scenario, link, 'http://localhost:' + ctx.port, CLI), (problem) => { if (problem) ctx.log('The acceptance runner was not briefed: ' + problem); });
  return [201, { ok: true, terminal: r.body.id, scenario: scenario.id, pr: Number(m[3]) }];
}

async function report(body, agent) {
  const run = agent && agent.role === 'acceptance' ? agent.acceptance : null;
  if (!run) return [403, { ok: false, error: 'not_the_runner', message: 'Only the acceptance runner reports a run.' }];
  if (run.done || run.posting) return [409, { ok: false, error: 'reported', message: 'This run has reported. It reports once.' }];
  let status;
  try { status = acceptance.check(run.scenario, run.pr, body); } catch (e) { return [400, { ok: false, error: 'bad_report', message: oneLine(e.message, 300) }]; }
  run.posting = true;
  const posted = await door.exec(['pr', 'comment', run.link, '--body-file', '-'], { input: commentOf(status) }).finally(() => { run.posting = false; });
  if (posted.err) return [502, { ok: false, error: 'gh', message: 'gh could not post the score, so nothing was kept: ' + (oneLine(posted.stderr, 200) || 'gh failed') + ' Report again.' }];
  run.done = true;
  agent.reportedAt = Date.now();
  try { acceptance.keep(status); } catch (e) { return [500, { ok: false, error: 'not_kept', message: 'The score is on the PR, but status.json was not written: ' + oneLine(e.message, 200) }]; }
  return [201, { ok: true, status: status.status, score: status.score, comment: oneLine(posted.stdout, 300) }];
}

function noteHook(channel, ev) {
  const sid = String((ev && ev.session_id) || '');
  if (!sid || !['Stop', 'StopFailure'].includes(ev.hook_event_name)) return;
  const t = terminal.all(channel).find((x) => x.role === 'acceptance' && x.reportedAt && x.sessionId.startsWith(sid));
  if (!t || t.ending || t.exited) return;
  t.ending = setTimeout(() => { t.ending = null; terminal.stop(t); }, GRACE());
}

async function handle(req, res, channel, rest, ctx) {
  const route = rest.match(/^\/acceptance\/(run|report)$/);
  if (!route) { if (!/^\/acceptance(\/|$)/.test(rest)) return false; ctx.problem(res, 404, 'not_found', 'Unknown acceptance route.'); return true; }
  const verb = route[1];
  if (verb === 'run') {
    const deny = localOnly(req, ctx.port);
    if (deny) { ctx.problem(res, 403, 'local_only', deny); return true; }
    if (!terminal.ENABLED) { ctx.problem(res, 404, 'terminal_off', 'The acceptance runner needs the terminal. Start the relay with bun run office, or with RELAY_TERMINAL=1.'); return true; }
  }
  let out;
  if (verb === 'run' && req.method === 'GET') { const t = running(channel); out = [200, { ok: true, running: t ? t.id : null, scenario: t && t.acceptance ? t.acceptance.scenario : null, pr: t && t.acceptance ? t.acceptance.pr : null }]; }
  else if (verb === 'run' && req.method === 'POST') out = ctx.agent ? [403, { ok: false, error: 'person_only', message: 'Only the person starts a hidden scenario.' }] : ask(channel, await ctx.readJson(req), ctx);
  else if (verb === 'report' && req.method === 'POST') out = await report(await ctx.readJson(req), ctx.agent);
  if (!out) { ctx.problem(res, 404, 'not_found', 'Unknown acceptance route.'); return true; }
  ctx.send(res, out[0], out[1]);
  return true;
}

export { handle, noteHook };
