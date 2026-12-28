// The child of relay/test/gh-requests-metrics.test.ts: one relay process. "count" sends a run of calls through relay/gh.ts, saves, waits for
// the save to finish and ends. "read" starts fresh on the same state folder and prints the counts Metrics would answer.
import * as store from '../store.ts';
import * as gh from '../gh.ts';
import * as metrics from '../metrics.ts';

if (process.argv[2] === 'count') {
  for (let i = 0; i < 3; i++) gh.count(['pr', 'list']);
  gh.count(['pr', 'merge', '7']);
  gh.count(['pr', 'view', '7']);
  gh.count(['pr', 'view', '8']);
  gh.count(['pr', 'comment', '8', '--body', 'x']);
  gh.count(['api', 'repos/o/r/issues/8/comments']);
  metrics.saveGithub();
  await store.flushWithin(store.inUse(), 5000);
} else {
  console.log(JSON.stringify(metrics.inputOf('c', '1d', 0).github));
}
process.exit(0);
