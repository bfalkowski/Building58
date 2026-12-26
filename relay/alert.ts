// The push: the one module that sends a message off the computer to the person. The pause, the resume, the sign-in failure, the
// Needs you push (relay/needs-alert.ts), the quiet-room watchdog (relay/quiet-room.ts) and the rollback alert (relay/rollback-ticket.ts)
// all send through it, so one setting is one channel for every message. Settings are read from .env each time and never printed or logged
// (the topic, the token and a webhook address can be secrets). Two names are read, and Settings says which one is in use:
//
//   NTFY_TOPIC (with NTFY_URL, default https://ntfy.sh, and NTFY_TOKEN, sent as Authorization: Bearer)   the ntfy channel. It wins when both are set.
//   RELAY_ALERT_URL   the older webhook, such as a Slack incoming webhook or an ntfy topic address. Used when NTFY_TOPIC is unset.
//
//   channelOf(env)   { name, kind, url, topic, token } for the channel in use, or null when none is set
//   configured(env)  true when a channel is set, so a caller can tell nothing was sent for want of one
//   status(env)      { set, name, host, onEgress, ignored, tested }: what Settings and Needs you show. It holds no topic, token or path.
//                    ignored names the other setting when both are set, since only one is used.
//   problem(env)     the one line for Needs you, or null: no channel is set, or its host is not in relay/egress-hosts.json (the push
//                    then fails without a word). A test message taken since the relay started clears the egress line.
//                    RELAY_NEEDS_PUSH=0 hides it, for the test relays, which have no channel.
//   send(what, env, opts)  one message. what is the one line of what happened. opts is { title, priority, tags } and only the ntfy
//                    channel uses it. A webhook gets JSON { text, room, what, at, link } as the body only: the room's name can be any
//                    text, so it is never put in a header. Resolves true on 2xx. With no channel, or an address that is not http(s),
//                    it makes no request and resolves false. A failed send is logged once, by host name only, and never throws.
//   sendRetry(what, env, waits, opts)  send, and when it did not take, again after each wait in waits (milliseconds, default 2
//                    seconds, then 10 seconds). It resolves true when one took it, and false after the last.
//   paused(p, env) / resumed(p, by, env)  the pause and resume notices (title "Building58 paused" priority high, "Building58 resumed").
//                    A sign-in pause sends nothing here, since fromSignIn (relay/pause.ts) already sent its own message.
//   test(env)        one test message for the Settings button; resolves { ok, message }. A taken one is remembered for that host until a restart.
//   deliver(url, payload, headers)  the one post: JSON, a 5 second limit, true on 2xx, a failure logged by host name only.
//   body(what, now, env)  the webhook's JSON object. It holds the room's name (RELAY_ROOM_NAME, default Building58), the text, the
//                    time and a link to the room (RELAY_REMOTE_URL's origin, else localhost and the port). It reads no token or key.
//
// The channel's host must be on the egress list (relay/egress-hosts.json), as README.md says. The egress container gets no env_file, so
// it never reads the address. All four names are in the list of variables a session does not get (relay/session-env.ts).
import fs from 'node:fs';
import path from 'node:path';
import { oneLine } from './clean.ts';

const TIMEOUT_MS = 5000;
const RETRY_MS = 2000;
const EGRESS_HOSTS = path.join(import.meta.dirname, 'egress-hosts.json');
let tested = '';

const httpUrl = (text) => {
  try {
    const u = new URL(String(text || '').trim());
    return u.protocol === 'https:' || u.protocol === 'http:' ? u : null;
  } catch { return null; }
};

function channelOf(env?) {
  env = env || process.env;
  const topic = String(env.NTFY_TOPIC || '').trim();
  if (topic) {
    const url = httpUrl(String(env.NTFY_URL || '').trim() || 'https://ntfy.sh');
    return url ? { name: 'NTFY_TOPIC', kind: 'ntfy', url, topic, token: String(env.NTFY_TOKEN || '').trim() } : null;
  }
  const url = httpUrl(env.RELAY_ALERT_URL);
  return url ? { name: 'RELAY_ALERT_URL', kind: 'webhook', url, topic: '', token: '' } : null;
}

const configured = (env?) => !!channelOf(env);

function onEgress(host) {
  try { return JSON.parse(fs.readFileSync(EGRESS_HOSTS, 'utf8')).includes(host); } catch { return false; }
}

function status(env?) {
  env = env || process.env;
  const c = channelOf(env);
  const both = !!String(env.NTFY_TOPIC || '').trim() && !!String(env.RELAY_ALERT_URL || '').trim();
  return { set: !!c, name: c ? c.name : null, host: c ? c.url.hostname : null, onEgress: c ? onEgress(c.url.hostname) : false, ignored: c && both ? 'RELAY_ALERT_URL' : null, tested: !!c && tested === c.url.host };
}

