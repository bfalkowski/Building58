// What a page gets when it opens a session or its stream reconnects: the output from the last full-screen
// clear, cut to the newest REPLAY bytes. Older output is old redraws the page would only draw over.
'use strict';

const REPLAY = 32 * 1024;
const LINE_REACH = 4096;
const CLEARS = ['\u001b[2J', '\u001b[3J', '\u001bc'];
const HOMES = ['\u001b[H', '\u001b[1;1H'];
const ESCAPE_REACH = 256;
const KEPT_STYLES = 16;
const ESC = String.fromCharCode(27);
const BEL = String.fromCharCode(7);
const ESCAPE = new RegExp('^' + ESC + '(?:\\[[0-?]*[ -/]*[@-~]|\\][^' + BEL + ESC + ']*(?:' + BEL + '|' + ESC + '\\\\)|[ -/]*[0-~])');
const STYLE = new RegExp(ESC + '\\[([0-9;:]*)m', 'g');
const MODE = new RegExp(ESC + '\\[\\?([0-9;]+)([hl])', 'g');

function afterEscape(text, at) {
  const esc = text.lastIndexOf('\u001b', at - 1);
  if (esc < 0 || at - esc > ESCAPE_REACH) return at;
  const m = ESCAPE.exec(text.slice(esc, esc + 2 * ESCAPE_REACH));
  return m && esc + m[0].length > at ? esc + m[0].length : at;
}

function stateOf(dropped) {
  let styles = [];
  for (const m of dropped.matchAll(STYLE)) {
    if (/^[0;]*$/.test(m[1])) styles = [];
    else styles.push(m[0]);
  }
  const modes = new Map();
  for (const m of dropped.matchAll(MODE)) for (const n of m[1].split(';')) modes.set(n, m[2]);
  const set = [...modes].map(([n, f]) => '\u001b[?' + n + f);
  return styles.slice(-KEPT_STYLES).concat(set).join('');
}

function replayOf(buf) {
  const text = buf.toString('latin1');
  let from = Math.max(0, ...CLEARS.map((c) => text.lastIndexOf(c)));
  for (let c; (c = CLEARS.find((k) => from >= k.length && text.slice(from - k.length, from) === k));) from -= c.length;
  const home = HOMES.find((h) => from >= h.length && text.slice(from - h.length, from) === h);
  if (home) from -= home.length;
  const out = buf.subarray(from);
  if (out.length <= REPLAY) return out;
  const cut = from + out.length - REPLAY;
  let start = afterEscape(text, cut);
  const nl = buf.indexOf(10, start);
  if (nl >= 0 && nl - start < LINE_REACH) start = nl + 1;
  else while (start < buf.length && (buf[start] & 0xc0) === 0x80) start++;
  const state = stateOf(text.slice(from, start));
  return state ? Buffer.concat([Buffer.from(state, 'latin1'), buf.subarray(start)]) : buf.subarray(start);
}

module.exports = { replayOf, REPLAY, LINE_REACH };
