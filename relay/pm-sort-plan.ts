// When Triage has grown enough that the relay asks the PM to sort it now (relay/pm-sort.ts), on top of the
// PM's schedule. A plain function with no side effects, so the tests run it without a relay.
//
//   growthOf({ count, last, now, inTurn }) -> { act, retryIn }
//   lowered(last, count) -> last, with its count lowered to the current Triage size when that is below GROW_AT, so a Triage that
//   was cleared and regrows to GROW_AT asks again.
//   count is the tickets in Triage. last is the sort the relay last sent: { at, count } (ms and Triage size then), or null.
//   inTurn says the PM is in a turn.
//   act is 'ask' (send the sort now), 'wait' (the PM is in a turn: try again), or 'none'. retryIn is the ms left
//   of the hour since the last sort, when only that holds it back.
//
// Triage reaching GROW_AT tickets asks once. After a sort, it asks again only when Triage has grown by GROW_BY
// since that sort, or has fallen below GROW_AT and reached it again. Never more than once in GAP_MS.
const GROW_AT = 20, GROW_BY = 10, GAP_MS = 60 * 60 * 1000;

function lowered(last: { at: number, count: number } | null, count: number) {
  return last && count < GROW_AT && last.count > count ? { at: last.at, count } : last;
}

function growthOf({ count, last, now, inTurn }: { count: number, last: { at: number, count: number } | null, now: number, inTurn: boolean }) {
  if (count < GROW_AT) return { act: 'none', retryIn: 0 };
  if (last && last.count >= GROW_AT && count < last.count + GROW_BY) return { act: 'none', retryIn: 0 };
  if (last && now - last.at < GAP_MS) return { act: 'none', retryIn: last.at + GAP_MS - now };
  if (inTurn) return { act: 'wait', retryIn: 0 };
  return { act: 'ask', retryIn: 0 };
}

export { growthOf, lowered, GROW_AT, GROW_BY, GAP_MS };
