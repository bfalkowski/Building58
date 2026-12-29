// The rules of an acceptance scenario and of its score (article 4, the hidden checks). No file, no clock, no network.
// A scenario is what the person wrote: an id, a title, a goal (what to do on the real room page), goal gates
// (each an id and a text, and each must pass) and a bar from 0 to 1 for the satisfaction score.
// judge() turns what the runner saw into the status of a run, the same form for every scenario:
//   fail             a gate failed or was not checked, whatever the score
//   partial_success  every gate passed and the score is under the bar
//   success          every gate passed and the score is at or over the bar
// The runner reports a score and the gates; it never reports the status, so it cannot claim a pass.
// A score outside 0 to 1, a gate the scenario does not have, or a gate listed twice is refused.
// briefOf() is what the one separate session is told: the scenario, and how to report. Nothing else ever holds the scenario text.
// commentOf() is what goes on the PR, which a Dev and a reviewer read: the status, the score against the bar, and each gate's id
// with pass or fail. It holds no scenario text and nothing the runner saw. It starts with MARK, so the Dev is not sent it as a review.
import { oneLine, keepLines } from './clean.ts';

const MARK = '<!-- office:acceptance -->';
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

function commentOf(status) {
  const gates = status.gates.map((g) => '- ' + g.id + ': ' + (g.passed ? 'pass' : 'fail')).join('\n');
  return MARK + '\n## Hidden acceptance check: ' + status.status + '\n' +
    'Scenario ' + status.scenario + ' on PR ' + status.pr + ': score ' + status.score + ', bar ' + status.bar + '.' +
    (status.status === 'fail' ? ' A goal gate failed, so this is a fail whatever the score.' : '') + '\n\nGoal gates:\n' + gates + '\n';
}

function briefOf(scenario, pr, page, cli) {
  const gates = scenario.gates.map((g) => g.id + ' = ' + g.text).join('; ');
  return ('You are the acceptance runner for PR ' + pr + '. You did not write or review it, and you do not change code, open a PR or file tickets. ' +
    'Open the real room page at ' + page + ' in a browser and do this: ' + oneLine(scenario.goal, 4000) + ' ' +
    'Goal gates, each must pass, and each needs what you saw: ' + gates + '. ' +
    'Then give a satisfaction score from 0 to 1: how well the page did what the goal asked. Be honest, and do not round up. ' +
    'Report once with bun "' + cli + '" accept-report, with this JSON on stdin: {"gates":[{"id":"<gate id>","passed":true,"saw":"what you saw"}],"score":0.0,"saw":"a short summary"}. ' +
    'You never report the status: the relay works it out. Say what you could not check. Then stop.').replace(/\s+/g, ' ').trim();
}

export { scenarioOf, judge, commentOf, briefOf, STATUSES, ID, MARK };
