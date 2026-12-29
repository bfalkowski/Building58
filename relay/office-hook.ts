#!/usr/bin/env bun
// Claude Code hook for the room. Claude Code runs it on each hook event and passes
// the event as JSON on stdin. It sends a short summary to the room through the relay as
// {"action": "hook"}. Bun 1.4 or later. A hook from before the room moved to Bun runs it on Node, which
// still works, until --install writes it again.
//
//   bun relay/office-hook.ts --settings    print the hook settings to add by hand
//   bun relay/office-hook.ts --install     add them to ~/.claude/settings.json (keeps a backup)
//   bun relay/office-hook.ts --uninstall   take them out again
// The relay, on start, also takes out any global hook that runs an office-hook.js that is no longer on disk.
//
// The settings run the hook with the full path of the bun that wrote them (process.execPath), since
// Claude Code may run hooks with a PATH that has no bun on it. Started on Node, --settings and --install
// say to run them with bun, and stop.
//   --settings or --install with --channel <name>: the channel sessions you start by hand report to
//
// It never slows Claude Code down: the settings run it in the background (async), it gives
// up on the relay after one second, and it always exits 0, even when the relay is not running.
// An event the relay did not take waits in hook-queue.jsonl in the room's state folder
// (RELAY_STATE_DIR, or ~/.office-world), and the relay applies it when it is back. A hook installed
// from a room with its own state folder (RELAY_STATE_DIR set when --install or --settings runs) has
// that folder in its command, used only when the session's own environment has no RELAY_STATE_DIR (a
// session another room started keeps its own room's folder), so a session you start by hand queues in that room's folder, which
// that room reads, and not in ~/.office-world. A room on the default folder leaves it out. The hooks are global, so the last room to run --install
// is the one hand-started sessions queue for.
//
// Where it sends, in this order:
//   1. OFFICE_HOOK_URL with OFFICE_TICKET_TOKEN: a relay sets both on each session it starts, so
//      the session reports to that relay with its own token, whatever relay the hook's command
//      names. Two rooms on one computer each hear their own sessions this way.
//   2. Otherwise OFFICE_RELAY_URL, OFFICE_CHANNEL and the key, as below: a session you start by hand.
//
// Settings, from the environment:
//   OFFICE_RELAY_KEY      the relay key (or RELAY_KEY)
//   OFFICE_RELAY_URL      default http://localhost:8787
//   OFFICE_CHANNEL        default office. --install and --settings leave it out when it is the
//                         one the panel gave a session it started (OFFICE_PANEL_CHANNEL), so
//                         hooks installed from inside a panel session are not pinned to its page.
//   OFFICE_DETAIL         basic (default) or full. basic sends file names and the first two
//                         words of shell commands; full sends the first line of each command
//                         and search queries.
//                         A PermissionDenied event (auto mode refused a tool call) always sends the tool, the
//                         first line of its command (120 characters) and the reason, so Needs you can name them.
//                         Either way, a gh pr comment or gh pr review that worked also sends
//                         which PR it posted to, its kind, and the comment's link, so the
//                         relay can end an automatic reviewer once it has posted. A gh pr edit that
//                         set the body and worked sends which PR it edited. A prompt that
//                         is a task notice, which Claude Code types when a background command
//                         ends, is marked as one, with none of its words.
//                         Either way, PreToolUse, PostToolUse and PostToolUseFailure carry input_hash, the first 12 hex digits of
//                         a sha256 of the call's whole input, and PostToolUse and PostToolUseFailure carry result_hash, the same of
//                         the result or the error. A hash holds no text, so these events say no more of a command than they did. The
//                         relay (relay/spin-watch.ts) compares them to tell a call that repeats: spinning is the same call failing 3
//                         times in a row, or getting the same result 4 times in a row (relay/stuck.ts, relay/liveness.ts).
//   OFFICE_SHOW_PROMPTS   1 to send the first 120 characters of each prompt. Off by default.
//   OFFICE_SHOW_TITLES    0 to not send the session's title, which is written from its prompts,
//                         nor the title you gave it with /rename, which is sent on its own too.
//   OFFICE_HOOK_LOG       a file path: also append each raw event there, to see what Claude
//                         Code sends. Raw events can hold whole prompts and file contents.
//
// It loads other relay files with createRequire, and only when an event needs them (round-seats.ts, hook-queue.ts,
// state.ts, worktrees.ts). It runs once for every hook event, so it must start fast, and --install works from a copy
// of this file alone. summarize and projectOf answer at once for the relay too, so they cannot wait on import().
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const STARTED = Date.now();
import fs from 'fs';
import { createHash } from 'node:crypto';
import os from 'os';
import path from 'path';

