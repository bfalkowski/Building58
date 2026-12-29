#!/usr/bin/env bun
// A Dev's first gh pr create waits for a code-review call (ticket 2203, part 2 of 2190). It is a PreToolUse hook that only
// a Dev's session settings hold (relay/terminal.ts), and it runs before the tool, not async, since an async hook cannot refuse.
// It is a separate command from relay/office-hook.ts, which stays async, and it asks no relay: it reads the session's own
// transcript (transcript_path of the event) and the checkout's git, so a relay that does not answer cannot slow or stop it.
// The rule is the one of relay/self-review.ts (check): a call of the pre-PR review skill after the time of the newest commit of
// the checkout that is not in origin/main. A call before that commit does not count, so a later commit makes the next first
// gh pr create wait again.
// A call alone is not a review (ticket 2276): after the call there must be MIN_TOOLS tool calls (a gh pr create, Skill or ToolSearch is not one) and then one text step (the
// findings or "no findings"). A call followed at once by gh pr create is refused with
// NO_WORK, which tells the Dev not to edit the Skills run line to pass it.
// Only the first gh pr create of the session waits (skill-steps classify finds the command). Once the transcript holds an
// earlier one whose answer has a pull request link, a PR is open and nothing is held. A refused one has no link, so it is no PR.
// A fix after a counted review is free once (ticket 2312): when the newest commit is after a counted review and no gh pr create
// was answered since that review began, the first gh pr create is let through, so the Dev that obeys "fix what it finds" is not refused for the fix.
// A create answered since (a refusal) makes the next commit ask for a new review, with AFTER_FIRST, which names the commit and the review time.
// refusalsOf counts the answered gh pr create calls this hook refused (a tool_result with is_error and one of the messages), for relay/refused.ts:
// a second refusal with a counted review before it is handed over like a refusal by auto mode.
// heldNoReview (ticket 2355) is the other shape for relay/refused.ts: a Dev held by this hook with no counted review at all, and the hold's own line, so a refusal of auto mode after it is answered by the relay sending that line once more.
// A refusal is one line on stdout as a permissionDecision deny that names the command to run, and the hook exits 0 whatever
// happens. A transcript or a commit time it cannot read, a command that is not gh pr create, bad input or a git that takes
// longer than GIT_MS lets the command through.
// Transcript lines are read for the tool name, the command and the link only; no words are kept.
import fs from 'fs';
import { execFileSync } from 'child_process';
import * as selfReview from './self-review.ts';
import * as skillSteps from './skill-steps.ts';

const GIT_MS = 800;
const LINK = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+\s*$/m;
const REASON = 'Run /' + skillSteps.SELF_REVIEW + ' on your diff, fix what it finds, then run gh pr create again.';
const AFTER_FIRST = 'Your newest commit is after your review. Review what changed since then, then run gh pr create again.';
const MIN_TOOLS = 2;
const NOT_WORK = new Set(['Skill', 'ToolSearch']);
const NO_WORK = 'The /' + skillSteps.SELF_REVIEW + ' call has no review work after it. Read the diff, then write your findings or "no findings", then run gh pr create again. Do not edit the Skills run line to pass this hold.';

function partsOf(e) {
  const c = e && e.message && e.message.content;
  return Array.isArray(c) ? c : [];
}

function workAfter(text, from) {
  let tools = 0, said = false;
  for (const line of String(text || '').split('\n')) {
    if (!line.trim()) continue;
    let e;
    try { e = JSON.parse(line); } catch (err) { continue; }
    const at = Date.parse(e && e.timestamp);
    if (!e || e.type !== 'assistant' || !(at > from)) continue;
    for (const p of partsOf(e)) {
      if (!p) continue;
      if (p.type === 'tool_use' && !NOT_WORK.has(p.name) && !(p.name === 'Bash' && skillSteps.classify('Bash', p.input, '').some((x) => x.k === 'pr'))) tools += 1;
      else if (p.type === 'text' && String(p.text || '').trim() && tools >= MIN_TOOLS) said = true;
    }
  }
  return { tools, said };
}

function countedAfter(transcript, from) {
  const done = selfReview.callsOf(transcript).filter((c) => c.at > from && (() => { const w = workAfter(transcript, c.at); return w.tools >= MIN_TOOLS && w.said; })());
  return done.length ? done[done.length - 1].at : 0;
}
function reviewed(transcript, commitAt) {
  return countedAfter(transcript, commitAt) > 0;
}

function afterReview(commitAt, reviewAt) {
  return AFTER_FIRST + ' (Newest commit ' + new Date(commitAt).toISOString() + ', review ' + new Date(reviewAt).toISOString() + '.)';
}

function createsAnswered(text) {
  const made = new Map<string, number>(), out = [];
  for (const line of String(text || '').split('\n')) {
    if (!line.trim()) continue;
    let e;
    try { e = JSON.parse(line); } catch (err) { continue; }
    const at = Date.parse(e && e.timestamp);
    for (const p of partsOf(e)) {
      if (!p) continue;
      if (e.type === 'assistant' && p.type === 'tool_use' && p.name === 'Bash' && skillSteps.classify('Bash', p.input, '').some((x) => x.k === 'pr')) made.set(p.id, at);
      else if (e.type === 'user' && p.type === 'tool_result' && made.has(p.tool_use_id)) {
        const body = typeof p.content === 'string' ? p.content : Array.isArray(p.content) ? p.content.map((x) => (x && typeof x.text === 'string' ? x.text : '')).join('\n') : '';
        out.push({ at: Number.isFinite(at) ? at : made.get(p.tool_use_id), startedAt: made.get(p.tool_use_id), error: p.is_error === true, text: body });
      }
    }
  }
  return out;
}

