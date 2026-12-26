// A status for each kind of jam: whether its cause is fixed, so a jam of a kind marked fixed is news (the fix did
// not hold). POST /jams/kinds sets one, {kind, status, ticket, pr, commit}, and GET /jams/kinds lists every kind with
// its status. Only the person writes (a session's token gets 403), and the manager may read. The statuses:
//   fixed          a fix is live. A jam of this kind is flagged cameBack (relay/jams.ts), and one Needs you item
//                  (kind came-back) says so for 3 days or until dismissed.
//   fixed-not-live a fix is merged but not yet running: it needs a commit, and turns fixed by itself when the
//                  relay runs that commit (promote, called on each look at origin by relay/main-moves.ts)
//   handled        the relay or the Lead copes with this kind, and a jam of it is expected
//   by-design      the kind is how the room works, not a fault
//   open           not fixed, the status of every kind nobody has marked, and of every kind at the start: no ledger of
//                  earlier verdicts is kept in this repo, so the person marks the kinds from theirs
// Each kind keeps its status, the ticket or PR that fixed it, the commit it needs, and when it was set, in
// RELAY_JAM_KINDS_FILE (jam-kinds.json in the state folder). Ids and the commit are checked, and text goes through oneLine.
// cameBackOf and itemsOf take the jam list, so relay/test/jam-kinds.test.ts can give them made-up jams.
import * as state from './state.ts';
import * as files from './store.ts';
import { oneLine } from './clean.ts';
import { claim } from './lockfile.ts';
import { JAM_KINDS } from './metrics-plan.ts';

const STATUSES = ['fixed', 'fixed-not-live', 'handled', 'by-design', 'open'];
const SHOWN_MS = 3 * 24 * 60 * 60 * 1000;
const ID = /^[\w.:/#-]{1,300}$/;
const COMMIT = /^[0-9a-f]{7,64}$/;
const FILE = state.file('jam-kinds.json', 'RELAY_JAM_KINDS_FILE');

const store = files.load(FILE, {}, files.isRecordOfRecords);
const ownsFile = claim(FILE);
function save() {
  if (!ownsFile) return;
  try {
    files.save(FILE, store, { compact: true });
  } catch (e) { console.error('Could not save the jam kind statuses to ' + FILE + ': ' + e.message); }
}

function make(body, now): any {
  const b = body && typeof body === 'object' ? body : {};
  const bad = (message) => ({ error: message });
  if (!Object.hasOwn(JAM_KINDS, b.kind)) return bad('kind is one of ' + Object.keys(JAM_KINDS).join(', ') + '.');
  if (!STATUSES.includes(b.status)) return bad('status is one of ' + STATUSES.join(', ') + '.');
  for (const k of ['ticket', 'pr']) if (b[k] !== undefined && !(typeof b[k] === 'string' && ID.test(b[k]))) return bad(k + ' is an id or an address with no spaces.');
  if (b.commit !== undefined && !(typeof b.commit === 'string' && COMMIT.test(b.commit))) return bad('commit is a git commit id of 7 to 64 hex characters.');
  if (b.status === 'fixed-not-live' && !b.commit) return bad('fixed-not-live needs the commit it waits for.');
  return { entry: { status: b.status, ticket: b.ticket || null, pr: b.pr || null, commit: b.commit || null, at: new Date(now).toISOString() } };
}

function set(channel, body, now = Date.now()) {
  const made = make(body, now);
  if (made.error) return made;
  store[channel] = Object.assign({}, store[channel], { [body.kind]: made.entry });
  save();
  return { kind: body.kind, ...made.entry };
}
const entryOf = (channel, kind) => (store[channel] || {})[kind] || null;
const statusOf = (channel, kind) => (entryOf(channel, kind) || { status: 'open' }).status;
const list = (channel) => Object.entries(JAM_KINDS).map(([kind, label]) => ({ kind, label, ...(entryOf(channel, kind) || { status: 'open', ticket: null, pr: null, commit: null, at: null }) }));

async function promote(running, contains) {
  if (!running) return 0;
  let n = 0;
  for (const channel of Object.keys(store)) {
    for (const [kind, e] of Object.entries<any>(store[channel])) {
      if (e.status !== 'fixed-not-live' || !e.commit) continue;
      if (e.commit !== running && !(await contains(e.commit, running).catch(() => false))) continue;
      store[channel][kind] = Object.assign({}, e, { status: 'fixed' });
      n++;
    }
  }
  if (n) save();
  return n;
}

const cameBackOf = (jams) => jams.filter((j) => j && j.cameBack === true);
function itemsOf(jams, now) {
  const first = new Map();
  for (const j of cameBackOf(jams)) {
    const at = Date.parse(j.at);
    if (!(now - at < SHOWN_MS)) continue;
    if (!first.has(j.kind) || at < first.get(j.kind).at) first.set(j.kind, { at, jam: j });
  }
  return [...first.entries()].map(([kind, { jam }]) => ({ id: 'came-back|' + kind + '|' + jam.at, kind, line: oneLine('A jam of the kind "' + (JAM_KINDS[kind] || kind) + '" came back, though that kind is marked fixed: the fix did not hold. ' + jam.fix, 400) }));
}

export { STATUSES, make, set, entryOf, statusOf, list, promote, cameBackOf, itemsOf, SHOWN_MS };
