// Shadow mode, the part with no side effects (relay/shadow.ts keeps the state and the file). Shadow never
// acts: it records what a rung that is off would have started or merged, and compares that with what the
// person did. Plain functions, so the tests can load them without a relay.
//
// A rung is a trust level the person can turn on: 3 (the Lead starts a Ready ticket), 4 (the Lead merges a
// ready PR) and 5 (Autopilot does both). Its moves are start and merge. A shadow record is one JSON line
// of ids, words from fixed lists and times, never a ticket's or a PR's words:
//   { k: 'decision', channel, rung, move, id, kind, at }   the rung would do this to this ticket (start) or PR (merge)
//   { k: 'case', channel, rung, move, id, kind, result, at }   how that was settled: match, miss or wrong
// For one rung, move and id there is at most one case. The person's act settles it:
//   match   a decision came first, and the person did the move within the window of it
//   miss    the person did the move and no decision came before it
//   wrong   a decision came and the person did not do the move within the window, or closed the PR instead
//
//   RUNGS, MOVES               the rungs and the moves each one shadows
//   idOf(x), kindOf(x)         the id or the kind word when it is safe to write, else null
//   decision(...), caseOf(...) the two records
//   settle(decisions, act, windowMs)   the result of a person's act, from the first decision for it
//   overdue(decisions, now, windowMs)  true when a decision has waited longer than the window
//   agreement(records)         { rung, kind, matches, misses, wrongMoves, cases } for each rung and kind, and for all kinds
//   parse(text)                the records in a file of JSON lines, skipping a line that is not one

const RUNGS = [3, 4, 5];
const MOVES = { 3: ['start'], 4: ['merge'], 5: ['start', 'merge'] };
const NAMES = { 3: 'The Lead starts tickets', 4: 'The Lead merges', 5: 'Autopilot' };
const RESULTS = ['match', 'miss', 'wrong'];
const ID = /^[\w.:/#-]{1,200}$/, KIND = /^[a-z][a-z0-9-]{0,23}$/;

const idOf = (x) => (typeof x === 'string' && ID.test(x) ? x : null);
const kindOf = (x) => (typeof x === 'string' && KIND.test(x) ? x : null);
const keyOf = (r) => [r.channel, r.rung, r.move, r.id].join(' ');
const iso = (at) => new Date(at).toISOString();

const decision = ({ channel, rung, move, id, kind, at }) => ({ k: 'decision', channel, rung, move, id, kind: kindOf(kind), at: iso(at) });
const caseOf = ({ channel, rung, move, id, kind, result, at }) => ({ k: 'case', channel, rung, move, id, kind: kindOf(kind), result, at: iso(at) });

function settle(decisions, act, windowMs) {
  const first = decisions.length ? decisions.reduce((a, b) => (Date.parse(b.at) < Date.parse(a.at) ? b : a)) : null;
  if (act.how === 'close') return first ? 'wrong' : null;
  if (!first || act.at < Date.parse(first.at)) return 'miss';
  return act.at - Date.parse(first.at) <= windowMs ? 'match' : 'wrong';
}
const overdue = (decisions, now, windowMs) => decisions.length > 0 && now - Math.min(...decisions.map((d) => Date.parse(d.at))) > windowMs;

function valid(r) {
  if (!r || typeof r !== 'object' || (r.k !== 'decision' && r.k !== 'case')) return false;
  if (!RUNGS.includes(r.rung) || !(MOVES[r.rung] || []).includes(r.move) || !idOf(r.id) || typeof r.channel !== 'string' || !(Date.parse(r.at) > 0)) return false;
  return r.k === 'decision' || RESULTS.includes(r.result);
}
function parse(text) {
  const out = [];
  for (const line of String(text || '').split('\n')) {
    if (!line.trim()) continue;
    try { const r = JSON.parse(line); if (valid(r)) out.push(r); } catch { continue; }
  }
  return out;
}

function agreement(records, channel?) {
  const rows = new Map();
  const row = (rung, kind) => {
    const key = rung + ' ' + kind;
    if (!rows.has(key)) rows.set(key, { rung, kind, matches: 0, misses: 0, wrongMoves: 0, cases: 0 });
    return rows.get(key);
  };
  for (const r of records) {
    if (r.k !== 'case' || (channel && r.channel !== channel)) continue;
    for (const x of [row(r.rung, 'all'), row(r.rung, r.kind || 'unknown')]) {
      x.cases++;
      if (r.result === 'match') x.matches++; else if (r.result === 'miss') x.misses++; else x.wrongMoves++;
    }
  }
  return [...rows.values()].sort((a, b) => a.rung - b.rung || (a.kind === 'all' ? -1 : b.kind === 'all' ? 1 : a.kind < b.kind ? -1 : 1));
}

export { RUNGS, MOVES, NAMES, RESULTS, idOf, kindOf, keyOf, decision, caseOf, settle, overdue, agreement, parse };
