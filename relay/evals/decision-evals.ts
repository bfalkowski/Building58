// Runs the decision evals (relay/evals/decision-score.ts) against real models, and prints the report of the run as Markdown.
//
//   bun relay/evals/decision-evals.ts --models haiku,sonnet --runs 1 --roles lead,reviewer --out report.md
//
// Each case is asked under the real brief and under the neutral brief, once per model per run. The real brief is built from the room's
// own code: leadBrief (relay/lead-brief.ts) with the settings the case names, and prBrief (office/reviews.js) for the reviewer. The model
// gets no tools, so it can only choose from the menu. A run is one `claude -p` call, and the report ends with the number of calls it made.
// --ask 'cmd' replaces claude with another command that reads the system text in $EVAL_SYSTEM, the question in $EVAL_USER and the model in $EVAL_MODEL and prints the
// answer, which is how the tests run it with no model. Run it where claude is logged in. The room never loads this file, and CI does not run it.
import { spawn } from 'child_process';
import { leadBrief } from '../lead-brief.ts';
import { pageScript } from '../page-script.ts';
import { load, userText, judge, report, BRIEFS } from './decision-score.ts';
import type { Case, CaseFile, Result } from './decision-score.ts';

const PR = 'https://github.com/acme/app/pull/12';
const ROOM_RELAY = '/room/relay';
const TIMEOUT_MS = 180000;

function briefOf(role: string, file: CaseFile, c: Case, brief: string) {
  if (brief === 'neutral') return file.neutral;
  if (role === 'lead') return leadBrief(ROOM_RELAY, c.settings || {});
  if (role === 'reviewer') return pageScript('reviews.js').prBrief(PR);
  throw new Error('No real brief for role ' + role);
}

function ask(command: string | undefined, model: string, system: string, user: string): Promise<string> {
  const [cmd, args, env] = command
    ? ['sh', ['-c', command], { EVAL_SYSTEM: system, EVAL_USER: user, EVAL_MODEL: model }]
    : ['claude', ['-p', '--model', model, '--tools', '', '--system-prompt', system, '--no-session-persistence', user], {}];
  return new Promise((resolve, reject) => {
    const p = spawn(cmd as string, args as string[], { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '';
    const timer = setTimeout(() => { p.kill('SIGKILL'); reject(new Error('timed out')); }, TIMEOUT_MS);
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { err += d; });
    p.on('error', (e) => { clearTimeout(timer); reject(e); });
    p.on('close', (code) => { clearTimeout(timer); code === 0 ? resolve(out) : reject(new Error((err || out).trim().slice(0, 200) || 'exit ' + code)); });
  });
}

async function runRole(role: string, models: string[], runs: number, command?: string, jobs = 4) {
  const file = load(role);
  const todo: (() => Promise<Result>)[] = [];
  for (const c of file.cases) for (const model of models) for (const brief of BRIEFS) for (let i = 0; i < runs; i++) {
    todo.push(async () => {
      try { return judge(file, c, model, brief, await ask(command, model, briefOf(role, file, c, brief), userText(file, c))); } catch (e) { return judge(file, c, model, brief, null, e.message); }
    });
  }
  const results: Result[] = [];
  const workers = Array.from({ length: Math.min(jobs, todo.length) }, async () => { for (let job = todo.shift(); job; job = todo.shift()) results.push(await job()); });
  await Promise.all(workers);
  return { file, results };
}

async function main(argv: string[]) {
  const get = (name: string, fallback: string) => { const i = argv.indexOf('--' + name); return i >= 0 ? argv[i + 1] : fallback; };
  const models = get('models', 'haiku,sonnet').split(',').filter(Boolean), roles = get('roles', 'lead,reviewer').split(',').filter(Boolean);
  const runs = Math.max(1, parseInt(get('runs', '1'), 10) || 1), command = argv.includes('--ask') ? get('ask', '') : undefined;
  const parts = [];
  let calls = 0;
  for (const role of roles) {
    const { file, results } = await runRole(role, models, runs, command);
    calls += results.length;
    parts.push(report(role, file, results, new Date().toISOString().slice(0, 10)));
  }
  parts.push('Model runs: ' + calls + ' (' + roles.join(' + ') + ', ' + models.join(' + ') + ', ' + runs + ' run of each case per brief).');
  const text = parts.join('\n\n') + '\n';
  const out = get('out', '');
  if (out) (await import('fs')).writeFileSync(out, text);
  console.log(text);
}

if (import.meta.main) main(process.argv.slice(2)).catch((e) => { console.error(e.message); process.exit(1); });

export { briefOf, runRole, ask };
