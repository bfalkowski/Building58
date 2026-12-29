// The room's Pause, as plain functions the tests run without a relay (relay/pause.ts keeps the state).
//
//   untilOf(value, now)       the time a person typed, as a millisecond time after now and within MAX_DAYS, or an error
//   usageLimit(text, now)     the reset time in Claude Code's usage-limit message found in a screen's text, or null
//   when(ms)                  a time as the page and the notes say it: HH:MM today, or the date and HH:MM
//   whenUtc(ms, now)          the same time on UTC, with "UTC" after it: the relay has no one's zone, so the reason, the Lead's idle line and the console say which clock they use
//   signInFailure(text)       true when a screen's text holds Claude Code's sign-in failure on a line of its own
//   signInEntry(line)         true when one line of a session's transcript is Claude Code's authentication error
//   signInInTail(text, now)   true when the last entry in the tail of a transcript is that error and under 10 minutes old
//
// The usage-limit wording is taken from what Claude Code prints and from public reports of it: "5-hour limit
// reached ∙ resets 3pm", "Claude usage limit reached. Your limit will reset at 3pm (Europe/Berlin).",
// "Weekly limit reached ∙ resets Dec 5, 10am" and the old "Claude AI usage limit reached|1760000000". Real
// messages captured in this room's session logs: "You've hit your 5-hour limit · resets 7:10pm (UTC)", "You've hit
// your weekly limit · resets 4am (UTC)" and "Usage limit reached · set to continue automatically at 7:10pm". A zone
// in brackets is read; with none, the relay's own zone is used. The message must start its line (a session that quotes it in a
// sentence or a file it reads does not pause the room), so a message in another wording does not pause the room.
//
// The sign-in wording is taken from the transcripts of this room's sessions: a line with isApiErrorMessage true and
// error "authentication_failed" whose text is "Please run /login · API Error: 401 Invalid bearer token", and on the
// screen "Not logged in · Please run /login" under a session's last prompt. "Invalid API key · Please run /login" is
// Claude Code's documented wording and was not seen here. Like the usage-limit message, the text must start its line,
// and in a transcript only an entry Claude Code marks as an API error counts, so a file or a tool result that holds the
// words does not pause the room.

const MAX_DAYS = 8;
const DAY = 24 * 60 * 60 * 1000;
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const pad = (n) => String(n).padStart(2, '0');

function clock(text) {
  const m = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/i.exec(String(text).trim());
  if (!m) return null;
  let h = Number(m[1]);
  const min = m[2] === undefined ? 0 : Number(m[2]), ap = m[3] && m[3].toLowerCase();
  if (ap) { if (h < 1 || h > 12) return null; h = (h % 12) + (ap === 'pm' ? 12 : 0); } else if (h > 23) return null;
  return min > 59 ? null : { h, min };
}
function nextAt(c, now) {
  const d = new Date(now);
  d.setHours(c.h, c.min, 0, 0);
  if (d.getTime() <= now) d.setDate(d.getDate() + 1);
  return d.getTime();
}
function untilOf(value, now) {
  let at = NaN;
  const c = typeof value === 'string' ? clock(value) : null;
  if (c) at = nextAt(c, now);
  else if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T[\d:.]+(Z|[+-]\d{2}:\d{2})$/.test(value)) at = Date.parse(value);
  else if (typeof value === 'number' && Number.isFinite(value)) at = value;
  if (!Number.isFinite(at)) return { error: 'until is a full ISO time with an offset, or a clock time such as 18:00 or 6pm, read on the relay\'s own clock.' };
  if (at <= now) return { error: 'until is a time that has not come yet.' };
  if (at > now + MAX_DAYS * DAY) return { error: 'until is within ' + MAX_DAYS + ' days.' };
  return { at };
}

const LIMIT_NAMES = '(?:5-hour|five-hour|weekly|opus|sonnet|session|usage)';
const LIMIT = new RegExp('(?:^|[\\r\\n])[^\\w\\r\\n]{0,6}(?:'
  + '(?:claude\\s*)?' + LIMIT_NAMES + '\\s*limit\\s*(?:reached|will\\s*reset)[^\\n]{0,60}?resets?(?:\\s*at)?'
  + '|you[\'’]?ve\\s*hit\\s*your\\s*' + LIMIT_NAMES + '\\s*limit[^\\n]{0,60}?resets?(?:\\s*at)?'
  + '|usage\\s*limit\\s*reached[^\\n]{0,60}?continue\\s*automatically\\s*at'
  + ')\\s*([^\\n(.]{1,30})(?:\\(([^)\\n]{1,40})\\))?', 'i');
