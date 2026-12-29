// Saved delivery: a message for a session, kept on disk until it can be typed safely. It is typed only
// when relay/terminal.ts says nothing is going on in that session, and the check runs right before
// typing, because typed text can answer a permission prompt. It survives a relay restart, and finds a
// session brought back with the same id. This is the only module that types a message into a session
// for the relay, a first brief and a first prompt included. Refresh the Lead types its own steps, and
// asks sendNow for the Lead's brief when the Lead still owes it.
//
//   save(channel, { key, terminal, sessionId, text, expiresAt, on, first, untilTurn, beforeTurn, before })  a new save with the same key replaces the old one
//   save(channel, { key, to: 'lead', text, ... })                     for whichever session is the Lead when it is typed
//   save(channel, { key, to: 'lead', terminal, sessionId, ... })      for that session, only while it is the Lead
//   drop(channel, key)                                                takes one back, even mid-typing
//   dropWhere(test)                                                   drops every one whose key passes
//   pending(channel)                                                  what is still waiting, for which session, since when, and why
//   whyWaits(blocked)                                                 a pending message's reason, in plain words
//   promptOnce(channel, terminal, text, done, was)                    a reviewer's, the PM's or the COO's first prompt (below)
//   sendNow(channel, key, done)                                       types that one now, with the same checks, without waiting
//                                                                     for the next round; returns why not, or null and done(problem) once typed
//
// `on` runs once: on ('delivered', typedAt) or on ('expired', why). typedAt is when the typing began,
// not when the relay heard it was done, so a turn the session ends at once still counts as after it. It is not saved, so after a restart a
// delivery still goes in and nobody is told, unless its caller saves it again: a save that changes
// neither its text nor its session keeps where it was, and only takes the new `on`.
// `before` is an async function, run once, when the session is idle and the message is about to be typed,
// and not saved. It answers { text } to type new text, { drop: true } to type nothing and drop the message
// (nobody is told: its caller has cleared what it owed), or nothing to type the message as it is. If it
// throws, the message goes in as it is. A save that changes neither its text nor its session keeps
// whether `before` has run, and only takes the new `before`.
// Treat text as data: callers keep it to one plain line.
//
// A first brief (first: true) goes before anything else for that session, and nothing else is typed
// into it while the brief is saved. untilTurn: it lands, and is 'delivered', only when a hook says a
// turn began after it went in. Until then it stays saved: if the session ends first, the session
// brought back with the same id gets it again, and a relay restart keeps it. A relay that comes back
// to a session it was typed into watches it again, from when it was typed. A task's brief is both.
// The Lead's brief is first only: a Lead with no hooks reaching the relay is still briefed.
// beforeTurn: a hook that says a turn began after it was saved, and before it was typed, drops it as
// 'expired', since the session went on without it (the continue after a restart, relay/sessions.ts).
//
// While the room is paused (relay/pause.ts) nothing is typed and nothing expires: every saved message waits in
// order, and when the room resumes each one's deadline moves later by the time it was paused.
//
// An update holds every first brief (a task's, the Lead's, and every first prompt) only while it
// restarts, not while it waits for a quiet moment, which can take hours (T-147, T-299, T-198). Other
// saved messages it holds while it waits only for RELAY_UPDATE_HOLD_MS (Settings) from when the wait
// began, then they go in and the update waits for their turns (relay/update.ts).
// A first prompt (promptOnce) for a reviewer, the PM or the COO is a first brief saved until a turn
// begins, with two differences. It gives up if it was not typed within RELAY_READY_LIMIT
// (Settings), counted again from when a relay comes back, or if its session ends while the relay runs. And it is tried PROMPT_TRIES times before
// the session is stuck, not twice: Claude Code can drop the Enter that follows a long paste, and a
// reviewer stuck on that sat for 12 minutes before anyone saw (T-209). Its text is also saved with
// the session (t.owesPrompt). A session nobody spoke to comes back after a stop with a new terminal
// and session id, so relay/sessions.ts calls promptOnce again with was, the old terminal id, and the
// saved prompt moves to the new session.
//
// After a note goes in, the relay checks that the session took it up: that a hook said a turn began
// within TOLD_CHECK. If not, it tries once more, or PROMPT_TRIES more for a first prompt (relay/terminal.ts
// nudge: Enter if the note still shows, or the note typed again), and checks again after each. For TOLD_HOLD
// (RELAY_TOLD_HOLD_MS, 15 seconds) after a note goes in, nothing else is typed into that session unless a hook
// says its turn began, and then the turn holds the rest: a hook can come seconds after Enter, and a note typed
// then sits unsent in the prompt while the turn counts for it (T-353). The hold covers a newer note with the same key as the one just typed, since it replaces that note in the saved list but not in the prompt, where the two would go in as one prompt. If it still has not started, the session is stuck
// (t.stuck: when it was told, and why where the relay can tell), the Floor says so, and the relay
// stops trying and leaves it to the person. When a note goes in, t.toldAt says when, so the merge hold
// (relay/merge-hold.ts) can wait for a Dev told news whose turn has not begun yet (T-238). Nothing else is typed into a session while it is stuck. The note is saved again for that session id, so Bring back gets it, but a
// turn that begins in the stuck session itself drops it: that session has it already.
//   onStuck(fn)  fn (channel, t) runs when a session becomes stuck
//
// An idle Claude Code does not draw its prompt again on its own. A relay that took a session back after a
// restart can keep only output with no prompt mark in it, and then notSafeToType says no_prompt for good.
// So when a saved message has waited REDRAW_AFTER on a screen with no prompt, the relay asks the session to
// draw its screen again (terminal.redraw), at most once each REDRAW_EVERY for one session.
//
// Every hold, limit and timer here reads its time from a clock (relay/clock.ts), the real one by default.
// useClock(clock) swaps it, for a test that moves time by hand (relay/test/fake-clock.ts). A test that sets a
// time the code compares, such as t.turnAt, takes it from the same clock.
import * as state from './state.ts';
import * as files from './store.ts';
import * as config from './config.ts';
import { claim } from './lockfile.ts';
import { TOLD_CHECK, TOLD_HOLD } from './stop-verdict.ts';
import * as hooks from './hooks.ts';
import * as terminal from './terminal.ts';
import * as pause from './pause.ts';
import { settled } from './settled.ts';
import { realClock, type Clock } from './clock.ts';

