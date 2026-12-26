// The ntfy notice: one message to the person's phone when the room pauses and one when it resumes, so they hear of it
// wherever they are. Settings in .env, read each time and never printed or logged (the token and the topic can be secrets):
//
//   NTFY_URL    the ntfy server, default https://ntfy.sh
//   NTFY_TOPIC  the topic. With it unset or empty nothing is sent.
//   NTFY_TOKEN  optional, sent as Authorization: Bearer
//
//   paused(p)        after a pause starts: title "Building58 paused", priority high (4), tag stop_sign
//   resumed(p, by)   after a resume: title "Building58 resumed", priority default (3), tag white_check_mark
//   test()           one test message, for the Settings button; resolves { ok, message }
//   configured(env)  true when a topic is set
//
// The message is one line: who paused or resumed and why (the manager's reason, the usage limit, the person). It holds no key, link, code
// or file content. The post goes through alert.deliver (relay/alert.ts), so a failure is logged by host name only. A failed send is tried
// once more after RETRY_MS and never blocks the pause. The host must be on the egress list (relay/egress-hosts.json).
//
// How it relates to RELAY_ALERT_URL: that one is a webhook for the sign-in pause and the Needs you push. A sign-in pause sends only
// that alert when RELAY_ALERT_URL is set, so one sign-in failure is never two messages. The other pauses and every resume go only here.
// NTFY_* and RELAY_ALERT_URL may name the same ntfy topic. All four are in the variables a session does not get (relay/session-env.ts).
import { oneLine } from './clean.ts';
import { deliver } from './alert.ts';

const RETRY_MS = 2000;

const topicOf = (env) => String((env || process.env).NTFY_TOPIC || '').trim();
const configured = (env?) => !!topicOf(env);

function urlOf(env) {
  try {
    const u = new URL(String((env || process.env).NTFY_URL || '').trim() || 'https://ntfy.sh');
    return u.protocol === 'https:' || u.protocol === 'http:' ? u : null;
  } catch { return null; }
}

const hhmm = (at) => new Date(at).toISOString().slice(11, 16) + ' UTC';
function whyOf(p) {
  if (p.why === 'manager') return 'The manager paused the room: ' + oneLine(p.reason, 200).replace(/[.\s]+$/, '') + '.';
  if (p.why === 'usage-limit') return 'Claude\'s usage limit was reached.' + (p.until ? ' It resumes by itself at ' + hhmm(p.until) + '.' : '');
  if (p.why === 'sign-in') return 'Claude rejected the room\'s sign-in.';
  return 'The person paused the room' + (p.until ? ' until ' + hhmm(p.until) : '') + '.';
}

async function post(msg, env?) {
  env = env || process.env;
  const topic = topicOf(env), url = urlOf(env);
  if (!topic || !url) return false;
  const headers: Record<string, string> = {};
  const token = String(env.NTFY_TOKEN || '').trim();
  if (token) headers.Authorization = 'Bearer ' + token;
  const payload = Object.assign({ topic }, msg);
  if (await deliver(url, payload, headers)) return true;
  await new Promise((resolve) => { setTimeout(resolve, RETRY_MS).unref(); });
  return deliver(url, payload, headers);
}

function paused(p, env?) {
  if (!configured(env)) return Promise.resolve(false);
  if (p.why === 'sign-in' && String((env || process.env).RELAY_ALERT_URL || '').trim()) return Promise.resolve(false);
  return post({ title: 'Building58 paused', message: whyOf(p), priority: 4, tags: ['stop_sign'] }, env);
}
function resumed(p, by, env?) {
  if (!configured(env)) return Promise.resolve(false);
  const mins = Math.max(1, Math.round((Date.now() - p.since) / 60000)), who = oneLine(by, 40);
  return post({ title: 'Building58 resumed', message: (who ? 'Resumed by ' + who + ' after ' : 'Resumed after ') + mins + ' min.', priority: 3, tags: ['white_check_mark'] }, env);
}
async function test(env?) {
  if (!configured(env)) return { ok: false, message: 'NTFY_TOPIC is not set in .env, so nothing was sent.' };
  const ok = await post({ title: 'Building58 test', message: 'This is a test notification.', priority: 3, tags: ['bell'] }, env);
  return ok ? { ok: true, message: 'Sent. Look for it on your phone.' } : { ok: false, message: 'The send failed twice. The relay log names the host. Check NTFY_URL, NTFY_TOPIC and NTFY_TOKEN, and that the host is on the egress list.' };
}

export { paused, resumed, test, configured };
