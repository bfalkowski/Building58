// The alert: one message off the computer to the webhook the person sets in .env as RELAY_ALERT_URL, such
// as an ntfy topic or a Slack incoming webhook. The room sends one when it pauses for a Claude sign-in
// failure (relay/pause.ts fromSignIn), and other callers can reuse send.
//
//   send(what)       what is the one line of what happened. Posts JSON { text, room, what, at, link } as the
//                    body only: the room's name can be any text, so it is never put in a header. Slack reads text. Resolves true when the webhook answered 2xx.
//                    With RELAY_ALERT_URL unset, or not an http(s) address, it makes no request and resolves false.
//                    A failed send is logged once, by the host name only, since the address can hold a secret,
//                    and never throws. send tries once.
//   sendRetry(what, env, waits)  send, and when the webhook did not take it, again after each wait in waits (milliseconds,
//                    default 2 seconds, then 10 seconds), so at most three tries. It resolves true when one took it, and false
//                    after the last. Each failed try is logged by send, by host name only. The Needs you push uses it (relay/needs-alert.ts).
//   deliver(url, payload, headers)  the one post this file and relay/ntfy.ts share: JSON, a 5 second limit, true on 2xx, a failure
//                    logged by host name only, never throwing.
//   configured(env)  true when RELAY_ALERT_URL is an http(s) address, so a caller can tell nothing was sent for want of one.
//   body(what, now)  the JSON object sent. It holds the room's name (RELAY_ROOM_NAME, default Building58), the
//                    text, the time and a link to the room (RELAY_REMOTE_URL's origin, else localhost and the port).
//                    It reads no token or key.
//
// The alert's host must be on the egress list (relay/egress-hosts.json), as README.md says. The egress container gets no
// env_file, so it never reads the address, which can hold a secret. RELAY_ALERT_URL is in the list of variables a session does not get (relay/session-env.ts).
import { oneLine } from './clean.ts';

const TIMEOUT_MS = 5000;

function urlOf(env) {
  try {
    const u = new URL(String((env || process.env).RELAY_ALERT_URL || '').trim());
    return u.protocol === 'https:' || u.protocol === 'http:' ? u : null;
  } catch { return null; }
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

async function send(what, env?) {
  env = env || process.env;
  const url = urlOf(env);
  if (!url) return false;
  return deliver(url, body(what, Date.now(), env));
}

async function sendRetry(what, env?, waits = [2000, 10000]) {
  if (await send(what, env)) return true;
  if (!urlOf(env)) return false;
  for (const ms of waits) {
    await new Promise((resolve) => { setTimeout(resolve, ms).unref(); });
    if (await send(what, env)) return true;
  }
  return false;
}

const configured = (env?) => !!urlOf(env);

export { send, sendRetry, body, deliver, configured };
