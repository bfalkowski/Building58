// Points git at the repo's .githooks folder. It runs as the prepare script on bun install. In a folder
// with no .git, such as a downloaded zip of the source, it does nothing and exits 0, so the install does
// not fail. In a clone it runs git config core.hooksPath .githooks, and a failure of that exits as git did.
// Usage: bun relay/set-hooks.ts [folder]   (the folder defaults to the current one)
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const dir = path.resolve(process.argv[2] || process.cwd());
if (fs.existsSync(path.join(dir, '.git'))) {
  const r = spawnSync('git', ['config', 'core.hooksPath', '.githooks'], { cwd: dir, stdio: 'inherit' });
  process.exit(r.status ?? 1);
}