function problem(env?) {
  if ((env || process.env).RELAY_NEEDS_PUSH === '0') return null;
  const s = status(env);
  if (!s.set) return 'The room cannot reach you: no push channel is set. Set NTFY_TOPIC in .env (or RELAY_ALERT_URL), restart the room, then use Send a test notification in Settings.';
  if (!s.onEgress && !s.tested) return 'The room cannot reach you: the push channel\'s host, ' + s.host + ', is not in relay/egress-hosts.json, so a push fails without a word. Add it, rebuild, then use Send a test notification in Settings.';
  return null;
}

function linkOf(env) {
  try { return new URL(String(env.RELAY_REMOTE_URL || '').trim()).origin; } catch { return 'http://localhost:' + (env.PORT || 8787); }
}

function body(what, now, env) {
  env = env || process.env;
  const room = oneLine(env.RELAY_ROOM_NAME, 40) || 'Building58', line = oneLine(what, 300), at = new Date(now || Date.now()).toISOString(), link = linkOf(env);
  return { text: room + ': ' + line + ' (' + at + ') ' + link, room, what: line, at, link };
}

async function deliver(url, payload, headers?) {
  try {
    const res = await fetch(url, { method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, headers), body: JSON.stringify(payload), signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) throw new Error('answered ' + res.status);
    return true;
  } catch (e) {
    console.error('Alert: the send to ' + url.hostname + ' failed: ' + oneLine(e && e.message, 120));
    return false;
  }
}

async function send(what, env?, opts?) {
  env = env || process.env;
  const c = channelOf(env);
  if (!c) return false;
  if (c.kind === 'webhook') return deliver(c.url, body(what, Date.now(), env));
  const headers: Record<string, string> = {};
  if (c.token) headers.Authorization = 'Bearer ' + c.token;
  const o = opts || {};
  const payload = { topic: c.topic, title: o.title || oneLine(env.RELAY_ROOM_NAME, 40) || 'Building58', message: oneLine(what, 300), priority: o.priority || 3, tags: o.tags || ['bell'] };
  return deliver(c.url, payload, headers);
}

async function sendRetry(what, env?, waits = [2000, 10000], opts?) {
  if (await send(what, env, opts)) return true;
  if (!channelOf(env)) return false;
  for (const ms of waits) {
    await new Promise((resolve) => { setTimeout(resolve, ms).unref(); });
    if (await send(what, env, opts)) return true;
  }
  return false;
}

const hhmm = (at) => new Date(at).toISOString().slice(11, 16) + ' UTC';
function whyOf(p) {
  if (p.why === 'manager') return 'The manager paused the room: ' + oneLine(p.reason, 200).replace(/[.\s]+$/, '') + '.';
  if (p.why === 'usage-limit') return 'Claude\'s usage limit was reached.' + (p.until ? ' It resumes by itself at ' + hhmm(p.until) + '.' : '');
  if (p.why === 'sign-in') return 'Claude rejected the room\'s sign-in.';
  return 'The person paused the room' + (p.until ? ' until ' + hhmm(p.until) : '') + '.';
}

function paused(p, env?) {
  if (p.why === 'sign-in' || !configured(env)) return Promise.resolve(false);
  return sendRetry(whyOf(p), env, [RETRY_MS], { title: 'Building58 paused', priority: 4, tags: ['stop_sign'] });
}
function resumed(p, by, env?) {
  if (!configured(env)) return Promise.resolve(false);
  const mins = Math.max(1, Math.round((Date.now() - p.since) / 60000)), who = oneLine(by, 40);
  return sendRetry((who ? 'Resumed by ' + who + ' after ' : 'Resumed after ') + mins + ' min.', env, [RETRY_MS], { title: 'Building58 resumed', priority: 3, tags: ['white_check_mark'] });
}
async function test(env?) {
  if (!configured(env)) return { ok: false, message: 'No push channel is set, so nothing was sent. Set NTFY_TOPIC (or RELAY_ALERT_URL) in .env.' };
  const ok = await sendRetry('This is a test notification.', env, [RETRY_MS], { title: 'Building58 test', priority: 3, tags: ['bell'] });
  if (ok) tested = channelOf(env).url.host;
  return ok ? { ok: true, message: 'Sent. Look for it on your phone.' } : { ok: false, message: 'The send failed twice. The relay log names the host. Check NTFY_URL, NTFY_TOPIC and NTFY_TOKEN (or RELAY_ALERT_URL), and that the host is on the egress list.' };
}

export { send, sendRetry, body, deliver, configured, channelOf, status, problem, paused, resumed, test };