const FILE = state.file('deliveries.json', 'RELAY_DELIVERIES_FILE');
const EVERY = Number(process.env.RELAY_DELIVERY_EVERY_MS) >= 1 ? Number(process.env.RELAY_DELIVERY_EVERY_MS) : 500;
const NEVER = 24 * 60 * 60 * 1000;

let clock: Clock = realClock;
const ownsFile = claim(FILE);
let store = {};
if (ownsFile) store = files.load(FILE, {}, files.isRecordOfLists);
function persist() {
  if (!ownsFile) return;
  try {
    files.save(FILE, store);
  } catch (e) { console.error('Could not save deliveries to ' + FILE + ': ' + e.message); }
}
const listOf = (channel) => store[channel] || (store[channel] = []);
const callbacks = new Map();
const befores = new Map();
const checked = new WeakSet();

function save(channel, { key, to, terminal: id, sessionId, text, expiresAt, on, first, untilTurn, beforeTurn, prompt, before }: Record<string, any>) {
  const same = listOf(channel).find((x) => x.key === key);
  if (same && same.text === text && same.terminal === (id || null) && same.sessionId === (sessionId || null) && (same.to || null) === (to || null) && !!same.first === !!first && !!same.beforeTurn === !!beforeTurn && !!same.untilTurn === !!untilTurn && !!same.prompt === !!prompt) {
    if (on) callbacks.set(channel + '/' + key, on);
    if (before) befores.set(channel + '/' + key, before);
    return;
  }
  drop(channel, key);
  listOf(channel).push(Object.assign({ key, to: to || null, terminal: id || null, sessionId: sessionId || null, text, expiresAt: expiresAt || clock.now() + NEVER, savedAt: clock.now() },
    first ? { first: true } : {}, beforeTurn ? { beforeTurn: true } : {}, untilTurn ? { untilTurn: true, typedAt: null, typedTo: null } : {}, prompt ? { prompt: true, readyBy: clock.now() + READY_LIMIT() } : {}));
  if (on) callbacks.set(channel + '/' + key, on);
  if (before) befores.set(channel + '/' + key, before);
  else befores.delete(channel + '/' + key);
  persist();
}
function remove(channel, d) {
  store[channel] = listOf(channel).filter((x) => x !== d);
  persist();
}
function tell(channel, key, ...args) {
  const on = callbacks.get(channel + '/' + key);
  callbacks.delete(channel + '/' + key);
  if (on) on(...args);
}
function dropWhere(test) {
  for (const channel of Object.keys(store)) for (const d of listOf(channel).filter((x) => test(x.key))) drop(channel, d.key);
}
function drop(channel, key) {
  const d = listOf(channel).find((x) => x.key === key);
  if (d) remove(channel, d);
  callbacks.delete(channel + '/' + key);
  befores.delete(channel + '/' + key);
}
const how = (d) => (d.prompt || d.first ? 'prompt' : false);
const isTarget = (t, d) => t.id === d.terminal || (!!d.sessionId && t.sessionId === d.sessionId);
function targetOf(channel, d) {
  if (d.to !== 'lead') return terminal.all(channel).find((t) => isTarget(t, d)) || null;
  const lead = terminal.leadOf(channel);
  return lead && (!d.terminal || isTarget(lead, d)) ? lead : null;
}
function pending(channel) {
  return listOf(channel).map((d) => { const t = targetOf(channel, d); return { key: d.key, terminal: d.terminal, target: t ? t.id : null, savedAt: d.savedAt || null, expiresAt: d.expiresAt, first: !!d.first, typed: !!(d.untilTurn && d.typedAt), blocked: heldBy(channel, t, d) || terminal.notSafeToType(t, how(d)) }; });
}

