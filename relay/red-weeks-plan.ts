// Red runs on main for each week, and how many were a timeout in a test the merged PR did not touch, as plain
// functions of what the relay already keeps, so the tests run them on made-up data. relay/main-red.ts reads the
// failed log of a new red, with the files its merge changed, and marks the red record (relay/updates.ts). The Metrics card "Red runs on main" shows the result.
//
//   timeoutOf(log, changed)   true when the failed log says a test timed out and none of the failing test files is among the files the merged PR changed (a file counts by its name, as in relay/flake-plan.ts); false otherwise
//   weeks(reds, now, count)   the last count weeks (4 by default), oldest first, each { from, to, reds, timeouts }: a week is 7 days back from now, a red counts in the week of its since (the same reds the Improving card counts), and a timeout is a red marked timeout true. A red not yet read has timeout null and is not a timeout
import * as flake from './flake-plan.ts';

const DAY = 24 * 60 * 60 * 1000;
const WEEK = 7 * DAY;
const WEEKS = 4;
const TIMEOUT = /timed out|timeout/i;

function timeoutOf(log, changed) {
  const text = String(log || '');
  if (!TIMEOUT.test(text)) return false;
  return !flake.ownFailure(flake.testsOf(text), changed);
}

function weeks(reds, now, count = WEEKS) {
  const out = [];
  for (let i = count - 1; i >= 0; i--) out.push({ from: new Date(now - (i + 1) * WEEK).toISOString(), to: new Date(now - i * WEEK).toISOString(), reds: 0, timeouts: 0 });
  for (const r of reds || []) {
    const at = Date.parse(r.since), age = now - at;
    if (!Number.isFinite(at) || age < 0 || age >= count * WEEK) continue;
    const w = out[count - 1 - Math.floor(age / WEEK)];
    w.reds++;
    if (r.timeout === true) w.timeouts++;
  }
  return out;
}

export { WEEKS, timeoutOf, weeks };
