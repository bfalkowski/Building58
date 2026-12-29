#!/usr/bin/env bun
// A Dev's first gh pr create waits for a code-review call (ticket 2203, part 2 of 2190). It is a PreToolUse hook that only
// a Dev's session settings hold (relay/terminal.ts), and it runs before the tool, not async, since an async hook cannot refuse.
// It is a separate command from relay/office-hook.ts, which stays async, and it asks no relay: it reads the session's own
// transcript (transcript_path of the event) and the checkout's git, so a relay that does not answer cannot slow or stop it.
// The rule is the one of relay/self-review.ts (check): a call of the pre-PR review skill after the time of the newest commit of
// the checkout that is not in origin/main. A call before that commit does not count, so a later commit makes the next first
// gh pr create wait again.
// Only the first gh pr create of the session waits (skill-steps classify finds the command). Once the transcript holds an
// earlier one whose answer has a pull request link, a PR is open and nothing is held. A refused one has no link, so it is no PR.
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

function partsOf(e) {
  const c = e && e.message && e.message.content;
  return Array.isArray(c) ? c : [];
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

function decide({ command, transcript, commitAt }) {
  if (!skillSteps.classify('Bash', { command }, '').some((x) => x.k === 'pr')) return { ok: true };
  if (!commitAt || prOpenIn(transcript)) return { ok: true };
  const r = selfReview.check({ calls: selfReview.callsOf(transcript), commitAt, idle: true, record: null, head: null });
  return r.ok ? { ok: true } : { ok: false, reason: REASON };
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

export { decide, answer, prOpenIn, hookSettings, merge, REASON };
