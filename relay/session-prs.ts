// The PR of each session with no task, such as one from Add worker, that relay/pr-comments.ts watches
// for review news (T-293). A task keeps this on itself in tasks.json; a session with no task has nowhere
// to keep it, so it lives here, in session-prs.json, and survives a restart.
//
// Each watch is shaped like a task, so relay/pr-comments.ts can treat both the same:
//   { session: true, id, pr, owner: { terminal, sessionId }, state, reviews, history }
// id is 'session-' and the session id the watch began with. One watch per session, found by its terminal
// or its session id, so a session id that changed, as after /clear, still finds it: the same PR keeps the
// watch and what it has seen, and another PR replaces it. relay/pr-comments.ts ends a watch when the
// session is stopped, or when gh says the PR is merged or closed.
//   list(channel)               the watches on a channel
//   channels()                  the channels with a watch
//   watch(channel, t, pr)       watches pr for the room session t, and gives the watch back
//   end(channel, id)            stops watching, and gives the watch back, or null
//   record(w, entry)            adds a line to the watch's short history
//   save()
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import * as state from './state.ts';
const files = require('./store.ts');
import { claim } from './lockfile.ts';

const FILE = state.file('session-prs.json', 'RELAY_SESSION_PRS_FILE');
const MAX_HISTORY = 20;

const ownsFile = claim(FILE);
let store = {};
if (ownsFile) store = files.load(FILE, {}, files.isRecord);
function save() {
  if (!ownsFile) return;
  try {
    files.save(FILE, store);
  } catch (e) { console.error('Could not save the session PRs to ' + FILE + ': ' + e.message); }
}
const list = (channel) => store[channel] || [];
const channels = () => Object.keys(store).filter((c) => list(c).length);
const now = () => new Date().toISOString();
function record(w, entry) {
  w.history.push(Object.assign({ at: now() }, entry));
  if (w.history.length > MAX_HISTORY) w.history.splice(0, w.history.length - MAX_HISTORY);
}
function watch(channel, t, pr) {
  const old = list(channel).find((w) => w.owner.terminal === t.id || w.owner.sessionId === t.sessionId);
  if (old && old.pr === pr) {
    if (old.owner.terminal !== t.id || old.owner.sessionId !== t.sessionId) { old.owner = { terminal: t.id, sessionId: t.sessionId }; save(); }
    return old;
  }
  const w = { session: true, id: 'session-' + t.sessionId, pr, owner: { terminal: t.id, sessionId: t.sessionId }, state: 'building', reviews: null, history: [], since: now() };
  store[channel] = list(channel).filter((x) => x !== old && x.id !== w.id).concat([w]);
  record(w, { type: 'pr', pr });
  save();
  return w;
}
function end(channel, id) {
  const w = list(channel).find((x) => x.id === id);
  if (!w) return null;
  store[channel] = list(channel).filter((x) => x !== w);
  if (!store[channel].length) delete store[channel];
  save();
  return w;
}

export { list, channels, watch, end, record, save };
