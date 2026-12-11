// The base ref of a task: one place that lists refs/remotes/<remote>/<base>, so relay/autopilot.ts
// (giveVerdict) and relay/push-hold.ts (check, which also runs in the Dev's checkout) cannot drift.
// refsOf lists the task's remote first, then origin. baseRef reads it with a sync git, as the hook does,
// and baseRefLater with the relay's own async git.
import { execFile } from 'child_process';

function refsOf(base, remote?) {
  const refs = ['refs/remotes/' + (remote || 'origin') + '/' + base, 'refs/remotes/origin/' + base];
  return refs.filter((ref, i) => refs.indexOf(ref) === i);
}

function baseRef(git, base, remote?) {
  for (const ref of refsOf(base, remote)) {
    try { const sha = git(['rev-parse', '--verify', '--quiet', ref]); if (sha) return sha; } catch (e) { continue; }
  }
  return null;
}

const gitLater = (cwd, args) => new Promise((resolve, reject) => execFile('git', args, { cwd, timeout: 10000 }, (e, out) => (e ? reject(e) : resolve(out.trim()))));

async function baseRefLater(cwd, base) {
  const remote = await gitLater(cwd, ['config', 'branch.' + base + '.remote']).catch(() => 'origin');
  for (const ref of refsOf(base, remote)) {
    const sha = await gitLater(cwd, ['rev-parse', '--verify', '--quiet', ref]).catch(() => null);
    if (sha) return sha;
  }
  return null;
}

async function newWorkSince(cwd, base, since, commit) {
  const baseSha = await baseRefLater(cwd, base);
  return gitLater(cwd, ['rev-list', '--first-parent', '--no-merges', '--cherry-pick', '--right-only', '--count', since + '...' + commit].concat(baseSha ? ['^' + baseSha] : [])).then((n) => Number(n) > 0, () => false);
}

export { refsOf, baseRef, baseRefLater, newWorkSince };