const PROMPT_TRIES = 3;
const READY_LIMIT = () => config.get('readyMinutes') * 60 * 1000;
const watching = new Map();
const stuckFns = hooks.deliveryStuck.fns;
const onStuck = hooks.deliveryStuck;
const tookUp = (t, at) => (t.turnAt || 0) >= at || t.state === 'working' || t.state === 'waiting';
const WHY = {
  menu: 'a menu is open on its screen', trust: 'it is asking whether to trust its folder', typing: 'someone has text in its prompt',
  no_prompt: 'its screen shows no prompt', no_hooks: 'no hook reaches the relay from it', settling: 'its screen keeps changing',
};
const WAITS = Object.assign({}, WHY, {
  paused: 'the room is paused', ended: 'its session is not running', restarting: 'an update is restarting the relay', leaving: 'it is ending', working: 'it is in a turn',
  waiting: 'it waits on an answer', briefing: 'its first brief has not gone in yet', stuck: 'it is stuck on an earlier message',
  told: 'the last message the relay typed into it has not started a turn yet',
});
const whyWaits = (blocked) => WAITS[blocked] || 'the relay cannot tell why';
function whyStuck(t, text, problem) {
  if (problem && WHY[problem]) return WHY[problem];
  const q = terminal.questionOnScreen(t);
  if (q) return WHY[q];
  if (terminal.noteShown(t, text)) return 'the note is still in its prompt, not sent';
  return 'the relay cannot tell why from its screen';
}
function watch(channel, d, t, at) {
  unwatch(t.id);
  const w = { channel, d, at, tries: 0, until: at + 4 * TOLD_CHECK, timer: null };
  watching.set(t.id, w);
  w.timer = clock.setTimeout(() => check(t, w), TOLD_CHECK);
  w.timer.unref();
}
function unwatch(id) { const w = watching.get(id); if (w) clock.clear(w.timer); watching.delete(id); }
function later(t, w) { if (watching.get(t.id) === w) { w.timer = clock.setTimeout(() => check(t, w), TOLD_CHECK); w.timer.unref(); } }
const PASSING = new Set(['restarting', 'settling', 'briefing', 'working', 'paused']);
function check(t, w) {
  if (watching.get(t.id) !== w) return;
  if (t.exited || t.stopped || tookUp(t, w.at)) { unwatch(t.id); return; }
  const problem = terminal.notSafeToType(t, how(w.d));
  if (problem === 'ended' || problem === 'leaving') { unwatch(t.id); return; }
  if (problem === 'paused') { w.until = clock.now() + 4 * TOLD_CHECK; later(t, w); return; }
  if (PASSING.has(problem) && clock.now() < w.until) { later(t, w); return; }
  if (w.tries >= (w.d.prompt ? PROMPT_TRIES : 1) || problem) { becameStuck(t, w, problem); return; }
  w.tries++; w.until = clock.now() + 4 * TOLD_CHECK;
  terminal.nudge(t, w.d.text, () => watching.get(t.id) === w && !tookUp(t, w.at), (p) => {
    if (watching.get(t.id) !== w) return;
    if (p && !tookUp(t, w.at) && !PASSING.has(p)) { becameStuck(t, w, p); return; }
    if (p && !tookUp(t, w.at)) w.tries--;
    later(t, w);
  }, how(w.d));
}
function becameStuck(t, w, problem) {
  unwatch(t.id);
  t.stuck = { at: w.at, why: whyStuck(t, w.d.text, problem), key: w.d.key };
  if (!listOf(w.channel).some((x) => x.key === w.d.key) && clock.now() < w.d.expiresAt) {
    listOf(w.channel).push(Object.assign({}, w.d, { heldFor: t.id }));
    persist();
  }
  console.log('A session did not start on what the relay told it, so it is stuck: ' + t.stuck.why + '.');
  for (const fn of stuckFns) { try { fn(w.channel, t); } catch (e) { console.error('After a stuck session: ' + e.message); } }
}
function heldBy(channel, t, d) {
  if (!t) return null;
  if (t.stuck) return 'stuck';
  if (!d.first && listOf(channel).some((x) => x.first && x !== d && targetOf(channel, x) === t)) return 'briefing';
  const w = watching.get(t.id);
  if (w && w.d !== d && !tookUp(t, w.at) && clock.now() - w.at < TOLD_HOLD) return 'told';
  return null;
}
function landing(channel, d, t) {
  if (!d.typedAt) return false;
  if (t && t.id === d.typedTo && tookUp(t, d.typedAt)) { unwatch(t.id); remove(channel, d); tell(channel, d.key, 'delivered', d.typedAt); settled('delivered:' + t.id); return true; }
  if (t && t.id === d.typedTo) {
    if (!watching.has(t.id) && !t.stuck) watch(channel, d, t, d.typedAt);
    return true;
  }
  if (!t) return true;
  d.typedAt = null; d.typedTo = null; persist();
  return false;
}

