// The seats of a round of a game (relay/games.ts): where their folders live, and what their hooks may
// tell the room. One place for both, since relay/games.ts, relay/sessions.ts, relay/server.ts and
// relay/office-hook.ts all need them.
import path from 'path';
import * as stateModule from './state.ts';

const dir = () => path.join(stateModule.dir(), 'seats');

const WORDS = ['prompt', 'title', 'customTitle', 'message', 'tool_input', 'huddle_id', 'huddle_answer', 'pr_url', 'on_main', 'last_said', 'cwd'];
const IDLE = /waiting for your input|idle/i;

function quiet(event) {
  const out = Object.assign({}, event);
  if (out.hook_event_name === 'Notification' && IDLE.test(String(out.message || '')) && !IDLE.test(String(out.notification_type || ''))) out.notification_type = 'idle_prompt';
  for (const k of WORDS) delete out[k];
  return out;
}

export { dir, quiet, WORDS };
