// A hold has a reason and a date to look again, and a container is never work (ticket 2117, part 1).
//   holdFrom(body, now)       the reason (one line, up to 200 characters) and the date (YYYY-MM-DD, after today) of a new hold, from the
//                             edit route's holdReason and holdUntil. A missing reason says none was given, and a missing date is 7 days on,
//                             so every hold the relay sets has a day to look again. A bad date or a long reason is { error: { code, message } }.
//   lookAgainOf(tickets, now) the Needs you items of holds whose day has come: a ticket in Triage or Ready with mark hold and a holdUntil that is
//                             today or before. One item for each ticket and date, the same each time it is asked, so it shows once. A hold with no
//                             date (set before this) has none. Clearing the hold, or moving the date, ends the item.
//   pmMayClear(ticket, now)   null when the PM may clear the hold, else why not: only after the look again date, so the reason has had its day,
//                             and never a hold with no date. The PM clears it through the edit route with mark null, nothing else.
//   containerWhy              what heldBack says for a ticket marked container: an epic that holds other tickets and is never started.
// A container is set through the edit route's container (true or false), by the person only. See relay/test/ticket-hold.test.ts.
import { oneLine } from './clean.ts';

const DAY = 86400000, MAX_REASON = 200, DEFAULT_DAYS = 7;
const containerWhy = 'It is a container for other tickets, an epic, and is never started. The work is in the tickets it holds.';
const dayOf = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
const validDay = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && dayOf(Date.parse(s + 'T00:00:00Z')) === s;
const mine = (t: any): boolean => !!t && t.mark === 'hold' && ['triage', 'ready'].includes(t.status);

function holdFrom(body: any, now: number): { reason?: string; until?: string; error?: { code: string; message: string } } {
  const reason = oneLine(body && body.holdReason, MAX_REASON + 1);
  if (reason.length > MAX_REASON) return { error: { code: 'bad_hold_reason', message: 'Keep the reason for a hold to ' + MAX_REASON + ' characters.' } };
  const given = body && body.holdUntil;
  if (given !== undefined && given !== null && given !== '') {
    if (!validDay(given) || given <= dayOf(now)) return { error: { code: 'bad_hold_until', message: 'holdUntil is a day after today in UTC, as YYYY-MM-DD.' } };
    return { reason: reason || 'No reason given.', until: given };
  }
  return { reason: reason || 'No reason given.', until: dayOf(now + DEFAULT_DAYS * DAY) };
}

function lookAgainOf(tickets: any[], now: number): { id: string; ticket: string; line: string }[] {
  const today = dayOf(now);
  return (tickets || []).filter((t) => mine(t) && validDay(t.holdUntil) && t.holdUntil <= today).map((t) => ({
    id: 'hold-look|' + t.id + '|' + t.holdUntil,
    ticket: String(t.id),
    line: oneLine('Look again at ' + t.id + ' "' + oneLine(t.title, 80) + '": it was put on hold until ' + t.holdUntil + ' (' + oneLine(t.holdReason, 200) + '). Clear the hold if the reason is gone, or give it a new date. The PM may clear it too.', 600)
  }));
}

function pmMayClear(t: any, now: number): string | null {
  if (!mine(t)) return 'The ticket is not on hold.';
  if (!validDay(t.holdUntil)) return 'The hold has no look again date, so only the person clears it.';
  if (t.holdUntil > dayOf(now)) return 'The look again date, ' + t.holdUntil + ', has not come. Only the person clears the hold before it.';
  return null;
}

export { holdFrom, lookAgainOf, pmMayClear, containerWhy, dayOf };
