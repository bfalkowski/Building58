// The facts the relay reads for its own check of a ticket before the PM is asked (relay/pm-check-plan.ts decides from them).
// look() starts one read per ticket: the merged pull requests that name its id (gh through relay/gh.ts) and the commits on
// main whose subject starts with it (git log in the ticket's repo). It never blocks and never throws: facts() is null while
// the read runs (or still runs after the limit given, when it is { merged: null, log: null }), then { merged, log }, where a part that failed is null, and the plan says so. A read is kept for a few
// minutes, so each look of Autopilot at the ticket reuses it. Titles and bodies are read as data and only matched.
import * as gh from './gh.ts';
import * as tasks from './tasks.ts';

const KEEP_MS = 3 * 60 * 1000;
const LIMIT = 50;
const reads = new Map<string, { at: number; facts: any; flight: Promise<void> | null }>();
const keyOf = (ticket) => ticket.repo + '|' + ticket.id + '|' + ticket.createdAt;

async function refOf(repo, base, git) {
  for (const ref of ['origin/' + base, base]) {
    try { await git(repo, ['rev-parse', '--verify', '--quiet', ref + '^{commit}']); return ref; } catch (e) { continue; }
  }
  return null;
}
async function readAll(ticket, io) {
  const out = { merged: null, log: null } as { merged: any[] | null; log: any[] | null };
  const search = '"' + ticket.id + '" in:title,body';
  try {
    const list = JSON.parse(await io.gh(['pr', 'list', '--state', 'merged', '--search', search, '--limit', String(LIMIT), '--json', 'number,title,body,mergedAt'], { cwd: ticket.repo, timeout: 20000 }));
    if (Array.isArray(list)) out.merged = list;
  } catch (e) { out.merged = null; }
  try {
    const base = ticket.base || (await io.git(ticket.repo, ['symbolic-ref', '--short', 'HEAD'])).trim();
    const ref = await refOf(ticket.repo, base, io.git);
    if (ref) {
      const text = await io.git(ticket.repo, ['log', ref, '--max-count=' + LIMIT, '-E', '--grep=^' + String(ticket.id).replace(/[^\w.-]/g, '') + ':', '--format=%H%x09%cI%x09%s']);
      out.log = text.split('\n').filter(Boolean).map((l) => { const [sha, at, ...rest] = l.split('\t'); return { sha, at, subject: rest.join('\t') }; });
    }
  } catch (e) { out.log = null; }
  return out;
}

const real = { gh: gh.run, git: tasks.git };
let reader: any = real;
const use = (io?) => { reader = io || real; };

function look(ticket, now = Date.now(), io = reader) {
  const key = keyOf(ticket), got = reads.get(key);
  if (got && (got.flight || now - got.at < KEEP_MS)) return;
  const entry = { at: now, facts: null, flight: null as Promise<void> | null };
  entry.flight = readAll(ticket, io).then((facts) => { entry.facts = facts; }, () => { entry.facts = { merged: null, log: null }; }).finally(() => { entry.flight = null; });
  reads.set(key, entry);
}
function facts(ticket, now = Date.now(), limit = Infinity) {
  const got = reads.get(keyOf(ticket));
  if (!got) return null;
  if (!got.flight) return got.facts;
  return now - got.at > limit ? { merged: null, log: null } : null;
}
const settled = (ticket) => { const got = reads.get(keyOf(ticket)); return got && got.flight ? got.flight : Promise.resolve(); };
const forget = () => { reads.clear(); };
const seed = (ticket, got) => { reads.set(keyOf(ticket), { at: Infinity, facts: got, flight: null }); };

export { look, facts, settled, forget, readAll, use, seed };
