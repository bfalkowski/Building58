// The Board, pushed. The room page already holds an event stream to the relay (relay/server.ts,
// GET /stream). While it is open, the relay looks at the Board once a second, here in the relay, and
// sends it on that stream as a tickets event only when something the Board draws has changed. A write
// through the tickets routes looks at once. So the page does not ask for GET /tickets while its stream
// is open (office/tickets.js).
//
// The first snapshot can take a while (with the GitHub store, a cold start reads every ticket's comments and
// blockers), and it can fail. Until it arrives the page shows Loading. When a snapshot fails, the page is sent
// { ok: false, error: 'snapshot_failed', message } as a tickets event, once for each message, so the page says
// so in the Board's status and not an empty Board. The next snapshot that works is sent even if it equals the
// last one sent, which clears that line.
//
// Like the tickets routes, this is only for the room page on this computer, and only with the terminal on.
import * as terminal from './terminal.ts';
import * as tickets from './tickets.ts';
import * as floor from './floor.ts';
import { localOnly } from './local-only.ts';
import { oneLine } from './clean.ts';

const EVERY_MS = 1000;
const watched = new Map();

async function snapshot(channel) {
  const b = await tickets.board(channel);
  for (const t of b.tickets) if (t.task && t.task.pipeline) { const p = Object.assign({}, t.task.pipeline); delete p.at; t.task.pipeline = p; }
  return JSON.stringify({ ...b, people: floor.seatsOf(channel) });
}
const write = (res, text) => res.write('event: tickets\ndata: ' + text + '\n\n');
const failure = (e) => JSON.stringify({ ok: false, error: 'snapshot_failed', message: 'The relay could not read the tickets: ' + oneLine(e && e.message, 200) + '. It tries again each second. If this stays, check the relay\'s log.' });

async function look(channel) {
  const w = watched.get(channel);
  if (!w) return;
  if (w.busy) { w.again = true; return; }
  w.busy = true;
  try {
    const text = await snapshot(channel);
    w.failing = false;
    if (text !== w.last || w.sentFailure) { w.last = text; w.sentFailure = null; for (const res of w.pages) write(res, text); }
  } catch (e) {
    if (!w.failing) w.log('Could not push the Board: ' + (e && e.message) + '. It tries again each second.');
    w.failing = true;
    const said = failure(e);
    if (said !== w.sentFailure) { w.sentFailure = said; for (const res of w.pages) write(res, said); }
  } finally {
    w.busy = false;
    if (w.again) { w.again = false; look(channel); }
  }
}

const sends = (req, port) => terminal.ENABLED && !localOnly(req, port);
function watch(req, res, channel, log) {
  let w = watched.get(channel);
  if (!w) {
    w = { pages: new Set(), last: null, sentFailure: null, busy: false, again: false, failing: false, log };
    w.timer = setInterval(() => look(channel), EVERY_MS); w.timer.unref();
    watched.set(channel, w);
  }
  w.pages.add(res);
  if (w.last != null) write(res, w.last);
  if (w.sentFailure) write(res, w.sentFailure);
  if (w.last == null && !w.sentFailure) look(channel);
  req.on('close', () => {
    w.pages.delete(res);
    if (!w.pages.size) { clearInterval(w.timer); watched.delete(channel); }
  });
}
tickets.onChange((channel) => look(channel));

export { sends, watch, EVERY_MS };
