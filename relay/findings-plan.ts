// Review findings, kept for counting (T-995): what a review comment says, as plain functions, so the tests
// can run them on made-up comments.
//
// parse(body) reads each finding of a review comment: a list line that starts with a label in square
// brackets, as "- [test-timing] fix now, technical: text in a file and line". A finding with no label, or
// with one that is not in LABELS, counts as other, and the parse says which lines had none or an unknown one.
// A list line with no label counts only when it says blocking, fix now or follow-up.
// A finding's file is a path that ends in .ts, .tsx, .mts (so also .d.ts), .js, .json, .html, .css, .md, .py, .yml, .yaml or .sh.
// resolve(earlier, later, o) says what became of the earlier round's findings, by the rule at DROPPED.
// A dropped finding ends fixed, false-alarm or unmeasured. Unmeasured means the relay cannot tell: the finding names no file,
// the changes between the rounds could not be read, or its line is past the end of its file. Counts and rates leave it out.
// hunksOf(text) reads `git diff -U0 a b` into changes: { files: { path: [[first, last], ...] } }, the old-side lines each hunk
// touched (an insertion counts as the line it follows). A finding with a file and a line is near a hunk when the line is
// within NEAR lines of it, either side.
//
// A ticket id is the text the ticket store gave and is never read as digits (relay/ticket-stores).
import { pageScript } from './page-script.ts';
import { oneLine } from './clean.ts';
const { LABELS } = pageScript('reviews.js');

const NAMES = LABELS.map((l) => l[0]);
const MAX_KEPT = 4000, TEXT = 160, NEAR = 3;
const LINE = /^\s*(?:[-*]|\d+[.)])\s+(?:\*\*)?\s*(?:\[([^\]\n]{1,40})\])?/;
const LEGACY = /blocking|fix now|follow-up/i;
const WEIGHT = /\b(fix now|blocking|follow-up|follow up)\b/i;
const SIDE = /\b(functional|technical)\b/i;
const PLACE = /([\w@.-]+(?:\/[\w@.-]+)*\.(?:json|js|html|css|md|py|yml|yaml|sh|tsx|ts|mts)(?![\w-])):?(\d+)?/;
const DROPPED = 'A finding is dropped when the next review of the PR does not repeat it, by the same label and file or the same words. A dropped finding that names a file and a line is fixed when the new commits changed lines within ' + NEAR + ' lines of it, and a false alarm when the Dev answered that round and they did not. One that names a file and no line is fixed when the new commits changed the file, and a false alarm when the Dev answered and they left it alone. With no Dev answer it is fixed. It is unmeasured, and left out of every rate, when it names no file, when the relay could not read the changes, or when its line is past the end of its file.';

function finding(line, label, known) {
  const body = line.replace(LINE, '').replace(/^\s*(?:\*\*)?/, '');
  const w = body.match(WEIGHT), s = body.match(SIDE), p = body.match(PLACE);
  return {
    label: known ? label : 'other', weight: w && /follow/i.test(w[1]) ? 'follow-up' : 'fix-now',
    side: s ? s[1].toLowerCase() : 'unknown', blocking: !!w && /^blocking$/i.test(w[1]) && body[w.index - 1] !== '-', file: p ? p[1] : null, line: p && p[2] ? Number(p[2]) : null,
    text: oneLine(body.replace(/^[^:]{0,40}:\s*/, ''), TEXT), state: 'open'
  };
}
function parse(body) {
  const items = [], unlabeled = [], unknown = [];
  for (const l of String(body == null ? '' : body).split('\n')) {
    const m = l.match(LINE);
    if (!m || (!m[1] && !LEGACY.test(l))) continue;
    const name = m[1] ? m[1].trim().toLowerCase() : '', known = NAMES.includes(name), f = finding(l, name, known);
    items.push(f);
    if (!name) unlabeled.push(f); else if (!known) unknown.push(oneLine(m[1], 40));
  }
  return { findings: items, unlabeled: unlabeled.length, unknown };
}

