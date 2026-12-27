// The protected slot for a merge by the person (ticket 1937, Ladder 6, part of epic 1931). A PR that only the person merges (a protected file) waits for
// them, and main requires an up-to-date branch and drops an approval on a new push. CI takes minutes, and the room's own merges moved main inside each
// window, so the PR went behind again three times (PR 1910). So when such a PR has a merge verdict at its head with green CI, the room gives it a slot
// in the line of its own merges: it updates the PR with main, and merges nothing else until the slot ends. A plain function with no side effects.
//   stepOf({ slot, me, now, limitMs, used, act }) -> { act: 'open' | 'keep' | 'end' | 'none', update, ready, why }
//     slot    { pr, since, ready } or null: the one open slot of a channel. me is this PR. act is what the plan says of this PR now: merge (reviewed,
//             green, up to date), update (the same but behind main), or anything else.
//     used    this PR had its slot once already, so it is not given another: one slot for a PR, and the person decides after that.
//     open    no slot is open and the PR is reviewed and green: it takes the slot, and update says whether to update with main first.
//     keep    the slot is this PR's and has not run out: update when it went behind again, ready when it is up to date and green on the new head.
//     end     the slot ran out (since + limitMs) or the PR is gone, and the room goes on.
//     none    another PR holds the slot, or this one is not reviewed and green yet, or the limit is 0 (no slot).
//   holdOf({ slot, me, now, limitMs }) -> null, or { why }: whether a merge of PR me is refused now. Every PR but the slot's is refused while the slot is
//     open, and one merges again the moment the limit passes, whether or not anything ended the slot. The person's own merge is never asked.
const live = (slot, now, limitMs) => !!slot && limitMs > 0 && now < slot.since + limitMs;
const numberOf = (pr) => '#' + String(pr || '').split('/').pop();

function stepOf({ slot, me, now, limitMs, used, act }) {
  const mine = !!slot && slot.pr === me;
  if (mine) {
    if (!live(slot, now, limitMs)) return { act: 'end', update: false, ready: false, why: 'The slot of PR ' + numberOf(me) + ' ran out, so the room merges again.' };
    return { act: 'keep', update: act === 'update', ready: act === 'merge', why: 'The slot of PR ' + numberOf(me) + ' is open.' };
  }
  if (live(slot, now, limitMs) || used || limitMs <= 0 || !['merge', 'update'].includes(act)) return { act: 'none', update: false, ready: false, why: '' };
  return { act: 'open', update: act === 'update', ready: act === 'merge', why: 'PR ' + numberOf(me) + ' is reviewed and green, so it takes the slot.' };
}

function holdOf({ slot, me, now, limitMs }) {
  if (!live(slot, now, limitMs) || slot.pr === me) return null;
  const left = Math.max(1, Math.ceil((slot.since + limitMs - now) / 60000));
  return { why: 'PR ' + numberOf(slot.pr) + ' holds the slot for a merge by the person, so nothing else merges for up to ' + left + ' more minutes.' };
}

const openOf = ({ slot, now, limitMs }) => live(slot, now, limitMs);
const readyLine = (pr) => 'PR ' + numberOf(pr) + ' is green and up to date now, approve and merge.';

export { stepOf, holdOf, openOf, readyLine };
