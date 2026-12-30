#!/usr/bin/env bun
// Takes the Jira site address out of what a session posts with gh pr create, comment, edit and review (ticket 2393, part of 2284). A session runs gh itself, so
// its PR body or comment does not pass the relay, and the repo is public. It is a PreToolUse hook that every session's settings hold (relay/terminal.ts),
// not async, since an async hook cannot change the command. A session has no RELAY_JIRA_ variable (relay/session-env.ts), so merge() puts the host of the
// relay's RELAY_JIRA_URL in front of the hook's command, and the hook runs jiraSite of relay/scrub.ts with it.
// It changes two things, when any part of the command (split on && || ; | and newline) is such a gh call. The whole command text is rewritten, since a heredoc body or a body with ; or | is not a part that starts with gh, and only the files of the gh parts: the command text (a body or a heredoc inside it), returned as updatedInput, and the file named by --body-file or -F, rewritten in
// place with the same words. A file it cannot read or write, a command that is not gh pr create or gh pr comment, bad input or no host to look for
// lets the command through. The hook exits 0 whatever happens. Tests: relay/test/jira-scrub-hook.test.ts.
import fs from 'fs';
import path from 'path';
import { jiraSite } from './scrub.ts';

const POST = /^\s*(?:\w+=\S*\s+)*gh\s+(?:(?:-R|--repo)(?:\s+|=)\S+\s+)?pr\s+(?:create|comment|edit|review)(?:\s|$)/;
const FILE = /(?:--body-file|-F)(?:\s+|=)(?:"([^"]+)"|'([^']+)'|([^\s"';&|]+))/g;

const SPLIT = /(&&|\|\||[;|\n])/;

function isPost(command) {
  return command.split(SPLIT).some((part) => POST.test(part));
}

function filesOfPosts(command, cwd) {
  for (const part of command.split(SPLIT)) if (POST.test(part)) scrubFiles(part, cwd);
}

function scrubFiles(command, cwd) {
  for (const m of command.matchAll(FILE)) {
    const name = m[1] || m[2] || m[3];
    if (!name || name === '-') continue;
    try {
      const file = path.resolve(cwd, name);
      const text = fs.readFileSync(file, 'utf8');
      const clean = jiraSite(text);
      if (clean !== text) fs.writeFileSync(file, clean);
    } catch (e) { continue; }
  }
}

function answer(input) {
  let p;
  try { p = JSON.parse(input); } catch (e) { return ''; }
  if (!p || p.hook_event_name !== 'PreToolUse' || p.tool_name !== 'Bash' || !p.tool_input || typeof p.tool_input.command !== 'string') return '';
  const command = p.tool_input.command;
  if (!isPost(command)) return '';
  filesOfPosts(command, p.cwd || process.cwd());
  const clean = jiraSite(command);
  if (clean === command) return '';
  return JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow', updatedInput: Object.assign({}, p.tool_input, { command: clean }) } });
}

const quote = (s) => "'" + String(s).replace(/'/g, "'\\''") + "'";

function command(env) {
  const url = String((env || {}).RELAY_JIRA_URL || '').trim();
  return (url ? 'RELAY_JIRA_URL=' + quote(url) + ' ' : '') + JSON.stringify(process.execPath) + ' ' + JSON.stringify(import.meta.filename);
}
function hookSettings(env) {
  return { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: command(env), timeout: 3 }] }] };
}
function merge(hooks, env) {
  if (!String((env || {}).RELAY_JIRA_URL || '').trim()) return hooks;
  const own = hookSettings(env), base = hooks || {};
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

export { answer, isPost, hookSettings, merge };
