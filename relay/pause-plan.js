// The room's Pause, as plain functions the tests run without a relay (relay/pause.js keeps the state).
//
//   untilOf(value, now)       the time a person typed, as a millisecond time after now and within MAX_DAYS, or an error
//   usageLimit(text, now)     the reset time in Claude Code's usage-limit message found in a screen's text, or null
//   when(ms)                  a time as the page and the notes say it: HH:MM today, or the date and HH:MM
//
// The usage-limit wording is taken from what Claude Code prints and from public reports of it: "5-hour limit
// reached ∙ resets 3pm", "Claude usage limit reached. Your limit will reset at 3pm (Europe/Berlin).",
// "Weekly limit reached ∙ resets Dec 5, 10am" and the old "Claude AI usage limit reached|1760000000". No sample
// from this room has been captured yet, and the message must start its line (a session that quotes it in a
// sentence or a file it reads does not pause the room), so a message in another wording does not pause the room.
// See docs/manual/how-it-works.html#room-pause.
'use strict';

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
  if (!Number.isFinite(at)) return { error: 'until is a time such as 18:00 or 6pm, or a full ISO time.' };
  if (at <= now) return { error: 'until is a time that has not come yet.' };
  if (at > now + MAX_DAYS * DAY) return { error: 'until is within ' + MAX_DAYS + ' days.' };
  return { at };
}

const LIMIT = /(?:^|[\r\n])[^\w\r\n]{0,6}(?:claude\s*)?(?:5-hour|five-hour|weekly|opus|sonnet|session|usage)\s*limit\s*(?:reached|will\s*reset)[^\n]{0,60}?resets?(?:\s*at)?\s*([^\n(.]{1,30})/i;
const OLD_LIMIT = /(?:^|[\r\n])[^\w\r\n]{0,6}(?:claude(?: ai)? )?usage limit reached\|(\d{10})/i;
function usageLimit(text, now) {
  const plain = String(text || '');
  const old = OLD_LIMIT.exec(plain);
  if (old) { const at = Number(old[1]) * 1000; return at > now && at <= now + MAX_DAYS * DAY ? { at } : null; }
  const m = LIMIT.exec(plain);
  if (!m) return null;
  const words = m[1].trim().replace(/\s+/g, ' ');
  const dated = /^([a-z]{3})[a-z]*\.?\s*(\d{1,2}),?\s*(\d.*)$/i.exec(words);
  if (dated) {
    const month = MONTHS.indexOf(dated[1].toLowerCase()), c = clock(dated[3]);
    if (month < 0 || !c) return null;
    const d = new Date(now);
    d.setMonth(month, Number(dated[2])); d.setHours(c.h, c.min, 0, 0);
    if (d.getTime() <= now) d.setFullYear(d.getFullYear() + 1);
    return d.getTime() <= now + MAX_DAYS * DAY ? { at: d.getTime() } : null;
  }
  const c = clock(words);
  return c ? { at: nextAt(c, now) } : null;
}

function when(at, now) {
  const d = new Date(at), same = new Date(now || Date.now()).toDateString() === d.toDateString();
  return (same ? '' : d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ') + pad(d.getHours()) + ':' + pad(d.getMinutes());
}

module.exports = { untilOf, usageLimit, when, MAX_DAYS };
