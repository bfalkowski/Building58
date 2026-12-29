// The merge driver for docs/openapi.json (ticket 1146). The file is generated (bun run openapi builds it
// from relay/api-schemas.ts), so a conflict in it needs no judgment. The repo's .gitattributes names the
// driver (docs/openapi.json merge=openapi), and ensure() sets it in the repo's git config, which each of
// its worktrees shares: the driver is `true`, which leaves the current side in place and reports no
// conflict. A wrong side is caught by relay/test/openapi.test.ts, and the Dev runs bun run openapi.
import { execFileSync } from 'child_process';

const NAME = 'openapi';
const DRIVER = 'true';

function ensure(repo: string): boolean {
  try {
    const git = (args: string[]) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    let have = '';
    try { have = git(['config', '--get', 'merge.' + NAME + '.driver']); } catch (e) { have = ''; }
    if (have === DRIVER) return false;
    git(['config', 'merge.' + NAME + '.name', 'Take the current side of a generated file']);
    git(['config', 'merge.' + NAME + '.driver', DRIVER]);
    return true;
  } catch (e) { return false; }
}

export { ensure, NAME, DRIVER };