const REDRAW_AFTER = Number(process.env.RELAY_REDRAW_AFTER_MS) > 0 ? Number(process.env.RELAY_REDRAW_AFTER_MS) : 60 * 1000;
const REDRAW_EVERY = 5 * 60 * 1000;
const blankSince = new Map();
function redrawIfBlank(t, seen) {
  const now = clock.now();
  seen.add(t.id);
  if (!blankSince.has(t.id)) blankSince.set(t.id, now);
  if (now - blankSince.get(t.id) < REDRAW_AFTER || now - (t.redrawnAt || 0) < REDRAW_EVERY) return;
  t.redrawnAt = now;
  console.log('A saved message waits for a session whose screen shows no prompt, so the relay asks it to draw its screen again.');
  terminal.redraw(t);
  settled('redraw:' + t.id);
}

const typing = new Set();
function pump() {
  const seen = new Set(), paused = pause.isPaused();
  for (const channel of Object.keys(store)) {
    for (const d of listOf(channel).slice()) {
      const t = targetOf(channel, d);
      if (paused) { if (t && d.untilTurn) landing(channel, d, t); continue; }
      if (clock.now() >= d.expiresAt) { remove(channel, d); tell(channel, d.key, 'expired', terminal.notSafeToType(t)); continue; }
      if (d.readyBy && !d.typedAt && clock.now() >= d.readyBy) {
        remove(channel, d); tell(channel, d.key, 'expired', 'the session was not ready after ' + Math.round(READY_LIMIT() / 60000) + ' minutes'); continue;
      }
      if (t && d.heldFor === t.id && !t.stuck) { remove(channel, d); continue; }
      if (t && d.beforeTurn && !d.typedAt && (t.turnAt || 0) >= d.savedAt) { remove(channel, d); tell(channel, d.key, 'expired', 'a turn began before it went in'); continue; }
      if (d.untilTurn && landing(channel, d, t)) continue;
      if (!t || typing.has(t.id) || heldBy(channel, t, d)) continue;
      const problem = terminal.notSafeToType(t, how(d));
      if (problem === 'no_prompt') redrawIfBlank(t, seen);
      if (problem) continue;
      type(channel, d, t, () => {});
    }
  }
  for (const id of [...blankSince.keys()]) if (!seen.has(id)) blankSince.delete(id);
}
async function type(channel, d, t, done) {
  typing.add(t.id);
  const before = befores.get(channel + '/' + d.key);
  if (before && !checked.has(d)) {
    checked.add(d);
    let answer;
    try { answer = await before(); } catch (e) { console.error('A check before typing ' + d.key + ' failed, so it is typed as it is: ' + e.message); }
    if (!listOf(channel).includes(d)) { typing.delete(t.id); done('dropped'); return; }
    if (answer && answer.drop) { typing.delete(t.id); remove(channel, d); befores.delete(channel + '/' + d.key); callbacks.delete(channel + '/' + d.key); done('dropped'); return; }
    if (answer && typeof answer.text === 'string' && answer.text !== d.text) { d.text = answer.text; persist(); }
  }
  const at = clock.now();
  terminal.typeIfSafe(t, d.text, () => listOf(channel).includes(d) && targetOf(channel, d) === t, (problem) => {
    typing.delete(t.id);
    if (problem || !listOf(channel).includes(d)) { done(problem || 'dropped'); return; }
    t.toldAt = at;
    watch(channel, d, t, at);
    if (d.untilTurn) { d.typedAt = at; d.typedTo = t.id; persist(); done(null); return; }
    remove(channel, d);
    if (!d.heldFor) tell(channel, d.key, 'delivered', at);
    done(null);
  }, how(d));
}
let ticker = clock.setInterval(pump, EVERY);
ticker.unref();
function useClock(next: Clock) {
  clock.clear(ticker);
  clock = next;
  ticker = clock.setInterval(pump, EVERY);
  ticker.unref();
}
hooks.resumed((p, heldMs) => {
  for (const channel of Object.keys(store)) for (const d of listOf(channel)) { d.expiresAt += heldMs; if (d.readyBy) d.readyBy += heldMs; }
  persist();
});
function sendNow(channel, key, done) {
  const d = listOf(channel).find((x) => x.key === key);
  if (!d) return 'gone';
  const t = targetOf(channel, d);
  if (!t) return 'ended';
  if (typing.has(t.id)) return 'busy_typing';
  if (d.untilTurn && d.typedAt) return 'typed';
  const problem = heldBy(channel, t, d) || terminal.notSafeToType(t, how(d));
  if (problem) return problem;
  type(channel, d, t, done);
  return null;
}

