// Rework between merged pull requests (relay/rework.ts reads git, the weekly retro in relay/manager-retro.ts asks for it),
// as plain functions the tests give made-up facts. It reads only what it is given: for each merged PR its number, ticket,
// merge time and, for each file, the lines it added and the lines it removed with the PR that wrote each (git blame).
// It never reads git, GitHub or a ticket.
//
//   prs: [{ number, ticket, at (ms), files: [{ path, added: [text], removed: [{ text, from: number|null }] }] }]
//
//   countable(path)       product code only: a file in relay/, office/ or shared/ that is not a test
//   pairsOf({ prs })      [{ earlier, later, replaced, of, hours, tickets }]: a later PR that replaced at least 20% and
//                         at least 10 lines of an earlier one, merged at most 14 days before it. Tests, blank lines,
//                         whitespace-only changes and moved lines (a removed line that the later PR adds again, in any
//                         file, each added line cancelling one removed line) do not count. Newest pair first.
//   fresh(pairs, seen, n) the first n pairs not in seen (a list of keys)
//   keyOf(pair)           "earlier-later"
//   CAUSES                the five causes the manager gives a pair; MISTAKES are the three that count as a mistake
//   repeats(past, now)    the mistake causes seen at least twice in past and now together, and in now: only then the manager may propose a fix
//   describe(pair)        one plain line for the prompt and the note
//   couldNot(why)         the words for a retro that could not check. It never says there were none.
import { oneLine } from './clean.ts';

const DAY = 24 * 60 * 60 * 1000;
const WINDOW_DAYS = 14;
const SHARE = 0.2;
const MIN_LINES = 10;
const MAX_NEW = 3;
const CAUSES = { planned: 'planned or known before the merge', ticket: 'a ticket that missed a fact', guess: 'a guess that was not checked', review: 'a miss in review', decision: 'a new decision' };
const MISTAKES = ['ticket', 'guess', 'review'];
const PRODUCT = /^(relay|office|shared)\//;
const TEST = /(^|\/)(test|tests|__tests__)\/|\.(test|spec)\.[a-z]+$/;

const countable = (path) => PRODUCT.test(String(path)) && !TEST.test(String(path));
const squash = (text) => String(text).replace(/\s+/g, '');
const keyOf = (p) => p.earlier + '-' + p.later;

function pairsOf({ prs, days = WINDOW_DAYS, share = SHARE, min = MIN_LINES }) {
  const list = (prs || []).map((p) => ({ ...p, files: (p.files || []).filter((f) => countable(f.path)) }));
  const size = new Map<number, number>(list.map((p): [number, number] => [p.number, p.files.reduce((n, f) => n + f.added.filter((l) => squash(l)).length, 0)]));
  const out = [];
  for (const later of list) {
    const added = new Map<string, number>();
    for (const l of later.files.flatMap((f) => f.added).map(squash)) added.set(l, (added.get(l) || 0) + 1);
    const replaced = new Map<number, number>();
    for (const f of later.files) for (const r of f.removed) {
      const s = squash(r.text);
      if (s && added.get(s)) { added.set(s, added.get(s) - 1); continue; }
      if (!s || r.from === null || r.from === undefined || r.from === later.number) continue;
      replaced.set(r.from, (replaced.get(r.from) || 0) + 1);
    }
    for (const [from, n] of replaced) {
      const earlier = list.find((p) => p.number === from);
      if (!earlier) continue;
      const gap = later.at - earlier.at, of = size.get(from) || 0;
      if (gap <= 0 || gap > days * DAY || n < min || !of || n / of < share) continue;
      out.push({ earlier: from, later: later.number, replaced: n, of, hours: Math.round(gap / 36e5), tickets: { earlier: earlier.ticket || null, later: later.ticket || null } });
    }
  }
  return out.sort((a, b) => b.later - a.later || b.replaced - a.replaced);
}

const fresh = (pairs, seen, n = MAX_NEW) => pairs.filter((p) => !(seen || []).includes(keyOf(p))).slice(0, n);

const side = (n, t) => 'PR ' + n + (t ? ' (ticket ' + t + ')' : '');
const describe = (p) => oneLine(side(p.later, p.tickets && p.tickets.later) + ' replaced ' + p.replaced + ' of the ' + p.of + ' lines of ' + side(p.earlier, p.tickets && p.tickets.earlier) + ', ' + p.hours + ' hours after it merged', 200);

function repeats(past, now) {
  const count = (list, c) => (list || []).filter((x) => x.cause === c).length;
  return MISTAKES.filter((c) => count(now, c) > 0 && count(past, c) + count(now, c) >= 2);
}

const couldNot = (why) => 'The retro could not check which merged PRs were rewritten soon: ' + oneLine(why, 120) + '.';

export { DAY, WINDOW_DAYS, SHARE, MIN_LINES, MAX_NEW, CAUSES, MISTAKES, countable, keyOf, pairsOf, fresh, describe, repeats, couldNot };
