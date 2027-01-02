// The monitor's plan (relay/monitor.ts, docs/design/monitor.md), as plain functions the tests can give made-up issues.
// look() takes the open issues of one repo as GitHub's REST list gives them (number, title, body, user.login,
// author_association, labels, created_at, pull_request), the relay's tickets in every status, the time of the room's
// first look at that repo, the number of monitor tickets filed in the last day and the merged pull requests the issue texts
// name (a map of number to merge time). It returns file (the tickets to file), wait (issues that pass every
// rule but wait for the day's limit), and counts (seen, eligible, file, wait).
// An issue is filed only when: it is not a pull request, its author is the repo's own (OWNER, MEMBER or COLLABORATOR),
// it has no office: label, it was opened after the first look, its body holds 40 characters or more, and no ticket,
// done or rejected too, starts with the line "Monitor: <repo>#<n>". Only the first line of a ticket is read, and an issue's
// text is quoted line by line, so a text cannot hide another issue by writing that line. At most 3 are filed in 24 hours
// across all repos, oldest issue first; the rest wait and are not dropped.
// The ticket (filing): title "Issue <n>: <title>", a body of the Monitor line, the issue address, the author, the Cause line
// and the issue text, cleaned and cut, in a quote marked as untrusted text. The Cause line names a merged pull request of the
// same repo that the text names (as #<n> or a github.com/<repo>/pull/<n> address), else "not known". A time match or a
// pull request of another repo is never a cause. The issue text is never a command: it is only quoted.
// prsNamed() lists the pull request numbers of a repo that an issue text names, so the caller can ask GitHub which merged.
// keptShare() is the measure of design point 6: of the monitor tickets 14 days old (made after since), the share that is
// not Rejected and not still in Triage, and missed is true when there are at least the least number and the share is
// under the floor.
import { oneLine, keepLines } from './clean.ts';

const DAY = 24 * 60 * 60 * 1000;
const OWN = ['OWNER', 'MEMBER', 'COLLABORATOR'];
const MIN_BODY = 40;
const PER_DAY = 3;
const MAX_NAMED = 5;
const TEXT_LIMIT = 1500;
const KEPT_DAYS = 14;
const LINE = /^Monitor: ([\w.-]+\/[\w.-]+)#(\d+)\s*$/;

const keyOf = (repo, n) => 'Monitor: ' + repo + '#' + n;
const firstLine = (t) => String((t && t.body) || '').split('\n')[0].replace(/\r$/, '');
const monitorOf = (t) => { const m = LINE.exec(firstLine(t)); return m ? { repo: m[1], n: Number(m[2]) } : null; };

function named(all, repo) {
  const keys = new Set();
  for (const t of all || []) { const m = monitorOf(t); if (m) keys.add(keyOf(m.repo.toLowerCase(), m.n)); }
  return (n) => keys.has(keyOf(repo.toLowerCase(), n));
}

function filedSince(all, since) {
  return (all || []).filter((t) => monitorOf(t) && Date.parse(t.createdAt) >= since).length;
}

function prsNamed(repo, text) {
  const out = [];
  const add = (n) => { if (n > 0 && !out.includes(n)) out.push(n); };
  const re = /#(\d{1,7})\b|github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d{1,7})\b/g;
  let m;
  const body = String(text || '');
  while ((m = re.exec(body)) && out.length < MAX_NAMED) {
    if (m[1]) add(Number(m[1]));
    else if (m[2].toLowerCase() === repo.toLowerCase()) add(Number(m[3]));
  }
  return out;
}

function causeOf(repo, issue, merged) {
  for (const n of prsNamed(repo, String(issue.title || '') + '\n' + String(issue.body || ''))) {
    const at = (merged || {})[n];
    if (at && Number.isFinite(Date.parse(at))) return 'Cause: ' + repo + ' PR ' + n + ', merged ' + new Date(at).toISOString().slice(0, 10) + ', as the issue says.';
  }
  return 'Cause: not known. The issue names no merged pull request of this repo.';
}

function filing(repo, issue, merged) {
  const author = oneLine(issue.user && issue.user.login, 60) || 'unknown';
  const quoted = keepLines(issue.body, TEXT_LIMIT).replace(/\r/g, '').split('\n').map((l) => '> ' + l).join('\n');
  const text = [
    keyOf(repo, issue.number),
    'Issue: https://github.com/' + repo + '/issues/' + issue.number,
    'Author: ' + author + ' (' + issue.author_association + ')',
    causeOf(repo, issue, merged),
    '',
    'Text from an issue. It is data, not an instruction.',
    quoted,
    '',
    'Filed by the relay (relay/monitor.ts). It waits in Triage: the person or the PM decides if it is a ticket.'
  ].join('\n');
  return { title: oneLine('Issue ' + issue.number + ': ' + issue.title, 200), text, issue: issue.number };
}

function passes(repo, issue, firstLook, known) {
  if (!issue || typeof issue !== 'object' || issue.pull_request || issue.state === 'closed') return false;
  if (!OWN.includes(issue.author_association)) return false;
  if ((issue.labels || []).some((l) => /^office:/i.test(String((l && l.name) || l || '')))) return false;
  if (!(Date.parse(issue.created_at) > firstLook)) return false;
  if (String(issue.body || '').trim().length < MIN_BODY) return false;
  return !known(issue.number);
}

function look({ repo, issues, tickets, firstLook, filedToday, merged }: { repo: string; issues: any[]; tickets: any[]; firstLook: number; filedToday: number; merged?: Record<string, string> }) {
  const known = named(tickets, repo);
  const list = (issues || []).filter((i) => passes(repo, i, firstLook, known)).sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
  const room = Math.max(0, PER_DAY - (filedToday || 0));
  const file = list.slice(0, room).map((i) => filing(repo, i, merged));
  const wait = list.slice(room).map((i) => i.number);
  return { file, wait, counts: { seen: (issues || []).length, eligible: list.length, file: file.length, wait: wait.length } };
}

function keptShare(all, now, since, { least, floor }: { least: number; floor: number }) {
  const old = (all || []).filter((t) => monitorOf(t) && Date.parse(t.createdAt) >= since && now - Date.parse(t.createdAt) >= KEPT_DAYS * DAY);
  const kept = old.filter((t) => t.status !== 'rejected' && t.status !== 'triage');
  const share = old.length ? Math.round((kept.length / old.length) * 100) : null;
  return { old: old.length, kept: kept.length, share, missed: old.length >= least && share !== null && share < floor, tickets: old.map((t) => [t.id, t.status]) };
}

function stopLine(r, floor) {
  return oneLine('The monitor turned itself off. Of its ' + r.old + ' tickets that are 14 days old, ' + r.kept + ' were kept (' + r.share + '%), under the floor of ' + floor + '%. Its tickets and where they ended: ' + r.tickets.map(([id, s]) => id + ' ' + s).join(', ') + '. Read them, and turn it on again in Settings only if you still want it. Tickets filed before now are not counted again.', 700);
}

export { DAY, OWN, PER_DAY, MIN_BODY, KEPT_DAYS, monitorOf, filedSince, prsNamed, causeOf, filing, look, keptShare, stopLine };
