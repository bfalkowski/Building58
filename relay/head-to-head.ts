// Head-to-head: one ticket, two skill sets, two Devs. The person starts it with POST /tickets/:id/start and
// {"headToHead": {"sets": ["plugins", "ours"]}} (relay/tickets.ts). The room makes two tasks on the ticket, each in its own
// checkout and branch, one per set (task.skillSet, relay/skills.ts), and marks both with task.headToHead = { id, side, role }:
// id is shared, side is a or b. Each opens its own PR, and a fresh reviewer reviews each with the same brief, which never
// names a set (relay/checkouts.ts reviewPrompt).
//
// Neither PR merges by itself: step() hands the merge of either to the person (relay/autopilot.ts decideFor), who merges one
// or none through the relay or on GitHub, and closes the other. Only a person starts one, since it costs two Devs and two
// reviews for one ticket. Only the Dev role is built; a reviewer head-to-head is refused with not_built.
// The ticket follows the side whose PR merged (tasks.ofTicket), and when that side is Done the other side is moved to Done too
// (the state hook in relay/tickets.ts), so the ticket's status and its Done move do not follow side a alone.
// The side-by-side result is ticket 1516.
import crypto from 'crypto';

const ROLES = ['dev'];
const SIDES = ['a', 'b'];
const WHY = 'It is one side of a head-to-head, so only a person merges it: merge one, or none, and close the other.';

type Plan = { ok: boolean; id?: string; sets?: [string, string]; role?: string; status?: number; error?: string; message?: string };
const bad = (error: string, message: string, status = 400): Plan => ({ ok: false, status, error, message });

function plan(raw: any): Plan {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return bad('bad_head_to_head', 'headToHead is {"sets": [first, second]}.');
  const role = raw.role === undefined ? 'dev' : raw.role;
  if (role === 'reviewer') return bad('not_built', 'A head-to-head of two reviewers is not built yet. Only the Dev role is.');
  if (!ROLES.includes(role)) return bad('bad_head_to_head', 'role is dev.');
  const sets = raw.sets;
  if (!Array.isArray(sets) || sets.length !== 2 || sets.some((s) => typeof s !== 'string' || !s)) return bad('bad_head_to_head', 'sets are two skill set names, one for each Dev.');
  if (sets[0] === sets[1]) return bad('bad_head_to_head', 'The two sets must differ: a head-to-head of one set with itself shows nothing.');
  return { ok: true, id: crypto.randomBytes(3).toString('hex'), sets: [sets[0], sets[1]], role };
}

const sideOf = (p: Plan, n: number) => ({ id: p.id, side: SIDES[n], role: p.role });
const isSide = (task) => !!task && !!task.headToHead && typeof task.headToHead.id === 'string';
const step = (task) => (isSide(task) ? { act: 'person', reason: 'head-to-head', cond: 'head-to-head', why: WHY } : null);
const pairOf = (list, task) => (isSide(task) ? list.filter((t) => isSide(t) && t.headToHead.id === task.headToHead.id) : []);

export { plan, sideOf, isSide, step, pairOf, WHY, SIDES };
