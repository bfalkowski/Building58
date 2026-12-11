// GitHub's merge queue, for Autopilot's merge (relay/autopilot.ts). When the repo requires a queue,
// gh pr merge --merge does not merge: it adds the PR to the queue, which tests it merged with everything
// ahead of it and merges it only if that passes. gh pr view cannot say whether a PR is in the queue, so
// inQueue() asks GraphQL for isInMergeQueue of that one PR, through the one door (relay/gh.ts).
//   true   the PR is in the queue
//   false  it is not
//   null   gh did not answer, or sent something unreadable, so nothing is known
// A PR that is OPEN after its merge call and in the queue is queued: its task waits in the "queued"
// state, and it counts as merged, for the day's limit and for done, only once GitHub says MERGED. One
// that is OPEN and no longer in the queue was removed by it. relay/test/autopilot-queue.test.ts checks it.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const door = require('./gh.ts');

const PR_URL = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/pull\/(\d+)$/;
const QUERY = 'query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){pullRequest(number:$number){isInMergeQueue}}}';

async function inQueue(link, cwd) {
  const m = PR_URL.exec(link || '');
  if (!m) return null;
  try {
    const out = JSON.parse(await door.run(['api', 'graphql', '-f', 'query=' + QUERY, '-f', 'owner=' + m[1], '-f', 'name=' + m[2], '-F', 'number=' + m[3]], { cwd, timeout: 30000 }));
    const pr = out && out.data && out.data.repository && out.data.repository.pullRequest;
    return pr && typeof pr.isInMergeQueue === 'boolean' ? pr.isInMergeQueue : null;
  } catch (e) { return null; }
}

export { inQueue };