const RELAY = (process.env.OFFICE_RELAY_URL || 'http://localhost:8787').replace(/\/+$/, '');
const KEY = process.env.OFFICE_RELAY_KEY || process.env.RELAY_KEY || '';
const CHANNEL = process.env.OFFICE_CHANNEL || 'office';
function installChannel(argv) {
  const at = argv.findIndex((a) => a === '--channel' || a.startsWith('--channel='));
  if (at >= 0) {
    const value = argv[at].startsWith('--channel=') ? argv[at].slice(10) : argv[at + 1] || '';
    if (!value || value.startsWith('-')) { console.error('--channel needs a channel name, not ' + (value ? "'" + value + "'" : 'nothing') + '. Example: --channel my-project'); process.exit(1); }
    return value;
  }
  const e = process.env, mine = e.OFFICE_CHANNEL;
  if (!mine) return 'office';
  if (e.OFFICE_PANEL_CHANNEL !== undefined ? mine === e.OFFICE_PANEL_CHANNEL : !!e.OFFICE_TERMINAL_ID) return 'office';
  return mine;
}
const INSTALL_CHANNEL = installChannel(process.argv.slice(2));
const OWN_URL = process.env.OFFICE_HOOK_URL && process.env.OFFICE_TICKET_TOKEN ? process.env.OFFICE_HOOK_URL : '';
const FULL = process.env.OFFICE_DETAIL === 'full';
const PROMPTS = process.env.OFFICE_SHOW_PROMPTS === '1';
const TITLES = process.env.OFFICE_SHOW_TITLES !== '0';
const TITLE_TAIL = 1024 * 1024;
const LOG = process.env.OFFICE_HOOK_LOG || '';
const EVENTS = ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'PermissionDenied', 'SubagentStart', 'SubagentStop', 'Notification', 'Stop', 'StopFailure', 'SessionEnd'];
const MARK = 'office-hook.ts';
const SETTINGS = path.join(os.homedir(), '.claude', 'settings.json');

if (import.meta.main) main();
export { hashOf, dropStaleHooks, onMainCommit, hookSettings, hooksInstalled, hookCheckout, projectOf, summarize, pushedIn, prMade, editedTo };

function main() {
  const arg = process.argv.slice(2).find((a) => ['--settings', '--install', '--uninstall', '--help', '-h'].includes(a)) || '';
  if ((arg === '--settings' || arg === '--install') && !process.versions.bun) { console.error('The room runs on Bun, and so do its hooks. Install Bun 1.4 or later (https://bun.sh), then run bun run office:hooks, or bun relay/office-hook.ts ' + arg + '.'); process.exit(1); }
  if (arg === '--settings') { console.log(JSON.stringify({ hooks: hookSettings({ stateDir: ownStateDir() }) }, null, 2)); explain(); process.exit(0); }
  if (arg === '--install') { install(); process.exit(0); }
  if (arg === '--uninstall') { uninstall(); process.exit(0); }
  if (arg === '--help' || arg === '-h') { const lines = fs.readFileSync(import.meta.filename, 'utf8').split('\n'); console.log(lines.slice(1, lines.indexOf("'use strict';")).map((l) => l.replace(/^\/\/ ?/, '')).join('\n')); process.exit(0); }

  const hardStop = setTimeout(() => process.exit(0), 2500);
  let raw = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (c) => { raw += c; if (raw.length > 4e6) raw = raw.slice(0, 4e6); });
  process.stdin.on('end', () => send(raw).finally(() => { clearTimeout(hardStop); process.exit(0); }));
  process.stdin.on('error', () => process.exit(0));
}

