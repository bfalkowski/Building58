// The seats of a round of a game (relay/games.ts): where their folders live, and what their hooks may
// tell the room. One place for both, since relay/games.ts, relay/sessions.ts, relay/server.ts and
// relay/office-hook.ts all need them.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import path from 'path';

const dir = () => path.join(require('./state.ts').dir(), 'seats');

const WORDS = ['prompt', 'title', 'customTitle', 'message', 'tool_input', 'huddle_id', 'huddle_answer', 'pr_url', 'on_main', 'cwd'];
const IDLE = /waiting for your input|idle/i;

function quiet(event) {
  const out = Object.assign({}, event);
  if (out.hook_event_name === 'Notification' && IDLE.test(String(out.message || '')) && !IDLE.test(String(out.notification_type || ''))) out.notification_type = 'idle_prompt';
  for (const k of WORDS) delete out[k];
  return out;
}

export { dir, quiet, WORDS };
