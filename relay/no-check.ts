// Acts on one step of noCheckStep (relay/autopilot-plan.ts): closes and reopens a PR whose head has
// no check, and hands the task over when that fails. The calls come in as arguments, so the tests
// can stub them. deps builds those calls from the PR, the repo and the Dev, so one test can check each lands in the right place.

async function run(step, rec, d) {
  if (step.act !== 'reopen') {
    Object.assign(rec, step.track); d.save();
    if (step.act === 'person') { rec.act = 'person'; d.handOver(step.why + ' PR ' + d.number + ', ' + d.stamp() + '.', step.reason); return true; }
    return false;
  }
  try { await d.close(); } catch (e) { d.note('closing it to start CI failed: ' + e.message); return false; }
  Object.assign(rec, step.track); d.save();
  try { await d.reopen(); } catch (e) {
    const again = await d.reopen().then(() => true, () => false);
    if (!again) { d.handOver('Autopilot closed the PR to start CI and could not reopen it: ' + e.message + '. The PR is closed.', 'no-ci'); return true; }
  }
  rec.why = step.why; rec.act = 'wait'; d.save();
  d.note(step.why);
  return true;
}

function deps(a) {
  return {
    close: () => a.gh(['pr', 'close', a.pr], a.repo), reopen: () => a.gh(['pr', 'reopen', a.pr], a.repo),
    save: a.save, number: a.number, stamp: a.stamp, note: (text) => a.note(a.who + ': ' + text),
    handOver: (why, reason) => a.handOver(why, reason, a.head),
  };
}

export { run, deps };
