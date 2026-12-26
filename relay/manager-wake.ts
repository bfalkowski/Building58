// When the manager gets a turn (relay/manager-watch.ts asks on each look). The manager has no timer of its own: a turn
// costs its whole context, and a turn after the 1 hour cache is gone writes all of it again (docs/token-use-facts.md).
// So the relay sends one turn only when something changed since the last one told it, and no turn when nothing did.
// A change is a stall the watch noted since then, a stall that opened or cleared, or a new trust level. A change waits
// until wakeMs (managerWakeMinutes, 50, under the cache's 60) have passed since the manager's last turn of any kind,
// so changes come as one turn inside the cache, and one that finds the cache gone goes at once. The daily jam review
// and the weekly retro count as turns (touch). The text puts what is the same in every turn first and what changed last.
// Nothing is written to a ticket, a setting or a note here: the manager's own notes on Needs you stay as they are.
// A turn that could not be typed is not counted, so the same change is tried again on the next look. It is saved
// under its own delivery key, so it never replaces the daily review or the retro. The text names at most the last 5
// notes. The state is in memory: the first look after a relay start only records where things stand.
//
//   consider({ channel, facts, now, wakeMs, send }) -> 'sent' | 'none' | 'waiting' | 'busy'
//     facts { notes: [{ seq, reason }], open: [stall keys], level }. send(text, done) types the text to the manager,
//     and done(problem) says if it went in.
//   wakeText(news, facts) -> the text: the stable instruction, then what changed
//   due({ changed, lastAt, now, wakeMs }) -> whether to send now
//   touch(channel, now)  a turn typed by another part of the relay
const STABLE = 'Something changed in the room since your last turn. Read bun ticket.ts manager, say on Needs you what the person must know, and lower the trust level only by the rules in your brief. Do not set a timer or a loop: the room types to you when something changed. What changed:';

const seen = new Map<string, any>();
const touched = new Map<string, number>();
const busy = new Set<string>();

const digestOf = (facts) => JSON.stringify({ open: [...facts.open].sort(), level: facts.level === undefined ? null : facts.level });

function wakeText(news, facts) {
  const lines = news.slice(-5).map((n) => n.reason);
  const level = facts.level === null || facts.level === undefined ? '' : ' Trust level now: ' + facts.level + '.';
  return STABLE + ' ' + (lines.length ? lines.join(' ') : 'No new stall note.') + ' Stalls open: ' + (facts.open.length ? facts.open.join(', ') : 'none') + '.' + level;
}

function due({ changed, lastAt, now, wakeMs }) {
  return !!changed && now - lastAt >= wakeMs;
}

function touch(channel, now) { touched.set(channel, now); }

function consider({ channel, facts, now, wakeMs, send }) {
  if (busy.has(channel)) return 'busy';
  const was = seen.get(channel);
  if (!was) { seen.set(channel, { seq: Math.max(0, ...facts.notes.map((n) => n.seq)), digest: digestOf(facts), at: 0 }); return 'none'; }
  const news = facts.notes.filter((n) => n.seq > was.seq);
  const changed = news.length > 0 || digestOf(facts) !== was.digest;
  if (!changed) return 'none';
  const lastAt = Math.max(was.at, touched.get(channel) || 0);
  if (!due({ changed, lastAt, now, wakeMs })) return 'waiting';
  busy.add(channel);
  const top = Math.max(was.seq, ...news.map((n) => n.seq)), digest = digestOf(facts);
  send(wakeText(news, facts), (problem) => {
    busy.delete(channel);
    if (!problem) { seen.set(channel, { seq: top, digest, at: now }); touched.set(channel, now); }
  });
  return 'sent';
}

export { consider, wakeText, due, touch, digestOf, STABLE };
