// Is a session spinning? Plain, so the tests run it on its own. relay/spin-watch.ts feeds it each hook event of a
// session and raises the stuck kind spinning (relay/stuck.ts, owned by the Lead) when it says so.
//
//   noteCall(calls, ev) -> the last KEEP calls, with this one added. Only PostToolUse and PostToolUseFailure that carry
//     input_hash count. A call is { tool, input, result, failed }: the tool's name, the hook's hash of its whole input,
//     the hook's hash of its result or error (relay/office-hook.ts), and whether the event was PostToolUseFailure.
//     No text of a command or a result ever reaches the relay, only those hashes.
//   spinOf(calls) -> null, or { why: 'failed' | 'same-result', tool }
//     failed       the last FAILS (3) calls are the same tool with the same input and all failed
//     same-result  the last SAME (4) calls are the same tool with the same input and the same result
//     A different call, or a different input to the same tool, ends the stretch, so the count starts again.
//   keyOf(ev) -> the list a call belongs to: a subagent's calls (agent_id set) count on their own, not mixed with the
//     session's. The session's own key is ''.
//   wordsOf(spin) -> one line for the stuck item
//
// Nothing here stops a session. The stuck item ends when the session makes a different call or its turn ends.
const FAILS = 3, SAME = 4, KEEP = 4;

const same = (a, b) => a.tool === b.tool && a.input === b.input;

function noteCall(calls, ev) {
  if (!ev || (ev.hook_event_name !== 'PostToolUse' && ev.hook_event_name !== 'PostToolUseFailure')) return calls;
  if (typeof ev.input_hash !== 'string' || !ev.input_hash || !ev.tool_name) return calls;
  const call = { tool: String(ev.tool_name), input: ev.input_hash, result: typeof ev.result_hash === 'string' ? ev.result_hash : '', failed: ev.hook_event_name === 'PostToolUseFailure' };
  return [...calls, call].slice(-KEEP);
}

function spinOf(calls) {
  const last = calls[calls.length - 1];
  if (!last) return null;
  const tail = (n) => (calls.length >= n ? calls.slice(-n) : null);
  const fails = tail(FAILS);
  if (fails && fails.every((c) => c.failed && same(c, last))) return { why: 'failed', tool: last.tool };
  const results = tail(SAME);
  if (results && results.every((c) => same(c, last) && c.result && c.result === last.result)) return { why: 'same-result', tool: last.tool };
  return null;
}

const keyOf = (ev) => (ev && ev.agent_id ? String(ev.agent_id) : '');

function wordsOf(spin) {
  return spin.why === 'failed'
    ? 'it ran the same ' + spin.tool + ' call ' + FAILS + ' times in a row and it failed each time.'
    : 'it ran the same ' + spin.tool + ' call ' + SAME + ' times in a row and got the same result each time.';
}

export { noteCall, spinOf, keyOf, wordsOf, FAILS, SAME, KEEP };
