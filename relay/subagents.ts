// Open subagents: the helpers a session's claude started with its Agent tool, and that still run. While
// they run, the session's own transcript is quiet, and relay/liveness.ts could not tell a busy session
// from a stuck one. So the relay keeps them, by agent_id, on the session (t.subagents), from the hooks
// SubagentStart and SubagentStop (relay/terminal.ts calls noteStart, noteStop and noteActivity).
//
//   t.subagents  { [agent_id]: { type, at, transcript } }  at is when the relay last saw it move
//
// Only SubagentStop closes one. The PostToolUse of an Agent call run in the background comes when the
// call starts, not when the subagent ends, so no PostToolUse, Stop or other hook of the parent closes it.
// A person's interrupt of the parent (Esc) kills its subagents and sends no SubagentStop, and no hook says it happened.
// So an interrupted subagent stays open until the silence setting passes, and the Floor shows job for up to that long.
// A session that ends (SessionEnd) or moves to another session id drops them all.
//
// A subagent counts as open and live until it has been silent for the subagent silence setting
// (subagentSilentMinutes, default 30): no hook with its agent_id, and its transcript has not grown, so
// a lost SubagentStop cannot keep a session busy for ever. Past that it is silent: still in t.subagents,
// not counted (liveCount).
//
// The set is saved with the session in sessions.json (relay/terminal.ts keepOf), so a restart of the
// relay keeps the same open subagents. A subagent the relay was not told about while it was down shows
// in its transcript, which grows, so it times out by the same rule.
//
// transcriptOf is the one place that knows where a subagent's transcript lives: in the folder named for
// the session next to the session's own transcript, as <session>/subagents/agent-<agent_id>.jsonl.
// Plain, so the tests run it on their own.
import fs from 'fs';
import path from 'path';
import * as config from './config.ts';

const SILENT = () => config.get('subagentSilentMinutes') * 60 * 1000;
const ID = /^[A-Za-z0-9_-]{1,80}$/;

function transcriptOf(parentTranscript, agentId) {
  const file = String(parentTranscript || '');
  if (!path.isAbsolute(file) || !file.endsWith('.jsonl') || !ID.test(String(agentId || ''))) return null;
  return path.join(file.slice(0, -'.jsonl'.length), 'subagents', 'agent-' + agentId + '.jsonl');
}

const mtimeOf = (file) => { try { return fs.statSync(file).mtimeMs; } catch { return null; } };
let statSource = mtimeOf;
const useStat = (fn) => { statSource = fn || mtimeOf; };

function noteStart(t, ev, now) {
  const id = String(ev.agent_id || '');
  if (!ID.test(id)) return false;
  t.subagents = Object.assign({}, t.subagents, { [id]: { type: String(ev.agent_type || ''), at: now, transcript: transcriptOf(ev.transcript_path, id) } });
  return true;
}
function noteStop(t, ev) {
  const id = String(ev.agent_id || '');
  if (!t.subagents || !t.subagents[id]) return false;
  const rest = Object.assign({}, t.subagents);
  delete rest[id];
  t.subagents = Object.keys(rest).length ? rest : undefined;
  return true;
}
function noteActivity(t, ev, now) {
  const id = String(ev.agent_id || '');
  if (t.subagents && t.subagents[id]) t.subagents[id].at = now;
}
const clear = (t) => { t.subagents = undefined; };

function activeAt(sub, stat?) {
  const grown = sub.transcript ? (stat || statSource)(sub.transcript) : null;
  return Math.max(sub.at || 0, grown || 0);
}
const openOf = (t) => Object.keys((t && t.subagents) || {});
function liveCount(t, now, stat?) {
  if (!t || !t.subagents) return 0;
  const limit = SILENT();
  return Object.values(t.subagents).filter((sub) => now - activeAt(sub, stat) < limit).length;
}

export { transcriptOf, noteStart, noteStop, noteActivity, clear, openOf, liveCount, activeAt, useStat, SILENT };
