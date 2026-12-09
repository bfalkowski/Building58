// What a seat did and what it cost, read from Claude Code's own transcript of its session.
// Claude Code keeps each session's transcript in <its config folder>/projects/<the folder, each sign a dash>/<id>.jsonl.
// A seat's folder goes when its round ends, but that file stays, so the relay can read it later too.
// The relay reads the file when the room page asks, and keeps no copy and logs none of it.
//
// A step is one of: brief (the seat's first prompt), prompt (any later one), says (the seat's own words),
// runs (a tool it called) and result (what came back). Claude Code adds its own notes to a session's
// prompts and tool results in <system-reminder> blocks, with the person's own rules and account. Those are
// dropped, so a step holds only what the seat was told by the round and what it did. With { trace: true } the
// same pass also counts a Dev's failure modes (relay/trace-modes.ts), so a transcript is read once.
// The names and skills it returns count a skill once per session (by its name after the last colon) when the seat
// called it with the Skill tool, read its SKILL.md, or named it on a 'Skills run:' line of its own words or a command.
// turns counts the seat's prompts, the brief included, and not a tool result.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const seatBoundary = require('./seat-boundary.js');
const skillSteps = require('./skill-steps.ts');
const traceModes = require('./trace-modes.ts');

const PRICES = [
  { model: 'claude-fable-5-1', input: 10, output: 50, cacheRead: 0.25 },
  { model: 'claude-mythos-5-1', input: 10, output: 50, cacheRead: 0.25 },
  { model: 'claude-fable-5', input: 10, output: 50, cacheRead: 1 },
  { model: 'claude-mythos-5', input: 10, output: 50, cacheRead: 1 },
  { model: 'claude-opus-5-5', input: 4, output: 20, cacheRead: 0.2 },
  { model: 'claude-opus-5', input: 5, output: 25, cacheRead: 0.5 },
  { model: 'claude-sonnet-5-5', input: 2, output: 10, cacheRead: 0.2 },
  { model: 'claude-haiku-5-5', input: 0.1, output: 0.5, cacheRead: 0.01, over: { tokens: 100000, input: 0.5, output: 2.5, cacheRead: 0.05 } },
];
function priceOf(model) {
  const id = String(model || '').toLowerCase();
  let best = null;
  for (const p of PRICES) if ((id === p.model || id.startsWith(p.model + '-') || id.startsWith(p.model + '[')) && (!best || p.model.length > best.model.length)) best = p;
  return best;
}
function costOf(model, u) {
  const p = priceOf(model);
  if (!p) return null;
  const write5 = u.cache_creation ? Number(u.cache_creation.ephemeral_5m_input_tokens) || 0 : Number(u.cache_creation_input_tokens) || 0;
  const write1h = u.cache_creation ? Number(u.cache_creation.ephemeral_1h_input_tokens) || 0 : 0;
  const input = Number(u.input_tokens) || 0, read = Number(u.cache_read_input_tokens) || 0, out = Number(u.output_tokens) || 0;
  const r = p.over && input + read + write5 + write1h > p.over.tokens ? p.over : p;
  return (input * r.input + write5 * r.input * 1.25 + write1h * r.input * 2 + read * r.cacheRead + out * r.output) / 1e6;
}

const STEP = { brief: 4000, prompt: 2000, says: 4000, runs: 1000, result: 1500 };
const MAX_NAMES = 30;
const SKILL_NAME = /^[\w.:-]{1,100}$/;
const MAX_STEPS = 400, MAX_CHARS = 200000, MAX_FIRST = 40000;
const REMINDER = /<system-reminder>[\s\S]*?(<\/system-reminder>|$)/g;
const PASTED = /<\/?pasted_content[^>]*>/g;
const clean = (s) => String(s || '').replace(REMINDER, '').replace(PASTED, '').trim();
const cut = (s, n) => (s.length > n ? s.slice(0, n) + ' … (' + (s.length - n) + ' more characters)' : s);

function fileOf(cwd, sessionId, configDir) {
  if (!cwd || !/^[0-9a-f-]{8,}$/i.test(String(sessionId || ''))) return null;
  return path.join(configDir || path.join(os.homedir(), '.claude'), 'projects', seatBoundary.projectFolder(cwd), sessionId + '.jsonl');
}

