// Fourteen days after a ticket with a Moves line merges, the room posts on the ticket and in #office what that number
// was the week before the merge, what it is now, and kept or no change. relay/moves-outcome-plan.ts decides which
// tickets are due and says it. The numbers are the Improving card's (relay/metrics.ts). Each ticket is posted once:
// the relay keeps the tickets it posted, and what each post said (the tile name, the two numbers, the outcome and the
// time), in RELAY_MOVES_OUTCOME_FILE (moves-outcome.json in the state folder), so the list stays after a restart.
// The result is saved before the note is posted, so a post that fails still shows its outcome and is not repeated.
// relay/moves-outcome-store.ts keeps the file and relay/moves-outcome-run.ts is the posting loop. This file joins the
// loop to the real tickets, chat and metrics (live, tested against them in relay/test/moves-outcome-live.test.ts).
// listOf() gives the Metrics page its list. When the tickets cannot be read it throws, and relay/metrics.ts answers
// moves: null. It takes { signal }: aborting it kills the gh read that list started.
import * as tickets from './tickets.ts';
import * as chat from './chat.ts';
import * as plan from './moves-outcome-plan.ts';
import * as metricsModule from './metrics.ts';
import * as metricsPlanModule from './metrics-plan.ts';
import * as run from './moves-outcome-run.ts';
import { resultsOf, FILE } from './moves-outcome-store.ts';

const live = {
  merged: (channel, now) => {
    const metrics = metricsModule;
    return metricsPlanModule.shipped(metrics.inputOf(channel, '30d', now), now - plan.GIVE_UP_DAYS * plan.DAY);
  },
  measures: (channel, at) => metricsModule.improvingOf(channel, at).measures,
  listAll: (channel) => tickets.listAll(channel),
  note: (channel, id, text) => tickets.noteAsRelay(channel, id, text),
  announce: (channel, text, id) => chat.announce(channel, text, id)
};

const tick = (channel, now, deps?) => run.tick(channel, now, deps || live);

function start(channel) {
  const run = () => tick(channel, Date.now()).catch((e) => console.error('The outcome post failed: ' + e.message));
  setInterval(run, 60 * 60 * 1000).unref();
  setImmediate(run);
}

const listOf = async (channel, options) => plan.listOf({ tickets: await tickets.listAll(channel, options), results: resultsOf(channel) });

export { tick, start, listOf, resultsOf, live, FILE };
