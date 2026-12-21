// Relay actions a person undid (ticket 1789 part D), the negative live control: what the relay, Autopilot or the Lead did,
// and a person put back within 24 hours. Plain functions with no side effects, so the tests give them made-up history.
// relay/undone.ts gathers the history and shows the result on Needs you and on the Metrics page.
//
//   undoneOf({ tasks, tickets, now }) -> [{ key, kind, worker, ticket, task, what, undid, at, minutes }], newest first
//   summary(list, from) -> { total, workers: [{ worker, count, kinds }], items } for the Metrics card, from the undos since `from`
//   needsOf(list, now) -> [{ id, ticket, line }] for the undos of the last 3 days, one line each (relay/needs-you-plan.ts)
//
// tasks are { id, ticket, history }, where history is the task's own list (relay/tasks.ts record): { type: 'moved', from, to, by, at },
// { type: 'restarted' | 'resumed', by, at } and { type: 'stopped', by, at }. tickets are { id, entries }, the ticket's history
// (relay/ticket-history.ts): { stage: 'moved', from, to, by, at } and { stage: 'proposal-approved', action, by, at }.
//
// The person is the one who signs "you". Every other name is a worker: the relay, Autopilot, the Lead, the PM, a Dev.
// Three undos count, each only when the person acts within 24 hours of the worker, and before the worker acts on it again:
//   move     a worker moved a task, and the first move after it is the person's, back to the state it came from
//   ticket   a worker rejected a ticket (a move to Rejected, or an approved proposal to close, replace or merge it as a duplicate),
//            and the first move of that ticket after it is the person's, out of Rejected
//   restart  a worker restarted or resumed a Dev, and the next stop of that task is the person's
// A change by the person after 24 hours is not counted. A person's own move is never an action of the relay.
const DAY = 24 * 60 * 60 * 1000;
const SHOWN_DAYS = 3;
const PERSON = 'you';
const MAX_ITEMS = 20;

const isWorker = (by) => typeof by === 'string' && by !== '' && by !== PERSON;
const workerName = (by) => (by === 'relay' || by === 'the relay' ? 'the relay' : String(by).slice(0, 40));
const words = (state) => String(state || '').replace(/_/g, ' ');
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const ms = (at) => Date.parse(at);
const within = (a, b) => Number.isFinite(ms(a)) && Number.isFinite(ms(b)) && ms(b) >= ms(a) && ms(b) - ms(a) <= DAY;
const minutesBetween = (a, b) => Math.max(0, Math.round((ms(b) - ms(a)) / 60000));
const AS = { merge: 'closed as a duplicate', replace: 'closed as replaced', close: 'closed' };

function undos(h, isAct, pick) {
  const out = [];
  h.forEach((m, i) => {
    const next = h[i + 1];
    const rest = isAct(m) && next && next.by === PERSON ? pick(m, next) : null;
    if (rest && within(m.at, next.at)) out.push(Object.assign({ at: next.at, minutes: minutesBetween(m.at, next.at) }, rest));
  });
  return out;
}
const labelOf = (task) => (task.ticket ? 'ticket ' + task.ticket : 'task ' + task.id);

function moveUndos(task) {
  const h = (task.history || []).filter((e) => e && e.type === 'moved');
  return undos(h, (m) => isWorker(m.by), (m, next) => (next.to !== m.from ? null : { key: 'move|' + task.id + '|' + m.at, kind: 'move', worker: workerName(m.by), ticket: task.ticket || null, task: task.id, what: 'moved ' + labelOf(task) + ' from ' + words(m.from) + ' to ' + words(m.to), undid: 'moved it back to ' + words(m.from) }));
}

function restartUndos(task) {
  const h = (task.history || []).filter((e) => e && (e.type === 'restarted' || e.type === 'resumed' || e.type === 'stopped'));
  return undos(h, (m) => m.type !== 'stopped' && isWorker(m.by), (m, next) => (next.type !== 'stopped' ? null : { key: 'restart|' + task.id + '|' + m.at, kind: 'restart', worker: workerName(m.by), ticket: task.ticket || null, task: task.id, what: (m.type === 'restarted' ? 'restarted' : 'resumed') + ' the Dev of ' + labelOf(task), undid: 'stopped it' }));
}

function ticketUndos(ticket) {
  const h = (ticket.entries || []).filter((e) => e && (e.stage === 'moved' || e.stage === 'proposal-approved'));
  const closes = (m) => isWorker(m.by) && ((m.stage === 'moved' && m.to === 'rejected') || (m.stage === 'proposal-approved' && Object.hasOwn(AS, m.action)));
  return undos(h, closes, (m, next) => (next.stage !== 'moved' || next.from !== 'rejected' ? null : { key: 'ticket|' + ticket.id + '|' + m.at, kind: 'ticket', worker: workerName(m.by), ticket: ticket.id, task: null, what: (m.stage === 'moved' ? 'rejected' : AS[m.action]) + ' ticket ' + ticket.id, undid: 'brought it back to ' + words(next.to) }));
}

function undoneOf({ tasks, tickets }: { tasks?: any[]; tickets?: any[] }) {
  const out = [];
  for (const t of tasks || []) out.push(...moveUndos(t), ...restartUndos(t));
  for (const t of tickets || []) out.push(...ticketUndos(t));
  return out.sort((a, b) => ms(b.at) - ms(a.at) || (a.key < b.key ? -1 : 1));
}

function summary(list, from) {
  const mine = (list || []).filter((u) => ms(u.at) >= from);
  const workers = new Map();
  for (const u of mine) {
    const w = workers.get(u.worker) || { worker: u.worker, count: 0, kinds: { move: 0, ticket: 0, restart: 0 } };
    w.count++; w.kinds[u.kind]++;
    workers.set(u.worker, w);
  }
  return {
    total: mine.length,
    workers: [...workers.values()].sort((a, b) => b.count - a.count || (a.worker < b.worker ? -1 : 1)),
    items: mine.slice(0, MAX_ITEMS).map((u) => ({ worker: u.worker, kind: u.kind, ticket: u.ticket, what: u.what, undid: u.undid, at: new Date(ms(u.at)).toISOString(), minutes: u.minutes }))
  };
}

const lineOf = (u) => cap(u.worker) + ' ' + u.what + '. You ' + u.undid + ' ' + (u.minutes === 1 ? '1 minute' : u.minutes + ' minutes') + ' later.';

function needsOf(list, now) {
  return (list || []).filter((u) => now - ms(u.at) <= SHOWN_DAYS * DAY).map((u) => ({ id: u.key, ticket: u.ticket, task: u.task, worker: u.worker, line: lineOf(u) }));
}

export { DAY, SHOWN_DAYS, undoneOf, summary, needsOf, lineOf };
