// Fourteen days after a ticket with a Moves line merges, the room posts on the ticket and in #office what that number
// was the week before the merge, what it is now, and kept or no change. relay/moves-outcome-plan.js decides which
// tickets are due and says it. The numbers are the Improving card's (relay/metrics.js). Each ticket is posted once:
// the relay keeps the tickets it posted in RELAY_MOVES_OUTCOME_FILE. See docs/manual/how-it-works.html#metrics-moves.
'use strict';
const state = require('./state.js');
const files = require('./store.js');
const { claim } = require('./lockfile.js');
const tickets = require('./tickets.js');
const chat = require('./chat.js');
const plan = require('./moves-outcome-plan.js');

const FILE = state.file('moves-outcome.json', 'RELAY_MOVES_OUTCOME_FILE');
const ownsFile = claim(FILE);
const store = ownsFile ? files.load(FILE, { posted: {} }) : { posted: {} };
const postedOf = (channel) => store.posted[channel] || (store.posted[channel] = {});
function save() {
  if (!ownsFile) return;
  try { files.save(FILE, store); } catch (e) { console.error('Could not save the outcome posts to ' + FILE + ': ' + e.message); }
}

async function tick(channel, now) {
  const metrics = require('./metrics.js');
  const merged = require('./metrics-plan.js').shipped(metrics.inputOf(channel, '30d', now), now - plan.GIVE_UP_DAYS * plan.DAY);
  const posted = postedOf(channel);
  if (!merged.length) return 0;
  const items = plan.due({ tickets: await tickets.listAll(channel), merged, posted, now });
  for (const item of items) {
    const r = plan.judge(item, metrics.improvingOf(channel, item.at - plan.DAY).measures, metrics.improvingOf(channel, now).measures);
    const text = plan.postText(item, r);
    await tickets.noteAsRelay(channel, item.ticket, text);
    chat.announce(channel, text, item.ticket);
    posted[item.ticket] = new Date(now).toISOString();
    save();
  }
  return items.length;
}

function start(channel) {
  const run = () => tick(channel, Date.now()).catch((e) => console.error('The outcome post failed: ' + e.message));
  setInterval(run, 60 * 60 * 1000).unref();
  setImmediate(run);
}

module.exports = { tick, start, FILE };
