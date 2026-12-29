// The push for an item left alone on Needs you: a high item (relay/needs-you-plan.ts severityOf), a Dev's question or a late proposal, that stays on the
// list, undismissed, for the wait in Settings (needsAlertMinutes, default 0, which sends nothing) is sent through
// relay/alert.ts once, and once more after a second wait, and then never again. relay/needs-alert-plan.ts holds the rules.
//
// Dismissing the item is the acknowledgement: a dismissed item is not on the list the watch reads, so it is forgotten.
// So is an item that leaves the list, and one whose cause changes is a new item.
//
// The room page holds a lease while it is open and focused (relay/needs-lease.ts, 75 seconds, renewed every 30). While a lease is
// held nothing is pushed, and each wait starts again when it lapses.
//
// The watch looks every 30 seconds (RELAY_NEEDS_ALERT_TICK_MS for a test). A push the webhook does not take, after the retries of alert.sendRetry, is not counted and is
// tried again after a wait. What it sent is kept in RELAY_NEEDS_ALERT_FILE (needs-alert.json in the state folder), so a
// restart does not send again. A row due at once (autopilot-off) with the wait at 0 and a push the webhook does not take is tried again after 5 minutes. The push is a short title (the ticket or PR and the problem) and one sentence; the long line stays on Needs you. It is off by default (needsAlertMinutes 0).
import * as state from './state.ts';
import { claim } from './lockfile.ts';
import * as files from './store.ts';
import * as config from './config.ts';
import * as tasks from './tasks.ts';
import * as alert from './alert.ts';
import * as lease from './needs-lease.ts';
import * as needsYou from './needs-you.ts';
import { planOf, sent, retry, titleOf } from './needs-alert-plan.ts';

const FILE = state.file('needs-alert.json', 'RELAY_NEEDS_ALERT_FILE');
const EVERY_MS = Number(process.env.RELAY_NEEDS_ALERT_TICK_MS) > 0 ? Number(process.env.RELAY_NEEDS_ALERT_TICK_MS) : 30 * 1000;
const RETRY_NOW_MS = 5 * 60 * 1000;
const ownsFile = claim(FILE);
const store: Record<string, any> = ownsFile ? files.load(FILE, {}, files.isRecord) : {};

function save() {
  if (!ownsFile) return;
  try { files.save(FILE, store); } catch (e) { console.error('Could not save the Needs you pushes to ' + FILE + ': ' + e.message); }
}

let sweeping = false;
async function sweep(now = Date.now(), push = (body, title?) => alert.sendRetry(body, undefined, undefined, { title }), channels = () => tasks.channels(), itemsOf = (channel, at) => needsYou.itemsOf(channel, at).shown) {
  if (sweeping) return;
  const waitMs = Number(config.get('needsAlertMinutes')) * 60000;
  sweeping = true;
  try {
    const items = channels().flatMap((channel) => itemsOf(channel, now));
    const before = JSON.stringify(store);
    const plan = planOf({ items, track: store, now, waitMs, leased: lease.held(now) });
    let track = plan.track;
    for (const s of plan.send) {
      const body = s.n > 1 ? 'Still waiting: open the room and look at Needs you.' : 'Open the room and look at Needs you.';
      track = ((await push(body, titleOf(s))) ? sent : retry)(track, s.key, now, waitMs > 0 ? waitMs : RETRY_NOW_MS);
    }
    for (const k of Object.keys(store)) delete store[k];
    Object.assign(store, track);
    if (JSON.stringify(store) !== before) save();
  } catch (e) { console.error('Needs you push: ' + e.message); } finally { sweeping = false; }
}

function begin() { setInterval(() => sweep(), EVERY_MS).unref(); }

export { begin, sweep, EVERY_MS };
