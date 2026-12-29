// The start check of the Jira ticket store (ticket 2154, part 2 of 2122). With RELAY_TICKET_STORE=jira the worker runs check(env) once at
// start (relay/server.ts), before the relay's modules load, and stops the start with the one line it answers when something is wrong.
//   isJira(spec)           true for the value jira, or a path that ends in ticket-stores/jira.ts.
//   check(env, doFetch?)   -> { ok: true } or { error, down? } where error is one line that never holds the token (relay/jira-settings.ts redactJira).
//                          down: true says Jira did not answer (no reply, a timeout or a 5xx): relay/server.ts then logs the line and starts anyway, since
//                          the queue of relay/jira-outbox.ts may hold writes to send. Every other error stops the start.
//                          In order: the settings (readJira), the address answers, the login is taken (GET /myself), the project is there
//                          (GET /project/KEY) and the project has each status the status map names (GET /project/KEY/statuses, with
//                          RELAY_JIRA_STATUS_MAP over the default map of relay/ticket-stores/jira.ts). The first thing wrong is the answer.
// Tests: relay/test/jira-start.test.ts, with relay/test/fake-jira.ts.
import { oneLine } from './clean.ts';
import { readJira, redactJira } from './jira-settings.ts';
import { DEFAULT_MAP } from './ticket-stores/jira.ts';

const isJira = (spec) => { const s = String(spec || '').trim(); return s === 'jira' || /(^|[\\/])ticket-stores[\\/]jira\.(ts|js)$/.test(s); };
const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();

async function check(env, doFetch: typeof fetch = fetch) {
  const e = env || {};
  const read = readJira(e);
  if ('error' in read) return { error: oneLine(redactJira(read.error, e), 300) };
  const s = read.settings;
  const line = (text, down = false) => ({ error: oneLine(redactJira(text, e), 300), ...(down ? { down: true } : {}) });
  let map = Object.assign({}, DEFAULT_MAP);
  if (e.RELAY_JIRA_STATUS_MAP) {
    let given;
    try { given = JSON.parse(e.RELAY_JIRA_STATUS_MAP); } catch { return line('RELAY_JIRA_STATUS_MAP is not JSON.'); }
    if (!given || typeof given !== 'object' || Array.isArray(given)) return line('RELAY_JIRA_STATUS_MAP must be a JSON object from a room status to a Jira status.');
    for (const [k, v] of Object.entries(given)) if (!(k in DEFAULT_MAP) || typeof v !== 'string' || !v) return line('RELAY_JIRA_STATUS_MAP: ' + k + ' is not a room status (' + Object.keys(DEFAULT_MAP).join(', ') + ') with a Jira status name.');
    map = Object.assign(map, given);
  }
  const get = async (path) => {
    try {
      return await doFetch(s.url + '/rest/api/3' + path, { redirect: 'manual', headers: { authorization: 'Basic ' + Buffer.from(s.user + ':' + s.token).toString('base64'), accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
    } catch (err) { return { failed: oneLine(err && err.message, 120) }; }
  };
  const me = await get('/myself');
  if ('failed' in me) return line('Jira at ' + s.host + ' did not answer (' + me.failed + '). Check RELAY_JIRA_URL and the network.', true);
  if (me.status === 401 || me.status === 403) return line('Jira at ' + s.host + ' refused the login of ' + s.user + ' (' + me.status + '). Check RELAY_JIRA_USER and RELAY_JIRA_TOKEN.');
  if (me.status >= 500) return line('Jira at ' + s.host + ' answered ' + me.status + ' to the login check.', true);
  if (!me.ok) return line('Jira at ' + s.host + ' answered ' + me.status + ' to the login check. Check RELAY_JIRA_URL: it must be the site itself, with no redirect.');
  const project = await get('/project/' + s.project);
  if ('failed' in project) return line('Jira at ' + s.host + ' stopped answering (' + project.failed + ').', true);
  if (project.status === 404) return line('RELAY_JIRA_PROJECT ' + s.project + ' is not a project of ' + s.host + ', or ' + s.user + ' cannot see it.');
  if (project.status >= 500) return line('Jira at ' + s.host + ' answered ' + project.status + ' for the project ' + s.project + '.', true);
  if (!project.ok) return line('Jira at ' + s.host + ' answered ' + project.status + ' for the project ' + s.project + '.');
  const found = await get('/project/' + s.project + '/statuses');
  if ('failed' in found) return line('Jira at ' + s.host + ' stopped answering (' + found.failed + ').', true);
  if (found.status >= 500) return line('Jira at ' + s.host + ' answered ' + found.status + ' for the statuses of ' + s.project + '.', true);
  if (!found.ok) return line('Jira at ' + s.host + ' answered ' + found.status + ' for the statuses of ' + s.project + '.');
  let types;
  try { types = await found.json(); } catch { return line('Jira at ' + s.host + ' gave statuses for ' + s.project + ' that are not JSON.'); }
  const names = [...new Set((Array.isArray(types) ? types : []).flatMap((t) => (t && Array.isArray(t.statuses) ? t.statuses : []).map((x) => String(x.name))))];
  const missing = Object.keys(map).filter((k) => !names.some((n) => same(n, map[k])));
  if (missing.length) return line('RELAY_JIRA_STATUS_MAP names a status the project ' + s.project + ' does not have: ' + missing.map((k) => k + ' to "' + map[k] + '"').join(', ') + '. The project has: ' + names.join(', ') + '.');
  return { ok: true };
}

export { check, isJira };
