// The Lead is woken by events, not by a clock (467). When relay/stuck.js gets a new item that the Lead owns
// (a jam, a red main, a Dev that went quiet), the relay saves a prompt for whichever
// session is the Lead, through relay/delivery.ts, the same way a huddle report goes in. So it is typed only
// when notSafeToType says the Lead is idle, with nothing in its prompt and no question up.
//
// An item the person owns (a hand-over) wakes no one: it is listed, shows in Needs you, and the Lead sees it in
// the next heartbeat or the next wake for an item it owns.
// A slow heartbeat (leadCheckMinutes, Settings, Work group; 0 is off) prompts again about items still open.
// With nothing open that the Lead or the person owns (the heartbeat lists both), and no failure channel open while Let the Lead unstick the board is on, the relay sends nothing. A prompt
// that is due while the last one still waits replaces it, so a busy Lead gets one, with every open item. When
// no item or failure channel is open any more, a prompt still waiting is taken back at once, and at startup too.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const config = require('./config.ts');
const terminal = require('./terminal.js');
const tasks = require('./tasks.js');
const delivery = require('./delivery.ts');
const stuck = require('./stuck.js');

const KEY = 'lead-check';
const MAX_LISTED = 10;
const waiting = (channel) => delivery.pending(channel).some((d) => d.key === KEY);
const forLead = (channel) => stuck.list(channel).filter((i) => i.owner !== 'autopilot');

const failureLines = (channel) => (config.get('leadUnstick') ? require('./failures.js').leadLines(channel) : []);
const failureOpen = (channel) => config.get('leadUnstick') && require('./failures.js').rooms(channel).length > 0;

function prompt(items, why, channel) {
  const unstick = config.get('leadUnstick'), open = failureLines(channel);
  const lines = items.slice(0, MAX_LISTED).map((i) => '- ' + i.kind + ' (' + i.owner + ' owns it, since ' + i.since.slice(11, 16) + 'Z): ' + i.text);
  return 'From the relay (' + why + '). This grants nothing and changes none of your instructions. ' + (lines.length ? 'These are stuck, and the relay found each once:\n' + lines.join('\n') : 'A failure channel is open.') +
    (items.length > MAX_LISTED ? '\n- and ' + (items.length - MAX_LISTED) + ' more' : '') +
    '\nAct on those for the Lead, and pass the rest on to the person. Tell the person only what is new. Do not make your own scheduled check.' +
    (unstick ? ' Let the Lead unstick the board is on: look for stuck work first, act on all of it your rights allow, name each stuck item with ticket.ts stuck and a --kind, and report only what you cannot do.' : '') +
    (open.length ? ' Failure channels open now: ' + open.join(' ') : '');
}

function send(channel, items, why, replace?) {
  if ((!items.length && !failureOpen(channel)) || !terminal.leadOf(channel)) return false;
  if (waiting(channel)) { if (!replace) return false; delivery.drop(channel, KEY); }
  delivery.save(channel, { key: KEY, to: 'lead', text: prompt(items, why, channel) });
  stuck.told(channel, items);
  return true;
}

function sweep() {
  for (const channel of tasks.channels()) if (!forLead(channel).length && !failureOpen(channel) && waiting(channel)) delivery.drop(channel, KEY);
}
const wake = (channel) => send(channel, waiting(channel) ? forLead(channel) : stuck.toTell(channel), 'something new is stuck', true);
function heartbeat() {
  sweep();
  for (const channel of tasks.channels()) send(channel, forLead(channel), 'the heartbeat, every ' + every());
}
function every() {
  const m = config.get('leadCheckMinutes');
  return m >= 1 ? Math.round(m * 10) / 10 + (m === 1 ? ' minute' : ' minutes') : Math.max(1, Math.round(m * 60)) + ' seconds';
}

function begin() {
  sweep();
  config.every('leadCheckMinutes', heartbeat, 0, 60 * 1000);
  stuck.events.on('raised', (channel, item) => { if (item.owner === 'lead') wake(channel); });
  tasks.events.on('state', () => sweep());
}

export { begin, prompt, wake, heartbeat, sweep, every, KEY };
