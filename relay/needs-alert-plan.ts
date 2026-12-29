// When a high item on Needs you is left alone, the relay pushes it, twice, and then stops. A plain function with no
// side effects, so the tests run it without a relay. relay/needs-alert.ts keeps the state and sends.
//
//   planOf({ items, track, now, waitMs, leased }) -> { track, send: [{ key, line, n, kind, ticket, pr }] }
//   items   what Needs you shows now: { id, kind, severity, line }. A dismissed item is not in it, so
//           dismissing is the acknowledgement. An item that leaves the list is forgotten, so one that comes back
//           starts again. The same id in two channels is one item.
//   track   for each high item id: { due, sent }. due is when its next push may go, sent is 0, 1 or 2. The cause of an
//           item is not part of it: the words of some items change as they stay (the memory programs of an oom line).
//   leased  true while the room page is open and focused (relay/needs-alert.ts): nothing is sent, and each wait
//           starts again from now, since the person is looking at the list.
//   Which items are pushed is rows of relay/needs-alert-rules.ts (ticket 1941 part 6). Besides high items, a question of a Dev's task (a Dev waiting on the person) and a proposal-late line are pushed too, on the same waits;
//   a question with no task (a trust or menu prompt of a seat that holds no task) is not; one of a seat with a task is, since that Dev is blocked on the person.
//   A row with wait 'now' (autopilot-off) is due when it first shows, even with waitMs 0, and is pushed once.
//   A new high item is due waitMs after it first shows. A push that goes out makes the next due waitMs later. After
//   the second push the item is never sent again, while it stays on the list.
//   A push the webhook did not take, after its retries, leaves sent where it was and tries again waitMs later:
//   retry(track, key, now, waitMs) is what the caller applies to the track when send gave false.
//   sent(track, key, now, waitMs) is what it applies when send gave true.
import { rowOf, MAX_PUSHES } from './needs-alert-rules.ts';

function planOf({ items, track, now, waitMs, leased }) {
  const next = {}, send = [];
  for (const i of items || []) {
    const row = rowOf(i);
    if (!row || !i.id) continue;
    if (!(waitMs > 0) && row.wait !== 'now') continue;
    const key = i.id, was = track && track[key];
    if (next[key]) continue;
    const due = row.wait === 'now' ? now : now + waitMs;
    const t = was ? { ...was } : { due, sent: 0 };
    if (leased) t.due = due;
    else if (t.sent < row.pushes && now >= t.due) send.push({ key, row: row.id, line: i.line, n: t.sent + 1, kind: i.kind, ticket: i.ticket || null, pr: i.pr || null });
    next[key] = t;
  }
  return { track: next, send };
}

const PROBLEMS = { relay: 'second relay running', main: 'main is red', 'main-fix': 'main is red', oom: 'out of memory', question: 'Dev asks you', 'one-way-door': 'question names a one-way door', 'proposal-late': 'proposal waits', 'sign-in': 'sign-in rejected', undone: 'task undone', 'spend-cap': 'spend cap hit', 'rollback-signal': 'rollback signal', 'ticket-write': 'ticket write failed', 'autopilot-off': 'Autopilot turned itself off' };
const prNumber = (pr) => (/(\d+)\/?$/.exec(String(pr || '')) || [])[1];

function titleOf(s) {
  const id = s.ticket || (prNumber(s.pr) ? 'PR ' + prNumber(s.pr) : '');
  return (id ? id + ' ' : '') + (PROBLEMS[s.kind] || 'needs you');
}

const sent = (track, key, now, waitMs) => ({ ...track, [key]: { ...track[key], sent: track[key].sent + 1, due: now + waitMs } });
const retry = (track, key, now, waitMs) => ({ ...track, [key]: { ...track[key], due: now + waitMs } });

export { planOf, sent, retry, titleOf, MAX_PUSHES };