const OLD_LIMIT = /(?:^|[\r\n])[^\w\r\n]{0,6}(?:claude(?: ai)? )?usage limit reached\|(\d{10})/i;

const zoneFormats = new Map();
function parts(ms, zone) {
  if (!zoneFormats.has(zone)) zoneFormats.set(zone, new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }));
  const o: Record<string, number> = {};
  for (const p of zoneFormats.get(zone).formatToParts(ms)) o[p.type] = Number(p.value);
  return o;
}
function offsetAt(ms, zone) {
  const o = parts(ms, zone);
  return Date.UTC(o.year, o.month - 1, o.day, o.hour, o.minute, o.second) - Math.floor(ms / 1000) * 1000;
}
function wall(y, mo, d, c, zone) {
  if (!zone) return new Date(y, mo, d, c.h, c.min, 0, 0).getTime();
  const guess = Date.UTC(y, mo, d, c.h, c.min, 0, 0);
  const first = guess - offsetAt(guess, zone);
  return guess - offsetAt(first, zone);
}
function today(now, zone) {
  if (!zone) { const d = new Date(now); return { y: d.getFullYear(), mo: d.getMonth(), d: d.getDate() }; }
  const o = parts(now, zone);
  return { y: o.year, mo: o.month - 1, d: o.day };
}
function nextWall(c, now, zone) {
  const t = today(now, zone);
  const at = wall(t.y, t.mo, t.d, c, zone);
  return at > now ? at : wall(t.y, t.mo, t.d + 1, c, zone);
}
function usageLimit(text, now) {
  const plain = String(text || '');
  const old = OLD_LIMIT.exec(plain);
  if (old) { const at = Number(old[1]) * 1000; return at > now && at <= now + MAX_DAYS * DAY ? { at } : null; }
  const m = LIMIT.exec(plain);
  if (!m) return null;
  const words = m[1].trim().replace(/\s+/g, ' ');
  const zone = m[2] ? m[2].trim() : null;
  try {
    if (zone) parts(now, zone);
  } catch {
    return null;
  }
  const dated = /^([a-z]{3})[a-z]*\.?\s*(\d{1,2}),?\s*(\d.*)$/i.exec(words);
  if (dated) {
    const month = MONTHS.indexOf(dated[1].toLowerCase()), c = clock(dated[3]);
    if (month < 0 || !c) return null;
    const t = today(now, zone);
    let at = wall(t.y, month, Number(dated[2]), c, zone);
    if (at <= now) at = wall(t.y + 1, month, Number(dated[2]), c, zone);
    return at <= now + MAX_DAYS * DAY ? { at } : null;
  }
  const c = clock(words);
  return c ? { at: nextWall(c, now, zone) } : null;
}

const SIGN_IN = /(?:^|[\r\n])[^\w\r\n]{0,6}(?:not logged in\s*·\s*please run \/login|please run \/login\s*·\s*api error:\s*401|invalid api key\s*·\s*please run \/login)/i;
const SIGN_IN_FRESH = 10 * 60 * 1000;
const signInFailure = (text) => SIGN_IN.test(String(text || ''));
function entryOf(line) {
  try {
    const o = JSON.parse(line);
    return o && typeof o === 'object' ? o : null;
  } catch {
    return null;
  }
}
const signInEntry = (line) => {
  const o = entryOf(line);
  return !!o && o.type === 'assistant' && o.isApiErrorMessage === true && o.error === 'authentication_failed';
};
function signInInTail(text, now) {
  const lines = String(text || '').split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    const o = entryOf(lines[i]);
    if (!o || (o.type !== 'assistant' && o.type !== 'user')) continue;
    const at = Date.parse(o.timestamp);
    return signInEntry(lines[i]) && Number.isFinite(at) && now - at < SIGN_IN_FRESH;
  }
  return false;
}

function when(at, now) {
  const d = new Date(at), same = new Date(now || Date.now()).toDateString() === d.toDateString();
  return (same ? '' : d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ') + pad(d.getHours()) + ':' + pad(d.getMinutes());
}

function whenUtc(at, now) {
  const d = new Date(at), same = new Date(now || Date.now()).toISOString().slice(0, 10) === d.toISOString().slice(0, 10);
  return (same ? '' : d.toISOString().slice(0, 10) + ' ') + d.toISOString().slice(11, 16) + ' UTC';
}

export { untilOf, whenUtc, usageLimit, signInFailure, signInEntry, signInInTail, when, MAX_DAYS };
