// Acts on one step of noCheckStep (relay/autopilot-plan.js): closes and reopens a PR whose head has
// no check, and hands the task over when that fails. The calls come in as arguments, so the tests
// can stub them. See docs/manual/roles.html#autopilot-no-check.
'use strict';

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

module.exports = { run };
