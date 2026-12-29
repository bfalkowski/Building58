// Reads the egress proxy's log (relay/egress-proxy.ts, EGRESS_LOG and its .1 file) and counts the hosts it refused, for the Health floor of
// Metrics and for the person who fills the allow list.
//
//   parse(text, since)     [{ host, count, last, reasons }]: each host with "refused" lines (enforce mode) or "would refuse" lines (log mode) at or
//                          after since (a time in ms), the most refused first. host is host:port as the proxy logged it. last is the newest time as
//                          text. reasons lists the words the proxy gave (a port, an address, no public address), empty for a host that is only off the list.
//                          A line with no date (written before the proxy stamped dates) is not counted.
//   view(env, now, days)   health.egress: { mode, days, hosts }. mode is EGRESS_MODE (enforce when unset), days the window (7), hosts as parse gives them.
//                          With no EGRESS_LOG, or a file that cannot be read, hosts is empty.
//   bun relay/egress-refused.ts [file] [days]   prints the hosts of that log (default EGRESS_LOG, 7 days) not yet on relay/egress-hosts.json, as JSON lines: only port 443 and only a refusal with no reason, since a host that adding cannot fix is not listed.
//                          A file is read again only when its size or time changes.
import fs from 'fs';
import path from 'path';

const DAYS = 7;
const LINE = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d) Egress: (?:refused|would refuse) (\S+?)(?: \((.*)\))?$/i;

function parse(text, since) {
  const found = new Map<string, any>();
  for (const l of String(text || '').split('\n')) {
    const m = LINE.exec(l.trim());
    if (!m) continue;
    const at = Date.parse(m[1] + 'Z');
    if (!(at >= since)) continue;
    const row = found.get(m[2]) || { host: m[2], count: 0, last: m[1] + 'Z', reasons: [] };
    row.count += 1;
    if (m[1] + 'Z' > row.last) row.last = m[1] + 'Z';
    if (m[3] && !row.reasons.includes(m[3])) row.reasons.push(m[3]);
    found.set(m[2], row);
  }
  return [...found.values()].sort((a, b) => b.count - a.count || (a.host < b.host ? -1 : 1));
}

const kept = new Map<string, any>();
function read(f) {
  try {
    const st = fs.statSync(f), key = st.size + ':' + st.mtimeMs, hit = kept.get(f);
    if (hit && hit.key === key) return hit.text;
    const text = fs.readFileSync(f, 'utf8');
    kept.set(f, { key, text });
    return text;
  } catch { kept.delete(f); return ''; }
}

function hostsOf(file, now, days) {
  if (!file) return [];
  return parse(read(file + '.1') + '\n' + read(file), now - days * 24 * 3600 * 1000);
}

function view(env, now, days = DAYS) {
  return { mode: env.EGRESS_MODE === 'log' ? 'log' : 'enforce', days, hosts: hostsOf(env.EGRESS_LOG, now, days) };
}

if (import.meta.main) {
  const file = process.argv[2] || process.env.EGRESS_LOG;
  const listed = new Set(JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'egress-hosts.json'), 'utf8')));
  for (const r of hostsOf(file, Date.now(), Number(process.argv[3]) || DAYS)) if (r.host.endsWith(':443') && !r.reasons.length && !listed.has(r.host.slice(0, -4))) console.log(JSON.stringify(r));
}

export { parse, view, hostsOf };
