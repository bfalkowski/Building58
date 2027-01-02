// The sender of the room's closed state summary to the building page (docs/design/building-page.md, relay/building-state.ts).
// It is an outbound request only: no route answers it, and no route accepts the publish token.
//
// While Send state to the building page is on (off by default, set only by the person, relay/config.ts), with an https address
// and a publish token, it sends every minute (RELAY_BUILDING_BEACON_MS in a test) one POST of the object from relay/building-state.ts
// as JSON, with the publish token as "Authorization: Bearer <token>". Each send times out after 5 seconds and follows no redirect,
// so the token goes only to the address the person set. No other request goes to that address. The setting is read at each send,
// so turning it off stops the sends at once, and a send that is already out is not counted.
// A send fails on a network error, a timeout or any answer that is not 2xx (401 when the page dropped the room's token).
// After 5 failed sends in a row it stops until the next restart or a change of any of the four settings, and says so once in the log.
// At shutdown, close() sends once with up: false, unless the setting is off or it stopped, and gives up after 1 second so exit is not held.
// It never sends the relay key, and it refuses to send when the publish token equals the relay key.
// The log holds the status or the error code of a failed send, never the token and never the address.
// The room id is a random 32-character id made once and kept in building-room.json in the state folder. It is not the repo name.
// createBeacon takes what it reads and does (settings, items, post, clock), so relay/test/building-beacon.test.ts needs no network.
// Each timed tick ends with the settled step tick:building-beacon (relay/settled.ts).
// Tests: relay/test/building-beacon.test.ts (plan level), relay/test/building-beacon-wiring.test.ts (a stub page on a local port).
import crypto from 'crypto';
import * as config from './config.ts';
import * as state from './state.ts';
import * as files from './store.ts';
import { realClock } from './clock.ts';
import { stateOf } from './building-state.ts';
import { settled } from './settled.ts';

const EVERY_MS = () => (Number(process.env.RELAY_BUILDING_BEACON_MS) >= 20 ? Number(process.env.RELAY_BUILDING_BEACON_MS) : 60000);
const TIMEOUT_MS = 5000;
const SHUTDOWN_MS = 1000;
const FAILS = 5;
const WATCHED = ['buildingSend', 'buildingUrl', 'buildingToken', 'buildingLabel'];
const ROOM_FILE = state.file('building-room.json');

function roomId() {
  const saved = files.load(ROOM_FILE, {}, files.isRecord);
  if (typeof saved.id === 'string' && /^[0-9a-f]{32}$/.test(saved.id)) return saved.id;
  const id = crypto.randomBytes(16).toString('hex');
  files.save(ROOM_FILE, { id });
  return id;
}

function createBeacon({ read, items, room, key, post, clock = realClock, log = () => {} }: { read: any; items: any; room: any; key: string; post: any; clock?: typeof realClock; log?: any }) {
  let fails = 0, stopped = false, inFlight = false;
  const send = async (up) => {
    const s = read();
    if (!s.on || !s.url || !s.token) return 'off';
    if (stopped) return 'stopped';
    if (s.token === key) {
      stopped = true;
      log('The building page is not sent to: the publish token is the relay key. Set another token.');
      return 'refused';
    }
    let body;
    try { body = JSON.stringify(stateOf({ room: room(), now: clock.now(), every: EVERY_MS() / 1000, up, items: items(), label: s.label })); } catch (e) { return 'unread'; }
    let ok = false, why = '';
    try {
      const r = await post(s.url, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + s.token }, body, redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) });
      ok = r.status >= 200 && r.status < 300;
      why = 'status ' + r.status;
    } catch (e) { why = String((e && (e.code || e.name)) || 'error').slice(0, 40); }
    if (!read().on) return 'off';
    if (ok) { fails = 0; return 'sent'; }
    if (++fails >= FAILS) { stopped = true; log('Sending state to the building page stopped after ' + FAILS + ' failures in a row (' + why + '). It starts again at the next restart or change of its settings.'); }
    return 'failed';
  };
  const tick = async () => {
    if (inFlight) return 'busy';
    inFlight = true;
    try { return await send(true); } finally { inFlight = false; }
  };
  const close = () => new Promise((resolve) => {
    const late = clock.setTimeout(() => resolve('late'), SHUTDOWN_MS);
    send(false).catch(() => 'failed').then((r) => { clock.clear(late); resolve(r); });
  });
  const changed = () => { fails = 0; stopped = false; };
  return { tick, close, changed, stopped: () => stopped };
}

let beacon: ReturnType<typeof createBeacon> | null = null;

function begin({ key, items, log = console.log }) {
  beacon = createBeacon({
    read: () => ({ on: config.get('buildingSend') === true, url: config.get('buildingUrl'), token: config.get('buildingToken'), label: config.get('buildingLabel') }),
    items, room: roomId, key, post: (url, options) => fetch(url, options), log,
  });
  config.onChange((names) => { if (names.some((n) => WATCHED.includes(n))) beacon.changed(); });
  setInterval(() => { beacon.tick().catch(() => {}).then(() => settled('tick:building-beacon')); }, EVERY_MS()).unref();
}

const close = () => (beacon ? beacon.close() : Promise.resolve('off'));

export { createBeacon, begin, close, roomId, EVERY_MS, FAILS, TIMEOUT_MS, SHUTDOWN_MS, WATCHED };
