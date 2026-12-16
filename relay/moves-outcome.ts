// Fourteen days after a ticket with a Moves line merges, the room posts on the ticket and in #office what that number
// was the week before the merge, what it is now, and kept or no change. relay/moves-outcome-plan.ts decides which
// tickets are due and says it. The numbers are the Improving card's (relay/metrics.ts). Each ticket is posted once:
// the relay keeps the tickets it posted, and what each post said (the tile name, the two numbers, the outcome and the
// time), in RELAY_MOVES_OUTCOME_FILE (moves-outcome.json in the state folder), so the list stays after a restart.
// The result is saved before the note is posted, so a post that fails still shows its outcome and is not repeated.
// listOf() gives the Metrics page its list. When the tickets cannot be read it throws, and relay/metrics.ts answers
// moves: null. It takes { signal }: aborting it kills the gh read that list started.
import * as state from './state.ts';
import * as files from './store.ts';
import { claim } from './lockfile.ts';
import * as tickets from './tickets.ts';
import * as chat from './chat.ts';
import * as plan from './moves-outcome-plan.ts';
import * as metricsModule from './metrics.ts';
import * as metricsPlanModule from './metrics-plan.ts';

const FILE = state.file('moves-outcome.json', 'RELAY_MOVES_OUTCOME_FILE');
const ownsFile = claim(FILE);
const store = ownsFile ? files.load(FILE, { posted: {}, results: {} }, (v) => files.isRecord(v) && files.isRecordOfRecords(v.posted) && (v.results === undefined || files.isRecordOfRecords(v.results))) : { posted: {}, results: {} };
store.results = store.results || {};
const postedOf = (channel) => store.posted[channel] || (store.posted[channel] = {});
const resultsOf = (channel) => store.results[channel] || (store.results[channel] = {});
function save() {
  if (!ownsFile) return;
  try { files.save(FILE, store); } catch (e) { console.error('Could not save the outcome posts to ' + FILE + ': ' + e.message); }
}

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

async function tick(channel, now, deps?) {
  const d = deps || live, merged = d.merged(channel, now), posted = postedOf(channel);
  if (!merged.length) return 0;
  const items = plan.due({ tickets: await d.listAll(channel), merged, posted, now });
  let done = 0;
  for (const item of items) {
    try {
      const got = plan.judge(item, d.measures(channel, item.at - plan.DAY), d.measures(channel, now));
      const text = plan.postText(item, got);
      posted[item.ticket] = new Date(now).toISOString();
      resultsOf(channel)[item.ticket] = { name: got.name, unit: got.unit, was: got.was, now: got.now, outcome: got.outcome, at: posted[item.ticket] };
      save();
      await d.note(channel, item.ticket, text);
      d.announce(channel, text, item.ticket);
      done++;
    } catch (e) { console.error('The outcome post for ticket ' + item.ticket + ' failed: ' + e.message); }
  }
  return done;
}

function start(channel) {
  const run = () => tick(channel, Date.now()).catch((e) => console.error('The outcome post failed: ' + e.message));
  setInterval(run, 60 * 60 * 1000).unref();
  setImmediate(run);
}

const listOf = async (channel, options) => plan.listOf({ tickets: await tickets.listAll(channel, options), results: resultsOf(channel) });

export { tick, start, listOf, resultsOf, FILE };
