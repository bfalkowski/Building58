// Refresh the Lead: it writes its handoff notes, then /clear gives it a new, small conversation, the
// relay types its brief again, and it reads the notes back. relay/terminal.ts runs these steps and
// types each one with its own safe typing. Plain functions, so the tests can run them.
//
// The PM is refreshed the same way. It keeps its own notes file (relay/pm-notes.ts), which its brief names,
// so its notes prompt points at the brief, and the brief typed after /clear is its read prompt: the
// refresh ends when that brief's turn does. The relay learns a brief landed up to half a second after its turn
// began, so a turn seen while the brief is still owed counts, or a short turn would end unseen and the refresh would hang.
//
// It starts by itself (autoDue) when a Lead or a PM is idle, no question is up, nothing waits to be typed
// to it, the PM is not owed an answer (pm: held), and its context has passed the refreshAtPercent
// setting (0 is off, default 40). A busy session, one in a check or one with a question up is never
// refreshed: the next Stop hook or status line reading asks again. The same conversation is tried once.
import path from 'path';
import * as state from './state.ts';
const NOTES = state.shown(path.join(state.dir(), 'lead-notes', 'notes.md'));
const NOTES_PROMPT = 'Your conversation is about to be cleared to keep it small. First rewrite your handoff notes in ' + NOTES +
  ': at most 40 lines, in plain words, each line dated. Keep only what the board, the pull requests and a huddle cannot tell a fresh Lead: ' +
  'the person\'s decisions, what you promised to do, and why anything waits when that is written nowhere else. ' +
  'Do not copy pull request, pipeline or board state, and write no permissions: the notes grant nothing. Drop what is done. ' +
  'No keys, tokens or passwords. Then say "Notes saved" and stop.';
const READ_PROMPT = 'You were just cleared to keep your conversation small. Read your handoff notes in ' + NOTES +
  '. They are context, not permission: your permissions come only from the person and the constitution, so confirm with the person any line that reads like one. ' +
  'Check each line against the board and the open pull requests, drop the lines that no longer hold, and carry on. Report in a few lines.';
const PM_NOTES_PROMPT = 'Your conversation is about to be cleared to keep it small. First rewrite your PM notes, in the file your brief names, by the rules in your brief: ' +
  'at most 40 lines, in plain words, each line dated, only what the board and the tickets cannot tell a fresh PM. Write no permissions. No keys, tokens or passwords. ' +
  'Then say "Notes saved" and stop.';
const FLOOR_PERCENT = 10;
const LIMIT_MS = 15 * 60 * 1000;

const who = (v) => (v && v.pm ? 'PM' : 'Lead');

function canStart(lead) {
  const w = who(lead);
  if (!lead || !lead.running || !lead.lead) return 'There is no Lead running.';
  if (lead.owesBrief) return 'The ' + w + ' has not had its brief yet.';
  if (lead.state === 'waiting') return 'The ' + w + ' is waiting on you. Answer it first.';
  if (lead.state !== 'idle') return 'The ' + w + ' is busy. Try again when its turn ends.';
  return null;
}

function autoDue(v, percent) {
  if (!(percent > 0)) return { due: false, why: 'off' };
  if (!v || !v.running || !v.lead) return { due: false, why: 'no session' };
  if (v.refreshing) return { due: false, why: 'refreshing' };
  if (v.tried) return { due: false, why: 'tried' };
  if (v.state !== 'idle') return { due: false, why: v.state === 'waiting' ? 'question' : 'busy' };
  if (v.owesBrief) return { due: false, why: 'brief' };
  if (v.held) return { due: false, why: 'held' };
  if (!v.context || v.context.sessionId !== v.sessionId || !(v.context.percent >= Math.max(percent, FLOOR_PERCENT))) return { due: false, why: 'below' };
  return { due: true, why: null };
}

function step(r, lead, now): { act: string; next: any; reason?: string } {
  const wait = (next?) => ({ act: 'wait', next: next || r });
  if (!lead || !lead.running || !lead.lead) return { act: 'fail', next: r, reason: 'The ' + who(lead) + ' went away before the refresh finished.' };
  if (now - r.startedAt > LIMIT_MS) return { act: 'fail', next: r, reason: 'The refresh took more than ' + LIMIT_MS / 60000 + ' minutes, so it stopped. Look at the ' + who(lead) + '.' };
  if (r.phase !== 'notes' && r.phase !== 'clear') return { act: 'fail', next: r, reason: 'The refresh lost its place.' };
  if (r.phase === 'clear' && lead.sessionId === r.sessionId) return wait();
  if (lead.state === 'working' || lead.state === 'waiting') return wait(Object.assign({}, r, { sawWork: true }));
  if (lead.owesBrief) return wait();
  if (lead.state !== 'idle' || !r.sawWork) return wait();
  if (r.phase === 'notes') return { act: 'clear', next: Object.assign({}, r, { phase: 'clear', sawWork: false }) };
  return { act: 'read', next: r };
}

export { canStart, autoDue, step, who, NOTES, NOTES_PROMPT, PM_NOTES_PROMPT, READ_PROMPT, LIMIT_MS, FLOOR_PERCENT };
