#!/usr/bin/env bun
// The mutation check on a pull request (ticket 1503, docs/manual/mutation-check.md). It runs relay/mutation.ts on the plan
// modules the pull request changed, or whose test file it changed, and on no others, so the step stays short. A pull
// request that changes none of them runs nothing and exits 0. The failure names each wrong version that survived
// (mutation.ts --survivors) and exits 1 when a score went down against mutation-baseline.json.
//   bun relay/mutation-changed.ts <base ref or sha>     the files changed since the merge base of that ref and HEAD
//   bun relay/mutation-changed.ts --files a.ts b.ts     the given files (for a test)
import { execFileSync, spawnSync } from 'child_process';
import path from 'path';
import { planModules, testsFor } from './mutation.ts';

const ROOT = process.env.MUTATION_ROOT || path.join(import.meta.dirname, '..');

export function changedModules(files: string[], root = ROOT): string[] {
  const changed = new Set(files);
  return planModules(root).filter((m) => changed.has(m) || testsFor(m, root).some((t) => changed.has(t)));
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const files = args[0] === '--files' ? args.slice(1)
    : execFileSync('git', ['diff', '--name-only', args[0] + '...HEAD'], { cwd: ROOT, encoding: 'utf8' }).split('\n').filter(Boolean);
  const modules = changedModules(files);
  if (!modules.length) {
    process.stdout.write('No plan module or its test file changed, so the mutation check does not run.\n');
  } else {
    process.stdout.write('Mutation check on ' + modules.join(', ') + '\n');
    const run = spawnSync(process.execPath, [path.join(import.meta.dirname, 'mutation.ts'), '--survivors', ...modules], { cwd: ROOT, stdio: 'inherit' });
    process.exit(run.status === null ? 1 : run.status);
  }
}