const PROMPT_KEY = (id) => 'first-prompt ' + id;
function promptOnce(channel, id, text, done, was?) {
  const t = terminal.find(channel, id);
  if (!t || t.exited || t.stopped) { done('the session ended first'); return; }
  if (was && was !== id) drop(channel, PROMPT_KEY(was));
  const kept = listOf(channel).find((x) => x.key === PROMPT_KEY(id));
  if (kept && kept.readyBy && !kept.typedAt) { kept.readyBy = clock.now() + READY_LIMIT(); persist(); }
  terminal.owePrompt(t, text);
  save(channel, { key: PROMPT_KEY(id), terminal: id, sessionId: t.sessionId, text, first: true, untilTurn: true, prompt: true, on: (what, why) => {
    terminal.owePrompt(t, null);
    done(what === 'delivered' ? null : why || 'it was not delivered in a day');
  } });
}
hooks.sessionEnd((channel, t, code, closing) => {
  if (closing) return;
  const d = listOf(channel).find((x) => x.key === PROMPT_KEY(t.id));
  if (!d) return;
  unwatch(t.id); remove(channel, d);
  tell(channel, d.key, 'expired', d.typedAt ? 'the session ended after its prompt was typed, before a hook said a turn began' : 'the session ended first');
});

hooks.deliveryDropper(dropWhere);

export { useClock, save, drop, dropWhere, pending, whyWaits, onStuck, promptOnce, sendNow, WHY, TOLD_CHECK, PROMPT_TRIES, REDRAW_EVERY };
