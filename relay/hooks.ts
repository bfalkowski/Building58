// The places where one relay module asks another to call it back: when a session ends, when a task moves,
// when the relay pauses. Each module adds its callbacks while it loads. The relay's modules import each other
// in a loop (terminal.ts, tasks.ts, tickets.ts, autopilot.ts and others), so while one loads, another may not
// have finished, and reading it then throws. This file imports no relay module, so it has always finished
// loading, and adding a callback here is safe at any time. The module that calls the callbacks reads them here.
//
//   list()      many callbacks: hooks.sessionEnd(fn) adds one, hooks.sessionEnd.fns are all of them
//   hookSeen    fn(channel, t, ev) runs for each hook event a session sent, after the relay has noted it (relay/spin-watch.ts)
//   sessionCgroup  fn(channel, terminalId, { kind: 'oom', memoryMb } | { kind: 'none', why }) runs when a session was ended for memory, also one the relay learns of late from the host's list, or when it runs with no cgroup (relay/session-cgroup.ts)
//   typedLine   fn(channel, t, text, at) runs for each line the person typed to a session from the room page, or posted on the chat board to mention it (relay/terminal.ts, relay/chat.ts)
//   slot(def)   one callback: hooks.workOf(fn) sets it, hooks.workOf.fn is it (def until set)
//   reviewVerdict(fn)  fn(channel, pr, { url, kind, commit, body }) runs once for each counted review verdict (relay/autopilot.ts judgePost)
//   taskEvents  the events of relay/tasks.ts ('created', 'pr', 'state', 'found'), the same object as tasks.events
//   deliveryDrop(test)  drops each held delivery whose key passes test, now and from the file relay/delivery.ts loads
import { EventEmitter } from 'events';
import type { HookSeen, Fn, List, Slot, OnSession, OnTypedLine, OnSessionCgroup, OnSessionEnd, OnSessionMoved, RefreshHold, OnPromptAnswered, OnReviewDone, WorkOf, WorkAdd, UpdateHold, OnPause, OnResume, OnTask, TaskClean, OnTicketFiled, OnRoomMerged, FindTicket, OnReviewSeen, KeyTest, Dropper } from './hook-types.d.ts';

function list<F extends Fn = Fn>(): List<F> {
  const fns: F[] = [];
  return Object.assign((fn: F) => { fns.push(fn); }, { fns });
}
function slot<F>(def: F): Slot<F> {
  const s: Slot<F> = Object.assign((fn: F) => { s.fn = fn; }, { fn: def });
  return s;
}

const sessionEnd = list<OnSessionEnd>();
const hookSeen = list<HookSeen>();
const sessionCgroup = list<OnSessionCgroup>();
const sessionMoved = list<OnSessionMoved>();
const refreshHolds = list<RefreshHold>();
const sessionNamed = list<OnSession>();
const typedLine = list<OnTypedLine>();
const promptAnswered = list<OnPromptAnswered>();
const reviewPosted = list<OnSession>();
const reviewDone = list<OnReviewDone>();
const reviewBack = list<OnSession>();
const reviewVerdict = list<Fn>();
const reviewTurnEnd = list<OnSession>();
const workOf = slot<WorkOf | null>(null);
const workAdds = list<WorkAdd>();
const updateHold = slot<UpdateHold>({ updating: () => false, restarting: () => false, holding: () => false });

const deliveryStuck = list<OnSession>();
const paused = list<OnPause>();
const resumed = list<OnResume>();

const taskEvents = new EventEmitter();
const taskRemoved = list<OnTask>();
const taskClean = slot<TaskClean | null>(null);
const taskUndo = slot<TaskClean | null>(null);
const ticketFiled = list<OnTicketFiled>();
const ticketDone = list<OnTicketFiled>();
const roomMerged = list<OnRoomMerged>();
const findTicket = slot<FindTicket | null>(null);
const reviewSeen = slot<OnReviewSeen | null>(null);

const prVerdicts = slot<Fn>(() => null);
const prGates = slot<Fn>(() => false);
const prHolds = slot<Fn>(() => {});
const prUnlisted = slot<Fn>(() => {});
const prNamed = slot<Fn>(() => {});
const prHandOvers = slot<Fn>(() => false);
const autopilotView = slot<Record<string, Fn>>({ gateNote: () => '', owed: () => false, follows: () => false, ask: () => '', since: () => null, freed: () => {}, verdictOf: () => null });

const drops: { tests: KeyTest[]; run: Dropper | null } = { tests: [], run: null };
function deliveryDrop(test: KeyTest) {
  drops.tests.push(test);
  if (drops.run) drops.run(test);
}
function deliveryDropper(run: Dropper) {
  drops.run = run;
  for (const test of drops.tests) run(test);
}

export { list, slot, sessionEnd, hookSeen, sessionCgroup, sessionMoved, refreshHolds, sessionNamed, typedLine, promptAnswered, reviewPosted, reviewDone, reviewVerdict, reviewBack, reviewTurnEnd, workOf, workAdds, updateHold, deliveryStuck, paused, resumed, taskEvents, taskRemoved, taskClean, taskUndo, ticketFiled, ticketDone, roomMerged, findTicket, reviewSeen, prVerdicts, prGates, prHolds, prNamed, prUnlisted, prHandOvers, autopilotView, deliveryDrop, deliveryDropper };
