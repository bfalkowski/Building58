// What a Dev is told when checks fail: each failing check by name and link, with the last 20 lines of its log.
// Tests: relay/test/failing-checks.test.ts.
//   tailOf(cwd, runId, jobId?, run?)  the last LOG_LINES lines of a run's failed log (or one job's), with keys taken
//                                     out (scrub) and through keepLines. The merge queue message (relay/autopilot.ts) reads
//                                     its log through this too. It answers '' when gh cannot read the log.
//   textOf(checks, cwd, run?)         one block for the checks failedOf (relay/pipeline.ts) names, so a cancelled check is
//                                     never in it. A check whose log cannot be read is still named, with a line that says so.
//                                     It answers '' for no checks.
//   signatureOf(head, checks)         the head and the failing names, sorted. A Dev is told again only when it changes.
//   unseen(rec, key, head, checks)    true once for each signature. rec[key] keeps the last one told.
import { keepLines, oneLine } from './clean.ts';
import { scrub } from './scrub.ts';
import * as ghDoor from './gh.ts';

const LOG_LINES = 20;
const RUN_URL = /\/actions\/runs\/(\d+)(?:\/job\/(\d+))?/;

async function tailOf(cwd, runId, jobId?, run = ghDoor.run) {
  const args = ['run', 'view', String(runId), '--log-failed'];
  if (jobId) args.push('--job', String(jobId));
  try {
    return keepLines(scrub(await run(args, { cwd, timeout: 60000 })).trim().split('\n').slice(-LOG_LINES).join('\n'), 4000);
  } catch (e) { return ''; }
}

async function textOf(checks, cwd, run = ghDoor.run) {
  const list = Array.isArray(checks) ? checks : [];
  const blocks = [];
  for (const c of list) {
    const m = RUN_URL.exec(String(c.url || ''));
    const tail = m ? await tailOf(cwd, m[1], m[2], run) : '';
    const head = '- ' + oneLine(c.name, 80) + (c.url ? ' (' + oneLine(c.url, 300) + ')' : '');
    blocks.push(tail ? head + ', the last lines of its log:\n' + tail : head + ': its log could not be read, so open the link.');
  }
  return blocks.join('\n');
}

const signatureOf = (head, checks) => String(head || '') + ' ' + (checks || []).map((c) => c.name).sort().join(',');

function unseen(rec, key, head, checks) {
  const sig = signatureOf(head, checks);
  if (rec[key] === sig) return false;
  rec[key] = sig;
  return true;
}

export { LOG_LINES, tailOf, textOf, signatureOf, unseen };
