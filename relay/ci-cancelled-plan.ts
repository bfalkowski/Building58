// What to do with a PR head whose newest runs were cancelled and none is queued or in progress (relay/ci-cancelled.ts acts).
// GitHub cancels a run when a higher priority request of its concurrency group waits (ci-<pr> in .github/workflows/ci.yml).
// If no newer run follows, nothing reruns it, and a cancelled run is not a failure of the code, so no Dev is told to fix it.
// decide({ cancelled, head, rec }) answers one of:
//   none      nothing cancelled, or the rerun already happened and its answer is not in yet, or the head was handed over
//   rerun     the first time this head is seen with only cancelled runs: rerun them once
//   handover  a run that ended after the rerun was cancelled too: tell the person "CI did not run", with the cancel note
// cancelled is the list of { name, url, completedAt } that pipeline.cancelledOf gives. rec is { head, at, refused?, handed? } or null.
function decide({ cancelled, head, rec }) {
  if (!Array.isArray(cancelled) || !cancelled.length || !head) return { act: 'none' };
  if (!rec || rec.head !== head) return { act: 'rerun' };
  if (rec.refused || rec.handed) return { act: 'none' };
  if (cancelled.some((c) => c.completedAt > rec.at)) return { act: 'handover' };
  return { act: 'none' };
}

export { decide };
