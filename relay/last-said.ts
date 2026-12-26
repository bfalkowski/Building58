// What a Dev last said, read from the tail of its session transcript (never from a hook, which sends only
// a held commit, relay/test/nudge-on-main.test.ts). lastSaid(file, cut) is the text of its last assistant
// message, on one line and cut to a limit, or '' when the file is missing or holds none. Autopilot quotes it
// in the hand-over note of a task with no PR, so the person sees why the Dev stopped.
import fs from 'fs';
import { oneLine } from './clean.ts';

const TAIL_BYTES = 262144;

function textOf(line) {
  try {
    const e = JSON.parse(line);
    if (e.type !== 'assistant' || e.isSidechain || !e.message || !Array.isArray(e.message.content)) return '';
    return e.message.content.filter((b) => b && b.type === 'text').map((b) => b.text).join(' ');
  } catch (err) { return ''; }
}
function lastSaid(file, cut) {
  if (!file) return '';
  try {
    const fd = fs.openSync(file, 'r');
    try {
      const size = fs.fstatSync(fd).size, from = Math.max(0, size - TAIL_BYTES), buf = Buffer.alloc(size - from);
      fs.readSync(fd, buf, 0, buf.length, from);
      const lines = buf.toString('utf8').split('\n').filter(Boolean);
      for (let i = lines.length - 1; i >= 0; i--) { const t = oneLine(textOf(lines[i]), cut); if (t) return t; }
      return '';
    } finally { fs.closeSync(fd); }
  } catch (e) { return ''; }
}
export { lastSaid };
