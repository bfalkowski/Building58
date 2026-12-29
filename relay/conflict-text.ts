// What the relay tells a Dev whose PR conflicts with main: the exact steps, and, after a push that did
// not clear it, the files that still conflict. The files are read once for each task and head (filesOnce, kept only when the read worked, and two reads at once both run): a
// pending ask is saved again on each Autopilot tick, and none of those saves runs git fetch again.
// When the merge changes none of the files the Dev changed (isShortRun), step 4 and the failure-fixed message say to run only the tests
// of the Dev's own files, push and stop, since CI runs the full suite; any overlap, or a read that fails, keeps the full run.
import { execFile } from 'child_process';

const git = (cwd: string, args: string[]): Promise<string> => new Promise((resolve, reject) => execFile('git', ['-C', cwd].concat(args), { timeout: 20000 }, (e, out) => (e ? reject(e) : resolve(String(out)))));

const SHORT_RUN = 'The merge changes none of the files you changed, so run only the tests of the files you changed, push, and stop: CI runs the full suite.';
const FULL_RUN = 'run the suite in the foreground, not in the background';
const STEPS = (base = 'main', short = false) => 'Do these steps and push nothing else: 1. git fetch origin 2. git merge origin/' + base + ' 3. fix the files GitHub names as conflicting, keeping both sides of each conflict (if docs/openapi.json conflicts, take either side, then run bun run openapi and commit the result) 4. ' + (short ? SHORT_RUN : FULL_RUN) + ' 5. push the merge with a plain git push. Not fixes for the review\'s follow-up findings.';

const first = (pr, base = 'main') => 'Your PR ' + pr + ' conflicts with ' + base + ', so it gets no review until the conflict is gone. ' + STEPS(base);
const again = (pr, head, files, base = 'main') => 'Your PR ' + pr + ' still conflicts with ' + base + ' at ' + head.slice(0, 7) + ' after your push.' + (files.length ? ' The conflicting files are: ' + files.join(', ') + '.' : '') + ' ' + STEPS(base);

const stuckWords = (jobs) => (jobs || []).length ? ' Your command ' + jobs.map((j) => j.command + ' has done nothing for ' + j.minutes + ' minutes').join(', and ') + ', so end it first: a stuck command is why a turn ends without the merge.' : '';
const retry = (pr, head, branch, files, jobs, base = 'main') => 'Your PR ' + pr + ' still conflicts with ' + base + ' at ' + head.slice(0, 7) + ', and your last turn ended without a merge of ' + base + '.' + stuckWords(jobs) + (files && files.length ? ' The conflicting files are: ' + files.join(', ') + '.' : '')
  + ' Run exactly these, one at a time, in your checkout: git fetch origin; git merge origin/' + base + ' --no-edit; git status; edit each conflicting file and keep both sides; git add <file>; git commit --no-edit; run the test suite, in the foreground; git push origin ' + (branch || 'HEAD') + '. Push nothing else.';

async function readFiles(cwd, base = 'main') {
  await git(cwd, ['fetch', '-q', 'origin']);
  const out = await git(cwd, ['merge-tree', '--write-tree', '--name-only', '--no-messages', 'HEAD', 'origin/' + base]).catch((e) => (e && e.stdout ? String(e.stdout) : ''));
  return [...new Set(out.split('\n').slice(1).map((l) => l.trim()).filter(Boolean))].slice(0, 20);
}
const shortRun = (mine, theirs) => Array.isArray(mine) && Array.isArray(theirs) && !mine.some((f) => theirs.includes(f));
async function changedOverlap(cwd, base = 'main') {
  try {
    await git(cwd, ['fetch', '-q', 'origin']);
    const from = (await git(cwd, ['merge-base', 'HEAD', 'origin/' + base])).trim();
    const names = async (to) => (await git(cwd, ['diff', '--name-only', from, to])).split('\n').map((l) => l.trim()).filter(Boolean);
    return { mine: await names('HEAD'), theirs: await names('origin/' + base) };
  } catch (e) { return { mine: null, theirs: null }; }
}
async function isShortRun(cwd, base = 'main') {
  if (!cwd) return false;
  const { mine, theirs } = await changedOverlap(cwd, base);
  return shortRun(mine, theirs);
}
const shortRunFor = async (cwd, base = 'main') => ((await isShortRun(cwd, base)) ? ' ' + SHORT_RUN : '');
async function conflictFiles(cwd, base = 'main') {
  if (!cwd) return [];
  return readFiles(cwd, base).catch(() => []);
}

const kept = new Map();
async function filesOnce(key, head, read) {
  const have = kept.get(key);
  if (have && have.head === head) return have.files;
  const files = await read();
  kept.set(key, { head, files });
  return files;
}

export { SHORT_RUN, shortRun, changedOverlap, isShortRun, shortRunFor, STEPS, first, again, retry, conflictFiles, readFiles, filesOnce };