async function send(text) {
  let p;
  try { p = JSON.parse(text); } catch (e) { return; }
  const seat = process.env.OFFICE_SEAT === '1';
  if (LOG && !seat) { try { fs.appendFileSync(LOG, JSON.stringify(p) + '\n'); } catch (e) { /* ignore */ } }
  if (!p || !p.hook_event_name) return;
  let event = Object.assign(summarize(p), { at: STARTED });
  if (seat) event = require('./round-seats.ts').quiet(event);
  const body = JSON.stringify({ action: 'hook', event, source: 'claude-code', wait: false });
  const to = OWN_URL || RELAY + '/channels/' + encodeURIComponent(CHANNEL) + '/commands';
  let r = null;
  try {
    const auth = OWN_URL ? { 'X-Office-Token': process.env.OFFICE_TICKET_TOKEN } : { Authorization: 'Bearer ' + KEY };
    r = await fetch(to, { method: 'POST', body, signal: AbortSignal.timeout(1000), headers: Object.assign({ 'Content-Type': 'application/json' }, auth) });
  } catch (e) { /* the relay is not running, or did not answer in time */ }
  if (!r) {
    const queue = require('./hook-queue.ts'), state = require('./state.ts');
    queue.append(state.dir(), { to, auth: queue.hash(OWN_URL ? process.env.OFFICE_TICKET_TOKEN : KEY), event });
  }
}

