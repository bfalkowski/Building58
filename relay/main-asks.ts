// How many times in a row a PR was asked to merge main (ticket 2229, part 2). Each ask at a new head counts
// once: the same head asked again (Autopilot looks again) adds nothing. A head that follows the last asked head
// with a merge of origin/main in it adds one. Any other push (the Dev's own work, or a head the checkout cannot
// show) starts the count again at 1. More than LIMIT in a row is a failure: relay/failures.ts askedMain sends it
// to the PR's failure channel for the Lead, with the count. The counts live in memory: a restart starts them again,
// which at worst waits for LIMIT more asks. relay/test/main-asks.test.ts holds the rules.
import { mergedMain } from './merged-main.ts';

const LIMIT = 3;
const kept = new Map<string, { head: string; n: number }>();

function next(prev, head, merged) {
  if (prev && prev.head === head) return { n: prev.n, fresh: false };
  return { n: prev && merged ? prev.n + 1 : 1, fresh: true };
}

async function record(key, head, git?) {
  const prev = kept.get(key) || null;
  const merged = !!prev && prev.head !== head && !!git && await mergedMain(git, prev.head, head);
  const got = next(prev, head, merged);
  kept.set(key, { head, n: got.n });
  return { ...got, over: got.fresh && got.n > LIMIT };
}
const forget = (key) => { kept.delete(key); };

export { LIMIT, next, record, forget };
