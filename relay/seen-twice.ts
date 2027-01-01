// Seen twice (ticket 1351, part 2): a lesson the room saw a second time, with no check ticket and not marked cannot
// check, puts one item on Needs you, kind seen-twice, "Seen twice: <lesson>". One item for each lesson, however many
// sightings it has, until the person answers; an item nobody answers stays, and the lesson keeps counting sightings
// (relay/lessons.ts). It shows while Use lessons is on, since an answer writes the lesson.
//
// The item carries the two newest sightings (the ticket or PR, and the quote) and a drafted ticket for a relay check:
// a title, and a body in the ticket form (relay/ticket-form.ts) with the sightings, what the relay would refuse, flag or test, and the
// test that fails before the check and passes after it. It names no file, since the lesson holds none. The person edits both before they answer.
// Every quote goes through oneLine and keepLines (relay/clean.ts), loses backticks and "$(" so it cannot run as a
// command, and the final text is refused with 400 holds_a_secret when the secret check finds a key in it.
//
// Three answers, POST /needs-you/seen-twice {lesson, answer, title, text, priority, kind}, the person only:
//   file    files the ticket in Triage (priority high unless the person picks another, kind feature or jam), then sets
//           it as the lesson's check. A ticket that is filed and not linked says so, with its id, and the lesson stays.
//           The ticket carries the repo of the newest sighting's ticket that has
//           one (repoOfSightings), else the lesson's repo, so it can start once approved. The base stays the repo's default, as a sighting's base may be gone.
//   cannot  marks the lesson cannot check, so it is proposed no more.
//   drop    retires the lesson, with the reason "dropped at Seen twice".
// 404 no_lesson for a lesson that is not waiting, 400 bad_param for another answer, priority or kind.
import * as lessons from './lessons.ts';
import * as config from './config.ts';
import * as ticketsModule from './tickets.ts';
import { oneLine, keepLines, noHidden } from './clean.ts';
import { formBody } from './ticket-form.ts';

const TITLE_MAX = 120, BODY_MAX = 6000, SHOWN = 2;
const KINDS = ['feature', 'jam'];
const PRIORITIES = ['high', 'normal', 'low'];
const ANSWERS = ['file', 'cannot', 'drop'];

const plain = (v: any, n: number) => oneLine(noHidden(String(v == null ? '' : v)).replace(/`|\$\(/g, ''), n);
const waiting = (l: any) => !l.retired && !l.check && !l.cannotCheck && l.seen.length >= 2;

function repoOfSightings(l: any, all: any[]) {
  for (const s of [...l.seen].reverse()) {
    const t = s.ticket ? all.find((x: any) => String(x.id) === String(s.ticket) && x.repo) : null;
    if (t) return { repo: t.repo, base: undefined };
  }
  return { repo: l.repo === 'all' ? undefined : l.repo, base: undefined };
}

function draftOf(l: any) {
  const said = l.seen.slice(-SHOWN).map((s: any) => '- ' + [s.ticket ? 'ticket ' + plain(s.ticket, 40) : '', s.pr ? 'PR ' + plain(s.pr, 120) : ''].filter(Boolean).join(', ') + (s.quote ? ': "' + plain(s.quote, 300) + '"' : ' (no quote)')).join('\n');
  const mistake = plain(l.text, 300);
  return {
    title: 'Relay check: ' + mistake.replace(/[.\s]+$/, ''),
    text: formBody({
      'Why': 'The room saw this mistake twice (lesson ' + l.id + '): ' + mistake + '\n\nSightings:\n' + said,
      'What to build': 'A rule the relay runs stops this mistake: ' + mistake + ' The check refuses, flags or tests it, so no line in a brief has to.',
      'Acceptance criteria': '- [ ] One test fails before the check and passes after it, with an input the check must refuse next to one it must allow.',
      'How to verify': 'Run the test on main before the change and see it fail, then after the change and see it pass.',
      'Blocked by': 'none',
      'Out of scope': 'A new line in a brief or a lesson: those cover the gap only until the check merges.',
    })
  };
}

function needsOf() {
  if (!config.get('lessons')) return [];
  return lessons.list().filter(waiting).map((l) => {
    const d = draftOf(l);
    return { id: 'seen-twice ' + l.id, lesson: l.id, line: 'Seen twice: ' + plain(l.text, 200) + ' It was seen ' + l.seen.length + ' times. The latest two: ' + l.seen.slice(-SHOWN).map((s: any) => (s.ticket ? 'ticket ' + plain(s.ticket, 40) : s.pr ? 'PR ' + plain(s.pr, 120) : 'unnamed') + (s.quote ? ' "' + plain(s.quote, 200) + '"' : '')).join('; ') + '. A ticket for a relay check is drafted: edit it, then file it, or say the relay cannot check this, or drop the lesson.', draft: d };
  });
}

const fail = (status: number, error: string, message: string): [number, any] => [status, { ok: false, error, message }];

async function answer(channel: string, body: any): Promise<[number, any]> {
  const b = body && typeof body === 'object' ? body : {};
  if (!ANSWERS.includes(b.answer)) return fail(400, 'bad_param', 'answer is file, cannot or drop.');
  const l = lessons.list().find((x) => x.id === b.lesson);
  if (!l || !config.get('lessons') || !waiting(l)) return fail(404, 'no_lesson', 'That lesson is not waiting on Seen twice.');
  if (b.answer === 'cannot') return lessons.change(l.id, { cannotCheck: true });
  if (b.answer === 'drop') return lessons.change(l.id, { retire: 'dropped at Seen twice' });
  const priority = b.priority === undefined ? 'high' : b.priority, kind = b.kind === undefined ? 'feature' : b.kind;
  if (!PRIORITIES.includes(priority)) return fail(400, 'bad_param', 'priority is high, normal or low.');
  if (!KINDS.includes(kind)) return fail(400, 'bad_param', 'kind is feature or jam.');
  const d = draftOf(l);
  const title = b.title === undefined ? oneLine(d.title, TITLE_MAX) : oneLine(noHidden(String(b.title)), TITLE_MAX + 1);
  const text = b.text === undefined ? d.text : keepLines(noHidden(String(b.text)), BODY_MAX + 1).trim();
  if (!title || title.length > TITLE_MAX) return fail(400, 'bad_text', 'The title is 1 to ' + TITLE_MAX + ' characters.');
  if (!text || text.length > BODY_MAX) return fail(400, 'bad_text', 'The body is 1 to ' + BODY_MAX + ' characters.');
  const secret = lessons.holdsSecret(title + '\n' + text);
  if (secret) return fail(400, 'holds_a_secret', 'Not filed: the ticket looks like it holds ' + secret + '. Name it, and leave its value out.');
  const [status, out] = await ticketsModule.fileAsRelay(channel, { title, text, priority, kind, ...repoOfSightings(l, await ticketsModule.listAll(channel)), triage: true });
  if (status >= 400 || !out || !out.ticket) return [status >= 400 ? status : 502, { ok: false, error: (out && out.error) || 'not_filed', message: 'Not filed: ' + ((out && out.message) || 'the ticket store did not take it') + '. The lesson is as it was.' }];
  const id = String(out.ticket.id);
  const [linked, res] = lessons.change(l.id, { check: id });
  if (linked !== 200) return fail(500, 'not_linked', 'Ticket ' + id + ' is filed in Triage, but it could not be set as the check of ' + l.id + ': ' + (res.message || linked) + ' Set it with ticket.ts lessons, or drop the ticket.');
  return [200, { ok: true, ticket: id, lesson: res.lesson }];
}

export { needsOf, answer, draftOf, waiting, repoOfSightings };