const HASH = /(?<![\w-])(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,40}(?![\w-])/gi;
const NOT_YET = /(?:\bnot|\bnever|n't)\s+already\s+(?:on|in)\s+(?:origin\/)?main/i;
const ALREADY = /\balready\s+(?:on|in)\s+(?:origin\/)?main(?![\w/-])/i;
const MAIN_THEN_HASH = /(?<![\w/-])(?:origin\/)?main[\s,:)-]*(?:[^\s.;:!?]+\s+){0,3}$/i;
const HASH_THEN_MAIN = /^[\s,:(-]*(?:[^\s.;:!?]+\s+){0,3}(?:origin\/)?main(?![\w/-])/i;
function onMainCommit(text) {
  const said = String(text == null ? '' : text);
  const hashes = [...said.matchAll(HASH)];
  if (!hashes.length) return null;
  if (NOT_YET.test(said)) return null;
  const claim = ALREADY.exec(said);
  if (claim) {
    const from = claim.index, to = claim.index + claim[0].length;
    const gap = h => (h.index >= to ? h.index - to : from - (h.index + h[0].length));
    return hashes.reduce((a, b) => (gap(b) < gap(a) ? b : a))[0].toLowerCase();
  }
  const near = hashes.find(h => MAIN_THEN_HASH.test(said.slice(0, h.index)) || HASH_THEN_MAIN.test(said.slice(h.index + h[0].length)));
  return near ? near[0].toLowerCase() : null;
}
const cut = (v, n) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, n);
const CREATES_PR = /(?:^|[;&|(\n]\s*)(?:[A-Za-z_]\w*=\S*\s+)*gh\s+pr\s+create\b/;
const PR_LINE = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/gm;
function prMade(command, response) {
  const bare = String(command).replace(/'[^']*'/g, "''").replace(/"(?:\\.|[^"\\])*"/g, '""');
  if (!CREATES_PR.test(bare)) return null;
  const out = typeof response === 'string' ? response : response && typeof response.stdout === 'string' ? response.stdout : '';
  const lines = out.replace(/\r/g, '').match(PR_LINE);
  return lines ? lines[lines.length - 1] : null;
}
function projectOf(cwd) {
  return require('./worktrees.ts').projectOf(cwd) || path.basename(String(cwd));
}
function summarize(p) {
  const out: Record<string, any> = { hook_event_name: p.hook_event_name, session_id: cut(p.session_id, 12) };
  if (p.cwd) out.project = cut(projectOf(p.cwd), 40);
  for (const k of ['agent_id', 'agent_type', 'tool_name', 'notification_type', 'source', 'reason']) if (p[k]) out[k] = cut(p[k], 80);
  if (p.message) out.message = cut(p.message, 120);
  if (p.hook_event_name === 'SubagentStart' && typeof p.transcript_path === 'string') out.transcript_path = cut(p.transcript_path, 400);
  if (process.env.OFFICE_TERMINAL_ID) {
    out.terminal = cut(process.env.OFFICE_TERMINAL_ID, 40);
    if (p.hook_event_name === 'SessionStart') out.full_session_id = cut(p.session_id, 36);
  }
  if (PROMPTS && p.prompt) out.prompt = cut(p.prompt, 120);
  if (p.hook_event_name === 'UserPromptSubmit' && typeof p.prompt === 'string' && p.prompt.startsWith('<task-notification>')) out.notice = true;
  if (TITLES && p.transcript_path && p.hook_event_name !== 'SessionEnd' && p.hook_event_name !== 'PostToolUse') {
    const { title, custom } = sessionTitle(p.transcript_path);
    if (title) out.title = cut(title, 60);
    if (custom !== null) out.customTitle = cut(custom, 60);
  }
  if (p.tool_input && typeof p.tool_input === 'object') out.tool_input = toolInput(p.tool_name || '', p.tool_input, p.cwd);
  if (p.hook_event_name === 'Stop' && typeof p.last_assistant_message === 'string') {
    const answer = p.last_assistant_message.match(/HUDDLE-([0-9a-f]{6}):[ \t]*(.+)/);
    if (answer) { out.huddle_id = answer[1]; out.huddle_answer = cut(answer[2], 300); }
    const commit = onMainCommit(p.last_assistant_message);
    if (commit) out.on_main = commit;
  }
  if (p.hook_event_name === 'PermissionDenied') {
    const command = p.tool_input && typeof p.tool_input === 'object' && p.tool_input.command;
    out.denied = { tool: cut(p.tool_name, 40), command: cut(String(command || '').split('\n')[0], 120), reason: cut(p.reason, 160) };
  }
  if (['PreToolUse', 'PostToolUse', 'PostToolUseFailure'].includes(p.hook_event_name) && p.tool_input !== undefined) out.input_hash = hashOf(p.tool_input);
  const said = p.hook_event_name === 'PostToolUse' ? p.tool_response : p.hook_event_name === 'PostToolUseFailure' ? p.error : undefined;
  if (said !== undefined) out.result_hash = hashOf(said);
  if (p.hook_event_name === 'PostToolUse') {
    delete out.tool_input;
    const ran = p.tool_name === 'Bash' && p.tool_input && String(p.tool_input.command || '');
    const pr = ran && prMade(ran, p.tool_response);
    if (pr) { out.pr_url = pr; if (p.cwd) out.cwd = p.cwd; }
    const posted = ran && postedTo(ran, p.tool_response);
    if (posted) out.posted = posted;
    const edited = ran && editedTo(ran, p.tool_response);
    if (edited) out.edited = edited;
    if (ran && pushedIn(ran, p.tool_response)) out.pushed = true;
  }
  if (p.tool_name === 'Bash' && p.tool_input && refusedPush(String(p.tool_input.command || ''), p.hook_event_name === 'PostToolUseFailure' ? p.error : p.tool_response)) out.workflow_refused = true;
  return out;
}
function hashOf(value) {
  let text;
  try { text = typeof value === 'string' ? value : JSON.stringify(value === undefined ? null : value); } catch (e) { text = String(value); }
  return createHash('sha256').update(String(text)).digest('hex').slice(0, 12);
}
const WORKFLOW_REFUSAL = /refusing to allow a GitHub App to create or update workflow/i;
function refusedPush(cmd, said) {
  if (!WORKFLOW_REFUSAL.test(typeof said === 'string' ? said : JSON.stringify(said || ''))) return false;
  return blankText(cmd).search(GIT_PUSH) >= 0;
}
const VALUE_FLAGS = new Set(['-b', '--body', '-F', '--body-file', '-R', '--repo']);
const NOT_POSTED = new Set(['-w', '--web', '--delete-last', '--edit-last', '-e', '--editor', '-h', '--help']);
const GH_POST = /(?:^|[\n;&|(`])[ \t]*(?:(?:then|do|else)[ \t]+)?(?:\w+=\S*[ \t]+)*gh\s+pr\s+(comment|review)\b/g;
const REDIRECT = /\d*[<>]&\d*-?|&>>?/g;
const blank = (text) => ' '.repeat(text.length);
function blankText(cmd) {
  return cmd
    .replace(/(<<-?[ \t]*(['"]?)(\w+)\2[^\n]*\n)([\s\S]*?\n[ \t]*\3)(?=\n|$)/g, (all, head, q, tag, body) => head + blank(body))
    .replace(/'[^']*'|"(?:\\[\s\S]|[^"\\])*"/g, (q) => q[0] + blank(q.slice(1, -1)) + q.slice(-1))
    .replace(/\\\n/g, '  ')
    .replace(REDIRECT, blank);
}
function postedTo(cmd, response) {
  const text = blankText(String(cmd));
  let last = null;
  for (const m of text.matchAll(GH_POST)) {
    const from = m.index + m[0].length, eol = text.indexOf('\n', from) < 0 ? text.length : text.indexOf('\n', from);
    const got = postedBy(m[1], text.slice(from, eol), response, text.slice(eol));
    if (got) last = Object.assign(got, { marked: devMarked(cmd) });
  }
  return last;
}
const DEV_MARK = '<!-- office:dev -->';
const devMarked = (cmd) => String(cmd).includes(DEV_MARK) || /(?:^|\s)(?:-F|--body-file)(?:=|\s)/.test(String(cmd));
const GH_EDIT = /(?:^|[\n;&|(`])[ \t]*(?:(?:then|do|else)[ \t]+)?(?:\w+=\S*[ \t]+)*gh\s+pr\s+edit\b([^\n;&|]*)/g;
const BODY_FLAG = /^(?:-b|-F|--body|--body-file)(?:=|$)/;
function editedTo(cmd, response) {
  const text = blankText(String(cmd));
  let found = false;
  for (const m of text.matchAll(GH_EDIT)) if (m[1].split(/\s+/).some((w) => BODY_FLAG.test(w))) found = true;
  if (!found) return null;
  const out = typeof response === 'string' ? response : response && typeof response.stdout === 'string' ? response.stdout : '';
  const lines = out.replace(/\r/g, '').match(PR_LINE);
  const said = lines && lines[lines.length - 1].match(/^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)$/);
  return said ? { pr: Number(said[2]), repo: said[1], marked: devMarked(cmd) } : null;
}
function exitHidden(after) {
  return /[;|&\n]/.test(after.replace(/&&/g, ' ').replace(/[;\n]\s*(?:fi|\})(?=[\s;)`]|$)/g, ' ').trimEnd());
}
function postedBy(verb, rest, response, tail) {
  const words = rest.match(/'[^']*'|"[^"]*"|&&|\|\||[;|&]|[^\s;|&'"]+/g) || [];
  let selector = null, repo = null, kind = verb === 'comment' ? 'comment' : 'review';
  let i = 0;
  for (; i < words.length; i++) {
    const w = words[i];
    if (/^(&&|\|\||[;|&])$/.test(w)) break;
    const flag = w.split('=')[0];
    if (NOT_POSTED.has(flag)) return null;
    if (flag === '-R' || flag === '--repo') { repo = w.includes('=') ? w.slice(w.indexOf('=') + 1) : words[++i] || ''; continue; }
    if (VALUE_FLAGS.has(flag)) { if (!w.includes('=')) i++; continue; }
    if (verb === 'review' && /^(-a|--approve)$/.test(w)) kind = 'approve';
    else if (verb === 'review' && /^(-r|--request-changes)$/.test(w)) kind = 'request-changes';
    else if (!w.startsWith('-') && selector === null) selector = w;
  }
  const link = (x) => x && x.match(/^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)(?:[/#?].*)?$/);
  const at = link(selector);
  let pr = at ? Number(at[2]) : /^#?\d+$/.test(selector || '') ? Number(selector.replace('#', '')) : null;
  if (at) repo = at[1];
  if (repo !== null && !/^[\w.-]+\/[\w.-]+$/.test(repo)) return null;
  if (verb === 'review' && exitHidden(words.slice(i).join(' ') + tail)) return null;
  let url = null;
  if (kind === 'comment') {
    const said = JSON.stringify(response || '').match(/https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)#issuecomment-\d+/);
    if (!said || (pr !== null && Number(said[2]) !== pr) || (repo && said[1].toLowerCase() !== repo.toLowerCase())) return null;
    pr = Number(said[2]); repo = said[1]; url = said[0];
  }
  if (kind !== 'comment') {
    const said = JSON.stringify(response || '').match(/https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)#pullrequestreview-\d+/);
    if (said && (pr === null || Number(said[2]) === pr) && (!repo || said[1].toLowerCase() === repo.toLowerCase())) { pr = Number(said[2]); repo = said[1]; url = said[0]; }
  }
  if (pr === null) return null;
  const reached = response && response.gitOperation && response.gitOperation.pr, at2 = reached && link(String(reached.url || ''));
  if (!repo && at2 && Number(at2[2]) === pr) repo = at2[1];
  return { pr, repo, kind, url };
}
const GIT_PUSH = /(?:^|[\n;&|(`{])[ \t]*(?:(?:then|do|else|if|while|until|!)[ \t]+)*(?:\w+=\S*[ \t]+)*(?:(?:env|command|time)[ \t]+(?:\w+=\S*[ \t]+)*)?git(?:[ \t]+-[Cc][ \t]+\S+)*[ \t]+push(?=[ \t]|$|[\n;&|)`}])([^\n;&|)`}]*)/g;
const SENT = '(?:[0-9a-f]{7,}\\.\\.\\.?[0-9a-f]{7,}|\\[new (?:branch|reference)\\])';
const MOVED = new RegExp(SENT + ' +\\S+ -> |\\\\t\\S+:\\S+\\\\t' + SENT);
function pushedIn(cmd, response) {
  const said = JSON.stringify(response || '');
  if (/Everything up-to-date/.test(said) && !MOVED.test(said)) return false;
  const r = response && typeof response === 'object' ? response : {};
  if (r.gitOperation && r.gitOperation.push) return true;
  for (const m of blankText(String(cmd)).matchAll(GIT_PUSH)) if (movesBranch(m[1])) return true;
  return false;
}
const PUSH_VALUE_FLAGS = new Set(['--repo', '--receive-pack', '--exec', '-o', '--push-option']);
function movesBranch(args) {
  const words = args.trim().split(/[ \t]+/).filter(Boolean), plain: any[] = [];
  let tags = false;
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (/^(?:--dry-run|-n|--delete|-d|--mirror)$/.test(w)) return false;
    if (w === '--tags') { tags = true; continue; }
    if (PUSH_VALUE_FLAGS.has(w) || /^\d*[<>]+$/.test(w)) { i++; continue; }
    if (w.startsWith('-') || /^\d*[<>]/.test(w)) continue;
    plain.push(w);
  }
  const refspecs = plain.slice(1).map((x) => x.replace(/^\+/, ''));
  if (refspecs.length && refspecs.every((x) => /^:./.test(x))) return false;
  if (tags && !refspecs.length) return false;
  return true;
}
function sessionTitle(file) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const size = fs.fstatSync(fd).size, tail = Math.min(size, TITLE_TAIL);
    const buf = Buffer.alloc(tail);
    const lines = buf.toString('utf8', 0, fs.readSync(fd, buf, 0, tail, size - tail)).split('\n');
    let ai = '', title = '', custom = null;
    for (let i = lines.length - 1; i >= 0; i--) {
      if (lines[i].length > 2000 || !lines[i].includes('-title"')) continue;
      let r;
      try { r = JSON.parse(lines[i]); } catch (e) { continue; }
      if (r.type === 'custom-title' && custom === null) custom = typeof r.customTitle === 'string' ? r.customTitle : '';
      if (r.type === 'custom-title' && r.customTitle) { title = r.customTitle; break; }
      if (r.type === 'ai-title' && r.aiTitle && !ai) ai = r.aiTitle;
    }
    return { title: title || ai, custom };
  } catch (e) { return { title: '', custom: null }; } finally { if (fd !== undefined) fs.closeSync(fd); }
}
function toolInput(tool, ti, cwd) {
  const o: Record<string, any> = {};
  if (tool === 'Skill') { o.skill = cut(ti.skill || ti.command || ti.name, 80); if (FULL && ti.args) o.args = cut(ti.args, 60); }
  if (ti.subagent_type) o.subagent_type = cut(ti.subagent_type, 60);
  if (ti.description) o.description = cut(ti.description, 60);
  const f = ti.file_path || ti.notebook_path || ti.path;
  if (typeof f === 'string' && f) o.file = shortPath(f, cwd);
  if (ti.pattern) o.pattern = cut(ti.pattern, 40);
  if (tool === 'Bash' && ti.command) o.command = FULL ? cut(String(ti.command).split('\n')[0], 80) : firstWords(ti.command);
  if (ti.url) { try { o.host = new URL(ti.url).host; } catch (e) { /* not a URL */ } }
  if (FULL && ti.query) o.query = cut(ti.query, 50);
  return o;
}
function shortPath(f, cwd) {
  let rel = cwd && path.isAbsolute(f) ? path.relative(cwd, f) : f;
  if (rel.startsWith('..')) rel = path.basename(f);
  return rel.length > 48 ? '…' + rel.slice(-47) : rel;
}
function firstWords(cmd) {
  const parts = String(cmd).split(/&&|\|\||;|\||\n/).map((s) => s.trim()).filter(Boolean);
  const main = parts.find((s) => !/^cd\b/.test(s)) || parts[0] || '';
  const words = main.replace(/^(\w+=\S+\s+)+/, '').split(/\s+/).filter((w) => /^[\w@.:/+-]+$/.test(w) && !/[=/]/.test(w.slice(1)));
  return words.slice(0, 2).join(' ').slice(0, 40);
}

