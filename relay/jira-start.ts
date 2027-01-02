// The start check of the Jira ticket store (ticket 2154, part 2 of 2122). With RELAY_TICKET_STORE=jira the worker runs check(env) once at
// start (relay/server.ts), before the relay's modules load, and stops the start with the one line it answers when something is wrong.
//   isJira(spec)           true for the value jira, or a path that ends in ticket-stores/jira.ts.
//   check(env, doFetch?)   -> { ok: true } or { error, down? } where error is one line that never holds the token (relay/jira-settings.ts redactJira).
//                          down: true says Jira did not answer (no reply, a timeout or a 5xx): relay/server.ts then logs the line and starts anyway, since
//                          the queue of relay/jira-outbox.ts may hold writes to send. Every other error stops the start.
//                          In order: the settings (readJira), the address answers, the login is taken (GET /myself), the project is there
//                          (GET /project/KEY) and the project has each status the status map names (GET /project/KEY/statuses, with
//                          RELAY_JIRA_STATUS_MAP over the default map of relay/ticket-stores/jira.ts). The first thing wrong is the answer.
//                          The note also names the issue types of relay/jira-types.ts (Bug, Story, Epic) the project lacks, and the link types ("is blocked by", "duplicates", "relates to") and the parent for a part that relay/jira-relations.ts needs and the project lacks (GET /issueLinkType); it never stops the start.
//                          The same note names, in one line, the date field Start date (RELAY_JIRA_START_FIELD) and time tracking (GET /configuration, which a login without the admin right cannot read: it counts as off), the priority High, the resolution Won't Do, the components relay, office, shared, docs and deploy, and the fields the settings RELAY_JIRA_FIELD_* and RELAY_JIRA_AGENT_FIELD name that the project lacks (relay/jira-facts.ts).
//                          The board: with Jira Software, GET /rest/agile/1.0/board?projectKeyOrId=KEY and its /features. With Backlog or Sprints on, the note says so and the answer holds board: { id, sprints },
//                          which relay/server.ts puts in RELAY_JIRA_BOARD and RELAY_JIRA_BOARD_SPRINTS so the store puts each new issue on the board (ticket 2505, part 9). A board that cannot be read counts as no board.
// Tests: relay/test/jira-start.test.ts, with relay/test/fake-jira.ts.
import { oneLine } from './clean.ts';
import { readJira, redactJira } from './jira-settings.ts';
import { KEYS, resolve, missing, lackingLine } from './jira-columns.ts';
import { lackingTypes, typesLine } from './jira-types.ts';
import { linkTypesOf, lackingRelations, relationsLine } from './jira-relations.ts';
import { FACTS, COMPONENTS, namesOf, sameName, lackingLine as factsLine } from './jira-facts.ts';

const isJira = (spec) => { const s = String(spec || '').trim(); return s === 'jira' || /(^|[\\/])ticket-stores[\\/]jira\.(ts|js)$/.test(s); };

