// How many desks the room has: the setting ROOM_DESKS, default 9. Three are seats (the Lead, the PM and the
// manager), so the rest are worker desks. A value that is not a whole number from 4 (3 seats and one worker) to
// 20 is refused with a line in the log, and the room uses 9. relay/terminal.ts reads it once at start and serves
// it on GET /terminals and GET /floor, so the page never holds a number of its own. ticketsFit(desks, tickets) is
// the rule that Tickets at once (autopilotAtOnce) needs a Dev for each ticket and one desk free for a review: it
// answers null when they fit, else the sentence that relay/config.ts refuses a setting with.
const DEFAULT_DESKS = 9;
const MIN_DESKS = 4;
const MAX_DESKS = 20;
const SEAT_DESKS = 3;

function desksFrom(value, log) {
  if (value === undefined || String(value).trim() === '') return DEFAULT_DESKS;
  const text = String(value).trim();
  const n = Number(text);
  if (/^\d+$/.test(text) && n >= MIN_DESKS && n <= MAX_DESKS) return n;
  if (log) log('ROOM_DESKS=' + text.slice(0, 40) + ' is refused: it must be a whole number from ' + MIN_DESKS + ' to ' + MAX_DESKS + '. Using ' + DEFAULT_DESKS + ' desks.');
  return DEFAULT_DESKS;
}

function ticketsFit(desks, tickets) {
  const workers = desks - SEAT_DESKS, most = Math.max(1, workers - 1);
  if (tickets <= most) return null;
  return 'Tickets at once is ' + tickets + ', but ' + desks + ' desks leave ' + workers + ' for Devs and reviewers: each ticket needs a Dev and one desk stays free for a review, so at most ' + most + ' tickets at once. Raise Desks first.';
}

export { ticketsFit, desksFrom, DEFAULT_DESKS, MIN_DESKS, MAX_DESKS, SEAT_DESKS };
