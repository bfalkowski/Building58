// The trust rung that lets Autopilot merge a PR that changes the Dockerfile, compose.yaml or a workflow file
// (ticket 2119, part 2 of 2). It is Let Autopilot merge a Dockerfile, compose or CI PR (autopilotSetupFiles in
// relay/config.ts), off by default, and only the person turns it on.
//
//   modeOf(files, own, entry, on?) -> 'off' | 'cleared' | 'held'
//   look(link, head, files, own, diffOf, enabled?) -> the mode for this head, after reading the PR's diff once for each head
//   modeFor(link, head, files, own) -> the mode a look already found; a head that was not looked at is 'held'
//   refusalsFor(link, head, enabled?) -> [{ rule, file, line, text }] the security list gave for a held head, else []
//   itemOf(link, head, enabled?) -> { files: [{ file, diff }] } of a cleared head while the rung is on, else null
//   record(list, link, ticket, head, by, enabled?) -> the list of Needs you items with this merge added (none for a merge by the person, at most 20 kept)
//
// Off, or a PR outside the relay's own repo, or one that changes none of the three kinds of file: 'off', and the
// locks stay as they were (relay/autopilot-plan.ts lockedOf). On, the PR's diff goes through the security officer's
// list (relay/security-review.ts review, with no list of files the ticket names, so a file outside the three kinds
// is a refusal). A list that says merge gives 'cleared': the Dockerfile and compose.yaml no longer lock the PR (the
// room's other setup files, CLAUDE.md, the constitution and the lint rules still do, and the list refuses those
// too), so the normal review, green CI and GitHub decide. A list that says person, a diff that cannot be read or a
// head that was not looked at gives 'held': those files and any workflow file in the PR go to the person to merge.
// The answer is kept for one head, so a different commit is looked at again and never borrows an older answer.
// A merge by this rung leaves a low item on Needs you with the diff of those files (relay/autopilot.ts, setupMerges).
import * as config from './config.ts';
import { review, gated } from './security-review.ts';
import { keepLines } from './clean.ts';

const DIFF_MAX = 400 * 1024;
const KEPT = 200;
const KEPT_ITEMS = 20;
const seen = new Map<string, { head: string; verdict: string; diff: string; refusals: any[]; names: string[] }>();

const on = () => !!config.get('autopilotSetupFiles');
const touched = (files): string[] => gated(files) as string[];
function modeOf(files, own, entry?, enabled = on()) {
  if (!enabled || !own || !touched(files).length) return 'off';
  return entry && entry.verdict === 'merge' ? 'cleared' : 'held';
}
async function look(link, head, files, own, diffOf, enabled = on()) {
  if (modeOf(files, own, undefined, enabled) === 'off') return 'off';
  const have = seen.get(link);
  if (!have || have.head !== head) {
    let entry = { head, verdict: 'person', diff: '', refusals: [] as any[], names: touched(files) };
    try {
      const diff = String(await diffOf());
      if (diff.length > DIFF_MAX) entry.refusals = [{ rule: 'unreadable', file: '', line: 0, text: 'The diff is too long to read.' }];
      else { const r = review(diff); entry = { head, verdict: r.verdict, diff, refusals: r.refusals, names: entry.names }; }
    } catch (e) { entry.refusals = [{ rule: 'unreadable', file: '', line: 0, text: 'The diff could not be read: ' + e.message }]; }
    seen.set(link, entry);
    for (const k of [...seen.keys()].slice(0, Math.max(0, seen.size - KEPT))) seen.delete(k);
  }
  return modeFor(link, head, files, own, enabled);
}
function modeFor(link, head, files, own, enabled = on()) {
  const entry = seen.get(link);
  return modeOf(files, own, entry && entry.head === head ? entry : undefined, enabled);
}
function refusalsFor(link, head, enabled = on()) {
  const entry = seen.get(link);
  return enabled && entry && entry.head === head && entry.verdict !== 'merge' ? entry.refusals : [];
}
function itemOf(link, head, enabled = on()) {
  const entry = seen.get(link);
  if (!enabled || !entry || entry.head !== head || entry.verdict !== 'merge') return null;
  const names = new Set(entry.names);
  const parts = entry.diff.split(/^(?=diff --git )/m).filter((p) => /^diff --git /.test(p));
  const mine = parts.map((p) => ({ file: /^diff --git a\/.+? b\/(.+)$/m.exec(p)[1], diff: p })).filter((p) => names.has(p.file));
  return { files: mine.map((p) => ({ file: p.file, diff: keepLines(p.diff, 6000) })) };
}
function record(list, link, ticket, head, by, enabled = on()) {
  const got = by === 'you' ? null : itemOf(link, head, enabled);
  if (!got || !got.files.length) return list || [];
  return [...(list || []), { id: 'setup-merged|' + link + '|' + String(head).slice(0, 12), pr: link, ticket: ticket || null, head: String(head), at: Date.now(), files: got.files }].slice(-KEPT_ITEMS);
}
const forget = () => seen.clear();

export { modeOf, look, modeFor, refusalsFor, itemOf, record, forget, on };
