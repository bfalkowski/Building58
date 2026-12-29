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
// A session's subagents have their own transcripts in <session id>/subagents/agent-*.jsonl (Claude Code names that path as
// agent_transcript_path on SubagentStop). Their requests count in tokens, usd and byModel under this session, each with its
// own model, and not in steps or turns. subagentBytes is their total size, so a sampler can see one grow after the session's own transcript stopped. byModel holds each model's tokens by kind (shared/prices.js), for pricing at read time.
// turns counts the seat's prompts, the brief included, and not a tool result.
import fs from 'fs';
import os from 'os';
import path from 'path';
import * as seatBoundary from './seat-boundary.ts';
import * as skillSteps from './skill-steps.ts';
import * as traceModes from './trace-modes.ts';
import * as prices from './prices.ts';

const { PRICES, priceOf, costOf } = prices;

const STEP = { brief: 4000, prompt: 2000, says: 4000, runs: 1000, result: 1500 };
const MAX_NAMES = 30;
const SKILL_NAME = /^[\w.:-]{1,100}$/;
const MAX_STEPS = 400, MAX_CHARS = 200000, MAX_FIRST = 40000;
const REMINDER = /<system-reminder>[\s\S]*?(<\/system-reminder>|$)/g;
const PASTED = /<\/?pasted_content[^>]*>/g;
const clean = (s) => String(s || '').replace(REMINDER, '').replace(PASTED, '').trim();
const cut = (s, n) => (s.length > n ? s.slice(0, n) + ' … (' + (s.length - n) + ' more characters)' : s);

function fileOf(cwd, sessionId, configDir?) {
  if (!cwd || !/^[0-9a-f-]{8,}$/i.test(String(sessionId || ''))) return null;
  return path.join(configDir || path.join(os.homedir(), '.claude'), 'projects', seatBoundary.projectFolder(cwd), sessionId + '.jsonl');
}

function addSubagents(file, usageByMessage) {
  const dir = path.join(file.replace(/\.jsonl$/, ''), 'subagents');
  let names;
  try { names = fs.readdirSync(dir).filter((n) => /^agent-[\w.-]+\.jsonl$/.test(n)).sort(); } catch (e) { return 0; }
  for (const name of names) {
    let text;
    try { text = fs.readFileSync(path.join(dir, name), 'utf8'); } catch (e) { continue; }
    for (const line of text.split('\n')) {
      let e;
      try { e = JSON.parse(line); } catch (err) { continue; }
      const m = e && e.type === 'assistant' && e.message;
      if (m && m.usage && m.model && m.model !== '<synthetic>') usageByMessage.set(name + ':' + (m.id || e.uuid || usageByMessage.size), [m.model, m.usage]);
    }
  }
  return names.length;
}

function subagentBytes(file) {
  const dir = path.join(file.replace(/\.jsonl$/, ''), 'subagents');
  let total = 0;
  try { for (const name of fs.readdirSync(dir)) if (/^agent-[\w.-]+\.jsonl$/.test(name)) total += fs.statSync(path.join(dir, name)).size; } catch (e) { return total; }
  return total;
}

function read(file, opts?) {
  const withSteps = !(opts && opts.steps === false), withCalls = !!(opts && opts.calls);
  const out: Record<string, any> = { found: false, steps: [], truncated: false, worked: false, skills: 0, typed: null, names: {}, events: [], first: '', tokens: { input: 0, cacheWrite: 0, cacheRead: 0, output: 0 }, usd: 0, unpriced: [], turns: 0, byModel: {}, subagents: 0 };
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) { return out; }
  out.found = true;
  const usageByMessage = new Map();
  const trace = opts && opts.trace ? traceModes.collector(clean) : null;
  let chars = 0, briefed = false;
  const ranShort = new Set(), viaFile = new Set();
  const named = (...list: any[]) => {
    for (const name of list) {
      const key = name && skillSteps.short(name);
      if (!key || ranShort.has(key) || Object.keys(out.names).length >= MAX_NAMES) continue;
      ranShort.add(key);
      viaFile.add(key);
      out.skills++;
      skillSteps.bump(out.names, name, 1);
    }
  };
  const add = (kind, s, more?) => {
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
        else { out.turns++; if (!briefed) out.typed = skillSteps.typedOf(s); if (withCalls && !briefed) out.first = s.slice(0, MAX_FIRST); if (withCalls && briefed) { const asked = skillSteps.typedOf(s); if (asked) out.events.push({ k: 'skill', name: asked.slice(0, 100) }); }
          add(briefed ? 'prompt' : 'brief', s); briefed = true; }
      } else if (p.type === 'tool_use') {
        if (p.name === 'Skill') {
          out.skills++;
          const name = p.input && typeof p.input.skill === 'string' && SKILL_NAME.test(p.input.skill) ? p.input.skill : '';
          if (name && viaFile.delete(skillSteps.short(name))) out.skills--;
          else if (name && (Object.hasOwn(out.names, name) || Object.keys(out.names).length < MAX_NAMES)) skillSteps.bump(out.names, name, 1);
          if (name) ranShort.add(skillSteps.short(name));
        } else if (p.name === 'Read') named(skillSteps.skillOfPath(p.input && p.input.file_path));
        else if (p.name === 'Bash' && p.input) named(...skillSteps.runLine(p.input.command));
        if (withCalls) out.events.push(...skillSteps.classify(p.name, p.input, opts && opts.cwd));
        const input = p.input || {};
        const s = typeof input.command === 'string' ? input.command : JSON.stringify(input);
        add('runs', s, { tool: String(p.name || 'tool') });
      } else if (p.type === 'tool_result') {
        const raw = typeof p.content === 'string' ? p.content : Array.isArray(p.content) ? p.content.map((c) => (c && c.type === 'text' ? c.text : '')).join('\n') : '';
        add('result', clean(raw) || '(nothing)', p.is_error ? { error: true } : undefined);
      }
    }
  }
  out.subagents = addSubagents(file, usageByMessage);
  const unpriced = new Set();
  for (const [model, u] of usageByMessage.values()) {
    prices.addUsage(out.byModel, model, u);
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

export { read, fileOf, subagentBytes, costOf, priceOf, clean, PRICES };
