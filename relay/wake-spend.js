// What woke the Lead and the PM, and what each wake cost (1065).
// Claude Code's transcript of a session holds each prompt and each model step. A turn is one prompt and the
// steps after it, up to the next prompt. This file puts each step under the group of the prompt that started
// its turn, from how the prompt starts (docs/manual/how-it-works.html, "What wakes the Lead and the PM").
// It keeps counts, tokens and dollars only, never a prompt's text. The dollars come from the price table in
// relay/seat-steps.js. A step's context is its input, cache write and cache read tokens.
'use strict';
const fs = require('fs');
const seatSteps = require('./seat-steps.js');

const STARTS = [
  [/^PM check from the relay/, 'pm-check'],
  [/^PM sort from the relay/, 'pm-sort'],
  [/^From the relay \(the heartbeat/, 'heartbeat'],
  [/^The room chat board has new posts that mention you/, 'chat'],
  [/^(Huddle report from the room|PR \d+ |The (automatic )?review of PR |This session is being continued|You are the Lead of this room)/, 'other']
];
const STUCK = /^From the relay \(something new is stuck\)/;
const FIRST_KIND = /^- ([a-z][a-z-]*) \(/m;

function groupOf(text, first) {
  const s = String(text || '').trim();
  if (STUCK.test(s)) { const k = FIRST_KIND.exec(s); return { group: 'stuck', kind: k ? k[1] : 'other' }; }
  for (const [re, group] of STARTS) if (re.test(s)) return { group };
  return { group: first ? 'other' : 'person' };
}

function median(list) {
  if (!list.length) return 0;
  const s = [...list].sort((a, b) => a - b), m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
}

function read(file) {
  const out = { found: false, groups: [], steps: 0, context: { median: 0, max: 0 }, compactions: 0 };
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) { return out; }
  out.found = true;
  const rows = new Map(), seen = new Map();
  let current = null, prompts = 0, afterCompact = false;
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    let e;
    try { e = JSON.parse(line); } catch (err) { continue; }
    if (!e || e.isSidechain) continue;
    if (e.type === 'system' && e.subtype === 'compact_boundary') { out.compactions++; afterCompact = true; continue; }
    const m = e.message;
    if (!m || e.isMeta) continue;
    if (e.type === 'user') {
      const parts = typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : Array.isArray(m.content) ? m.content : [];
      const said = parts.filter((p) => p && p.type === 'text').map((p) => seatSteps.clean(p.text)).filter(Boolean).join('\n');
      if (!said) continue;
      const g = e.isCompactSummary ? { group: 'other' } : groupOf(said, prompts === 0 || afterCompact);
      prompts++; afterCompact = false;
      current = { group: g.group, kind: g.kind || null, counted: false };
    } else if (e.type === 'assistant' && m.usage && m.model && m.model !== '<synthetic>') {
      const mine = current || (current = { group: 'other', kind: null, counted: false });
      const id = m.id || e.uuid || 'n' + seen.size;
      const was = seen.get(id);
      seen.set(id, { turn: was ? was.turn : mine, model: m.model, usage: m.usage });
    }
  }
  const contexts = [];
  for (const { turn, model, usage } of seen.values()) {
    const key = turn.group + ':' + (turn.kind || '');
    let r = rows.get(key);
    if (!r) { r = { group: turn.group, kind: turn.kind, turns: 0, steps: 0, input: 0, cacheRead: 0, cacheWrite: 0, output: 0, usd: 0 }; rows.set(key, r); }
    if (!turn.counted) { turn.counted = true; r.turns++; }
    r.steps++;
    const input = Number(usage.input_tokens) || 0, read = Number(usage.cache_read_input_tokens) || 0, write = Number(usage.cache_creation_input_tokens) || 0;
    r.input += input; r.cacheRead += read; r.cacheWrite += write; r.output += Number(usage.output_tokens) || 0;
    r.usd += seatSteps.costOf(model, usage) || 0;
    contexts.push(input + read + write);
  }
  out.groups = [...rows.values()].sort((a, b) => b.cacheRead - a.cacheRead);
  out.steps = contexts.length;
  out.context = { median: median(contexts), max: contexts.reduce((a, c) => Math.max(a, c), 0) };
  return out;
}

module.exports = { read, groupOf };
