// The executive floor (docs/design/executive-floor.md, ticket 2506): a goal the person wrote in goals.json (state folder) names
// a number of the Improving card and a target. Once an hour, while the switch Let the floor ask the PM for tickets for your goals
// (goalFloor) is on, and once when it is turned on, the relay asks the PM for tickets for a goal whose number has not reached
// its target, at most once a week for a goal, and stops asking when the goal is met or stalled, each with one item on Needs you.
// relay/goal-plan.ts decides, relay/goal-run.ts is the look, relay/goal-store.ts keeps goal-loop.json. This file joins the look
// to the real tickets, the Improving card, the pause and the PM's seat (live, tested against them in relay/test/goal-live.test.ts).
// The ask is the person's idea path: pm-seat.ts ask() gives the standing PM an idea for the room's repo. The PM's own create
// files straight into Triage (relay/tickets.ts proposes() leaves the pm role out, so relay/proposals.ts is not in the way), and
// relay/pm-approve.ts and relay/auto-approve.ts keep a ticket with a Goal line for the person: it never leaves Triage by itself.
// It adds no route and changes no setting, priority or trust. needsOf() is the Needs you lines, none while the switch is off.
import * as config from './config.ts';
import * as tickets from './tickets.ts';
import * as metricsModule from './metrics.ts';
import * as pause from './pause.ts';
import * as pmSeat from './pm-seat.ts';
import * as repoFolderModule from './repo-folder.ts';
import { githubOf } from './github-repo.ts';
import * as run from './goal-run.ts';
import { itemsOf, FILE, GOALS } from './goal-store.ts';

const live = {
  settings: () => ({ on: config.get('goalFloor') === true }),
  repo: () => githubOf(repoFolderModule.repoFolder()),
  listAll: (channel) => tickets.listAll(channel),
  measures: (channel, at) => metricsModule.improvingOf(channel, at).measures,
  paused: () => pause.isPaused(),
  ask: (channel, idea) => pmSeat.ask(channel, idea)
};

const tick = (channel, now, deps?) => run.tick(channel, now, deps || live);

const needsOf = (channel) => (config.get('goalFloor') === true ? itemsOf(channel) : []);

function start(channel) {
  let going = false;
  const look = () => {
    if (going || config.get('goalFloor') !== true) return Promise.resolve(0);
    going = true;
    return tick(channel, Date.now()).catch((e) => { console.error('The goal look failed: ' + e.message); return 0; }).finally(() => { going = false; });
  };
  setInterval(look, 60 * 60 * 1000).unref();
  config.onChange((names) => { if (names.includes('goalFloor')) look(); });
  setImmediate(look);
}

export { tick, start, needsOf, live, FILE, GOALS };
