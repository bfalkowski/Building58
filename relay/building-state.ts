// The closed state summary a room sends to the building page (docs/design/building-page.md, point 2).
// stateOf({ room, now, every, up, items, label }) builds one object with exactly these keys, in this order, and no other:
//   room   the room's random id (relay/building-beacon.ts makes it once); never the repo name or a path.
//   sent   the time of the send, ISO, UTC.
//   every  the seconds between sends, so the page knows when silence means stopped.
//   up     true while the relay runs, false in the one send at shutdown.
//   needs  how many items are open on Needs you.
//   worst  the worst severity among them by severityOf (relay/needs-you-plan.ts): high, normal or low, or none.
//   label  the name the person gave the room, through oneLine, at most 40 characters.
// It reads only the kind of each item. The words of an item (title, ticket, PR, repo, path, session name) never reach the object,
// and a new field is a change to FIELDS and to this function, which relay/test/building-state.test.ts compares.
// Tests: relay/test/building-state.test.ts.
import { oneLine } from './clean.ts';
import { severityOf } from './needs-you-plan.ts';

const FIELDS = ['room', 'sent', 'every', 'up', 'needs', 'worst', 'label'];
const LABEL_MAX = 40;
const RANK = ['none', 'low', 'normal', 'high'];

const worstOf = (items) => items.reduce((w, i) => (RANK.indexOf(severityOf(i && i.kind)) > RANK.indexOf(w) ? severityOf(i.kind) : w), 'none');

function stateOf({ room, now, every, up, items, label }: { room: string; now: number; every: number; up: boolean; items: Array<{ kind?: string }>; label?: string }) {
  const list = Array.isArray(items) ? items : [];
  return { room: String(room), sent: new Date(now).toISOString(), every: Number(every), up: up === true, needs: list.length, worst: worstOf(list), label: oneLine(label, LABEL_MAX) };
}

export { stateOf, worstOf, FIELDS, LABEL_MAX };
