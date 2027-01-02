// The look of the executive floor (relay/goal.ts), once an hour while its switch is on (setting goalFloor, off by default):
// read the goals file, refuse a goal that relay/goal-plan.ts check() refuses (its reason goes on Needs you, and the other goals
// still run), read every ticket and the weekly numbers of the Improving card, and let plan() answer for each goal.
// With the switch off nothing is read and nothing is written, not the goals, the tickets or the store.
// met and stalled are kept (settled), with their words for Needs you, and the goal is not asked again until the person changes
// it (measure, target, text or revision) or turns it off. An ask goes to the PM through d.ask, the way the person's idea does;
// the round is saved before the ask and taken out again when the ask fails, so a crash between the two repeats one ask at
// most. At most one goal is asked in one look, the first the plan says ask for, so one look is one PM turn; the others are
// asked on a later look. The PM files the tickets itself (its create does not go through relay/proposals.ts), and a ticket
// with a Goal line stays in Triage (relay/pm-approve.ts, relay/auto-approve.ts). Every deps call comes in as d.
import * as plan from './goal-plan.ts';
import { goalState, setItems, save, readGoals } from './goal-store.ts';
import { oneLine } from './clean.ts';

const WEEK = 7 * plan.DAY;

function item(id, line, met = false) { return { id: oneLine(id, 200), line: oneLine(line, 700), met }; }

function numbersOf(goals, channel, now, d) {
  const out: Record<string, any[]> = {};
  const keys: string[] = [...new Set<string>(goals.map((g) => g.measure))];
  for (let k = 0; k < 4; k++) {
    const at = d.measures(channel, now - k * WEEK);
    for (const key of keys) (out[key] = out[key] || []).push(((at.find((m) => m.key === key) || {}).now) ?? null);
  }
  return out;
}

function settle(channel, goal, row, all, fp, now) {
  const st = goalState(channel, goal.id);
  const ids = all.filter((t) => plan.goalOf(t) === goal.id).map((t) => t.id);
  const name = 'Goal ' + goal.id + ' "' + oneLine(goal.text, 100) + '"';
  const line = row.do === 'met'
    ? name + ' is met. ' + row.why + ' The floor asks for nothing more for it.'
    : name + ' has stalled. ' + row.why + ' Its tickets: ' + (ids.length ? ids.join(', ') : 'none') + '. The floor asks for nothing more for it until you change the goal in the goals file (its text, target, measure or revision), or set it off.';
  st.settled = { state: row.do, at: new Date(now).toISOString(), line, fp };
  save();
}

async function tick(channel, now, d) {
  if (!d.settings().on) return 0;
  const read = readGoals();
  if (read.none) { if (setItems(channel, [])) save(); return 0; }
  const items = [];
  if (read.error) { items.push(item('goal-file', read.error)); if (setItems(channel, items)) save(); return 0; }
  const repo = d.repo(), taken = [], goals = [];
  for (const g of read.list) {
    const why = plan.check(g, repo, taken);
    if (why) { items.push(item('goal-refused ' + oneLine(g && g.id, 20) + ' ' + why, 'A goal in the goals file is refused: ' + oneLine(g && g.id, 20) + '. ' + why)); continue; }
    taken.push(g.id);
    const fp = JSON.stringify([g.measure, g.target, g.text, g.revision ?? null]);
    const st = goalState(channel, g.id);
    if (st.settled && st.settled.fp !== fp) { st.settled = null; st.rounds = []; st.since = null; }
    if (!st.since) st.since = now;
    goals.push(Object.assign({}, g, { since: st.since, fp, state: g.state === 'off' ? 'off' : st.settled ? st.settled.state : 'active' }));
  }
  const all = await d.listAll(channel);
  const asks = {};
  for (const g of goals) asks[g.id] = { rounds: goalState(channel, g.id).rounds };
  const numbers = numbersOf(goals, channel, now, d);
  const rows = plan.plan({
    goals, tickets: all, numbers, asks,
    filedToday: all.filter((t) => plan.goalOf(t) && Date.parse(t.createdAt) >= now - plan.DAY).length,
    triage: all.filter((t) => t.status === 'triage').length, paused: d.paused(), now
  });
  let asked = 0;
  for (const row of rows) {
    const goal = goals.find((g) => g.id === row.goal);
    if (row.do === 'met' || row.do === 'stalled') settle(channel, goal, row, all, goal.fp, now);
    if (row.do === 'ask' && !asked) {
      const st = goalState(channel, goal.id), weeks = numbers[goal.measure];
      st.rounds.push({ at: now, was: weeks[0] });
      save();
      try { await d.ask(channel, plan.ideaOf(goal, weeks[0], row.limit)); asked++; } catch (e) {
        st.rounds.pop();
        save();
        console.error('The PM was not asked for goal ' + goal.id + ', it is tried again on the next look: ' + e.message);
      }
    }
  }
  for (const g of goals) {
    const st = goalState(channel, g.id);
    if (g.state !== 'off' && st.settled) items.push(item('goal ' + g.id + ' ' + st.settled.state + ' ' + st.settled.at, st.settled.line, st.settled.state === 'met'));
  }
  if (setItems(channel, items)) save();
  return asked;
}

export { tick };
