// Whether main requires a PR to be up to date before it merges (branch protection, required_status_checks.strict), and what GitHub
// said when it refused to update a PR branch. Plain functions over gh's answers, so the tests need no relay.
// strictOf reads the protection's answer: a body that is not JSON, or has no strict, counts as off and says so.
// readStrict asks gh once for a repo and branch through the one gh door (relay/gh.ts) and keeps the answer for MAX_AGE_MS or until
// forgetStrict (the start of each Autopilot pass). A refused read (the token may lack admin) counts as off and the reason is kept for the log.
// refusal sorts the error of the update call: workflow (main's new commits change .github/workflows, which the App may not push, so a person
// hands over), conflict (the Dev merges main), moved (the head changed, so the next pass looks again), failed (anything else).
import * as ghDoor from './gh.ts';

const MAX_AGE_MS = 60 * 1000;
const kept = new Map();

function parsed(text) {
  try { return JSON.parse(text); } catch (e) { return null; }
}
function strictOf(text) {
  const got = parsed(text);
  if (got && typeof got.strict === 'boolean') return { strict: got.strict };
  return { strict: false, why: 'GitHub\'s answer about the branch protection could not be read, so up-to-date branches count as off.' };
}

async function readStrict(repo, branch, now = Date.now()) {
  const key = repo + ' ' + branch, have = kept.get(key);
  if (have && now - have.at < MAX_AGE_MS) return have.value;
  let value;
  try {
    value = strictOf(await ghDoor.run(['api', 'repos/{owner}/{repo}/branches/' + branch + '/protection/required_status_checks'], { cwd: repo }));
  } catch (e) {
    value = { strict: false, why: 'gh could not read the branch protection of ' + branch + ' (' + e.message + '), so up-to-date branches count as off.' };
  }
  kept.set(key, { at: now, value });
  return value;
}
const forgetStrict = () => kept.clear();

function refusal(text) {
  const said = String(text || '');
  if (/workflow/i.test(said)) return { kind: 'workflow' };
  if (/conflict/i.test(said)) return { kind: 'conflict' };
  if (/expected head sha|head ref/i.test(said)) return { kind: 'moved' };
  return { kind: 'failed' };
}

export { strictOf, readStrict, forgetStrict, refusal, MAX_AGE_MS };
