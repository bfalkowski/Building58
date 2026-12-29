// The context receipt of a session that is not a Dev started from a task: the Lead, the PM, a reviewer, the manager, the COO
// and the security officer (relay/receipt.ts). Each role's brief is made in named parts, as briefing(task, sink) is in relay/tasks.ts:
// the brief function takes a sink and pushes each part into it with keeper(sink), and the text it returns is the same as before.
//
//   keeper(sink)(name, text, how?)       relay/brief-parts.ts: pushes a brief part and returns the text, so it wraps a piece in place
//   record(sessionId, role, sink, opts)  adds to the session's receipt each part in the sink (not loaded until delivered), the role's
//                                        skills by file, and each opts.lessons entry ({ id, text }, the line the brief types) as a lesson part; opts.repo finds repo skills
//   done(sessionId, then)                a done callback for delivery.promptOnce or a delivery's on: it marks the typed parts
//                                        loaded, or not loaded with the reason, then calls then(problem)
// A session with no receipt, or no session id, is skipped: a receipt never stops work.
import * as receipt from './receipt.ts';
import * as skillsModule from './skills.ts';
import { keeper } from './brief-parts.ts';
import type { Piece } from './brief-parts.ts';


function record(sessionId: string | null | undefined, role: string, sink: Piece[], opts: { repo?: string; lessons?: { id: string; text: string }[] } = {}) {
  if (!sessionId) return null;
  return receipt.add(sessionId, [
    ...sink.map((x) => receipt.part(x.kind, x.name, x.text, x.how, x.how !== 'typed', 'not delivered yet')),
    ...skillsModule.named(role, { repo: opts.repo }).map((k) => receipt.filePart('skill', k.name, k.file)),
    ...(opts.lessons || []).map((l) => receipt.part('lesson', l.id, l.id + ' ' + l.text, 'typed', false, 'not delivered yet'))
  ]);
}

const done = (sessionId: string | null | undefined, then: any) => (problem?: string | null) => {
  if (sessionId) receipt.delivered(sessionId, !problem, problem || undefined);
  then(problem);
};

export type { Piece };
export { keeper, record, done };