const OURS = [AFTER_FIRST, REASON, NO_WORK];
function refusalsOf(transcript) {
  return createsAnswered(transcript).filter((c) => c.error && OURS.some((m) => c.text.includes(m.split(' (')[0])));
}

function prOpenIn(text) {
  const made = new Set<string>();
  for (const line of String(text || '').split('\n')) {
    if (!line.trim()) continue;
    let e;
    try { e = JSON.parse(line); } catch (err) { continue; }
    for (const p of partsOf(e)) {
      if (!p) continue;
      if (e.type === 'assistant' && p.type === 'tool_use' && p.name === 'Bash' && skillSteps.classify('Bash', p.input, '').some((x) => x.k === 'pr')) made.add(p.id);
      else if (e.type === 'user' && p.type === 'tool_result' && made.has(p.tool_use_id) && p.is_error !== true) {
        const out = typeof p.content === 'string' ? p.content : Array.isArray(p.content) ? p.content.map((x) => (x && typeof x.text === 'string' ? x.text : '')).join('\n') : '';
        if (LINK.test(out.replace(/\r/g, ''))) return true;
      }
    }
  }
  return false;
}

function deniedBy(transcript, turnAt) {
  const list = refusalsOf(transcript);
  if (list.length < 2) return null;
  const last = list[list.length - 1];
  const review = countedAfter(transcript, 0);
  if (last.at < turnAt || review === 0 || review >= last.at) return null;
  return { tool: 'Bash', command: 'gh pr create', reason: 'The self-review hold refused gh pr create ' + list.length + ' times, after a counted review.', at: last.at };
}

function heldNoReview(transcript, turnAt) {
  const list = refusalsOf(transcript);
  if (!list.length || countedAfter(transcript, 0) > 0) return null;
  const last = list[list.length - 1];
  if (last.at < turnAt) return null;
  const own = OURS.find((m) => last.text.includes(m.split(' (')[0]));
  return { text: own, at: last.at };
}

function decide({ command, transcript, commitAt }) {
  if (!skillSteps.classify('Bash', { command }, '').some((x) => x.k === 'pr')) return { ok: true };
  if (!commitAt || prOpenIn(transcript)) return { ok: true };
  const r = selfReview.check({ calls: selfReview.callsOf(transcript), commitAt, idle: true, record: null, head: null });
  if (!r.ok) {
    const was = countedAfter(transcript, 0);
    if (!was) return { ok: false, reason: REASON };
    const since = createsAnswered(transcript).some((c) => c.startedAt >= was);
    return since ? { ok: false, reason: afterReview(commitAt, was) } : { ok: true };
  }
  return reviewed(transcript, commitAt) ? { ok: true } : { ok: false, reason: NO_WORK };
}

function ownCommitAt(cwd) {
  const out = execFileSync('git', ['log', '--no-merges', '-1', '--format=%ct', 'origin/main..HEAD'], { cwd, timeout: GIT_MS, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  return Number(out.trim()) * 1000 || 0;
}

function answer(input) {
  let p;
  try { p = JSON.parse(input); } catch (e) { return ''; }
  if (!p || p.hook_event_name !== 'PreToolUse' || p.tool_name !== 'Bash' || !p.tool_input || typeof p.tool_input.command !== 'string') return '';
  if (!skillSteps.classify('Bash', p.tool_input, '').some((x) => x.k === 'pr')) return '';
  try {
    const transcript = fs.readFileSync(String(p.transcript_path), 'utf8');
    const r = decide({ command: p.tool_input.command, transcript, commitAt: ownCommitAt(p.cwd || process.cwd()) });
    if (r.ok) return '';
    return JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: r.reason } });
  } catch (e) { return ''; }
}

function command() {
  return JSON.stringify(process.execPath) + ' ' + JSON.stringify(import.meta.filename);
}
function hookSettings() {
  return { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: command(), timeout: 3 }] }] };
}
function merge(hooks) {
  const own = hookSettings(), base = hooks || {};
  return Object.assign({}, base, { PreToolUse: [...(base.PreToolUse || []), ...own.PreToolUse] });
}

if (import.meta.main) {
  const hardStop = setTimeout(() => process.exit(0), 2500);
  let raw = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (c) => { raw += c; if (raw.length > 4e6) raw = raw.slice(0, 4e6); });
  process.stdin.on('end', () => { const out = answer(raw); if (out) process.stdout.write(out + '\n'); clearTimeout(hardStop); process.exit(0); });
  process.stdin.on('error', () => process.exit(0));
}

export { NO_WORK, AFTER_FIRST, refusalsOf, deniedBy, heldNoReview, countedAfter, decide, answer, prOpenIn, hookSettings, merge, REASON };