const words = (f) => oneLine(f.text, TEXT).toLowerCase().replace(/[^a-z0-9 ]+/g, '').split(' ').filter((w) => w.length > 3);
function repeats(a, b) {
  if (a.label === b.label && a.file && a.file === b.file) return true;
  const x = words(a), y = new Set(words(b));
  return x.length > 2 && x.filter((w) => y.has(w)).length / x.length >= 0.6;
}
function hunksOf(text) {
  const files: Record<string, number[][]> = {};
  let file = null;
  for (const l of String(text == null ? '' : text).split('\n')) {
    const d = l.match(/^diff --git a\/(.+) b\/\1$/);
    if (d) { file = d[1]; files[file] = files[file] || []; continue; }
    if (l.startsWith('diff --git ')) { file = null; continue; }
    const h = l.match(/^@@ -(\d+)(?:,(\d+))? /);
    if (h && file) { const a = Number(h[1]), n = h[2] === undefined ? 1 : Number(h[2]); files[file].push([a, n ? a + n - 1 : a]); }
  }
  return { files };
}
function resolve(earlier, later, o) {
  const changes = o && o.changes ? o.changes : null, lengths = (o && o.lengths) || {}, answered = !!(o && o.answered);
  for (const f of earlier) {
    if (f.state !== 'open') continue;
    if (later.some((g) => repeats(f, g))) continue;
    if (!f.file || !changes || (f.line !== null && lengths[f.file] != null && f.line > lengths[f.file])) { f.state = 'unmeasured'; continue; }
    const hunks = changes.files[f.file];
    const changed = f.line === null ? !!hunks : !!hunks && hunks.some(([a, b]) => f.line >= a - NEAR && f.line <= b + NEAR);
    f.state = answered && !changed ? 'false-alarm' : 'fixed';
  }
  return earlier;
}

function noteAll(list, input) {
  const have = new Set(list.map((x) => x.pr + ' ' + x.commit));
  const key = input.pr + ' ' + input.commit;
  if (have.has(key)) return false;
  for (const f of input.findings) list.push(Object.assign({ pr: input.pr, ticket: input.ticket == null ? null : String(input.ticket), commit: input.commit, reviewer: input.reviewer || null, at: input.at }, f));
  if (list.length > MAX_KEPT) list.splice(0, list.length - MAX_KEPT);
  return true;
}
function summary(list, from) {
  const mine = list.filter((x) => x.at >= from);
  const labels = NAMES.map((name) => {
    const own = mine.filter((x) => x.label === name);
    const falseAlarms = own.filter((x) => x.state === 'false-alarm').length, fixed = own.filter((x) => x.state === 'fixed').length;
    return { label: name, count: own.length, fixNow: own.filter((x) => x.weight === 'fix-now').length, falseAlarms, fixed, unmeasured: own.filter((x) => x.state === 'unmeasured').length, falseAlarmShare: falseAlarms + fixed ? Math.round((falseAlarms / (falseAlarms + fixed)) * 1000) / 10 : null };
  });
  const files: Record<string, any> = {};
  for (const x of mine) if (x.file) files[x.file] = (files[x.file] || 0) + 1;
  const days: Record<string, any> = {};
  for (const x of mine) { const d = new Date(x.at).toISOString().slice(0, 10); (days[d] = days[d] || {})[x.label] = (days[d][x.label] || 0) + 1; }
  const fixNow = mine.filter((x) => x.weight === 'fix-now').length;
  return {
    total: mine.length, fixNowShare: mine.length ? Math.round((fixNow / mine.length) * 1000) / 10 : null, labels,
    days: Object.entries<any>(days).sort().map(([day, counts]) => ({ day, counts })),
    files: Object.entries<any>(files).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, 10).map(([file, count]) => ({ file, count }))
  };
}
function top(list, now, days, n) {
  return summary(list, now - days * 86400000).labels.filter((l) => l.count > 0 && l.label !== 'other').sort((a, b) => b.count - a.count || (a.label < b.label ? -1 : 1)).slice(0, n || 5).map((l) => ({ label: l.label, count: l.count }));
}

export { LABELS, NAMES, DROPPED, MAX_KEPT, NEAR, parse, hunksOf, resolve, repeats, noteAll, summary, top };
