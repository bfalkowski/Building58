// The rules of an acceptance scenario and of its score (article 4, the hidden checks). No file, no clock, no network.
// A scenario is what the person wrote: an id, a title, a goal (what to do on the real room page), goal gates
// (each an id and a text, and each must pass) and a bar from 0 to 1 for the satisfaction score.
// judge() turns what the runner saw into the status of a run, the same form for every scenario:
//   fail             a gate failed or was not checked, whatever the score
//   partial_success  every gate passed and the score is under the bar
//   success          every gate passed and the score is at or over the bar
// The runner reports a score and the gates; it never reports the status, so it cannot claim a pass.
// A score outside 0 to 1, a gate the scenario does not have, or a gate listed twice is refused.
import { oneLine, keepLines } from './clean.ts';

const STATUSES = ['success', 'partial_success', 'fail'];
const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const unit = (n) => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 1;

function scenarioOf(raw) {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new Error('A scenario is an object.');
  const id = String(raw.id == null ? '' : raw.id);
  if (!ID.test(id)) throw new Error('A scenario id is lower case letters, digits and dashes, up to 64.');
  if (!unit(raw.bar)) throw new Error('The bar is a number from 0 to 1.');
  const title = oneLine(raw.title, 200);
  const goal = keepLines(raw.goal, 4000).trim();
  if (!title) throw new Error('A scenario needs a title.');
  if (!goal) throw new Error('A scenario needs a goal.');
  if (!Array.isArray(raw.gates) || !raw.gates.length) throw new Error('A scenario needs at least one goal gate.');
  const seen = new Set();
  const gates = raw.gates.map((g) => {
    const gid = String(g && g.id != null ? g.id : '');
    const text = oneLine(g && g.text, 500);
    if (!ID.test(gid)) throw new Error('A gate id is lower case letters, digits and dashes, up to 64.');
    if (!text) throw new Error('Gate ' + gid + ' needs a text.');
    if (seen.has(gid)) throw new Error('Gate ' + gid + ' is listed twice.');
    seen.add(gid);
    return { id: gid, text };
  });
  return { id, title, goal, gates, bar: raw.bar };
}

function judge(scenario, run, pr, at) {
  const known = new Map(scenario.gates.map((g) => [g.id, g]));
  const got = new Map();
  const list = run && Array.isArray(run.gates) ? run.gates : [];
  for (const g of list) {
    const gid = String(g && g.id != null ? g.id : '');
    if (!known.has(gid)) throw new Error('Gate ' + gid + ' is not a gate of ' + scenario.id + '.');
    if (got.has(gid)) throw new Error('Gate ' + gid + ' is reported twice.');
    got.set(gid, { id: gid, passed: g.passed === true, saw: oneLine(g.saw, 1000) });
  }
  const score = run ? run.score : undefined;
  if (!unit(score)) throw new Error('The score is a number from 0 to 1.');
  const gates = scenario.gates.map((g) => got.get(g.id) || { id: g.id, passed: false, saw: 'not checked' });
  const status = gates.some((g) => !g.passed) ? 'fail' : score >= scenario.bar ? 'success' : 'partial_success';
  return { scenario: scenario.id, pr, status, score, bar: scenario.bar, gates, saw: keepLines(run.saw, 4000).trim(), at };
}

export { scenarioOf, judge, STATUSES, ID };