function read(file, opts) {
  const withSteps = !(opts && opts.steps === false), withCalls = !!(opts && opts.calls);
  const out = { found: false, steps: [], truncated: false, worked: false, skills: 0, names: {}, events: [], first: '', tokens: { input: 0, cacheWrite: 0, cacheRead: 0, output: 0 }, usd: 0, unpriced: [], turns: 0 };
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) { return out; }
  out.found = true;
  const usageByMessage = new Map();
  const trace = opts && opts.trace ? traceModes.collector(clean) : null;
  let chars = 0, briefed = false;
  const ranShort = new Set(), viaFile = new Set();
  const named = (...list) => {
    for (const name of list) {
      const key = name && skillSteps.short(name);
      if (!key || ranShort.has(key) || Object.keys(out.names).length >= MAX_NAMES) continue;
      ranShort.add(key);
      viaFile.add(key);
      out.skills++;
      skillSteps.bump(out.names, name, 1);
    }
  };
  const add = (kind, s, more) => {
    if (!withSteps) return;
    if (out.steps.length >= MAX_STEPS || chars >= MAX_CHARS) { out.truncated = true; return; }
    const t = cut(s, STEP[kind]);
    chars += t.length;
    out.steps.push(Object.assign({ kind, text: t }, more || {}));
  };
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    let e;
    try { e = JSON.parse(line); } catch (err) { continue; }
    const m = e && e.message;
    if (!m || (e.type !== 'user' && e.type !== 'assistant') || e.isMeta) continue;
    if (trace) trace.feed(e);
    if (e.type === 'assistant') {
      out.worked = true;
      if (m.usage && m.model && m.model !== '<synthetic>') usageByMessage.set(m.id || e.uuid || usageByMessage.size, [m.model, m.usage]);
    }
    const parts = typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : Array.isArray(m.content) ? m.content : [];
    for (const p of parts) {
      if (!p || typeof p !== 'object') continue;
      if (p.type === 'text') {
        const s = clean(p.text);
        if (!s) continue;
        if (e.type === 'assistant') { named(...skillSteps.runLine(s)); add('says', s); }
        else { out.turns++; if (withCalls && !briefed) out.first = s.slice(0, MAX_FIRST); add(briefed ? 'prompt' : 'brief', s); briefed = true; }
      } else if (p.type === 'tool_use') {
        if (p.name === 'Skill') {
          out.skills++;
          const name = p.input && typeof p.input.skill === 'string' && SKILL_NAME.test(p.input.skill) ? p.input.skill : '';
          if (name && viaFile.delete(skillSteps.short(name))) out.skills--;
          else if (name && (Object.hasOwn(out.names, name) || Object.keys(out.names).length < MAX_NAMES)) skillSteps.bump(out.names, name, 1);
          if (name) ranShort.add(skillSteps.short(name));
        } else if (p.name === 'Read') named(skillSteps.skillOfPath(p.input && p.input.file_path));
        else if (p.name === 'Bash' && p.input) named(...skillSteps.runLine(p.input.command));
        const event = withCalls && skillSteps.classify(p.name, p.input, opts && opts.cwd);
        if (event) out.events.push(event);
        const input = p.input || {};
        const s = typeof input.command === 'string' ? input.command : JSON.stringify(input);
        add('runs', s, { tool: String(p.name || 'tool') });
      } else if (p.type === 'tool_result') {
        const raw = typeof p.content === 'string' ? p.content : Array.isArray(p.content) ? p.content.map((c) => (c && c.type === 'text' ? c.text : '')).join('\n') : '';
        add('result', clean(raw) || '(nothing)', p.is_error ? { error: true } : undefined);
      }
    }
  }
  const unpriced = new Set();
  for (const [model, u] of usageByMessage.values()) {
    out.tokens.input += Number(u.input_tokens) || 0;
    out.tokens.cacheWrite += Number(u.cache_creation_input_tokens) || 0;
    out.tokens.cacheRead += Number(u.cache_read_input_tokens) || 0;
    out.tokens.output += Number(u.output_tokens) || 0;
    const c = costOf(model, u);
    if (c === null) unpriced.add(model); else out.usd += c;
  }
  out.unpriced = [...unpriced];
  if (trace) out.trace = trace.result();
  out.models = [...new Set([...usageByMessage.values()].map(([model]) => model))];
  return out;
}

module.exports = { read, fileOf, costOf, priceOf, clean, PRICES };
