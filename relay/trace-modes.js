// Failure modes in a Dev's transcript (1095), counted with plain patterns. relay/seat-steps.js feeds this each
// line of the transcript it already reads, so a transcript is read once. Only counts leave this file: no prompt,
// no command and no error text. The counts, and how each is told, are in docs/manual/how-it-works.html#metrics-traces.
//
//   collector(clean) -> { feed(entry), result() }, the counts of the lines fed in, as { <key>: number }
//   KEYS: each count's key and its label on the Metrics page
'use strict';

const KEYS = {
  npmInstalls: 'npm ci or npm install calls',
  packageNotFound: 'Package not found errors',
  noActionPrompts: 'Prompts that need no action and got a reply with no tool call',
  joinedPrompts: 'Prompts holding two relay messages',
  blockedSleep: 'Blocked sleep',
  monitorNoSchema: 'Monitor called without its schema',
  wrongToolName: 'Wrong tool name',
  ticketNoPriority: 'ticket.js refused: no --priority',
  ticketLongTitle: 'ticket.js refused: title over the limit'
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

function textOf(content) {
  if (typeof content === 'string') return content;
  return Array.isArray(content) ? content.map((c) => (c && c.type === 'text' ? c.text : '')).join('\n') : '';
}

function collector(clean) {
  const counts = Object.fromEntries(Object.keys(KEYS).map((k) => [k, 0]));
  const pending = new Map();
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
        const command = p.input && typeof p.input.command === 'string' ? p.input.command : '';
        pending.set(p.id, { name: p.name, ticket: p.name === 'Bash' && command.includes('ticket.js') });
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

module.exports = { collector, KEYS };
