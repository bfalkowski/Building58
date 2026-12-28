// The child of relay/test/gh-requests-metrics.test.ts: one relay process. "count" sends a run of calls through relay/gh.ts, saves, and
// ends. "read" starts fresh on the same state folder and prints the counts Metrics would answer.
import fs from 'fs';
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
  const before = metrics.githubState();
  const spy = [], realOpen = fs.openSync;
  fs.openSync = (...a) => { spy.push(String(a[0])); return realOpen(...(a as [any, any, any])); };
  metrics.saveGithub();
  fs.openSync = realOpen;
  console.log(JSON.stringify({ before, spy, after: fs.existsSync(metrics.FILE), state: metrics.githubState(), tapped: gh.made(), saveFn: String(store.inUse().save).slice(0, 200), env: Object.keys(process.env).filter((k) => /RELAY|ROOM|STORE|POSTGRES|BUN|NODE|SAVE/.test(k)), file: metrics.FILE, dir: fs.readdirSync(process.env.RELAY_STATE_DIR).filter((n) => !n.endsWith('.lock')) }));
} else {
  console.log(JSON.stringify(metrics.inputOf('c', '1d', 0).github));
}
process.exit(0);
