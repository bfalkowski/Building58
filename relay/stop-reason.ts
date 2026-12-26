// Why a session stopped. classify() reads the last words a session printed and the last lines of its own
// transcript, and names one kind from KINDS, or null when nothing in them fits and the session did not end
// empty or by a crash. Each kind says whether one "continue" typed into the same session may help
// (retry), and whether the transcript can go on at all (fresh: the session starts over with the brief and
// is never resumed). The sign-in pause (relay/pause.ts) stays as it is: auth is only named here.
// A kind is checked in the order of KINDS, so the more exact cause wins: a full context is a 400 too, and
// is named context-overflow, not invalid-request. Plain functions, so the tests load them without a relay.
// Only an API-error entry of the transcript and the last SCREEN_LINES lines of the screen are read, so a
// Dev that writes "fatal error" in a reply is not named a crash. act() turns a kind and the tries so far
// on a ticket into what the relay does: continue (type one "continue", up to RETRY_CEILING tries for each
// ticket), fresh (stop the session, start over with the brief, never --resume) or none (as before).
import fs from 'fs';

const TAIL_BYTES = 16 * 1024;
const TRANSCRIPT_LINES = 5;
const SCREEN_LINES = 6;
const RETRY_CEILING = 3;
const KINDS = {
  auth: { label: 'its sign-in ran out', retry: false, fresh: false, test: /authentication_error|invalid api key|please run \/login|oauth token (has )?(expired|revoked)|api error:?\s*401|\b401\b.{0,40}(unauthorized|authenticat)|not logged in/i },
  quota: { label: 'its plan\'s usage limit is reached', retry: false, fresh: false, test: /usage limit reached|you['’]ve hit your (usage )?limit|(5|five)-hour limit reached|weekly limit reached|credit balance is too low|billing_error|insufficient_quota|monthly (usage )?limit/i },
  'context-overflow': { label: 'its context is full', retry: false, fresh: true, test: /prompt is too long|context (window|length) (exceed|limit)|exceeds the context window|maximum context length|conversation is too long|context_length_exceeded/i },
  'invalid-request': { label: 'the API refused its transcript', retry: false, fresh: true, test: /invalid_request_error|api error:?\s*400|\b400\b.{0,40}(bad request|invalid)|tool_use ids? .{0,40}tool_result|unexpected `?tool_use_id|image .{0,40}(too large|exceeds)/i },
  overloaded: { label: 'the API is overloaded or rate limited', retry: true, fresh: false, test: /overloaded_error|api error:?\s*(429|529)|\b(429|529)\b.{0,40}(too many|overloaded|rate)|rate_limit_error|rate limit(ed)? (exceeded|reached)|\boverloaded\b|too many requests/i },
  'server-error': { label: 'the API had a server error', retry: true, fresh: false, test: /api error:?\s*5\d\d|\b5(0[0-4])\b.{0,40}(internal|bad gateway|unavailable|timeout|server error)|"type"\s*:\s*"api_error"|internal server error|bad gateway|service unavailable|gateway time-?out/i },
  network: { label: 'the network dropped', retry: true, fresh: false, test: /ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH|socket hang up|fetch failed|connection error|unable to connect to api|network (error|is unreachable)|request timed out|timeout of \d+ms exceeded|getaddrinfo/i },
  crash: { label: 'the session crashed', retry: false, fresh: false, test: /segmentation fault|fatal error|unhandled (exception|rejection)|uncaught exception|panic:|core dumped|out of memory|JavaScript heap|(^|\n)\s*killed\s*($|\n)|illegal instruction/i }
};
const ORDER = Object.keys(KINDS);
const EMPTY = { label: 'it ended and printed nothing', retry: false, fresh: false };
const ALL = Object.assign({}, KINDS, { empty: EMPTY });
const ESC = String.fromCharCode(27), BEL = String.fromCharCode(7);
const CSI = new RegExp(ESC + '\\[[0-9;?]*[ -/]*[@-~]|' + ESC + '\\][^' + BEL + ESC + ']*(' + BEL + '|' + ESC + '\\\\)|' + ESC + '[()][A-Z0-9]|' + ESC + '.', 'g');

const plain = (text) => String(text || '').replace(CSI, ' ');
function match(text, lines?) {
  const seen = lines ? plain(text).split(/[\r\n]+/).filter((l) => l.trim()).slice(-lines).join('\n') : plain(text);
  return seen ? ORDER.find((k) => KINDS[k].test.test(seen)) || null : null;
}

function lastLines(file, bytes) {
  const fd = fs.openSync(file, 'r');
  try {
    const size = fs.fstatSync(fd).size, from = Math.max(0, size - bytes), buf = Buffer.alloc(size - from);
    fs.readSync(fd, buf, 0, buf.length, from);
    return buf.toString('utf8').split('\n').filter(Boolean).slice(-TRANSCRIPT_LINES);
  } finally { fs.closeSync(fd); }
}
function wordsOf(line) {
  try {
    const e = JSON.parse(line);
    const failed = e.isApiErrorMessage || e.error || (e.type === 'system' && (e.level === 'error' || /api_error|error/.test(e.subtype || '')));
    return failed ? JSON.stringify(e).slice(0, 2000) : '';
  } catch (err) { return ''; }
}
function transcriptText(file, bytes = TAIL_BYTES) {
  if (!file) return '';
  try { return lastLines(file, bytes).map(wordsOf).join('\n'); } catch (e) { return ''; }
}

function classify(input: { output?: string; transcript?: string; exited?: boolean; exitCode?: number | null } = {}) {
  const kind = match(input.transcript) || match(input.output, SCREEN_LINES);
  if (kind) return kind;
  if (input.exited && input.exitCode !== 0 && input.exitCode !== undefined && input.exitCode !== null) return 'crash';
  if (!plain(input.output).trim() && !plain(input.transcript).trim()) return 'empty';
  return null;
}

const retryable = (kind) => !!(ALL[kind] && ALL[kind].retry);
const needsFresh = (kind) => !!(ALL[kind] && ALL[kind].fresh);
function act(kind, tries = 0) {
  if (needsFresh(kind)) return 'fresh';
  return retryable(kind) && tries < RETRY_CEILING ? 'continue' : 'none';
}
const labelOf = (kind) => (ALL[kind] ? ALL[kind].label : null);
const isKind = (kind) => typeof kind === 'string' && Object.prototype.hasOwnProperty.call(ALL, kind);

export { classify, act, RETRY_CEILING, retryable, needsFresh, labelOf, isKind, transcriptText, ALL as KINDS };
