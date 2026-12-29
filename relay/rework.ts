// The git reader for relay/rework-plan.ts, run once when the weekly retro starts (relay/manager-retro.ts). It reads the
// first-parent history of the repo it is given with git (log, rev-list, diff and blame; it writes nothing and calls no
// GitHub or Exhibit): each pull request merged by a merge commit ("Merge pull request #N", its title in the body) or
// squashed ("(#N)"), the product lines it added and removed, and, for each removed line, the PR that wrote it. A
// line is traced with git blame at the parent of the later PR, to a commit, and the commit to the PR whose own
// commits (merge^1..merge^2) hold it, so a merge commit and a merge of main into a branch own no line.
// Every git call is async with its own time limit, at most 4 run at once, and the whole read has a limit (60 seconds
// by default); past it, or when git fails, or when the repo is shallow or its history starts after the first PR the
// read needs, the answer is { ok: false, why } and never an empty list.
//
//   read({ dir, from, to, reach, limitMs }) -> { ok: true, pairs, scanned } or { ok: false, why }
//     from, to   merge times (ms) of the later PRs; reach is how far before from an earlier PR may be (14 days)
import { KEYED } from './ticket-id.ts';
import { execFile } from 'child_process';
import * as plan from './rework-plan.ts';

const STEP_MS = 20000;
const LIMIT_MS = 60000;
const PARALLEL = 4;
const RECORD = '\x1e', FIELD = '\x1f';

const clock = (limit) => { const end = Date.now() + limit; return () => end - Date.now(); };

function runner(dir, left) {
  return (args) => new Promise<string>((resolve, reject) => {
    const ms = Math.min(STEP_MS, left());
    if (ms <= 0) { reject(new Error('the time limit passed')); return; }
    execFile('git', ['-C', dir, '-c', 'core.quotepath=off'].concat(args), { timeout: ms, maxBuffer: 256 * 1024 * 1024 }, (e, out) => (e ? reject(e) : resolve(String(out))));
  });
}

async function pool(items, fn) {
  const out = new Array(items.length);
  let next = 0;
  const worker = async () => { for (;;) { const i = next++; if (i >= items.length) return; out[i] = await fn(items[i]); } };
  await Promise.all(Array.from({ length: Math.min(PARALLEL, items.length) }, worker));
  return out;
}

function parseDiff(text) {
  const files = [];
  let file = null, oldAt = 0, inHunk = false;
  for (const line of text.split('\n')) {
    if (line.startsWith('diff --git ')) { inHunk = false; const p = / b\/(.+)$/.exec(line); file = p ? { path: p[1], added: [], removed: [] } : null; if (file) files.push(file); continue; }
    const h = /^@@ -(\d+)(?:,(\d+))? \+\d+(?:,\d+)? @@/.exec(line);
    if (h) { oldAt = Number(h[1]); inHunk = true; continue; }
    if (!file || !inHunk) continue;
    if (line.startsWith('+')) file.added.push(line.slice(1));
    else if (line.startsWith('-')) { file.removed.push({ text: line.slice(1), line: oldAt, from: null }); oldAt++; }
  }
  return files;
}

function rangesOf(lines) {
  const out = [];
  for (const n of lines) { const last = out[out.length - 1]; if (last && n === last[1] + 1) last[1] = n; else out.push([n, n]); }
  return out.map(([a, b]) => '-L' + a + ',' + b);
}

function parseBlame(text) {
  const owner = new Map();
  for (const line of text.split('\n')) { const m = /^([0-9a-f]{40}) \d+ (\d+)/.exec(line); if (m) owner.set(Number(m[2]), m[1]); }
  return owner;
}

async function read({ dir, from, to, reach = plan.WINDOW_DAYS * plan.DAY, limitMs = LIMIT_MS }) {
  const left = clock(limitMs), git = runner(dir, left);
  try {
    if ((await git(['rev-parse', '--is-shallow-repository'])).trim() === 'true') return { ok: false, why: 'the repo is a shallow clone, so its history is cut' };
    const since = Math.floor((from - reach) / 1000);
    if (!(await git(['log', '--first-parent', '-1', '--format=%H', '--before=@' + since])).trim()) return { ok: false, why: 'the history of the repo starts after ' + new Date(since * 1000).toISOString().slice(0, 10) };
    const log = await git(['log', '--first-parent', '--format=%H' + FIELD + '%P' + FIELD + '%ct' + FIELD + '%s' + FIELD + '%b' + RECORD, '--since=@' + since, '--until=@' + Math.ceil(to / 1000)]);
    const merges = log.split(RECORD).map((r) => r.replace(/^\n/, '')).filter(Boolean).map((r) => {
      const [sha, parents, ct, subject, body] = r.split(FIELD), ps = parents.split(' ').filter(Boolean);
      const m = /^Merge pull request #(\d+)/.exec(subject) || /\(#(\d+)\)\s*$/.exec(subject);
      const ticket = new RegExp('^\\s*(?:[A-Z][A-Z0-9]+-\\d+ )?(' + KEYED + '):').exec(body) || new RegExp('^(?:[A-Z][A-Z0-9]+-\\d+ )?(' + KEYED + '):').exec(subject);
      return m ? { number: Number(m[1]), sha, base: ps[0], head: ps[1] || sha, at: Number(ct) * 1000, ticket: ticket ? ticket[1] : null } : null;
    }).filter(Boolean).filter((m) => m.base);
    const owner = new Map();
    await pool(merges, async (m) => {
      const shas = (await git(['rev-list', m.head === m.sha ? m.sha + '^..' + m.sha : m.base + '..' + m.head])).split('\n').filter(Boolean);
      for (const s of shas) owner.set(s, m.number);
    });
    const prs = await pool(merges, async (m) => {
      const files = parseDiff(await git(['diff', '-U0', '--no-color', '--no-renames', m.base, m.sha, '--', 'relay', 'office', 'shared'])).filter((f) => plan.countable(f.path));
      return { number: m.number, ticket: m.ticket, at: m.at, files };
    });
    await pool(prs, async (pr) => {
      if (pr.at < from || pr.at > to) return;
      const m = merges.find((x) => x.number === pr.number);
      const gone = pr.files.reduce((n, f) => n + f.removed.length, 0);
      if (gone < plan.MIN_LINES) return;
      for (const f of pr.files) {
        if (!f.removed.length) continue;
        const owners = parseBlame(await git(['blame', '--porcelain'].concat(rangesOf(f.removed.map((r) => r.line)), [m.base, '--', f.path])));
        for (const r of f.removed) r.from = owner.get(owners.get(r.line)) ?? null;
      }
    });
    const inRange = prs.filter((p) => p.at >= from - reach && p.at <= to);
    const pairs = plan.pairsOf({ prs: inRange }).filter((p) => { const later = inRange.find((x) => x.number === p.later); return later.at >= from && later.at <= to; });
    return { ok: true, pairs, scanned: inRange.length };
  } catch (e) {
    return { ok: false, why: e && e.killed ? 'git took longer than the limit' : left() <= 0 ? 'the time limit passed' : 'git failed' };
  }
}

export { read, parseDiff, parseBlame };
