// The open and recently merged pull requests the PM check brief carries, so the PM needs no gh pr list for them.
// refresh() asks GitHub through relay/gh.ts at most once every few minutes and keeps the answer; it never blocks
// and never throws, so a check is never held for it. lines() is the kept list as text, or null when none was read
// yet or the last read failed, and the brief then tells the PM to run gh pr list itself. Titles go through oneLine.
import path from 'path';
import * as gh from './gh.ts';
import { oneLine } from './clean.ts';

const LIMIT = 30;
const KEEP_MS = 3 * 60 * 1000;
const ROOT = path.join(import.meta.dirname, '..');
const FIELDS = 'number,title,state,headRefName,mergedAt,updatedAt';
let kept: { at: number; prs: any[] } | null = null;
let flight: Promise<void> | null = null;

function refresh(now = Date.now()): Promise<void> {
  if (flight) return flight;
  if (kept && now - kept.at < KEEP_MS) return Promise.resolve();
  flight = gh.run(['pr', 'list', '--state', 'all', '--limit', String(LIMIT), '--json', FIELDS], { cwd: ROOT, timeout: 20000 })
    .then((out) => { const prs = JSON.parse(out); kept = Array.isArray(prs) ? { at: now, prs } : null; })
    .catch(() => { kept = null; })
    .finally(() => { flight = null; });
  return flight;
}

function format(prs) {
  return prs.slice(0, LIMIT).map((p) => '#' + p.number + ' ' + String(p.state || '').toLowerCase() + ' "' + oneLine(p.title, 80) + '" (' + oneLine(p.headRefName, 60) + ')').join('; ');
}
const lines = () => (kept ? format(kept.prs) || 'none' : null);
const forget = () => { kept = null; flight = null; };
const seed = (prs) => { kept = { at: Date.now(), prs }; };

export { refresh, lines, format, forget, seed };
