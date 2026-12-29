// Wake conditions of a parked ticket (ticket 1489, part 2 of 1356). The person may give a parked ticket one condition,
// with "wake": { kind, target } on the move to Parked. Nothing moves the ticket: when the condition is met, Needs you gets
// one item (kind wake) with the ticket's reason, and only the person moves the ticket out of Parked.
//   date    target is a day, YYYY-MM-DD, in UTC. Met on that day and after it. Never unknown.
//   pr      target is a PR link. Met when the relay's PR reads say it merged. Not met while it is open or closed unmerged.
//   run     target is a workflow run's link or number. Met when the last read of the runs on a base branch (relay/main-ci.ts) shows it passed.
//   ticket  target is a ticket id. Met when that ticket is done or rejected. Not met while it is in any other status.
// A PR, run or ticket the relay cannot find is unknown, and unknown is never met. The relay asks nothing for this: it reads
// the answers it already keeps (relay/chat.ts, relay/pipeline.ts, relay/tasks.ts, relay/main-ci.ts, the ticket store).
//   wakeFrom(body)                  { wake } for a good "wake" (null for none), or { error: { code, message } }
//   stateOf(wake, facts, now)       'met', 'not-met' or 'unknown'
//   itemsOf(parked, facts, now)     the Needs you items of the parked tickets whose condition is met: one for each ticket and condition,
//                                   with the same id each time it is asked, so a second read adds none. The item ends when the ticket leaves
//                                   Parked or its condition changes.
// facts is { pr(link), run(target), ticket(id) }, each answering 'met', 'not-met' or null for not found. See relay/test/wake.test.ts.
import { oneLine } from './clean.ts';

const KINDS = ['date', 'pr', 'run', 'ticket'];
const dayOf = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
const validDay = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && dayOf(Date.parse(s + 'T00:00:00Z')) === s;
const PR = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/;
const RUN = /^(?:https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/actions\/runs\/)?(\d{1,20})(?:\/.*)?$/;
const TICKET = /^[\w.-]{1,20}$/;

const runIdOf = (target: unknown): string | null => { const m = RUN.exec(String(target || '')); return m ? m[1] : null; };

function wakeFrom(body: any): { wake: { kind: string; target: string } | null; error?: undefined } | { error: { code: string; message: string }; wake?: undefined } {
  const w = body && body.wake;
  if (w === undefined || w === null || w === '') return { wake: null };
  const bad = (message: string) => ({ error: { code: 'bad_wake', message } });
  if (typeof w !== 'object' || Array.isArray(w) || !KINDS.includes(w.kind)) return bad('"wake" is { "kind": "date", "pr", "run" or "ticket", "target": ... }.');
  const target = oneLine(w.target, 300);
  if (w.kind === 'date' && !validDay(target)) return bad('A date is a day as YYYY-MM-DD.');
  if (w.kind === 'pr' && !PR.test(target)) return bad('A PR is its link, https://github.com/<owner>/<repo>/pull/<number>.');
  if (w.kind === 'run' && !runIdOf(target)) return bad('A run is its link or its number.');
  if (w.kind === 'ticket' && !TICKET.test(target)) return bad('A ticket is its id.');
  return { wake: { kind: w.kind, target: w.kind === 'run' ? runIdOf(target) as string : target } };
}

function stateOf(wake: any, facts: any, now: number): 'met' | 'not-met' | 'unknown' {
  if (!wake || !KINDS.includes(wake.kind)) return 'unknown';
  if (wake.kind === 'date') return validDay(wake.target) ? (wake.target <= dayOf(now) ? 'met' : 'not-met') : 'unknown';
  const answer = facts && typeof facts[wake.kind] === 'function' ? facts[wake.kind](wake.target) : null;
  return answer === 'met' || answer === 'not-met' ? answer : 'unknown';
}

const WHAT = {
  date: (t: string) => 'the day ' + t + ' has come',
  pr: (t: string) => 'PR ' + t.split('/').pop() + ' merged',
  run: (t: string) => 'run ' + t + ' passed',
  ticket: (t: string) => 'ticket ' + t + ' closed'
};

function itemsOf(parked: any[], facts: any, now: number): { id: string; ticket: string; line: string }[] {
  const out: { id: string; ticket: string; line: string }[] = [];
  for (const t of parked || []) {
    if (!t || t.status !== 'parked' || !t.wake || stateOf(t.wake, facts, now) !== 'met') continue;
    out.push({
      id: 'wake|' + t.id + '|' + t.wake.kind + '|' + t.wake.target,
      ticket: String(t.id),
      line: oneLine('Look at ' + t.id + ' "' + oneLine(t.title, 80) + '": ' + WHAT[t.wake.kind as keyof typeof WHAT](t.wake.target) + '. You parked it because ' + (oneLine(t.parkedReason, 300) || 'no reason was given') + '. It stays in Parked until you move it.', 600)
    });
  }
  return out;
}

export { wakeFrom, stateOf, itemsOf, runIdOf, KINDS };
