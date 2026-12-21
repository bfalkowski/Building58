// Did a session's turn end? Read from what the session left, not from its hooks, for a session whose Stop hook
// never reached the relay (relay/mechanic-plan.ts, row silent-ended).
//
//   transcriptEnded(file)  the last entries of its transcript (a .jsonl file) show the turn ended: a system
//                          entry of subtype turn_duration or stop_hook_summary comes after the last user prompt.
//                          A tool result or a meta entry is not a prompt. False for a file it cannot read,
//                          and for a turn still going (no end entry after the last prompt).
//   screenIdle(screen)     the screen as the session's rows read it (t.shown with no spaces, relay/screen.ts; not
//                          t.tail, whose latin1 text cannot match ❯) shows Claude Code's
//                          idle prompt, a ❯ box, and neither its interrupt hint nor a menu.
//   endedOf(file, screen)  either.
import fs from 'node:fs';

const TAIL_BYTES = 262144;
const ENDS = ['turn_duration', 'stop_hook_summary'];
const BUSY = /esctointerrupt|Entertoconfirm|Esctocancel|❯\d+\./;

function lastLines(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const size = fs.fstatSync(fd).size, from = Math.max(0, size - TAIL_BYTES), buf = Buffer.alloc(size - from);
    fs.readSync(fd, buf, 0, buf.length, from);
    const lines = buf.toString('utf8').split('\n');
    return (from > 0 ? lines.slice(1) : lines).filter(Boolean);
  } finally { fs.closeSync(fd); }
}
function isPrompt(e) {
  if (e.type !== 'user' || e.isMeta || e.isSidechain) return false;
  const c = e.message && e.message.content;
  return typeof c === 'string' ? c.trim() !== '' : Array.isArray(c) && c.some((x) => x && x.type === 'text');
}
function transcriptEnded(file) {
  if (!file) return false;
  let lines;
  try { lines = lastLines(file); } catch (e) { return false; }
  let ended = false;
  for (const line of lines) {
    let e;
    try { e = JSON.parse(line); } catch (err) { continue; }
    if (!e || typeof e !== 'object') continue;
    if (isPrompt(e)) ended = false;
    else if (e.type === 'system' && ENDS.includes(e.subtype)) ended = true;
  }
  return ended;
}
const screenIdle = (screen) => typeof screen === 'string' && screen.includes('❯') && !BUSY.test(screen);
const endedOf = (file, screen) => transcriptEnded(file) || screenIdle(screen);

export { transcriptEnded, screenIdle, endedOf };