async function check(env, doFetch: typeof fetch = fetch) {
  const e = env || {};
  const read = readJira(e);
  if ('error' in read) return { error: oneLine(redactJira(read.error, e), 300) };
  const s = read.settings;
  const line = (text, down = false) => ({ error: oneLine(redactJira(text, e), 300), ...(down ? { down: true } : {}) });
  let given: Record<string, string> = {};
  if (e.RELAY_JIRA_STATUS_MAP) {
    try { given = JSON.parse(e.RELAY_JIRA_STATUS_MAP); } catch { return line('RELAY_JIRA_STATUS_MAP is not JSON.'); }
    if (!given || typeof given !== 'object' || Array.isArray(given)) return line('RELAY_JIRA_STATUS_MAP must be a JSON object from a room status to a Jira status.');
    for (const [k, v] of Object.entries(given)) if (!KEYS.includes(k) || typeof v !== 'string' || !v) return line('RELAY_JIRA_STATUS_MAP: ' + k + ' is not a room status (' + KEYS.join(', ') + ') with a Jira status name.');
  }
  const get = async (path) => {
    const base = path.startsWith('/rest/') ? '' : '/rest/api/3';
    try {
      return await doFetch(s.url + base + path, { redirect: 'manual', headers: { authorization: 'Basic ' + Buffer.from(s.user + ':' + s.token).toString('base64'), accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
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
  const lacks = missing(given, names);
  if (lacks.length) return line('RELAY_JIRA_STATUS_MAP names a status the project ' + s.project + ' does not have: ' + lacks.join(', ') + '. The project has: ' + names.join(', ') + '.');
  const typeNames = (Array.isArray(types) ? types : []).map((t) => String(t && t.name || '')).filter(Boolean);
  let linkTypes = null;
  const links = await get('/issueLinkType');
  if (!('failed' in links) && links.ok) { try { const j = await links.json(); linkTypes = j && Array.isArray(j.issueLinkTypes) ? linkTypesOf(j.issueLinkTypes) : null; } catch { linkTypes = null; } }
  const list = async (path) => { const r = await get(path); if ('failed' in r || !r.ok) return null; try { const j = await r.json(); return Array.isArray(j) ? j : null; } catch { return null; } };
  const has = (all, name) => !all || all.some((x) => x && sameName(x.name, name));
  const wanted = namesOf(e), fieldList = await list('/field');
  const lackingFacts: string[] = [];
  for (const [label, name, all] of [['priority', 'High', await list('/priority')], ['resolution', 'Won\'t Do', await list('/resolution')]] as const) if (!has(all, name)) lackingFacts.push(label + ' ' + name);
  const comps = await list('/project/' + s.project + '/components');
  const noComps = comps ? COMPONENTS.filter((c) => !has(comps, c)) : [];
  if (noComps.length) lackingFacts.push('component ' + noComps.join(', '));
  const noFields = fieldList ? FACTS.filter((k) => wanted[k] && !fieldList.some((x) => x && x.custom && sameName(x.name, wanted[k]))).map((k) => wanted[k]) : [];
  if (noFields.length) lackingFacts.push('field ' + noFields.join(', '));
  const startField = String(e.RELAY_JIRA_START_FIELD || '').trim() || 'Start date';
  if (fieldList && !fieldList.some((x) => x && sameName(x.name, startField) && x.schema && x.schema.type === 'date')) lackingFacts.push('date field ' + startField);
  const config = await get('/configuration');
  if (!('failed' in config) && config.ok) { try { const j = await config.json(); if (!j || j.timeTrackingEnabled !== true) lackingFacts.push('time tracking'); } catch { lackingFacts.push('time tracking'); } }
  else if (!('failed' in config)) lackingFacts.push('time tracking');
  const perms = await get('/mypermissions?projectKey=' + s.project + '&permissions=CREATE_ATTACHMENTS');
  const granted = !('failed' in perms) && perms.ok ? await perms.json().catch(() => null) : null;
  if (granted && granted.permissions && granted.permissions.CREATE_ATTACHMENTS && granted.permissions.CREATE_ATTACHMENTS.havePermission === false) lackingFacts.push('permission to attach files');
  let board: { id: number; sprints: boolean; backlog: boolean } | null = null;
  const boards = await get('/rest/agile/1.0/board?projectKeyOrId=' + s.project);
  const first = !('failed' in boards) && boards.ok ? await boards.json().catch(() => null) : null;
  const boardId = first && Array.isArray(first.values) && first.values[0] ? Number(first.values[0].id) : 0;
  if (boardId) {
    const feats = await get('/rest/agile/1.0/board/' + boardId + '/features');
    const fj = !('failed' in feats) && feats.ok ? await feats.json().catch(() => null) : null;
    const on = (name) => !!(fj && Array.isArray(fj.features) && fj.features.some((x) => x && String(x.feature).toUpperCase() === name && String(x.state).toUpperCase() === 'ENABLED'));
    const backlog = on('BACKLOG'), sprints = on('SPRINTS');
    if (backlog || sprints) board = { id: boardId, sprints, backlog };
  }
  const boardNote = board ? 'The board of ' + s.project + ' has ' + [board.backlog && 'Backlog', board.sprints && 'Sprints'].filter(Boolean).join(' and ') + ' on, so the room puts each new issue on the board: into the active sprint, else the first column.' : '';
  const note = [lackingLine(resolve(given, names).lacking), typesLine(lackingTypes(typeNames), String(e.RELAY_JIRA_ISSUE_TYPE || '').trim() || 'Task'), relationsLine(lackingRelations(linkTypes, typeNames)), factsLine(lackingFacts), boardNote].filter(Boolean).join(' ');
  return { ok: true as const, ...(note ? { note } : {}), ...(board ? { board: { id: board.id, sprints: board.sprints } } : {}) };
}

export { check, isJira };
