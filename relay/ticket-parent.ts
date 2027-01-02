// The parent of a ticket (ticket 2509, plan 1 of docs/design/jira-project.md). A ticket may carry `parent`, the id of a container
// (an epic) in the room or a Jira key of the shape KEY-N (only the shape is checked: the route cannot read Jira), and `noParentWhy`,
// one line that says why it has none.
//   (KEY is the shape of a Jira key, such as B58-12.)
//   mayAsk(agent, standing)   null when the asker may set the fields: the person (no agent) and the standing PM. Else the reason for 403.
//   fieldsFrom(body, all, selfId)
//                             { parent, noParentWhy } with only the fields the body gave (null clears one), or { error: [status, body] }.
//                             A parent names a container in `all` or a Jira key, never the ticket itself: 400 bad_parent. A reason is
//                             one line of up to MAX_WHY characters: 400 bad_no_parent_why.
//   missing(jira, container, parent, noParentWhy)
//                             true when the rule refuses: Jira is the store or the mirror, the ticket is no container and it has neither
//                             a parent nor a reason. With GitHub as the only store the rule never applies.
//   jiraOn(env)               true when RELAY_TICKET_STORE or RELAY_TICKET_MIRROR is Jira (relay/jira-start.ts isJira).
// Tests: relay/test/ticket-parent.test.ts.
import { oneLine } from './clean.ts';
import { isJira } from './jira-start.ts';

const KEY = /^[A-Z][A-Z0-9_]{1,9}-[1-9]\d{0,8}$/;
const MAX_WHY = 200;
const FIELDS = ['parent', 'noParentWhy'];

const jiraOn = (env) => isJira(env.RELAY_TICKET_STORE) || isJira(env.RELAY_TICKET_MIRROR);

function mayAsk(agent, standing) {
  if (!agent) return null;
  if (agent.role !== 'pm') return 'Only the person and the standing PM set a ticket\'s parent or noParentWhy.';
  return standing ? null : 'Another PM is running, and only the standing PM, or else the newest running PM, may set a parent.';
}

function fieldsFrom(body, all, selfId): Record<string, any> {
  const out: Record<string, any> = {};
  const bad = (error, message): Record<string, any> => ({ error: [400, { ok: false, error, message }] });
  if (body.parent !== undefined) {
    if (body.parent === null || body.parent === '') out.parent = null;
    else {
      const id = typeof body.parent === 'string' || typeof body.parent === 'number' ? String(body.parent).trim() : '';
      if (id === String(selfId)) return bad('bad_parent', 'A ticket cannot be its own parent.');
      const box = all.find((t) => t.id === id);
      if (!(box ? box.container === true : KEY.test(id))) return bad('bad_parent', 'The parent is a container ticket of the room, or a Jira epic key such as ABC-12. ' + (id ? JSON.stringify(id.slice(0, 40)) + ' is neither.' : 'Give its id.'));
      out.parent = id;
    }
  }
  if (body.noParentWhy !== undefined) {
    const raw = body.noParentWhy === null ? '' : body.noParentWhy;
    const why = typeof raw === 'string' ? oneLine(raw, MAX_WHY + 1) : '';
    if (raw !== '' && (!why || why.length > MAX_WHY)) return bad('bad_no_parent_why', 'Give noParentWhy as one line of up to ' + MAX_WHY + ' characters.');
    out.noParentWhy = why || null;
  }
  return out;
}

const missing = (jira, container, parent, noParentWhy) => !!jira && !container && !parent && !noParentWhy;

export { FIELDS, jiraOn, mayAsk, fieldsFrom, missing };
