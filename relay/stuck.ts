// The one place that decides something is stuck, and which kind (467). A detector (Autopilot's hand-over,
// the PR watch's late PR, the main CI check, a session the relay could not type into) calls raise() with
// a kind from the jam kinds (relay/metrics-plan.ts) and an id for the thing that is stuck. The same id is
// kept once, whoever raises it again, with the owner that the kind has: Autopilot for the mechanical kinds,
// the Lead for those that need judgment (spinning, a session that repeats one call: the same call failed 3 times in a row, or got
// the same result 4 times in a row, raised by relay/spin-watch.ts from the hook's hashes, cleared when it makes a different call or its turn ends), the person for what only the person can do. The Lead reads this
// list (relay/lead-check.ts) and is woken when a new item has the Lead as owner.
import { EventEmitter } from 'events';
import * as state from './state.ts';
import * as files from './store.ts';
import { claim } from './lockfile.ts';
import { oneLine } from './clean.ts';
import { JAM_KINDS } from './metrics-plan.ts';
import * as deliveryModule from './delivery.ts';
import * as terminalModule from './terminal.ts';
import * as tasksModule from './tasks.ts';

const OWNERS = {
  'no-first-review': 'autopilot', 'desks-full': 'autopilot', 'news-untold': 'autopilot', 'merged-not-done': 'autopilot', 'no-new-commit': 'autopilot', 'silent-ended': 'autopilot', 'pr-create-refused': 'autopilot', 'review-post-refused': 'autopilot', 'stale-cache': 'autopilot',
  'waits-on-state': 'lead', 'dev-idle': 'lead', 'main-red': 'lead', 'tunnel-down': 'lead', 'push-refused': 'lead', 'stuck-job': 'lead', spinning: 'lead', 'news-behind-menu': 'lead', 'dev-asks': 'lead', 'not-needed': 'lead', 'handover-starts-new': 'lead', 'flake-blocks': 'lead', 'network-rerun': 'lead', 'check-blocks': 'lead', 'push-hold-red-ci': 'lead', 'update-waits': 'lead', rollback: 'lead', revert: 'lead', 'main-red-long': 'lead', other: 'lead',
  'handed-over': 'person', 'person-merge': 'person', 'signing-key': 'person', 'workflows-push': 'person', 'out-of-rounds': 'person', 'permission-prompt': 'person', 'menu-open': 'person', 'pm-idle': 'person', 'filed-as-note': 'person', 'pm-check-held': 'person',
};
const events = new EventEmitter();
const FILE = state.file('stuck.json', 'RELAY_STUCK_FILE');
const open = new Map();
const ownsFile = claim(FILE);
function save() {
  if (!ownsFile) return;
  const out = {};
  for (const [channel, items] of open) {
    const keep = [...items.values()].filter((i) => !i.id.startsWith('session '));
    if (keep.length) out[channel] = keep;
  }
  try {
    files.save(FILE, out, { compact: true });
  } catch (e) { console.error('Could not save the stuck items to ' + FILE + ': ' + e.message); }
}
function load() {
  const saved = files.load(FILE, {}, files.isRecord);
  for (const [channel, items] of Object.entries(saved)) {
    for (const i of Array.isArray(items) ? items : []) {
      if (!i || typeof i.id !== 'string' || !Object.hasOwn(JAM_KINDS, i.kind) || !Number.isFinite(Date.parse(i.since))) continue;
      of(channel).set(i.id, { id: oneLine(i.id, 200), kind: i.kind, owner: OWNERS[i.kind] || 'lead', text: oneLine(i.text, 300), since: new Date(i.since).toISOString(), told: !!i.told });
    }
  }
}
const of = (channel) => open.get(channel) || open.set(channel, new Map()).get(channel);
load();

function raise(channel, { kind, id, text, since }: { kind: string, id: string, text: string, since?: number }) {
  const items = of(channel), have = items.get(id);
  if (have) return { item: have, fresh: false };
  const k = Object.hasOwn(JAM_KINDS, kind) ? kind : 'other';
  const item = { id: oneLine(id, 200), kind: k, owner: OWNERS[k] || 'lead', text: oneLine(text, 300), since: new Date(since || Date.now()).toISOString(), told: false };
  items.set(id, item);
  save();
  events.emit('raised', channel, item);
  return { item, fresh: true };
}
function clear(channel, id) {
  const had = of(channel).delete(id);
  if (had) save();
  return had;
}
const list = (channel) => [...of(channel).values()];
const toTell = (channel) => list(channel).filter((i) => i.owner !== 'autopilot' && !i.told);
function told(channel, items) { for (const i of items) i.told = true; save(); }
function untold(channel) { for (const i of list(channel)) i.told = false; save(); }
function reset() { open.clear(); save(); }

function begin() {
  deliveryModule.onStuck((channel, t) => raise(channel, { kind: 'dev-idle', id: 'session ' + t.id, text: (t.name || 'A session') + ' is stuck: ' + ((t.stuck && t.stuck.why) || 'it did not take a message') + '.', since: t.stuck && t.stuck.at }));
  terminalModule.onEnd((channel, t) => clear(channel, 'session ' + t.id));
  tasksModule.events.on('state', (channel, task) => { if (task.pr && (task.state === 'done' || task.state === 'building')) clear(channel, 'pr ' + task.pr); });
}

export { begin, raise, clear, list, toTell, told, untold, reset, events, OWNERS };
