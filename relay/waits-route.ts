// GET /waits: the work table (relay/waits.ts) for the person and the manager's token. Answers { ok, at, waits: [row] } with every row of the
// channel and the rows of the whole room (channel *), the soonest look again first. A row is { item: { kind, id }, channel, state, owner, code, reason,
// pr, since, lookAt, step, tries }. Any other session's token gets 403 person_only, and a request from another site 403 local_only.
// The room page list (office/waits.js) reads it. The test is relay/test/waits-route.test.ts.
import * as waits from './waits.ts';
import { localOnly } from './local-only.ts';

async function handle(req: any, res: any, channel: string, rest: string, ctx: any): Promise<boolean> {
  if (rest !== '/waits') return false;
  const deny = localOnly(req, ctx.port);
  if (deny) { ctx.problem(res, 403, 'local_only', deny); return true; }
  if (ctx.agent && !(ctx.agent.role === 'manager' && !ctx.agent.lead)) { ctx.problem(res, 403, 'person_only', 'Only the person and the manager read the work table.'); return true; }
  if (req.method !== 'GET') { ctx.problem(res, 405, 'method', 'GET reads the work table.'); return true; }
  const rows = waits.list().filter((r) => r.channel === channel || r.channel === '*').sort((a, b) => Date.parse(a.lookAt) - Date.parse(b.lookAt));
  ctx.send(res, 200, { ok: true, at: new Date().toISOString(), waits: rows });
  return true;
}

export { handle };