function command(o) {
  o = o || {};
  const key = o.key || KEY || 'pick-a-key', url = o.url || RELAY, channel = o.channel || INSTALL_CHANNEL;
  const folder = o.stateDir || '';
  const env = (folder ? 'RELAY_STATE_DIR=${RELAY_STATE_DIR:-' + shellQuote(folder) + '} ' : '') + 'OFFICE_RELAY_KEY=' + shellQuote(key) + (url !== 'http://localhost:8787' ? ' OFFICE_RELAY_URL=' + shellQuote(url) : '') + (channel !== 'office' ? ' OFFICE_CHANNEL=' + shellQuote(channel) : '');
  return env + (TITLES ? '' : ' OFFICE_SHOW_TITLES=0') + ' ' + shellQuote(process.execPath) + ' ' + shellQuote(path.resolve(import.meta.filename));
}
function ownStateDir() {
  const given = process.env.RELAY_STATE_DIR;
  if (!given) return '';
  const dir = path.resolve(given === '~' ? os.homedir() : given.startsWith('~/') ? path.join(os.homedir(), given.slice(2)) : given);
  return real(dir) === real(path.join(os.homedir(), '.office-world')) ? '' : dir;
}
function shellQuote(s) { return /^[\w@%+=:,./-]+$/.test(s) ? s : "'" + String(s).replace(/'/g, "'\\''") + "'"; }
function hookSettings(o?) {
  const hooks: Record<string, any> = {};
  for (const e of EVENTS) {
    const h: Record<string, any> = { type: 'command', command: command(o) };
    if (e === 'SessionEnd') h.timeout = 5; else h.async = true;
    hooks[e] = [e === 'PreToolUse' || e === 'PostToolUse' || e === 'PostToolUseFailure' || e === 'PermissionDenied' ? { matcher: '*', hooks: [h] } : { hooks: [h] }];
  }
  return hooks;
}
function explain() {
  console.error('\nAdd these "hooks" to ~/.claude/settings.json (all projects) or to .claude/settings.json');
  console.error('in one project. If the file already has hooks for an event, add these entries to its list.');
  console.error('Or run: bun relay/office-hook.ts --install');
  if (!KEY) console.error('\nThe key is a placeholder. Run it as: OFFICE_RELAY_KEY=<your relay key> bun relay/office-hook.ts --settings');
  console.error('Sessions you start by hand report to channel ' + INSTALL_CHANNEL + '. Add --channel <name> for another.');
}
function hooksInstalled() {
  try { return fs.readFileSync(SETTINGS, 'utf8').includes(MARK); } catch (e) { return false; }
}
function hookCheckout() {
  const own = real(import.meta.filename), out = { installed: false, match: true, own, from: [] };
  let s;
  try { s = JSON.parse(fs.readFileSync(SETTINGS, 'utf8')); } catch (e) { return out; }
  const found = new Set<any>();
  for (const list of Object.values<any>((s && s.hooks) || {})) {
    for (const m of Array.isArray(list) ? list : []) {
      for (const h of (m && Array.isArray(m.hooks)) ? m.hooks : []) {
        const c = String((h && h.command) || '');
        if (!c.includes(MARK)) continue;
        const q = c.match(/'([^']*office-hook\.[jt]s)'/) || c.match(/"([^"]*office-hook\.[jt]s)"/) || c.match(/(\S*office-hook\.[jt]s)/);
        if (q && path.isAbsolute(q[1])) found.add(real(q[1]));
      }
    }
  }
  out.installed = found.size > 0;
  out.from = [...found].filter((f) => f !== own);
  out.match = !out.from.length;
  return out;
}
function real(f) { try { return fs.realpathSync(f); } catch (e) { return path.resolve(f); } }
function readSettings() {
  if (!fs.existsSync(SETTINGS)) return {};
  try { return JSON.parse(fs.readFileSync(SETTINGS, 'utf8')); } catch (e) {
    console.error(SETTINGS + ' is not valid JSON, so it was not changed: ' + e.message); process.exit(1);
  }
}
function writeSettings(s, verb) {
  fs.mkdirSync(path.dirname(SETTINGS), { recursive: true });
  if (fs.existsSync(SETTINGS)) fs.copyFileSync(SETTINGS, SETTINGS + '.before-office');
  fs.writeFileSync(SETTINGS, JSON.stringify(s, null, 2) + '\n');
  console.log(verb + ' ' + SETTINGS + (fs.existsSync(SETTINGS + '.before-office') ? ' (the old file is ' + path.basename(SETTINGS) + '.before-office)' : ''));
}
function strip(s) {
  let removed = 0;
  for (const e of Object.keys(s.hooks || {})) {
    const list = Array.isArray(s.hooks[e]) ? s.hooks[e] : [];
    s.hooks[e] = list.map((m) => Object.assign({}, m, { hooks: (m.hooks || []).filter((h) => { const ours = String(h.command || '').includes(MARK); if (ours) removed++; return !ours; }) }))
      .filter((m) => m.hooks.length);
    if (!s.hooks[e].length) delete s.hooks[e];
  }
  if (s.hooks && !Object.keys(s.hooks).length) delete s.hooks;
  return removed;
}
function dropStaleHooks() {
  let s;
  try { s = JSON.parse(fs.readFileSync(SETTINGS, 'utf8')); } catch (e) { return 0; }
  let removed = 0;
  const gone = (h) => {
    const m = String((h && h.command) || '').match(/(\/[^\s'"]*office-hook\.js)/);
    return !!m && !fs.existsSync(m[1]);
  };
  for (const e of Object.keys((s && s.hooks) || {})) {
    if (!Array.isArray(s.hooks[e])) continue;
    s.hooks[e] = s.hooks[e].map((m) => Object.assign({}, m, { hooks: (Array.isArray(m && m.hooks) ? m.hooks : []).filter((h) => { const stale = gone(h); if (stale) removed++; return !stale; }) }))
      .filter((m) => m.hooks.length);
    if (!s.hooks[e].length) delete s.hooks[e];
  }
  if (!removed) return 0;
  if (!Object.keys(s.hooks).length) delete s.hooks;
  writeSettings(s, 'Took ' + removed + ' hooks for a missing office-hook.js out of');
  return removed;
}
function install() {
  if (!KEY) { console.error('Set the relay key first: OFFICE_RELAY_KEY=<your relay key> bun relay/office-hook.ts --install'); process.exit(1); }
  const s = readSettings();
  strip(s);
  s.hooks = s.hooks || {};
  const ours = hookSettings({ stateDir: ownStateDir() });
  for (const e of EVENTS) s.hooks[e] = (s.hooks[e] || []).concat(ours[e]);
  writeSettings(s, 'Added the room hooks to');
  console.log('New Claude Code sessions send their events to ' + RELAY + ', channel ' + INSTALL_CHANNEL + '.');
  console.log('To pick another channel, run it again with --channel <name>' + (process.env.npm_lifecycle_event ? ' (bun run office:hooks -- --channel <name>)' : '') + '.');
}
function uninstall() {
  const s = readSettings();
  const n = strip(s);
  if (!n) { console.log('No room hooks found in ' + SETTINGS + '.'); return; }
  writeSettings(s, 'Took ' + n + ' room hooks out of');
}
