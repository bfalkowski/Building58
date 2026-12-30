#!/usr/bin/env bun
// Stops a commit that adds a scratch file (the list is SCRATCH in relay/scratch-files.ts): a Dev's review answer
// or PR body. A scratch file that is tracked makes deleting it look like uncommitted work. Removing one is fine.
// Skip it once: git commit --no-verify.
import { execFileSync } from 'child_process';
import { SCRATCH, isScratch } from '../relay/scratch-files.ts';

const added = execFileSync('git', ['diff', '--cached', '--name-only', '-z', '--diff-filter=ACMR'], { encoding: 'utf8' })
  .split('\0').filter(isScratch);
if (!added.length) process.exit(0);
console.error('Commit stopped: ' + added.join(', ') + ' is a scratch file and stays out of git (' + SCRATCH.join(', ') + ').');
console.error('Unstage it with git restore --staged, and delete it when you are done with it.');
process.exit(1);
