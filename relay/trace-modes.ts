// Failure modes in a Dev's transcript (1095), counted with plain patterns. relay/seat-steps.ts feeds this each
// line of the transcript it already reads, so a transcript is read once. Only counts leave this file: no prompt,
// no command and no error text.
//
//   collector(clean) -> { feed(entry), result() }, the counts of the lines fed in, as { <key>: number }
//   KEYS: each count's key and its label on the Metrics page
//   spins(signatures) -> true when the last WINDOW (10) signatures repeat a pattern of 1 to 3 calls from start to end
//   A signature is the tool's name and a hash of its input. spinning counts each stretch of tool calls whose last 10
//   repeat like that once, not each call in it. Nothing stops the session.

import { createHash } from 'node:crypto';

const WINDOW = 10, LONGEST = 3;

const KEYS = {
  npmInstalls: 'npm ci or npm install calls',
  packageNotFound: 'Package not found errors',
  noActionPrompts: 'Prompts that need no action and got a reply with no tool call',
  joinedPrompts: 'Prompts holding two relay messages',
  blockedSleep: 'Blocked sleep',
  monitorNoSchema: 'Monitor called without its schema',
  wrongToolName: 'Wrong tool name',
  ticketNoPriority: 'ticket.ts refused: no --priority',
  ticketLongTitle: 'ticket.ts refused: title over the limit',
  spinning: 'Last 10 tool calls repeat a pattern of 1 to 3 calls'
};

const NPM = /(^|[;&|(\n]\s*)npm\s+(ci|install|i)\b/;
const NOT_FOUND = /Cannot find module|MODULE_NOT_FOUND|ERR_MODULE_NOT_FOUND/;
const NO_ACTION = /You need not do anything now/;
const OPENINGS = /A review of your PR https:\/\/|There is news on your pull request|The pipeline failed on https:\/\/|Your PR https:\/\/|The check "|Main now has the fix for the|Your task has no PR yet\.|From the relay \(/g;
const STARTS_WITH_OPENING = new RegExp('^(?:' + OPENINGS.source + ')');
const SLEEP = /^Blocked: sleep /;
const MONITOR = /InputValidationError: Monitor failed/;
const WRONG_TOOL = /No such tool available/;
const NO_PRIORITY = /A Dev gives a priority/;
const LONG_TITLE = /Keep the title to \d+ characters/;

function signature(name, input) {
  return name + ':' + createHash('sha1').update(JSON.stringify(input === undefined ? null : input)).digest('hex').slice(0, 12);
}

function spins(signatures) {
  if (signatures.length < WINDOW) return false;
  const last = signatures.slice(-WINDOW);
  for (let size = 1; size <= LONGEST; size++) if (last.every((s, i) => i < size || s === last[i - size])) return true;
  return false;
}

function textOf(content) {
  if (typeof content === 'string') return content;
  return Array.isArray(content) ? content.map((c) => (c && c.type === 'text' ? c.text : '')).join('\n') : '';
}

function collector(clean) {
  const counts = Object.fromEntries(Object.keys(KEYS).map((k) => [k, 0]));
  const pending = new Map(), recent = [];
  let spun = false;
  let turn = null, prompts = 0;
  const closeTurn = () => { if (turn && turn.noAction && !turn.tools) counts.noActionPrompts++; turn = null; };

  function prompt(text) {
    closeTurn();
    const first = prompts++ === 0;
    turn = { noAction: !first && NO_ACTION.test(text), tools: 0 };
    if (!first && STARTS_WITH_OPENING.test(text) && (text.match(OPENINGS) || []).length >= 2) counts.joinedPrompts++;
  }
  function result(part) {
    const call = pending.get(part.tool_use_id);
    pending.delete(part.tool_use_id);
    const text = textOf(part.content);
    if (call && call.name === 'Bash' && NOT_FOUND.test(text)) counts.packageNotFound++;
    if (call && call.ticket) {
      if (NO_PRIORITY.test(text)) counts.ticketNoPriority++;
      if (LONG_TITLE.test(text)) counts.ticketLongTitle++;
    }
    if (!part.is_error || !/<tool_use_error>/.test(text)) return;
    const body = text.replace(/^[\s\S]*?<tool_use_error>/, '').trim();
    if (SLEEP.test(body)) counts.blockedSleep++;
    else if (MONITOR.test(body)) counts.monitorNoSchema++;
    else if (WRONG_TOOL.test(body)) counts.wrongToolName++;
  }
  function feed(e) {
    const m = e && e.message;
    if (!m || e.isSidechain || e.isMeta || (e.type !== 'user' && e.type !== 'assistant')) return;
    const parts = typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : Array.isArray(m.content) ? m.content : [];
    if (e.type === 'assistant') {
      for (const p of parts) {
        if (!p || p.type !== 'tool_use') continue;
        if (turn) turn.tools++;
        recent.push(signature(p.name, p.input));
        if (recent.length > WINDOW) recent.shift();
        const now = spins(recent);
        if (now && !spun) counts.spinning++;
        spun = now;
        const command = p.input && typeof p.input.command === 'string' ? p.input.command : '';
        pending.set(p.id, { name: p.name, ticket: p.name === 'Bash' && /ticket\.[jt]s/.test(command) });
        if (p.name === 'Bash' && NPM.test(command)) counts.npmInstalls++;
      }
      return;
    }
    for (const p of parts) if (p && p.type === 'tool_result') result(p);
    const said = parts.filter((p) => p && p.type === 'text').map((p) => clean(p.text)).filter(Boolean).join('\n');
    if (said) prompt(said);
  }
  return { feed, result: () => { closeTurn(); return Object.assign({}, counts); } };
}

export { collector, spins, signature, KEYS };
