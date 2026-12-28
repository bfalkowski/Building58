// Takes keys and tokens out of text before the relay keeps it or files it in a ticket (relay/rollback.ts,
// relay/rollback-ticket.ts). It knows the shapes the secret check knows (.githooks/check-secrets.js), a key= or
// token= pair, a Bearer header, and the value of any variable of this process whose name says key, token,
// secret or password. It loads with the supervisor, so it needs no other file of the relay. Tests: relay/test/scrub.test.ts.
const SHAPES = [
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY( BLOCK)?-----[\s\S]*?(-----END [A-Z0-9 ]*PRIVATE KEY( BLOCK)?-----|$)/g,
  /\b(AKIA|ASIA)[0-9A-Z]{16}\b/g,
  /\b(gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g,
  /\bsk-[A-Za-z0-9_-]{16,}/g,
  /\bATATT[A-Za-z0-9_=-]{20,}/g,
  /\bxox[abeprs]-[A-Za-z0-9-]{10,}/g,
  /\bAIza[0-9A-Za-z_-]{35}\b/g,
  /\b[sr]k_live_[0-9A-Za-z]{16,}/g,
  /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi,
  /(\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@'"]+:)[^\s/@'"]{3,}(@)/gi
];
const PAIR = /((?:[\w-]*(?:password|passwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key)[\w-]*|(?:[\w-]*[_-])?key)["']?\s*[=:]\s*["'`]?)[^\s"'`,;&)]{4,}/gi;
const NAMED = /key|token|secret|passw/i;
const MASK = '[removed]';

function ownValues() {
  return Object.keys(process.env).filter((k) => NAMED.test(k) && String(process.env[k]).length >= 8).map((k) => String(process.env[k]));
}
function scrub(value) {
  let out = String(value == null ? '' : value);
  for (const v of ownValues()) out = out.split(v).join(MASK);
  for (const re of SHAPES) out = out.replace(re, (m, a, b) => (b === '@' ? a + MASK + b : MASK));
  return out.replace(PAIR, (m, head) => head + MASK);
}

export { scrub, MASK };
